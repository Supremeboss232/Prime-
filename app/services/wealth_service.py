from datetime import datetime, timezone
import uuid
from typing import Any, Dict

from app.db.engine import _now_iso, db, dec_usd
from app.services.execution_service import _EXECUTION_LOCK
from app.services.ledger_service import record_journal_entry


def _parse_iso_utc(raw_ts: str) -> datetime:
    """Parses ISO timestamp strings safely into timezone-aware UTC datetimes."""
    cleaned = (raw_ts or "").replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(cleaned)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except Exception:
        return datetime.now(timezone.utc)


def distribute_roi_cycle(force_credit_all: bool = False) -> Dict[str, Any]:
    """
    Credits daily yield on active Wealth Vault allocations when >= 24h have elapsed
    (or immediately when triggered manually via Admin Treasury Operations).
    Returns principal to cash_balance on vault maturity when plan has capital_back enabled,
    while logging balanced double-entry accounting ledger entries.
    """
    with _EXECUTION_LOCK:
        active = db.execute_query(
            "SELECT * FROM user_investments WHERE status = 'ACTIVE'",
        )
        if not active:
            return {"credited_count": 0, "matured_count": 0, "total_roi_usd": 0.0}

        now_dt = datetime.now(timezone.utc)
        now = now_dt.isoformat()
        credited_count = 0
        matured_count = 0
        total_roi_usd = 0.0

        plans = db.execute_query("SELECT id, capital_back FROM investment_plans")
        capital_back_map = {p["id"]: bool(p.get("capital_back", 1)) for p in plans}

        for inv in active:
            last_dt = _parse_iso_utc(inv.get("last_accrued_at") or inv.get("started_at") or now)
            elapsed_hours = (now_dt - last_dt).total_seconds() / 3600.0
            if not force_credit_all and elapsed_hours < 24.0:
                continue

            principal = float(inv["principal_usd"] or 0.0)
            roi_pct = float(inv["daily_roi_pct"] or 0.0)
            daily_roi = dec_usd(principal * (roi_pct / 100.0))
            if daily_roi <= 0:
                continue

            days_elapsed = int(inv.get("days_elapsed") or 0) + 1
            duration_days = int(inv.get("duration_days") or 30)
            new_total_earned = dec_usd(float(inv.get("total_earned_usd") or 0.0) + daily_roi)
            is_matured = days_elapsed >= duration_days
            new_status = "MATURED" if is_matured else "ACTIVE"
            return_principal = bool(capital_back_map.get(inv["plan_id"], True)) if is_matured else False

            user = db.execute_query(
                "SELECT id, cash_balance, earnings_balance, invested_balance FROM users WHERE id = ?",
                (inv["user_id"],),
                fetch="one",
            )
            if not user:
                continue

            with db.transaction():
                db.execute_query(
                    """
                    UPDATE user_investments
                    SET days_elapsed = ?, total_earned_usd = ?, status = ?, last_accrued_at = ?
                    WHERE id = ? AND status = 'ACTIVE'
                    """,
                    (days_elapsed, new_total_earned, new_status, now, inv["id"]),
                    fetch="none",
                )

                new_earnings = dec_usd(float(user.get("earnings_balance") or 0.0) + daily_roi)
                new_cash = float(user.get("cash_balance") or 0.0)
                new_invested = float(user.get("invested_balance") or 0.0)

                if is_matured:
                    new_invested = dec_usd(max(0.0, new_invested - principal))
                    if return_principal:
                        new_cash = dec_usd(new_cash + principal)

                db.execute_query(
                    """
                    UPDATE users
                    SET earnings_balance = ?, cash_balance = ?, invested_balance = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (new_earnings, dec_usd(new_cash), dec_usd(new_invested), now, user["id"]),
                    fetch="none",
                )

                roi_ref = f"ROI-{inv['id'][:8].upper()}-D{days_elapsed}"
                db.execute_query(
                    """
                    INSERT INTO wallet_transactions
                    (id, user_id, tx_type, method, amount_usd, balance_after, status, reference_code, notes, created_at)
                    VALUES (?, ?, 'ROI_ACCRUAL', ?, ?, ?, 'COMPLETED', ?, ?, ?)
                    """,
                    (
                        str(uuid.uuid4()),
                        user["id"],
                        inv["plan_name"],
                        daily_roi,
                        dec_usd(new_cash + new_earnings),
                        roi_ref,
                        f"Day {days_elapsed}/{duration_days} yield ({roi_pct:.2f}% on ${principal:,.2f})",
                        now,
                    ),
                    fetch="none",
                )
                record_journal_entry(
                    reference_code=roi_ref,
                    entry_type="ROI_ACCRUAL",
                    description=f"Daily yield credited for {inv['plan_name']} (Day {days_elapsed})",
                    lines=[
                        ("EXPENSE:ROI_YIELD_DISTRIBUTION", daily_roi, 0.0),
                        ("LIABILITIES:CLIENT_EARNINGS_PAYABLE", 0.0, daily_roi),
                    ],
                    user_id=user["id"],
                )

                if is_matured and return_principal and principal > 0:
                    mat_ref = f"MAT-{inv['id'][:8].upper()}"
                    db.execute_query(
                        """
                        INSERT INTO wallet_transactions
                        (id, user_id, tx_type, method, amount_usd, balance_after, status, reference_code, notes, created_at)
                        VALUES (?, ?, 'VAULT_MATURITY', ?, ?, ?, 'COMPLETED', ?, ?, ?)
                        """,
                        (
                            str(uuid.uuid4()),
                            user["id"],
                            inv["plan_name"],
                            principal,
                            dec_usd(new_cash),
                            mat_ref,
                            f"Principal returned on maturity of {inv['plan_name']}",
                            now,
                        ),
                        fetch="none",
                    )
                    record_journal_entry(
                        reference_code=mat_ref,
                        entry_type="VAULT_MATURITY",
                        description=f"Vault principal returned for {inv['plan_name']}",
                        lines=[
                            ("LIABILITIES:CLIENT_VAULT_PRINCIPAL", dec_usd(principal), 0.0),
                            ("LIABILITIES:CLIENT_CASH_LEDGER", 0.0, dec_usd(principal)),
                        ],
                        user_id=user["id"],
                    )
                    db.execute_query(
                        """
                        INSERT INTO notifications_inbox (id, user_id, category, title, message, is_read, created_at)
                        VALUES (?, ?, 'INVESTMENT', ?, ?, 0, ?)
                        """,
                        (
                            str(uuid.uuid4()),
                            user["id"],
                            f"Vault Matured: {inv['plan_name']}",
                            f"${principal:,.2f} principal has matured and returned to cash balance. Total yield earned: ${new_total_earned:,.2f}.",
                            now,
                        ),
                        fetch="none",
                    )
                    matured_count += 1

            credited_count += 1
            total_roi_usd = dec_usd(total_roi_usd + daily_roi)

        return {
            "credited_count": credited_count,
            "matured_count": matured_count,
            "total_roi_usd": total_roi_usd,
        }
