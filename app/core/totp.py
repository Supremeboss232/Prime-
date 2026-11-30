import base64
import hashlib
import io
import json
import secrets
from typing import List, Tuple

import pyotp
import qrcode

from app.core.config import settings
from app.core.encryption import decrypt_pii, encrypt_pii


def generate_totp_secret() -> str:
    """Generates a cryptographically random base32 RFC-6238 TOTP secret."""
    return pyotp.random_base32()


def build_totp_qr_data_uri(email: str, secret: str, issuer: str = "") -> Tuple[str, str]:
    """Builds the otpauth provisioning URI and embedded PNG data URI QR code."""
    label_issuer = (issuer or settings.TOTP_ISSUER).strip()
    totp = pyotp.TOTP(secret)
    uri = totp.provisioning_uri(name=email, issuer_name=label_issuer)

    img = qrcode.make(uri)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return uri, f"data:image/png;base64,{b64}"


def verify_totp_code(stored_secret: str, code: str) -> bool:
    """Verifies a 6-digit TOTP token allowing +/- 30s clock skew."""
    clean_code = "".join(ch for ch in str(code or "") if ch.isdigit())
    if len(clean_code) != 6:
        return False
    plain_secret = decrypt_pii(stored_secret)
    if not plain_secret:
        return False
    totp = pyotp.TOTP(plain_secret)
    return bool(totp.verify(clean_code, valid_window=1))


def generate_recovery_codes(count: int = 8) -> Tuple[List[str], str]:
    """Generates plain one-time backup recovery codes and their SHA-256 JSON store."""
    plain_codes: List[str] = []
    hashes: List[str] = []
    for _ in range(count):
        raw = f"{secrets.token_hex(2).upper()}-{secrets.token_hex(2).upper()}"
        plain_codes.append(raw)
        hashes.append(hashlib.sha256(raw.encode("utf-8")).hexdigest())
    return plain_codes, json.dumps(hashes)


def consume_recovery_code(stored_hashes_json: str, provided_code: str) -> Tuple[bool, str]:
    """Verifies and consumes one single-use recovery code; returns (valid, updated_json)."""
    clean = str(provided_code or "").strip().upper()
    if not clean or not stored_hashes_json:
        return False, stored_hashes_json or "[]"
    try:
        hashes: List[str] = json.loads(stored_hashes_json)
    except Exception:
        return False, "[]"
    digest = hashlib.sha256(clean.encode("utf-8")).hexdigest()
    if digest in hashes:
        remaining = [h for h in hashes if h != digest]
        return True, json.dumps(remaining)
    return False, stored_hashes_json


def encrypt_totp_secret(secret: str) -> str:
    return encrypt_pii(secret)
