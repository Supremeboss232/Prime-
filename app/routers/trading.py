import uuid
from typing import Any, Dict, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.db.engine import _now_iso, db, dec_usd
from app.routers.deps import get_current_user
from app.services.compliance_service import enforce_live_compliance_gate
from app.services.execution_service import (
    _EXECUTION_LOCK,
    close_all_user_orders_atomic,
    settle_and_close_order_atomic,
)
from app.services.market_service import (
    EQUITY_SYMBOLS,
    calculate_notional_usd,
    calculate_position_pnl,
    calculate_required_margin,
    format_price,
    get_contract_size,
    market_engine,
)
from app.services.ledger_service import record_journal_entry

router = APIRouter()


class BasketLegRequest(BaseModel):
    symbol: str = Field(..., min_length=3, max_length=24)
    side: str = Field(default="BUY", min_length=3, max_length=8)
    lots: float = Field(..., ge=0.01, le=500.0)


class BasketExecuteRequest(BaseModel):
    basket_name: str = Field(default="Institutional Securities Basket", max_length=80)
    legs: list[BasketLegRequest] = Field(..., min_length=1, max_length=15)


# Curated Fundamentals, Dividend Yields, Market Caps & Sector Classifications for all 27 Securities
SECURITIES_FUNDAMENTALS: Dict[str, Dict[str, Any]] = {
    "AAPL/USD": {"sector": "MEGA_TECH", "exchange": "NASDAQ", "market_cap": "$3.46T", "pe_ratio": 34.2, "dividend_yield_pct": 0.44, "beta": 1.24, "isin": "US0378331005", "rating": "STRONG BUY", "consensus_target": 248.00},
    "NVDA/USD": {"sector": "SEMI_AI", "exchange": "NASDAQ", "market_cap": "$3.38T", "pe_ratio": 52.8, "dividend_yield_pct": 0.03, "beta": 1.68, "isin": "US67066G1040", "rating": "STRONG BUY", "consensus_target": 165.00},
    "MSFT/USD": {"sector": "MEGA_TECH", "exchange": "NASDAQ", "market_cap": "$3.17T", "pe_ratio": 35.6, "dividend_yield_pct": 0.78, "beta": 0.91, "isin": "US5949181045", "rating": "STRONG BUY", "consensus_target": 475.00},
    "AMZN/USD": {"sector": "MEGA_TECH", "exchange": "NASDAQ", "market_cap": "$2.24T", "pe_ratio": 41.5, "dividend_yield_pct": 0.00, "beta": 1.15, "isin": "US0231351067", "rating": "STRONG BUY", "consensus_target": 242.00},
    "GOOGL/USD": {"sector": "MEGA_TECH", "exchange": "NASDAQ", "market_cap": "$2.21T", "pe_ratio": 24.8, "dividend_yield_pct": 0.45, "beta": 1.04, "isin": "US02079K3059", "rating": "BUY", "consensus_target": 210.00},
    "META/USD": {"sector": "MEGA_TECH", "exchange": "NASDAQ", "market_cap": "$1.48T", "pe_ratio": 28.4, "dividend_yield_pct": 0.34, "beta": 1.22, "isin": "US30303M1027", "rating": "STRONG BUY", "consensus_target": 650.00},
    "TSLA/USD": {"sector": "MEGA_TECH", "exchange": "NASDAQ", "market_cap": "$1.08T", "pe_ratio": 86.4, "dividend_yield_pct": 0.00, "beta": 2.31, "isin": "US88160R1014", "rating": "OVERWEIGHT", "consensus_target": 380.00},
    "AVGO/USD": {"sector": "SEMI_AI", "exchange": "NASDAQ", "market_cap": "$788B", "pe_ratio": 37.9, "dividend_yield_pct": 1.26, "beta": 1.28, "isin": "US11135F1012", "rating": "STRONG BUY", "consensus_target": 195.00},
    "AMD/USD": {"sector": "SEMI_AI", "exchange": "NASDAQ", "market_cap": "$226B", "pe_ratio": 42.1, "dividend_yield_pct": 0.00, "beta": 1.64, "isin": "US0079031078", "rating": "BUY", "consensus_target": 175.00},
    "TSM/USD": {"sector": "SEMI_AI", "exchange": "NYSE ADR", "market_cap": "$992B", "pe_ratio": 29.4, "dividend_yield_pct": 1.38, "beta": 1.25, "isin": "US8740391003", "rating": "STRONG BUY", "consensus_target": 225.00},
    "ASML/USD": {"sector": "SEMI_AI", "exchange": "NASDAQ", "market_cap": "$272B", "pe_ratio": 34.8, "dividend_yield_pct": 1.02, "beta": 1.32, "isin": "NL0010273215", "rating": "BUY", "consensus_target": 790.00},
    "NFLX/USD": {"sector": "MEGA_TECH", "exchange": "NASDAQ", "market_cap": "$378B", "pe_ratio": 44.2, "dividend_yield_pct": 0.00, "beta": 1.26, "isin": "US64110L1061", "rating": "BUY", "consensus_target": 940.00},
    "CRM/USD": {"sector": "SEMI_AI", "exchange": "NYSE", "market_cap": "$318B", "pe_ratio": 46.5, "dividend_yield_pct": 0.48, "beta": 1.29, "isin": "US79466L3024", "rating": "BUY", "consensus_target": 365.00},
    "ORCL/USD": {"sector": "SEMI_AI", "exchange": "NYSE", "market_cap": "$521B", "pe_ratio": 43.1, "dividend_yield_pct": 0.85, "beta": 1.02, "isin": "US68389X1054", "rating": "STRONG BUY", "consensus_target": 212.00},
    "PLTR/USD": {"sector": "SEMI_AI", "exchange": "NYSE", "market_cap": "$146B", "pe_ratio": 98.5, "dividend_yield_pct": 0.00, "beta": 2.45, "isin": "US69608A1088", "rating": "OVERWEIGHT", "consensus_target": 74.00},
    "JPM/USD": {"sector": "WALL_STREET", "exchange": "NYSE", "market_cap": "$695B", "pe_ratio": 13.6, "dividend_yield_pct": 2.04, "beta": 1.08, "isin": "US46625H1005", "rating": "STRONG BUY", "consensus_target": 270.00},
    "GS/USD": {"sector": "WALL_STREET", "exchange": "NYSE", "market_cap": "$188B", "pe_ratio": 16.4, "dividend_yield_pct": 2.02, "beta": 1.34, "isin": "US38141G1040", "rating": "STRONG BUY", "consensus_target": 635.00},
    "BRK-B/USD": {"sector": "WALL_STREET", "exchange": "NYSE", "market_cap": "$1.02T", "pe_ratio": 21.8, "dividend_yield_pct": 0.00, "beta": 0.86, "isin": "US0846707026", "rating": "CORE HOLD", "consensus_target": 510.00},
    "V/USD": {"sector": "WALL_STREET", "exchange": "NYSE", "market_cap": "$612B", "pe_ratio": 31.4, "dividend_yield_pct": 0.76, "beta": 0.94, "isin": "US92826C8394", "rating": "STRONG BUY", "consensus_target": 340.00},
    "LLY/USD": {"sector": "HEALTH_ENERGY", "exchange": "NYSE", "market_cap": "$754B", "pe_ratio": 64.2, "dividend_yield_pct": 0.65, "beta": 0.48, "isin": "US5324571083", "rating": "STRONG BUY", "consensus_target": 920.00},
    "UNH/USD": {"sector": "HEALTH_ENERGY", "exchange": "NYSE", "market_cap": "$551B", "pe_ratio": 24.1, "dividend_yield_pct": 1.40, "beta": 0.56, "isin": "US91324P1021", "rating": "BUY", "consensus_target": 645.00},
    "XOM/USD": {"sector": "HEALTH_ENERGY", "exchange": "NYSE", "market_cap": "$528B", "pe_ratio": 14.2, "dividend_yield_pct": 3.30, "beta": 0.88, "isin": "US30231G1022", "rating": "BUY", "consensus_target": 135.00},
    "SPY/USD": {"sector": "SOVEREIGN_ETF", "exchange": "NYSE Arca", "market_cap": "$618B AUM", "pe_ratio": 27.5, "dividend_yield_pct": 1.24, "beta": 1.00, "isin": "US78462F1030", "rating": "CORE BENCHMARK", "consensus_target": 640.00},
    "QQQ/USD": {"sector": "SOVEREIGN_ETF", "exchange": "NASDAQ", "market_cap": "$312B AUM", "pe_ratio": 33.8, "dividend_yield_pct": 0.58, "beta": 1.18, "isin": "US46090E1038", "rating": "GROWTH BENCHMARK", "consensus_target": 560.00},
    "DIA/USD": {"sector": "SOVEREIGN_ETF", "exchange": "NYSE Arca", "market_cap": "$38B AUM", "pe_ratio": 23.4, "dividend_yield_pct": 1.52, "beta": 0.92, "isin": "US78467X1090", "rating": "BLUE-CHIP ETF", "consensus_target": 475.00},
    "TLT/USD": {"sector": "SOVEREIGN_ETF", "exchange": "NASDAQ", "market_cap": "$54B AUM", "pe_ratio": 0.0, "dividend_yield_pct": 4.35, "beta": 0.42, "isin": "US4642874329", "rating": "SOVEREIGN YIELD", "consensus_target": 104.00},
    "GLD/USD": {"sector": "SOVEREIGN_ETF", "exchange": "NYSE Arca", "market_cap": "$78B AUM", "pe_ratio": 0.0, "dividend_yield_pct": 0.00, "beta": 0.15, "isin": "US78463V1070", "rating": "BULLION HEDGE", "consensus_target": 285.00},
}


