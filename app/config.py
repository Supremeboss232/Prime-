"""Backwards-compatible re-export of core brokerage configuration."""

from app.core.config import BASE_DIR, Settings, settings

__all__ = ["BASE_DIR", "Settings", "settings"]
