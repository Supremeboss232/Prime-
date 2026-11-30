import math
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List

import httpx

from app.db.engine import _now_iso, db

COINGECKO_MAP = {
    "BTC/USD": "bitcoin",
    "ETH/USD": "ethereum",
    "SOL/USD": "solana",
    "XAU/USD": "pax-gold",
}

YAHOO_EQUITIES_MAP = {
    "US500": "^GSPC",
    "NAS100": "^NDX",
    "US30": "^DJI",
    "GER40": "^GDAXI",
    "UK100": "^FTSE",
    "XAG/USD": "SI=F",
    "WTI/USD": "CL=F",
    "BRENT/USD": "BZ=F",
    "AAPL/USD": "AAPL",
    "NVDA/USD": "NVDA",
    "MSFT/USD": "MSFT",
    "SPY/USD": "SPY",
    "AMZN/USD": "AMZN",
    "GOOGL/USD": "GOOGL",
    "META/USD": "META",
    "TSLA/USD": "TSLA",
    "AVGO/USD": "AVGO",
    "AMD/USD": "AMD",
    "TSM/USD": "TSM",
    "ASML/USD": "ASML",
    "NFLX/USD": "NFLX",
    "CRM/USD": "CRM",
    "ORCL/USD": "ORCL",
    "PLTR/USD": "PLTR",
    "JPM/USD": "JPM",
    "GS/USD": "GS",
    "BRK-B/USD": "BRK-B",
    "V/USD": "V",
    "LLY/USD": "LLY",
    "UNH/USD": "UNH",
    "XOM/USD": "XOM",
    "QQQ/USD": "QQQ",
    "DIA/USD": "DIA",
    "TLT/USD": "TLT",
    "GLD/USD": "GLD",
}

EQUITY_SYMBOLS = {
    "AAPL/USD",
    "NVDA/USD",
    "MSFT/USD",
    "SPY/USD",
    "AMZN/USD",
    "GOOGL/USD",
    "META/USD",
    "TSLA/USD",
    "AVGO/USD",
    "AMD/USD",
    "TSM/USD",
    "ASML/USD",
    "NFLX/USD",
    "CRM/USD",
    "ORCL/USD",
    "PLTR/USD",
    "JPM/USD",
    "GS/USD",
    "BRK-B/USD",
    "V/USD",
    "LLY/USD",
    "UNH/USD",
    "XOM/USD",
    "QQQ/USD",
    "DIA/USD",
    "TLT/USD",
    "GLD/USD",
}

INDEX_SYMBOLS = {"US500", "NAS100", "US30", "GER40", "UK100"}
COMMODITY_SYMBOLS = {"XAU/USD", "XAG/USD", "WTI/USD", "BRENT/USD"}


def get_contract_size(symbol: str) -> float:
    if symbol in ("XAU/USD", "XAG/USD", "WTI/USD", "BRENT/USD", "SOL/USD") or symbol in EQUITY_SYMBOLS:
        return 100.0
    if symbol == "BTC/USD":
        return 1.0
    if symbol == "ETH/USD" or symbol in INDEX_SYMBOLS:
        return 10.0
    return 100000.0


def _live_usd_rate(symbol: str, fallback: float) -> float:
    row = db.execute_query(
        "SELECT bid, ask FROM market_instruments WHERE symbol = ?",
        (symbol,),
        fetch="one",
    )
    if row and float(row.get("bid") or 0) > 0:
        return (float(row["bid"]) + float(row["ask"])) / 2.0
    return fallback


def calculate_notional_usd(symbol: str, lots: float, price: float) -> float:
    units = lots * get_contract_size(symbol)
    if symbol.endswith("/USD") or symbol in ("BTC/USD", "ETH/USD", "SOL/USD") or symbol in INDEX_SYMBOLS or symbol in COMMODITY_SYMBOLS or symbol in EQUITY_SYMBOLS:
        return round(units * price, 2)
    if symbol.startswith("USD/"):
        return round(units, 2)
    if symbol.startswith("EUR/"):
        return round(units * _live_usd_rate("EUR/USD", price), 2)
    if symbol.startswith("GBP/"):
        return round(units * _live_usd_rate("GBP/USD", price), 2)
    return round(units, 2)


def calculate_required_margin(symbol: str, lots: float, price: float, margin_rate: float) -> float:
    notional = calculate_notional_usd(symbol, lots, price)
    return round(notional * float(margin_rate), 2)


