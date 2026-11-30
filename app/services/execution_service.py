from datetime import datetime, timezone
import threading
import uuid
from typing import Any, Dict, List, Optional

from app.db.engine import _now_iso, db, dec_usd
from app.services.ledger_service import record_journal_entry
from app.services.market_service import (
    calculate_notional_usd,
    calculate_position_pnl,
    format_price,
)

_EXECUTION_LOCK = threading.RLock()


def _parse_iso(ts: Optional[str]) -> datetime:
    cleaned = (ts or "").replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(cleaned)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        return datetime.now(timezone.utc)


def _accrue_ib_commission(
    trader: Dict[str, Any],
    order_id: str,
    symbol: str,
    notional_usd: float,
    now: str,
) -> float:
    """Credits introducing broker commission when a referred client settles LIVE volume."""
    referrer_id = (trader.get("referred_by") or "").strip()
    if not referrer_id or notional_usd <= 0:
        return 0.0

    ib_fee = dec_usd((notional_usd / 1_000_000.0) * 3.0)
    if ib_fee < 0.01:
        return 0.0

    ref_row = db.execute_query(
        "SELECT * FROM users WHERE id = ?",
        (referrer_id,),
        fetch="one",
    )
    if not ref_row:
        return 0.0

    new_earnings = dec_usd(float(ref_row.get("earnings_balance") or 0.0) + ib_fee)
    db.execute_query(
        "UPDATE users SET earnings_balance = ?, updated_at = ? WHERE id = ?",
        (new_earnings, now, referrer_id),
        fetch="none",
    )
    db.execute_query(
        """
        UPDATE referrals
        SET commission_earned_usd = commission_earned_usd + ?
        WHERE referrer_user_id = ? AND referred_user_id = ?
        """,
        (ib_fee, referrer_id, trader["id"]),
        fetch="none",
    )
    db.execute_query(
        """
        INSERT INTO wallet_transactions
        (id, user_id, tx_type, method, amount_usd, balance_after, status, reference_code, notes, created_at)
        VALUES (?, ?, 'IB_COMMISSION', 'PARTNER_PROGRAM', ?, ?, 'COMPLETED', ?, ?, ?)
        """,
        (
            str(uuid.uuid4()),
            referrer_id,
            ib_fee,
            dec_usd(float(ref_row.get("cash_balance") or 0.0) + new_earnings),
            f"IB-{order_id[:8].upper()}",
            f"Partner volume commission from {symbol} settlement",
            now,
        ),
        fetch="none",
    )
    record_journal_entry(
        reference_code=f"IB-{order_id[:8].upper()}",
        entry_type="IB_COMMISSION",
        description=f"Partner commission accrued for {symbol} trade {order_id[:8]}",
        lines=[
            ("EXPENSE:IB_REFERRAL_COMMISSION", ib_fee, 0.0),
            ("LIABILITIES:CLIENT_EARNINGS_PAYABLE", 0.0, ib_fee),
        ],
        user_id=referrer_id,
    )
    return ib_fee