class PlaceOrderRequest(BaseModel):
    symbol: str = Field(..., min_length=3, max_length=24)
    side: str = Field(..., min_length=3, max_length=8)
    lots: float = Field(..., ge=0.01, le=500.0)
    order_type: str = Field(default="MARKET", max_length=16)
    limit_price: Optional[float] = Field(default=None, gt=0)
    stop_loss: Optional[float] = Field(default=None, gt=0)
    take_profit: Optional[float] = Field(default=None, gt=0)


class ModifyOrderRequest(BaseModel):
    stop_loss: Optional[float] = Field(default=None, gt=0)
    take_profit: Optional[float] = Field(default=None, gt=0)


class PartialCloseRequest(BaseModel):
    lots: Optional[float] = Field(default=None, gt=0, le=500.0)


def _validate_sl_tp(
    side: str,
    ref_price: float,
    stop_loss: Optional[float],
    take_profit: Optional[float],
) -> None:
    """Enforces directional bracket order sanity for Stop-Loss and Take-Profit."""
    if side == "BUY":
        if stop_loss is not None and stop_loss >= ref_price:
            raise HTTPException(status_code=400, detail="BUY Stop-Loss must be strictly below entry/market price.")
        if take_profit is not None and take_profit <= ref_price:
            raise HTTPException(status_code=400, detail="BUY Take-Profit must be strictly above entry/market price.")
    else:
        if stop_loss is not None and stop_loss <= ref_price:
            raise HTTPException(status_code=400, detail="SELL Stop-Loss must be strictly above entry/market price.")
        if take_profit is not None and take_profit >= ref_price:
            raise HTTPException(status_code=400, detail="SELL Take-Profit must be strictly below entry/market price.")


