"""Backwards-compatible facade re-exporting MarketEngine and financial calculation helpers."""

from app.services.market_service import (
    MarketEngine,
    calculate_notional_usd,
    calculate_position_pnl,
    calculate_required_margin,
    format_price,
    get_contract_size,
    market_engine,
)

__all__ = [
    "MarketEngine",
    "calculate_notional_usd",
    "calculate_position_pnl",
    "calculate_required_margin",
    "format_price",
    "get_contract_size",
    "market_engine",
]