def settle_and_close_order_atomic(
    order_id: str,
    close_price: Optional[float] = None,
    close_reason: str = "MARKET_CLOSE",
    lots_to_close: Optional[float] = None,
) -> Optional[Dict[str, Any]]:
    """
    Atomically settles and closes (full or partial) an OPEN order position,
    updates cash/demo balance, awards Prime Volume Rebate + IB commission on LIVE trades,
    and posts balanced double-entry accounting ledger lines.
    """
    with _EXECUTION_LOCK:
        order = db.execute_query(
            "SELECT * FROM orders_positions WHERE id = ?",
            (order_id,),
            fetch="one",
        )
        if not order or order.get("status") != "OPEN":
            return None

        inst = db.execute_query(
            "SELECT * FROM market_instruments WHERE symbol = ?",
            (order["symbol"],),
            fetch="one",
        )
        side = str(order["side"]).upper()
        total_lots = float(order["lots"] or 0.0)
        entry_price = float(order["entry_price"] or 0.0)
        symbol = order["symbol"]

        close_lots = total_lots
        is_partial = False
        if lots_to_close is not None:
            req_lots = round(float(lots_to_close), 2)
            if 0.01 <= req_lots < (total_lots - 1e-6):
                close_lots = req_lots
                is_partial = True

        if close_price is None:
            if inst:
                close_price = float(inst["bid"] if side == "BUY" else inst["ask"])
            else:
                close_price = float(order["current_price"] or entry_price)

        pnl = calculate_position_pnl(symbol, side, close_lots, entry_price, float(close_price))
        realized_pnl = dec_usd(pnl)
        notional_usd = calculate_notional_usd(symbol, close_lots, float(close_price))
        rebate_per_m = float(inst["rebate_per_million"]) if inst else 20.0
        rebate_usd = dec_usd((notional_usd / 1_000_000.0) * rebate_per_m)

        now = _now_iso()
        user = db.execute_query(
            "SELECT * FROM users WHERE id = ?",
            (order["user_id"],),
            fetch="one",
        )
        if not user:
            return None

        account_mode = "LIVE"
        delta_usd = dec_usd(realized_pnl + rebate_usd)
        settled_id = order_id

        with db.transaction():
            if is_partial:
                rem_lots = round(total_lots - close_lots, 2)
                frac_closed = close_lots / max(0.01, total_lots)
                rem_units = round(float(order["units"] or 0.0) * (1.0 - frac_closed), 2)
                closed_units = round(float(order["units"] or 0.0) * frac_closed, 2)
                closed_margin = dec_usd(float(order["margin_used"] or 0.0) * frac_closed)
                rem_margin = dec_usd(max(0.0, float(order["margin_used"] or 0.0) - closed_margin))
                settled_id = f"{order_id[:8]}-p{uuid.uuid4().hex[:6]}"

                db.execute_query(
                    """
                    UPDATE orders_positions
                    SET lots = ?, units = ?, margin_used = ?, current_price = ?
                    WHERE id = ? AND status = 'OPEN'
                    """,
                    (rem_lots, rem_units, rem_margin, float(close_price), order_id),
                    fetch="none",
                )
                db.execute_query(
                    """
                    INSERT INTO orders_positions
                    (id, user_id, account_mode, symbol, side, order_type, status, lots, units,
                     entry_price, current_price, close_price, stop_loss, take_profit, margin_used,
                     commission_usd, rebate_usd, realized_pnl, opened_at, closed_at)
                    VALUES (?, ?, ?, ?, ?, ?, 'CLOSED', ?, ?, ?, ?, ?, ?, ?, ?, 0.0, ?, ?, ?, ?)
                    """,
                    (
                        settled_id,
                        order["user_id"],
                        account_mode,
                        symbol,
                        side,
                        order.get("order_type") or "MARKET",
                        close_lots,
                        closed_units,
                        entry_price,
                        float(close_price),
                        float(close_price),
                        order.get("stop_loss"),
                        order.get("take_profit"),
                        closed_margin,
                        rebate_usd,
                        realized_pnl,
                        order.get("opened_at") or now,
                        now,
                    ),
                    fetch="none",
                )
            else:
                db.execute_query(
                    """
                    UPDATE orders_positions
                    SET status = 'CLOSED', close_price = ?, current_price = ?,
                        realized_pnl = ?, rebate_usd = ?, closed_at = ?
                    WHERE id = ? AND status = 'OPEN'
                    """,
                    (float(close_price), float(close_price), realized_pnl, rebate_usd, now, order_id),
                    fetch="none",
                )

            if account_mode == "LIVE":
                prev_cash = float(user.get("cash_balance") or 0.0)
                new_cash = dec_usd(max(0.0, prev_cash + delta_usd))
                db.execute_query(
                    """
                    UPDATE users
                    SET cash_balance = ?,
                        rebate_earned_usd = rebate_earned_usd + ?,
                        total_volume_usd = total_volume_usd + ?,
                        updated_at = ?
                    WHERE id = ?
                    """,
                    (new_cash, rebate_usd, dec_usd(notional_usd), now, user["id"]),
                    fetch="none",
                )

                ref_code = f"TRD-{settled_id[:8].upper()}"
                db.execute_query(
                    """
                    INSERT INTO wallet_transactions
                    (id, user_id, tx_type, method, amount_usd, balance_after, status, reference_code, notes, created_at)
                    VALUES (?, ?, 'TRADE_SETTLEMENT', ?, ?, ?, 'COMPLETED', ?, ?, ?)
                    """,
                    (
                        str(uuid.uuid4()),
                        user["id"],
                        symbol,
                        delta_usd,
                        new_cash,
                        ref_code,
                        f"{'PARTIAL_' if is_partial else ''}{close_reason}: {side} {close_lots:.2f} {symbol} @ {format_price(symbol, float(close_price))} (PnL {realized_pnl:+.2f}, Rebate +${rebate_usd:.2f})",
                        now,
                    ),
                    fetch="none",
                )

                journal_lines = []
                if realized_pnl > 0:
                    journal_lines.extend([
                        ("EXPENSE:TRADING_LP_SETTLEMENT", realized_pnl, 0.0),
                        ("LIABILITIES:CLIENT_CASH_LEDGER", 0.0, realized_pnl),
                    ])
                elif realized_pnl < 0:
                    loss_abs = dec_usd(abs(realized_pnl))
                    journal_lines.extend([
                        ("LIABILITIES:CLIENT_CASH_LEDGER", loss_abs, 0.0),
                        ("REVENUE:TRADING_LP_SETTLEMENT", 0.0, loss_abs),
                    ])
                if rebate_usd > 0:
                    journal_lines.extend([
                        ("EXPENSE:PRIME_VOLUME_REBATE", rebate_usd, 0.0),
                        ("LIABILITIES:CLIENT_CASH_LEDGER", 0.0, rebate_usd),
                    ])
                if journal_lines:
                    record_journal_entry(
                        reference_code=ref_code,
                        entry_type="TRADE_SETTLEMENT",
                        description=f"{close_reason} {symbol} {side} {close_lots:.2f} lots",
                        lines=journal_lines,
                        user_id=user["id"],
                    )

                _accrue_ib_commission(user, settled_id, symbol, notional_usd, now)
            else:
                raise ValueError("Simulated DEMO mode is disabled; only LIVE settlements permitted.")

            sign = "+" if realized_pnl >= 0 else ""
            db.execute_query(
                """
                INSERT INTO notifications_inbox (id, user_id, category, title, message, is_read, created_at)
                VALUES (?, ?, 'EXECUTION', ?, ?, 0, ?)
                """,
                (
                    str(uuid.uuid4()),
                    user["id"],
                    f"{symbol} {'Partial ' if is_partial else ''}Position Closed ({close_reason})",
                    f"{account_mode} {side} {close_lots:.2f} lots settled at {format_price(symbol, float(close_price))}. Net P&L: {sign}${realized_pnl:,.2f} (Rebate +${rebate_usd:,.2f}).",
                    now,
                ),
                fetch="none",
            )

        settled = dict(order)
        settled.update(
            {
                "id": settled_id,
                "parent_order_id": order_id if is_partial else None,
                "partial": is_partial,
                "lots": close_lots,
                "status": "CLOSED",
                "close_price": float(close_price),
                "current_price": float(close_price),
                "realized_pnl": realized_pnl,
                "rebate_usd": rebate_usd,
                "closed_at": now,
                "close_reason": close_reason,
            }
        )
        return settled