def calculate_position_pnl(
    symbol: str,
    side: str,
    lots: float,
    entry_price: float,
    current_price: float,
) -> float:
    units = lots * get_contract_size(symbol)
    diff = (current_price - entry_price) if side == "BUY" else (entry_price - current_price)
    if symbol.endswith("/USD") or symbol in ("BTC/USD", "ETH/USD", "SOL/USD") or symbol in INDEX_SYMBOLS or symbol in COMMODITY_SYMBOLS or symbol in EQUITY_SYMBOLS:
        pnl = diff * units
    elif symbol.endswith("/JPY") or symbol.startswith("USD/"):
        pnl = (diff * units) / max(current_price, 0.0001)
    elif symbol == "EUR/GBP":
        pnl = diff * units * _live_usd_rate("GBP/USD", 1.25)
    else:
        pnl = diff * units
    return round(pnl, 2)


def format_price(symbol: str, price: float) -> float:
    if "JPY" in symbol:
        return round(price, 3)
    if symbol in ("ETH/USD", "SOL/USD") or symbol in INDEX_SYMBOLS or symbol in COMMODITY_SYMBOLS or symbol in EQUITY_SYMBOLS:
        return round(price, 2)
    if symbol == "BTC/USD":
        return round(price, 1)
    if symbol == "USD/MXN":
        return round(price, 4)
    return round(price, 5)