@router.get("/api/v1/markets/snapshot")
async def get_markets_snapshot():
    """Ticks live liquidity quotes and returns all tradeable institutional instruments."""
    market_engine.tick_markets(force=False)
    rows = db.execute_query(
        "SELECT * FROM market_instruments ORDER BY category, symbol",
    )
    return {"instruments": rows, "updated_at": _now_iso()}


@router.get("/api/v1/markets/candles")
async def get_market_candles(
    symbol: str = Query(default="EUR/USD", min_length=3, max_length=24),
    timeframe: str = Query(default="15m", max_length=8),
    count: int = Query(default=64, ge=10, le=200),
):
    """Returns persisted time-series OHLCV candles plus RSI/SMA/EMA technical signals."""
    sym = symbol.strip().upper()
    tf = timeframe.strip().lower()
    if tf not in {"1m", "5m", "15m", "1h", "4h", "1d"}:
        tf = "15m"
    data = market_engine.get_candles_and_signals(sym, timeframe=tf, count=count)
    return data


@router.get("/api/v1/markets/depth/{symbol:path}")
async def get_market_orderbook_depth(symbol: str, levels: int = Query(default=8, ge=4, le=15)):
    """Returns Level-2 ECN Order Book Liquidity Depth Ladder anchored to live Bid/Ask quotes."""
    sym = symbol.strip().upper()
    market_engine.tick_markets(force=False)
    inst = db.execute_query("SELECT * FROM market_instruments WHERE symbol = ?", (sym,), fetch="one")
    if not inst:
        raise HTTPException(status_code=404, detail=f"Instrument '{sym}' not found.")

    bid0 = float(inst["bid"] or 0.0)
    ask0 = float(inst["ask"] or 0.0)
    pip = float(inst["pip_size"] or 0.0001)
    cs = get_contract_size(sym)

    bids = []
    asks = []
    cum_bid = 0.0
    cum_ask = 0.0
    depth_weights = [1.4, 2.3, 3.8, 5.2, 7.6, 10.4, 14.0, 18.5, 22.0, 26.5, 31.0, 36.0, 42.0, 48.0, 55.0]

    for idx in range(levels):
        step = idx * pip * (1.0 if idx < 4 else 1.5)
        b_px = round(bid0 - step, 5 if pip < 0.001 else (3 if pip < 0.05 else 2)) if bid0 > 0 else 0.0
        a_px = round(ask0 + step, 5 if pip < 0.001 else (3 if pip < 0.05 else 2)) if ask0 > 0 else 0.0
        w = depth_weights[idx % len(depth_weights)]
        # Deterministic liquidity curve by level & symbol
        asym_bias = 1.08 if float(inst.get("daily_change_pct") or 0.0) >= 0 else 0.92
        b_lots = round(w * asym_bias, 2)
        a_lots = round(w * (2.0 - asym_bias), 2)
        cum_bid = round(cum_bid + b_lots, 2)
        cum_ask = round(cum_ask + a_lots, 2)
        bids.append({"level": idx + 1, "price": b_px, "lots": b_lots, "notional_usd": round(b_lots * cs * (b_px if sym.endswith("/USD") or cs < 1000 else 1.0), 0), "cumulative_lots": cum_bid})
        asks.append({"level": idx + 1, "price": a_px, "lots": a_lots, "notional_usd": round(a_lots * cs * (a_px if sym.endswith("/USD") or cs < 1000 else 1.0), 0), "cumulative_lots": cum_ask})

    max_cum = max(cum_bid, cum_ask, 0.01)
    for b in bids:
        b["depth_pct"] = round((b["cumulative_lots"] / max_cum) * 100.0, 1)
    for a in asks:
        a["depth_pct"] = round((a["cumulative_lots"] / max_cum) * 100.0, 1)

    imbalance = round(((cum_bid - cum_ask) / max(0.01, cum_bid + cum_ask)) * 100.0, 1)
    return {
        "symbol": sym,
        "bid": bid0,
        "ask": ask0,
        "mid": round((bid0 + ask0) / 2.0, 5) if bid0 > 0 else 0.0,
        "spread_pips": float(inst.get("spread_pips") or 0.0),
        "total_bid_lots": cum_bid,
        "total_ask_lots": cum_ask,
        "imbalance_pct": imbalance,
        "bids": bids,
        "asks": asks,
    }