def close_all_user_orders_atomic(user_id: str, account_mode: str) -> Dict[str, Any]:
    """Flattens all OPEN positions in the selected LIVE/DEMO mode atomically."""
    with _EXECUTION_LOCK:
        open_rows = db.execute_query(
            "SELECT id FROM orders_positions WHERE user_id = ? AND account_mode = ? AND status = 'OPEN'",
            (user_id, account_mode.upper()),
        )
        closed = []
        total_pnl = 0.0
        for r in open_rows:
            res = settle_and_close_order_atomic(r["id"], close_reason="FLATTEN_ALL")
            if res:
                closed.append(res)
                total_pnl = dec_usd(total_pnl + float(res.get("realized_pnl") or 0.0))
        return {"closed_count": len(closed), "total_realized_pnl": total_pnl}


def _compute_user_free_margin(user_id: str, mode: str, quotes: Dict[str, Any]) -> float:
    user = db.execute_query(
        "SELECT cash_balance, demo_balance FROM users WHERE id = ?",
        (user_id,),
        fetch="one",
    )
    if not user:
        return 0.0
    base = float(user["cash_balance"] or 0.0)
    open_pos = db.execute_query(
        "SELECT symbol, side, lots, entry_price, current_price, margin_used FROM orders_positions WHERE user_id = ? AND account_mode = 'LIVE' AND status = 'OPEN'",
        (user_id,),
    )
    used_m = sum(float(p["margin_used"] or 0.0) for p in open_pos)
    upnl = 0.0
    for p in open_pos:
        q = quotes.get(p["symbol"])
        mark = float(q["bid"] if p["side"] == "BUY" else q["ask"]) if q else float(p["current_price"])
        upnl += calculate_position_pnl(p["symbol"], p["side"], float(p["lots"]), float(p["entry_price"]), mark)
    return dec_usd((base + upnl) - used_m)