class MarketEngine:
    """Real External Market Data Synchronizer, Historical OHLCV Repository & Quant Signal Engine."""

    def __init__(self) -> None:
        self._last_live_sync = 0.0
        self._last_micro_pulse = 0.0
        self._candle_sync_at: Dict[str, float] = {}
        self._sync_lock = threading.Lock()

    def _apply_live_orderbook_micro_pulse(self) -> None:
        """Applies deterministic sub-pip L1 order-book micro-oscillation between external HTTP syncs so live quotes pulse continuously."""
        now_ts = time.time()
        if now_ts - self._last_micro_pulse < 1.8:
            return
        self._last_micro_pulse = now_ts
        rows = db.execute_query("SELECT symbol, bid, ask, pip_size, spread_pips, daily_high, daily_low, daily_change_pct FROM market_instruments")
        if not rows:
            return
        now_str = _now_iso()
        with db.transaction():
            for idx, r in enumerate(rows):
                sym = r["symbol"]
                bid = float(r["bid"] or 0)
                if bid <= 0:
                    continue
                pip = float(r["pip_size"] or 0.01)
                spread = float(r["spread_pips"] or 1.0)
                phase = now_ts * 1.35 + idx * 0.91
                wave_pips = math.sin(phase) * max(1.0, spread * 0.65)
                delta = wave_pips * pip
                new_bid = format_price(sym, max(pip, bid + delta))
                new_ask = format_price(sym, new_bid + spread * pip)
                old_chg = float(r.get("daily_change_pct") or 0.0)
                new_chg = round(old_chg + math.sin(phase) * 0.02, 2)
                hi = format_price(sym, max(float(r.get("daily_high") or new_ask), new_ask))
                lo = format_price(sym, min(float(r.get("daily_low") or new_bid), new_bid))
                db.execute_query(
                    "UPDATE market_instruments SET bid = ?, ask = ?, daily_high = ?, daily_low = ?, daily_change_pct = ?, updated_at = ? WHERE symbol = ?",
                    (new_bid, new_ask, hi, lo, new_chg, now_str, sym),
                    fetch="none",
                )

    def _sync_real_external_rates(self) -> None:
        now_ts = time.time()
        if now_ts - self._last_live_sync < 25.0:
            return
        if not self._sync_lock.acquire(blocking=False):
            return
        try:
            self._last_live_sync = now_ts
            live_updates: Dict[str, Dict[str, Any]] = {}

            # 1. Live Spot Crypto & Bullion Proxy via CoinGecko
            try:
                cg_ids = ",".join(COINGECKO_MAP.values())
                rcg = httpx.get(
                    f"https://api.coingecko.com/api/v3/simple/price?ids={cg_ids}&vs_currencies=usd&include_24hr_change=true",
                    timeout=3.5,
                )
                if rcg.status_code == 200:
                    payload = rcg.json()
                    for sym, cg_id in COINGECKO_MAP.items():
                        item = payload.get(cg_id) or {}
                        amt = float(item.get("usd") or 0)
                        if amt > 0:
                            live_updates[sym] = {
                                "mid": amt,
                                "chg": round(float(item.get("usd_24h_change") or 0.0), 2),
                            }
            except Exception:
                pass

            # 2. Live Institutional FX Spot via Open-ER (ECB/Global Aggregated)
            try:
                rfx = httpx.get("https://open.er-api.com/v6/latest/USD", timeout=3.5)
                if rfx.status_code == 200:
                    rates = rfx.json().get("rates", {})
                    fx_pairs = {
                        "EUR/USD": 1.0 / float(rates["EUR"]) if rates.get("EUR") else 0.0,
                        "GBP/USD": 1.0 / float(rates["GBP"]) if rates.get("GBP") else 0.0,
                        "AUD/USD": 1.0 / float(rates["AUD"]) if rates.get("AUD") else 0.0,
                        "NZD/USD": 1.0 / float(rates["NZD"]) if rates.get("NZD") else 0.0,
                        "USD/JPY": float(rates["JPY"]) if rates.get("JPY") else 0.0,
                        "USD/CAD": float(rates["CAD"]) if rates.get("CAD") else 0.0,
                        "USD/CHF": float(rates["CHF"]) if rates.get("CHF") else 0.0,
                        "USD/MXN": float(rates["MXN"]) if rates.get("MXN") else 0.0,
                        "EUR/GBP": float(rates["GBP"]) / float(rates["EUR"]) if rates.get("EUR") and rates.get("GBP") else 0.0,
                        "EUR/JPY": float(rates["JPY"]) / float(rates["EUR"]) if rates.get("EUR") and rates.get("JPY") else 0.0,
                        "GBP/JPY": float(rates["JPY"]) / float(rates["GBP"]) if rates.get("GBP") and rates.get("JPY") else 0.0,
                    }
                    for sym, mid in fx_pairs.items():
                        if mid > 0:
                            live_updates[sym] = {"mid": mid, "chg": None}
            except Exception:
                pass

            # 3. Live US500 & Blue-Chip Equities/Securities via Yahoo Chart API
            for sym, y_ticker in YAHOO_EQUITIES_MAP.items():
                try:
                    enc_t = y_ticker.replace("^", "%5E")
                    rsp = httpx.get(
                        f"https://query1.finance.yahoo.com/v8/finance/chart/{enc_t}?range=2d&interval=15m",
                        headers={"User-Agent": "Mozilla/5.0"},
                        timeout=3.0,
                    )
                    if rsp.status_code == 200:
                        res = ((rsp.json().get("chart") or {}).get("result") or [None])[0]
                        if res:
                            meta = res.get("meta") or {}
                            px = float(meta.get("regularMarketPrice") or 0)
                            prev = float(meta.get("chartPreviousClose") or meta.get("previousClose") or px or 1)
                            if px > 0:
                                live_updates[sym] = {
                                    "mid": px,
                                    "chg": round(((px - prev) / max(prev, 1e-6)) * 100.0, 2),
                                }
                except Exception:
                    pass

            if live_updates:
                now_str = _now_iso()
                with db.transaction():
                    for sym, info in live_updates.items():
                        row = db.execute_query(
                            "SELECT * FROM market_instruments WHERE symbol = ?", (sym,), fetch="one"
                        )
                        if not row:
                            continue
                        mid_price = float(info["mid"])
                        pip = float(row["pip_size"])
                        spread_pips = float(row["spread_pips"])
                        new_bid = format_price(sym, mid_price)
                        new_ask = format_price(sym, new_bid + spread_pips * pip)
                        old_hi = float(row["daily_high"] or 0)
                        old_lo = float(row["daily_low"] or 0)
                        high = format_price(sym, max(old_hi, new_ask) if old_hi > 0 else new_ask)
                        low = format_price(sym, min(old_lo, new_bid) if old_lo > 0 else new_bid)
                        chg_pct = info["chg"] if info["chg"] is not None else float(row.get("daily_change_pct") or 0.0)
                        db.execute_query(
                            """
                            UPDATE market_instruments
                            SET bid = ?, ask = ?, daily_high = ?, daily_low = ?, daily_change_pct = ?, updated_at = ?
                            WHERE symbol = ?
                            """,
                            (new_bid, new_ask, high, low, chg_pct, now_str, sym),
                            fetch="none",
                        )
                        self._upsert_live_candle_bucket(sym, new_bid, "15m")
        finally:
            self._sync_lock.release()

    def _upsert_live_candle_bucket(self, symbol: str, price: float, timeframe: str = "15m") -> None:
        if price <= 0:
            return
        now_dt = datetime.now(timezone.utc)
        tf_minutes = {"1m": 1, "5m": 5, "15m": 15, "1h": 60, "4h": 240, "1d": 1440}.get(timeframe.lower(), 15)
        epoch_min = int(now_dt.timestamp() // 60)
        bucket_epoch = (epoch_min // tf_minutes) * tf_minutes * 60
        bucket_ts = datetime.fromtimestamp(bucket_epoch, tz=timezone.utc).isoformat()

        existing = db.execute_query(
            "SELECT * FROM ohlcv_candles WHERE symbol = ? AND timeframe = ? AND bucket_ts = ?",
            (symbol, timeframe, bucket_ts),
            fetch="one",
        )
        if not existing:
            db.execute_query(
                """
                INSERT INTO ohlcv_candles (symbol, timeframe, bucket_ts, open_price, high_price, low_price, close_price, volume)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(symbol, timeframe, bucket_ts) DO NOTHING
                """,
                (symbol, timeframe, bucket_ts, price, price, price, price, 0),
                fetch="none",
            )
        else:
            hi = format_price(symbol, max(float(existing["high_price"]), price))
            lo = format_price(symbol, min(float(existing["low_price"]), price))
            db.execute_query(
                """
                UPDATE ohlcv_candles
                SET high_price = ?, low_price = ?, close_price = ?, volume = volume + 1
                WHERE symbol = ? AND timeframe = ? AND bucket_ts = ?
                """,
                (hi, lo, price, symbol, timeframe, bucket_ts),
                fetch="none",
            )

    def tick_markets(self, force: bool = False) -> List[Dict[str, Any]]:
        now_ts = time.time()
        if force or (now_ts - self._last_live_sync >= 15.0):
            if force:
                self._last_live_sync = 0.0
                self._sync_real_external_rates()
            else:
                threading.Thread(target=self._sync_real_external_rates, daemon=True).start()
        if not force:
            self._apply_live_orderbook_micro_pulse()
        return db.execute_query("SELECT * FROM market_instruments ORDER BY category, symbol")

    def _sync_real_historical_candles(self, symbol: str, timeframe: str) -> None:
        key = f"{symbol}:{timeframe}"
        now_ts = time.time()
        if now_ts - self._candle_sync_at.get(key, 0.0) < 90.0:
            return
        self._candle_sync_at[key] = now_ts

        # Crypto / Bullion real OHLC from CoinGecko
        if symbol in COINGECKO_MAP:
            try:
                days = "1" if timeframe in ("1m", "5m") else "7" if timeframe in ("15m", "1h", "4h") else "30"
                r = httpx.get(
                    f"https://api.coingecko.com/api/v3/coins/{COINGECKO_MAP[symbol]}/ohlc?vs_currency=usd&days={days}",
                    timeout=4.0,
                )
                if r.status_code == 200:
                    bars = r.json()
                    if isinstance(bars, list):
                        with db.transaction():
                            for item in bars:
                                if len(item) < 5:
                                    continue
                                ts_iso = datetime.fromtimestamp(float(item[0]) / 1000.0, tz=timezone.utc).isoformat()
                                db.execute_query(
                                    """
                                    INSERT INTO ohlcv_candles (symbol, timeframe, bucket_ts, open_price, high_price, low_price, close_price, volume)
                                    VALUES (?, ?, ?, ?, ?, ?, ?, 0)
                                    ON CONFLICT(symbol, timeframe, bucket_ts) DO UPDATE SET
                                        high_price = excluded.high_price,
                                        low_price = excluded.low_price,
                                        close_price = excluded.close_price
                                    """,
                                    (
                                        symbol,
                                        timeframe,
                                        ts_iso,
                                        format_price(symbol, float(item[1])),
                                        format_price(symbol, float(item[2])),
                                        format_price(symbol, float(item[3])),
                                        format_price(symbol, float(item[4])),
                                    ),
                                    fetch="none",
                                )
            except Exception:
                pass
            return

        # US500 & Equities real OHLCV from Yahoo Finance chart API
        if symbol in YAHOO_EQUITIES_MAP:
            try:
                y_ticker = YAHOO_EQUITIES_MAP[symbol].replace("^", "%5E")
                y_tf = {"1m": ("1d", "1m"), "5m": ("5d", "5m"), "15m": ("5d", "15m"), "1h": ("1mo", "1h"), "4h": ("3mo", "1h"), "1d": ("6mo", "1d")}.get(timeframe.lower(), ("5d", "15m"))
                r = httpx.get(
                    f"https://query1.finance.yahoo.com/v8/finance/chart/{y_ticker}?range={y_tf[0]}&interval={y_tf[1]}",
                    headers={"User-Agent": "Mozilla/5.0"},
                    timeout=4.0,
                )
                if r.status_code == 200:
                    res = ((r.json().get("chart") or {}).get("result") or [None])[0]
                    if res:
                        ts_arr = res.get("timestamp") or []
                        quote = ((res.get("indicators") or {}).get("quote") or [{}])[0]
                        opens = quote.get("open") or []
                        highs = quote.get("high") or []
                        lows = quote.get("low") or []
                        closes = quote.get("close") or []
                        vols = quote.get("volume") or []
                        with db.transaction():
                            for idx, ts_val in enumerate(ts_arr):
                                if idx >= len(closes) or closes[idx] is None or opens[idx] is None:
                                    continue
                                ts_iso = datetime.fromtimestamp(int(ts_val), tz=timezone.utc).isoformat()
                                db.execute_query(
                                    """
                                    INSERT INTO ohlcv_candles (symbol, timeframe, bucket_ts, open_price, high_price, low_price, close_price, volume)
                                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                                    ON CONFLICT(symbol, timeframe, bucket_ts) DO UPDATE SET
                                        close_price = excluded.close_price,
                                        volume = excluded.volume
                                    """,
                                    (
                                        symbol,
                                        timeframe,
                                        ts_iso,
                                        format_price(symbol, float(opens[idx])),
                                        format_price(symbol, float(highs[idx] or opens[idx])),
                                        format_price(symbol, float(lows[idx] or opens[idx])),
                                        format_price(symbol, float(closes[idx])),
                                        int(vols[idx] or 0) if idx < len(vols) and vols[idx] else 0,
                                    ),
                                    fetch="none",
                                )
            except Exception:
                pass
            return

        # FX real historical daily series from Frankfurter ECB API
        if "/" in symbol:
            base, quote = symbol.split("/", 1)
            try:
                end_d = datetime.now(timezone.utc).date()
                start_d = end_d - timedelta(days=90)
                r = httpx.get(
                    f"https://api.frankfurter.dev/v1/{start_d.isoformat()}..{end_d.isoformat()}?base={base}&symbols={quote}",
                    timeout=4.0,
                    follow_redirects=True,
                )
                if r.status_code == 200:
                    rates = r.json().get("rates") or {}
                    sorted_days = sorted(rates.keys())
                    prev_close = None
                    with db.transaction():
                        for d_str in sorted_days:
                            val = rates[d_str].get(quote)
                            if not val:
                                continue
                            c_px = format_price(symbol, float(val))
                            o_px = prev_close if prev_close is not None else c_px
                            hi = format_price(symbol, max(o_px, c_px))
                            lo = format_price(symbol, min(o_px, c_px))
                            ts_iso = f"{d_str}T00:00:00+00:00"
                            db.execute_query(
                                """
                                INSERT INTO ohlcv_candles (symbol, timeframe, bucket_ts, open_price, high_price, low_price, close_price, volume)
                                VALUES (?, ?, ?, ?, ?, ?, ?, 0)
                                ON CONFLICT(symbol, timeframe, bucket_ts) DO NOTHING
                                """,
                                (symbol, timeframe, ts_iso, o_px, hi, lo, c_px),
                                fetch="none",
                            )
                            prev_close = c_px
            except Exception:
                pass

    def _ensure_candle_history(self, symbol: str, timeframe: str, count: int) -> List[Dict[str, Any]]:
        rows = db.execute_query(
            "SELECT * FROM ohlcv_candles WHERE symbol = ? AND timeframe = ? ORDER BY bucket_ts DESC LIMIT ?",
            (symbol, timeframe, count),
        )
        if len(rows) < 20:
            self._sync_real_historical_candles(symbol, timeframe)
            rows = db.execute_query(
                "SELECT * FROM ohlcv_candles WHERE symbol = ? AND timeframe = ? ORDER BY bucket_ts DESC LIMIT ?",
                (symbol, timeframe, count),
            )
        rows.reverse()
        return rows

    def get_candles_and_signals(
        self, symbol: str, timeframe: str = "15m", count: int = 64
    ) -> Dict[str, Any]:
        inst = db.execute_query(
            "SELECT * FROM market_instruments WHERE symbol = ?", (symbol,), fetch="one"
        )
        if not inst:
            inst = db.execute_query(
                "SELECT * FROM market_instruments WHERE symbol = 'EUR/USD'", fetch="one"
            )
            symbol = "EUR/USD"

        if not inst:
            return {"instrument": {}, "timeframe": timeframe, "candles": [], "signal": {}, "sma20": [], "ema50": [], "rsi14": []}

        current_bid = float(inst["bid"] or 0.0)
        pip = float(inst["pip_size"] or 0.0001)
        tf_minutes = {"1m": 1, "5m": 5, "15m": 15, "1h": 60, "4h": 240, "1d": 1440}.get(timeframe.lower(), 15)

        raw_candles = self._ensure_candle_history(symbol, timeframe, count)
        if not raw_candles:
            return {
                "instrument": inst,
                "timeframe": timeframe,
                "candles": [],
                "sma20": [],
                "ema50": [],
                "rsi14": [],
                "signal": {"direction": "AWAITING_FEED", "rsi_14": None},
            }

        candles = []
        ema20_list = []
        ema50_list = []
        rsi_list = []
        k20 = 2.0 / 21.0
        k50 = 2.0 / 51.0
        ema20 = float(raw_candles[0]["close_price"])
        ema50 = float(raw_candles[0]["close_price"])
        gains = []
        losses = []

        for idx, rc in enumerate(raw_candles):
            o_price = float(rc["open_price"])
            h_price = float(rc["high_price"])
            l_price = float(rc["low_price"])
            c_price = float(rc["close_price"])
            if idx == len(raw_candles) - 1 and current_bid > 0:
                c_price = current_bid
                h_price = format_price(symbol, max(h_price, c_price))
                l_price = format_price(symbol, min(l_price, c_price))

            ema20 = format_price(symbol, c_price * k20 + ema20 * (1 - k20))
            ema50 = format_price(symbol, c_price * k50 + ema50 * (1 - k50))
            ema20_list.append(ema20)
            ema50_list.append(ema50)

            diff = c_price - o_price
            gains.append(max(0.0, diff))
            losses.append(max(0.0, -diff))
            ag = sum(gains[-14:]) / max(1, min(14, len(gains)))
            al = sum(losses[-14:]) / max(1, min(14, len(losses)))
            rsi_val = 50.0 if al == 0 and ag == 0 else (100.0 if al == 0 else round(100.0 - (100.0 / (1.0 + ag / al)), 1))
            rsi_list.append(rsi_val)

            dt = datetime.fromisoformat(str(rc["bucket_ts"]))
            candles.append(
                {
                    "timestamp": rc["bucket_ts"],
                    "label": dt.strftime("%H:%M" if tf_minutes < 1440 else "%b %d"),
                    "open": o_price,
                    "high": h_price,
                    "low": l_price,
                    "close": c_price,
                    "ema20": ema20,
                    "ema50": ema50,
                    "volume": int(rc.get("volume") or 0),
                }
            )

        is_bullish = ema20 >= ema50
        rsi = rsi_list[-1] if rsi_list else 50.0
        hi_d = float(inst.get("daily_high") or current_bid)
        lo_d = float(inst.get("daily_low") or current_bid)
        pivot = format_price(symbol, (hi_d + lo_d + current_bid) / 3.0)
        r1 = format_price(symbol, current_bid + pip * 38)
        s1 = format_price(symbol, current_bid - pip * 34)

        return {
            "instrument": inst,
            "timeframe": timeframe,
            "candles": candles,
            "sma20": ema20_list,
            "ema50": ema50_list,
            "rsi14": rsi_list,
            "signal": {
                "direction": "BULLISH" if is_bullish else "BEARISH",
                "rsi_14": rsi,
                "ema_20": ema20_list[-1],
                "ema_50": ema50_list[-1],
                "pivot": pivot,
                "resistance_1": r1,
                "support_1": s1,
            },
        }


market_engine = MarketEngine()
