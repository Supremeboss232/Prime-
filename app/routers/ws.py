import asyncio
from datetime import datetime, timezone

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.db.engine import db
from app.services.market_service import market_engine

router = APIRouter()


def _fetch_ws_snapshot():
    market_engine.tick_markets(force=False)
    return db.execute_query(
        "SELECT symbol, name, category, bid, ask, spread_pips, pip_size, daily_change_pct, daily_high, daily_low FROM market_instruments ORDER BY category, symbol"
    )


@router.websocket("/ws/markets")
async def websocket_markets_stream(websocket: WebSocket):
    """Non-blocking real-time liquidity feed streaming market snapshots without blocking the asyncio loop."""
    await websocket.accept()
    try:
        while True:
            instruments = await asyncio.to_thread(_fetch_ws_snapshot)
            await websocket.send_json(
                {
                    "type": "MARKET_SNAPSHOT",
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "instruments": instruments,
                }
            )
            await asyncio.sleep(1.2)
    except WebSocketDisconnect:
        return
    except Exception:
        return