def process_pending_orders() -> int:
    """Checks resting LIMIT and STOP orders against live quotes and validates free margin before fill."""
    with _EXECUTION_LOCK:
        pending = db.execute_query(
            "SELECT * FROM orders_positions WHERE status = 'PENDING'",
        )
        if not pending:
            return 0

        inst_rows = db.execute_query("SELECT symbol, bid, ask FROM market_instruments")
        quotes = {row["symbol"]: row for row in inst_rows}
        filled = 0
        now = _now_iso()

        for order in pending:
            q = quotes.get(order["symbol"])
            if not q:
                continue
            bid = float(q["bid"])
            ask = float(q["ask"])
            target = float(order["entry_price"])
            side = str(order["side"]).upper()
            otype = str(order["order_type"]).upper()

            triggered = False
            fill_price = ask if side == "BUY" else bid
            if otype == "LIMIT":
                if side == "BUY" and ask <= target:
                    triggered = True
                elif side == "SELL" and bid >= target:
                    triggered = True
            elif otype == "STOP":
                if side == "BUY" and ask >= target:
                    triggered = True
                elif side == "SELL" and bid <= target:
                    triggered = True

            if not triggered:
                continue

            mode = "LIVE"
            req_margin = float(order.get("margin_used") or 0.0)
            free_m = _compute_user_free_margin(order["user_id"], mode, quotes)
            if req_margin > free_m:
                with db.transaction():
                    db.execute_query(
                        "UPDATE orders_positions SET status = 'CANCELLED', closed_at = ? WHERE id = ? AND status = 'PENDING'",
                        (now, order["id"]),
                        fetch="none",
                    )
                    db.execute_query(
                        """
                        INSERT INTO notifications_inbox (id, user_id, category, title, message, is_read, created_at)
                        VALUES (?, ?, 'RISK', ?, ?, 0, ?)
                        """,
                        (
                            str(uuid.uuid4()),
                            order["user_id"],
                            f"Pending Order Cancelled (Margin): {order['symbol']}",
                            f"{otype} {side} {float(order['lots']):.2f}L cancelled at trigger — free margin ${free_m:,.2f} < required ${req_margin:,.2f}.",
                            now,
                        ),
                        fetch="none",
                    )
                continue

            with db.transaction():
                db.execute_query(
                    """
                    UPDATE orders_positions
                    SET status = 'OPEN', entry_price = ?, current_price = ?, opened_at = ?
                    WHERE id = ? AND status = 'PENDING'
                    """,
                    (fill_price, fill_price, now, order["id"]),
                    fetch="none",
                )
                db.execute_query(
                    """
                    INSERT INTO notifications_inbox (id, user_id, category, title, message, is_read, created_at)
                    VALUES (?, ?, 'EXECUTION', ?, ?, 0, ?)
                    """,
                    (
                        str(uuid.uuid4()),
                        order["user_id"],
                        f"Pending {otype} Filled: {order['symbol']}",
                        f"{side} {float(order['lots']):.2f} lots filled at {format_price(order['symbol'], fill_price)}.",
                        now,
                    ),
                    fetch="none",
                )
            filled += 1
        return filled


def apply_overnight_swaps() -> int:
    """Applies daily rollover financing charges/credits on OPEN positions held >= 24h."""
    with _EXECUTION_LOCK:
        open_orders = db.execute_query("SELECT * FROM orders_positions WHERE status = 'OPEN'")
        if not open_orders:
            return 0
        inst_map = {
            r["symbol"]: r
            for r in db.execute_query("SELECT symbol, swap_long, swap_short FROM market_instruments")
        }
        now_dt = datetime.now(timezone.utc)
        now = now_dt.isoformat()
        count = 0

        for o in open_orders:
            inst = inst_map.get(o["symbol"])
            if not inst:
                continue
            ref_ts = o.get("last_swap_at") or o.get("opened_at") or now
            if (now_dt - _parse_iso(ref_ts)).total_seconds() < 86400.0:
                continue

            rate = float(inst["swap_long"] if str(o["side"]).upper() == "BUY" else inst["swap_short"])
            swap_delta = dec_usd(rate * float(o["lots"] or 0.0))
            if abs(swap_delta) < 0.01:
                db.execute_query(
                    "UPDATE orders_positions SET last_swap_at = ? WHERE id = ?",
                    (now, o["id"]),
                    fetch="none",
                )
                continue

            user = db.execute_query(
                "SELECT id, cash_balance, demo_balance FROM users WHERE id = ?",
                (o["user_id"],),
                fetch="one",
            )
            if not user:
                continue

            mode = str(o.get("account_mode") or "DEMO").upper()
            with db.transaction():
                db.execute_query(
                    "UPDATE orders_positions SET swap_usd = COALESCE(swap_usd, 0.0) + ?, last_swap_at = ? WHERE id = ?",
                    (swap_delta, now, o["id"]),
                    fetch="none",
                )
                if mode == "LIVE":
                    new_cash = dec_usd(max(0.0, float(user["cash_balance"] or 0.0) + swap_delta))
                    db.execute_query(
                        "UPDATE users SET cash_balance = ?, updated_at = ? WHERE id = ?",
                        (new_cash, now, user["id"]),
                        fetch="none",
                    )
                    ref_code = f"SWP-{o['id'][:8].upper()}"
                    abs_s = dec_usd(abs(swap_delta))
                    lines = (
                        [("EXPENSE:TRADING_LP_SETTLEMENT", abs_s, 0.0), ("LIABILITIES:CLIENT_CASH_LEDGER", 0.0, abs_s)]
                        if swap_delta > 0
                        else [("LIABILITIES:CLIENT_CASH_LEDGER", abs_s, 0.0), ("REVENUE:TRADING_LP_SETTLEMENT", 0.0, abs_s)]
                    )
                    record_journal_entry(
                        reference_code=ref_code,
                        entry_type="OVERNIGHT_SWAP",
                        description=f"Daily rollover swap {swap_delta:+.2f} on {o['symbol']} ({o['side']} {float(o['lots']):.2f}L)",
                        lines=lines,
                        user_id=user["id"],
                    )
            count += 1
        return count


