import hashlib
from typing import Optional

from cryptography.fernet import Fernet, InvalidToken, MultiFernet

from app.core.config import settings


def _get_multi_fernet() -> MultiFernet:
    primary = Fernet(settings.fernet_key)
    legacy = Fernet(settings.legacy_fernet_key)
    if settings.fernet_key == settings.legacy_fernet_key:
        return MultiFernet([primary])
    return MultiFernet([primary, legacy])


def encrypt_pii(plaintext: Optional[str]) -> str:
    """Encrypts sensitive PII with dedicated primary Fernet key (AES-128-CBC + HMAC-SHA256)."""
    val = str(plaintext or "").strip()
    if not val:
        return ""
    if val.startswith("enc::"):
        return val
    token = _get_multi_fernet().encrypt(val.encode("utf-8")).decode("utf-8")
    return f"enc::{token}"


def decrypt_pii(ciphertext: Optional[str]) -> str:
    """Decrypts PII across current and legacy rotated keys cleanly."""
    val = str(ciphertext or "").strip()
    if not val:
        return ""
    if not val.startswith("enc::"):
        return val
    token = val[5:].encode("utf-8")
    try:
        return _get_multi_fernet().decrypt(token).decode("utf-8")
    except (InvalidToken, Exception):
        return ""


def mask_sensitive_id(raw_value: Optional[str], visible_tail: int = 4) -> str:
    """Masks Tax ID / document strings cleanly so UI never displays full sensitive identifiers."""
    clean = str(raw_value or "").strip()
    if not clean:
        return ""
    if len(clean) <= visible_tail:
        return "*" * len(clean)
    return ("*" * max(4, len(clean) - visible_tail)) + clean[-visible_tail:]


def sha256_bytes(data: bytes) -> str:
    """Computes SHA-256 hex digest for KYC uploaded document integrity tracking."""
    return hashlib.sha256(data).hexdigest()
