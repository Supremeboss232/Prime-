import asyncio
from typing import Any, Dict

from app.services.execution_service import (
    _EXECUTION_LOCK,
    apply_overnight_swaps,
    close_all_user_orders_atomic,
    process_pending_orders,
    process_sl_tp_and_margin_calls,
    settle_and_close_order_atomic,
)
from app.services.market_service import market_engine
from app.services.wealth_service import distribute_roi_cycle


def run_execution_cycle() -> Dict[str, Any]:
    """Runs synchronous market tick, pending-order fills, SL/TP monitor, overnight swap, and ROI accrual."""
    market_engine.tick_markets(force=False)
    filled = process_pending_orders()
    closed = process_sl_tp_and_margin_calls()
    swaps = apply_overnight_swaps()
    roi = distribute_roi_cycle(force_credit_all=False)
    return {
        "filled_pending": filled,
        "auto_closed": closed,
        "swaps_applied": swaps,
        "roi_credited": roi.get("credited_count", 0),
    }


async def background_worker_loop() -> None:
    """Async daemon running background market ticks and automated execution loops."""
    while True:
        try:
            await asyncio.to_thread(run_execution_cycle)
        except asyncio.CancelledError:
            break
        except Exception as exc:
            print(f"[ExecutionWorker] Non-fatal cycle error: {exc}")
        await asyncio.sleep(2.0)


__all__ = [
    "_EXECUTION_LOCK",
    "settle_and_close_order_atomic",
    "close_all_user_orders_atomic",
    "process_pending_orders",
    "process_sl_tp_and_margin_calls",
    "apply_overnight_swaps",
    "distribute_roi_cycle",
    "run_execution_cycle",
    "background_worker_loop",
]