def process_sl_tp_and_margin_calls() -> int:
    """Updates mark-to-market prices, triggers Stop-Loss / Take-Profit, and enforces accurate 50% margin stop-out."""
    with _EXECUTION_LOCK:
        open_orders = db.execute_query(
            "SELECT * FROM orders_positions WHERE status = 'OPEN'",
        )
        if not open_orders:
            return 0

        inst_rows = db.execute_query("SELECT symbol, bid, ask FROM market_instruments")
        quotes = {row["symbol"]: row for row in inst_rows}
        closed_count = 0

        user_buckets: Dict[tuple, List[Dict[str, Any]]] = {}

        for order in open_orders:
            q = quotes.get(order["symbol"])
            if not q:
                continue
            side = str(order["side"]).upper()
            mark = float(q["bid"] if side == "BUY" else q["ask"])
            sl = order.get("stop_loss")
            tp = order.get("take_profit")

            db.execute_query(
                "UPDATE orders_positions SET current_price = ? WHERE id = ?",
                (mark, order["id"]),
                fetch="none",
            )

            hit_sl = sl is not None and (
                (side == "BUY" and mark <= float(sl))
                or (side == "SELL" and mark >= float(sl))
            )
            hit_tp = tp is not None and (
                (side == "BUY" and mark >= float(tp))
                or (side == "SELL" and mark <= float(tp))
            )

            if hit_sl:
                if settle_and_close_order_atomic(order["id"], float(sl), "STOP_LOSS"):
                    closed_count += 1
                continue
            if hit_tp:
                if settle_and_close_order_atomic(order["id"], float(tp), "TAKE_PROFIT"):
                    closed_count += 1
                continue

            key = (order["user_id"], "LIVE")
            order["_mark"] = mark
            user_buckets.setdefault(key, []).append(order)

        # Evaluate margin level per user & mode dynamically recomputing equity after each close
        for (user_id, mode), positions in user_buckets.items():
            user = db.execute_query(
                "SELECT id, cash_balance, demo_balance FROM users WHERE id = ?",
                (user_id,),
                fetch="one",
            )
            if not user:
                continue
            base_cash = float(user["cash_balance"] or 0.0)
            pos_pnls = {
                p["id"]: calculate_position_pnl(
                    p["symbol"], p["side"], float(p["lots"]), float(p["entry_price"]), float(p["_mark"])
                )
                for p in positions
            }
            unrealized = sum(pos_pnls.values())
            used_margin = sum(float(p["margin_used"] or 0.0) for p in positions)
            equity = base_cash + unrealized

            if used_margin > 0 and equity < (used_margin * 0.50):
                sorted_pos = sorted(positions, key=lambda p: pos_pnls[p["id"]])
                for pos in sorted_pos:
                    settled = settle_and_close_order_atomic(pos["id"], float(pos["_mark"]), "MARGIN_STOP_OUT")
                    if settled:
                        closed_count += 1
                        unrealized -= pos_pnls[pos["id"]]
                        base_cash = max(0.0, base_cash + float(settled["realized_pnl"]) + float(settled["rebate_usd"]))
                    used_margin -= float(pos["margin_used"] or 0.0)
                    equity = base_cash + unrealized
                    if used_margin <= 0 or equity >= (used_margin * 0.50):
                        break

                db.log_audit(
                    "MARGIN_STOP_OUT",
                    f"Automatic 50% margin stop-out executed for {mode} account (Final Equity ${equity:,.2f}).",
                    user_id=user_id,
                    severity="WARNING",
                )

        return closed_count