@router.get("/api/v1/markets/instrument/{symbol:path}")
async def get_instrument_detail(symbol: str):
    """Returns complete institutional contract specifications, margin tiers, swaps, and signals for a symbol."""
    sym = symbol.strip().upper()
    market_engine.tick_markets(force=False)
    inst = db.execute_query("SELECT * FROM market_instruments WHERE symbol = ?", (sym,), fetch="one")
    if not inst:
        raise HTTPException(status_code=404, detail=f"Instrument '{sym}' not found.")
    cs = get_contract_size(sym)
    m_rate = float(inst["margin_rate"] or 0.02)
    chart = market_engine.get_candles_and_signals(sym, timeframe="15m", count=48)
    return {
        "instrument": inst,
        "specs": {
            "contract_size": cs,
            "min_lot": 0.01,
            "max_lot": 500.0,
            "lot_step": 0.01,
            "max_leverage": round(1.0 / m_rate) if m_rate > 0 else 50,
            "stop_out_level_pct": 50.0,
            "trading_hours": "24/7 Continuous" if any(c in sym for c in ("BTC", "ETH", "SOL")) else "Sunday 17:00 - Friday 17:00 EST",
        },
        "chart": chart,
    }


@router.post("/api/v1/orders/place", status_code=status.HTTP_201_CREATED)
async def place_order(
    req: PlaceOrderRequest,
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Places a MARKET, LIMIT, or STOP institutional order with compliance and margin checks."""
    symbol = req.symbol.strip().upper()
    side = req.side.strip().upper()
    otype = req.order_type.strip().upper()

    if side not in {"BUY", "SELL"}:
        raise HTTPException(status_code=400, detail="Side must be BUY or SELL.")
    if otype not in {"MARKET", "LIMIT", "STOP"}:
        raise HTTPException(status_code=400, detail="order_type must be MARKET, LIMIT, or STOP.")

    mode = "LIVE"
    enforce_live_compliance_gate(user, "live order execution")

    with _EXECUTION_LOCK:
        inst = db.execute_query(
            "SELECT * FROM market_instruments WHERE symbol = ?",
            (symbol,),
            fetch="one",
        )
        if not inst:
            raise HTTPException(status_code=404, detail=f"Instrument '{symbol}' not found.")

        market_price = float(inst["ask"] if side == "BUY" else inst["bid"])
        if market_price <= 0:
            raise HTTPException(status_code=503, detail=f"Live market quote unavailable for '{symbol}'. Wait for feed synchronization.")
        if otype == "MARKET":
            entry_price = market_price
            order_status = "OPEN"
        else:
            if not req.limit_price or req.limit_price <= 0:
                raise HTTPException(status_code=400, detail=f"{otype} orders require a positive limit_price.")
            entry_price = float(req.limit_price)
            order_status = "PENDING"

        _validate_sl_tp(side, entry_price, req.stop_loss, req.take_profit)

        lots = round(float(req.lots), 2)
        units = get_contract_size(symbol) * lots
        max_lev = max(1, int(user.get("max_leverage") or 50))
        eff_margin_rate = max(float(inst["margin_rate"]), 1.0 / float(max_lev))
        req_margin = dec_usd(
            calculate_required_margin(symbol, lots, entry_price, eff_margin_rate)
        )

        # Compute live equity & free margin
        fresh_user = db.execute_query("SELECT * FROM users WHERE id = ?", (user["id"],), fetch="one")
        base_balance = float(fresh_user["cash_balance"] or 0.0)
        open_positions = db.execute_query(
            "SELECT * FROM orders_positions WHERE user_id = ? AND account_mode = 'LIVE' AND status = 'OPEN'",
            (user["id"],),
        )
        quotes = {
            r["symbol"]: r
            for r in db.execute_query("SELECT symbol, bid, ask FROM market_instruments")
        }
        used_margin = sum(float(p["margin_used"] or 0.0) for p in open_positions)
        unrealized = 0.0
        for p in open_positions:
            q = quotes.get(p["symbol"])
            mark = float(q["bid"] if p["side"] == "BUY" else q["ask"]) if q else float(p["current_price"])
            unrealized += calculate_position_pnl(
                p["symbol"], p["side"], float(p["lots"]), float(p["entry_price"]), mark
            )

        free_margin = dec_usd((base_balance + unrealized) - used_margin)
        if req_margin > free_margin:
            raise HTTPException(
                status_code=400,
                detail=f"Insufficient free margin in {mode} wallet. Required: ${req_margin:,.2f}, Free Margin: ${free_margin:,.2f}.",
            )

        oid = f"ord-{uuid.uuid4().hex[:12]}"
        now = _now_iso()
        with db.transaction():
            db.execute_query(
                """
                INSERT INTO orders_positions
                (id, user_id, account_mode, symbol, side, order_type, status, lots, units,
                 entry_price, current_price, stop_loss, take_profit, margin_used,
                 commission_usd, rebate_usd, realized_pnl, opened_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.0, 0.0, 0.0, ?)
                """,
                (
                    oid,
                    user["id"],
                    mode,
                    symbol,
                    side,
                    otype,
                    order_status,
                    lots,
                    units,
                    entry_price,
                    market_price,
                    req.stop_loss,
                    req.take_profit,
                    req_margin,
                    now,
                ),
                fetch="none",
            )
            db.execute_query(
                """
                INSERT INTO notifications_inbox (id, user_id, category, title, message, is_read, created_at)
                VALUES (?, ?, 'EXECUTION', ?, ?, 0, ?)
                """,
                (
                    str(uuid.uuid4()),
                    user["id"],
                    f"{otype} {side} {symbol} ({mode})",
                    f"{lots:.2f} lots at {format_price(symbol, entry_price)} (Margin ${req_margin:,.2f}).",
                    now,
                ),
                fetch="none",
            )

        db.log_audit(
            "ORDER_PLACED",
            f"{mode} {otype} {side} {lots:.2f} {symbol} @ {format_price(symbol, entry_price)}",
            user_id=user["id"],
        )
        created = db.execute_query("SELECT * FROM orders_positions WHERE id = ?", (oid,), fetch="one")
        return {"order": created, "free_margin": dec_usd(free_margin - req_margin)}


@router.post("/api/v1/orders/close-all")
async def flatten_all_open_orders(user: Dict[str, Any] = Depends(get_current_user)):
    """Closes all OPEN LIVE positions for the user atomically."""
    res = close_all_user_orders_atomic(user["id"], "LIVE")
    return res


@router.post("/api/v1/orders/{order_id}/close")
async def close_open_order(
    order_id: str,
    req: Optional[PartialCloseRequest] = Body(default=None),
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Closes an OPEN position (full or partial lots) atomically."""
    order = db.execute_query(
        "SELECT * FROM orders_positions WHERE id = ?",
        (order_id,),
        fetch="one",
    )
    if not order:
        raise HTTPException(status_code=404, detail="Order not found.")
    if order["user_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Unauthorized to close another account's position.")
    if order["status"] != "OPEN":
        raise HTTPException(status_code=400, detail=f"Cannot close order in '{order['status']}' state.")

    lots_to_close = req.lots if req and req.lots is not None else None
    settled = settle_and_close_order_atomic(
        order_id,
        close_reason="PARTIAL_CLOSE" if lots_to_close and lots_to_close < float(order["lots"] or 0.0) else "MANUAL_CLOSE",
        lots_to_close=lots_to_close,
    )
    if not settled:
        raise HTTPException(status_code=409, detail="Order was already settled concurrently.")
    return {"settled": settled}


@router.patch("/api/v1/orders/{order_id}")
async def modify_order_brackets(
    order_id: str,
    req: ModifyOrderRequest,
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Modifies Stop-Loss / Take-Profit levels on an OPEN or PENDING order."""
    order = db.execute_query(
        "SELECT * FROM orders_positions WHERE id = ?",
        (order_id,),
        fetch="one",
    )
    if not order:
        raise HTTPException(status_code=404, detail="Order not found.")
    if order["user_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Unauthorized.")
    if order["status"] not in {"OPEN", "PENDING"}:
        raise HTTPException(status_code=400, detail="Only OPEN or PENDING orders can be modified.")

    inst = db.execute_query(
        "SELECT bid, ask FROM market_instruments WHERE symbol = ?",
        (order["symbol"],),
        fetch="one",
    )
    side = str(order["side"]).upper()
    if order["status"] == "PENDING":
        ref_price = float(order["entry_price"])
    elif inst:
        ref_price = float(inst["bid"] if side == "BUY" else inst["ask"])
    else:
        ref_price = float(order["current_price"])

    _validate_sl_tp(side, ref_price, req.stop_loss, req.take_profit)

    db.execute_query(
        "UPDATE orders_positions SET stop_loss = ?, take_profit = ? WHERE id = ?",
        (req.stop_loss, req.take_profit, order_id),
        fetch="none",
    )
    updated = db.execute_query("SELECT * FROM orders_positions WHERE id = ?", (order_id,), fetch="one")
    return {"order": updated}


@router.delete("/api/v1/orders/{order_id}")
async def cancel_pending_order(
    order_id: str,
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Cancels a working PENDING limit/stop order."""
    order = db.execute_query(
        "SELECT * FROM orders_positions WHERE id = ?",
        (order_id,),
        fetch="one",
    )
    if not order:
        raise HTTPException(status_code=404, detail="Order not found.")
    if order["user_id"] != user["id"]:
        raise HTTPException(status_code=403, detail="Unauthorized.")
    if order["status"] != "PENDING":
        raise HTTPException(status_code=400, detail="Only PENDING orders can be cancelled. Use /close for OPEN positions.")

    db.execute_query(
        "UPDATE orders_positions SET status = 'CANCELLED', closed_at = ? WHERE id = ? AND status = 'PENDING'",
        (_now_iso(), order_id),
        fetch="none",
    )
    return {"cancelled": order_id}


@router.get("/api/v1/securities/screener")
async def get_securities_screener():
    """Returns all 27 Exchange-Listed Direct Equities, Semiconductors, Financials & Sovereign ETFs with live fundamentals & model baskets."""
    market_engine.tick_markets(force=False)
    rows = db.execute_query("SELECT * FROM market_instruments ORDER BY symbol")
    securities = []
    for r in rows:
        sym = r["symbol"]
        if sym in EQUITY_SYMBOLS or sym in SECURITIES_FUNDAMENTALS:
            fund = SECURITIES_FUNDAMENTALS.get(
                sym,
                {
                    "sector": "MEGA_TECH",
                    "exchange": "NASDAQ",
                    "market_cap": "$250B",
                    "pe_ratio": 28.0,
                    "dividend_yield_pct": 0.50,
                    "beta": 1.10,
                    "isin": "US0000000000",
                    "rating": "BUY",
                    "consensus_target": round(float(r.get("ask") or 100.0) * 1.12, 2),
                },
            )
            securities.append({**r, **fund})

    model_baskets = [
        {
            "code": "MAG7_CORE",
            "title": "Magnificent 7 Mega-Cap Tech Basket",
            "subtitle": "Equal-share institutional technology & consumer platform core",
            "risk_profile": "Growth • Beta 1.28",
            "est_dividend_yield_pct": 0.34,
            "legs": [
                {"symbol": "AAPL/USD", "shares": 1, "lots": 0.01},
                {"symbol": "NVDA/USD", "shares": 1, "lots": 0.01},
                {"symbol": "MSFT/USD", "shares": 1, "lots": 0.01},
                {"symbol": "AMZN/USD", "shares": 1, "lots": 0.01},
                {"symbol": "GOOGL/USD", "shares": 1, "lots": 0.01},
                {"symbol": "META/USD", "shares": 1, "lots": 0.01},
                {"symbol": "TSLA/USD", "shares": 1, "lots": 0.01},
            ],
        },
        {
            "code": "AI_SILICON",
            "title": "AI Semiconductor & Foundry Supercycle Basket",
            "subtitle": "Hyperscale GPU, custom ASIC, EUV lithography & wafer foundry leaders",
            "risk_profile": "High Conviction • Beta 1.54",
            "est_dividend_yield_pct": 0.74,
            "legs": [
                {"symbol": "NVDA/USD", "shares": 2, "lots": 0.02},
                {"symbol": "AVGO/USD", "shares": 1, "lots": 0.01},
                {"symbol": "AMD/USD", "shares": 1, "lots": 0.01},
                {"symbol": "TSM/USD", "shares": 1, "lots": 0.01},
                {"symbol": "ASML/USD", "shares": 1, "lots": 0.01},
                {"symbol": "PLTR/USD", "shares": 2, "lots": 0.02},
            ],
        },
        {
            "code": "WALL_STREET_DIV",
            "title": "Wall Street Fortress & Dividend Compounder Basket",
            "subtitle": "Money-center banks, global payment rails, healthcare & energy supermajors",
            "risk_profile": "Value & Yield • Beta 0.94",
            "est_dividend_yield_pct": 1.88,
            "legs": [
                {"symbol": "JPM/USD", "shares": 1, "lots": 0.01},
                {"symbol": "GS/USD", "shares": 1, "lots": 0.01},
                {"symbol": "BRK-B/USD", "shares": 1, "lots": 0.01},
                {"symbol": "V/USD", "shares": 1, "lots": 0.01},
                {"symbol": "LLY/USD", "shares": 1, "lots": 0.01},
                {"symbol": "XOM/USD", "shares": 2, "lots": 0.02},
            ],
        },
        {
            "code": "SOVEREIGN_MACRO",
            "title": "Sovereign Treasury, Gold Bullion & S&P All-Weather Basket",
            "subtitle": "Balanced institutional macro allocation across US Equities, 20+ Yr Treasuries & Physical Gold",
            "risk_profile": "All-Weather • Beta 0.62",
            "est_dividend_yield_pct": 2.15,
            "legs": [
                {"symbol": "SPY/USD", "shares": 1, "lots": 0.01},
                {"symbol": "QQQ/USD", "shares": 1, "lots": 0.01},
                {"symbol": "DIA/USD", "shares": 1, "lots": 0.01},
                {"symbol": "TLT/USD", "shares": 3, "lots": 0.03},
                {"symbol": "GLD/USD", "shares": 1, "lots": 0.01},
            ],
        },
    ]
    return {
        "total_securities": len(securities),
        "securities": securities,
        "model_baskets": model_baskets,
        "updated_at": _now_iso(),
    }


@router.post("/api/v1/orders/basket", status_code=status.HTTP_201_CREATED)
async def execute_institutional_basket(
    req: BasketExecuteRequest,
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Executes a multi-leg Direct Equities / ETF basket atomically with unified margin verification."""
    enforce_live_compliance_gate(user, "institutional basket execution")
    mode = "LIVE"

    with _EXECUTION_LOCK:
        quotes = {
            r["symbol"]: r
            for r in db.execute_query("SELECT * FROM market_instruments")
        }
        max_lev = max(1, int(user.get("max_leverage") or 50))
        staged_legs = []
        total_req_margin = 0.0

        for leg in req.legs:
            sym = leg.symbol.strip().upper()
            side = leg.side.strip().upper()
            if side not in {"BUY", "SELL"}:
                raise HTTPException(status_code=400, detail=f"Invalid leg side '{side}'.")
            inst = quotes.get(sym)
            if not inst:
                raise HTTPException(status_code=404, detail=f"Instrument '{sym}' not found in basket.")
            px = float(inst["ask"] if side == "BUY" else inst["bid"])
            if px <= 0:
                raise HTTPException(status_code=503, detail=f"Quote unavailable for '{sym}'.")
            lots = round(float(leg.lots), 2)
            units = get_contract_size(sym) * lots
            eff_margin_rate = max(float(inst["margin_rate"]), 1.0 / float(max_lev))
            m_req = dec_usd(calculate_required_margin(sym, lots, px, eff_margin_rate))
            total_req_margin = dec_usd(total_req_margin + m_req)
            staged_legs.append(
                {
                    "symbol": sym,
                    "side": side,
                    "lots": lots,
                    "units": units,
                    "entry_price": px,
                    "margin_used": m_req,
                }
            )

        fresh_user = db.execute_query("SELECT * FROM users WHERE id = ?", (user["id"],), fetch="one")
        base_balance = float(fresh_user["cash_balance"] or 0.0)
        open_positions = db.execute_query(
            "SELECT * FROM orders_positions WHERE user_id = ? AND account_mode = 'LIVE' AND status = 'OPEN'",
            (user["id"],),
        )
        used_margin = sum(float(p["margin_used"] or 0.0) for p in open_positions)
        unrealized = 0.0
        for p in open_positions:
            q = quotes.get(p["symbol"])
            mark = float(q["bid"] if p["side"] == "BUY" else q["ask"]) if q else float(p["current_price"])
            unrealized += calculate_position_pnl(
                p["symbol"], p["side"], float(p["lots"]), float(p["entry_price"]), mark
            )
        free_margin = dec_usd((base_balance + unrealized) - used_margin)
        if total_req_margin > free_margin:
            raise HTTPException(
                status_code=400,
                detail=f"Insufficient free margin for '{req.basket_name}'. Basket requires ${total_req_margin:,.2f}, Free Margin: ${free_margin:,.2f}.",
            )

        created_orders = []
        now = _now_iso()
        with db.transaction():
            for sl in staged_legs:
                oid = f"ord-{uuid.uuid4().hex[:12]}"
                db.execute_query(
                    """
                    INSERT INTO orders_positions
                    (id, user_id, account_mode, symbol, side, order_type, status, lots, units,
                     entry_price, current_price, stop_loss, take_profit, margin_used,
                     commission_usd, rebate_usd, realized_pnl, opened_at)
                    VALUES (?, ?, 'LIVE', ?, ?, 'MARKET', 'OPEN', ?, ?, ?, ?, NULL, NULL, ?, 0.0, 0.0, 0.0, ?)
                    """,
                    (
                        oid,
                        user["id"],
                        sl["symbol"],
                        sl["side"],
                        sl["lots"],
                        sl["units"],
                        sl["entry_price"],
                        sl["entry_price"],
                        sl["margin_used"],
                        now,
                    ),
                    fetch="none",
                )
                created_orders.append({**sl, "id": oid})

            db.execute_query(
                """
                INSERT INTO notifications_inbox (id, user_id, category, title, message, is_read, created_at)
                VALUES (?, ?, 'EXECUTION', ?, ?, 0, ?)
                """,
                (
                    str(uuid.uuid4()),
                    user["id"],
                    f"Basket Executed: {req.basket_name}",
                    f"Filled {len(created_orders)} securities legs (Total Margin: ${total_req_margin:,.2f}).",
                    now,
                ),
                fetch="none",
            )

        db.log_audit(
            "BASKET_ORDER_EXECUTED",
            f"Executed '{req.basket_name}' ({len(created_orders)} legs, margin ${total_req_margin:,.2f})",
            user_id=user["id"],
        )
        return {
            "basket_name": req.basket_name,
            "legs_filled": len(created_orders),
            "total_margin_used": total_req_margin,
            "free_margin": dec_usd(free_margin - total_req_margin),
            "orders": created_orders,
        }


@router.post("/api/v1/securities/claim-dividend")
async def claim_securities_dividend_yield(user: Dict[str, Any] = Depends(get_current_user)):
    """Calculates and credits accrued dividend & sovereign coupon distributions on open LONG securities holdings into the Double-Entry General Ledger."""
    enforce_live_compliance_gate(user, "securities dividend & coupon distribution")
    with _EXECUTION_LOCK:
        open_positions = db.execute_query(
            "SELECT * FROM orders_positions WHERE user_id = ? AND account_mode = 'LIVE' AND status = 'OPEN' AND side = 'BUY'",
            (user["id"],),
        )
        quotes = {
            r["symbol"]: r
            for r in db.execute_query("SELECT symbol, bid, ask FROM market_instruments")
        }
        eligible_legs = []
        total_dividend_usd = 0.0

        for p in open_positions:
            sym = p["symbol"]
            if sym not in EQUITY_SYMBOLS and sym not in SECURITIES_FUNDAMENTALS:
                continue
            fund = SECURITIES_FUNDAMENTALS.get(sym) or {}
            annual_yield_pct = max(0.35, float(fund.get("dividend_yield_pct") or 0.65))
            q = quotes.get(sym)
            px = float(q["bid"]) if q and float(q.get("bid") or 0) > 0 else float(p["current_price"] or p["entry_price"])
            notional = calculate_notional_usd(sym, float(p["lots"]), px)
            # Quarterly distribution pro-rata accrual (min $0.50 per eligible equity lot)
            payout = dec_usd(max(0.50, notional * (annual_yield_pct / 100.0) * 0.25))
            total_dividend_usd = dec_usd(total_dividend_usd + payout)
            eligible_legs.append({"symbol": sym, "lots": float(p["lots"]), "notional_usd": notional, "dividend_usd": payout})

        if not eligible_legs or total_dividend_usd <= 0:
            raise HTTPException(
                status_code=400,
                detail="No eligible LONG Direct Equity or Sovereign ETF holdings found in your active portfolio to distribute dividends.",
            )

        now = _now_iso()
        ref_code = f"DIV-{uuid.uuid4().hex[:8].upper()}"
        with db.transaction():
            fresh = db.execute_query("SELECT cash_balance, earnings_balance FROM users WHERE id = ?", (user["id"],), fetch="one")
            new_cash = dec_usd(float(fresh["cash_balance"] or 0.0) + total_dividend_usd)
            new_earn = dec_usd(float(fresh["earnings_balance"] or 0.0) + total_dividend_usd)
            db.execute_query(
                "UPDATE users SET cash_balance = ?, earnings_balance = ?, updated_at = ? WHERE id = ?",
                (new_cash, new_earn, now, user["id"]),
                fetch="none",
            )
            db.execute_query(
                """
                INSERT INTO wallet_transactions
                (id, user_id, tx_type, method, amount_usd, balance_after, status, reference_code, notes, created_at)
                VALUES (?, ?, 'DIVIDEND_YIELD', 'SECURITIES_CUSTODY_DIVIDEND', ?, ?, 'COMPLETED', ?, ?, ?)
                """,
                (
                    str(uuid.uuid4()),
                    user["id"],
                    total_dividend_usd,
                    new_cash,
                    ref_code,
                    f"Dividend & ETF coupon distribution across {len(eligible_legs)} holdings",
                    now,
                ),
                fetch="none",
            )
            record_journal_entry(
                reference_code=ref_code,
                entry_type="SECURITIES_DIVIDEND",
                description=f"Securities Dividend & ETF Coupon Distribution ({len(eligible_legs)} holdings)",
                lines=[
                    ("5020-DIVIDEND-COUPON-EXPENSE", total_dividend_usd, 0.0),
                    ("2010-CLIENT-CASH-LIAB", 0.0, total_dividend_usd),
                ],
                user_id=user["id"],
            )

        db.log_audit(
            "SECURITIES_DIVIDEND_CREDITED",
            f"Credited ${total_dividend_usd:,.2f} dividend yield across {len(eligible_legs)} securities ({ref_code})",
            user_id=user["id"],
        )
        return {
            "reference_code": ref_code,
            "dividend_credited_usd": total_dividend_usd,
            "new_cash_balance": new_cash,
            "distributions": eligible_legs,
        }

