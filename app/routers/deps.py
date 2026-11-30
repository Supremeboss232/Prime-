import time
from typing import Any, Callable, Dict, Optional

from fastapi import Depends, HTTPException, Request, Response, status

from app.core.config import settings
from app.core.security import (
    ROLE_PERMISSIONS,
    decode_supabase_jwt,
    extract_token_from_request,
    generate_csrf_token,
    has_staff_permission,
    is_admin_role,
)
from app.core.totp import consume_recovery_code, verify_totp_code
from app.db.engine import _now_iso, db, dec_crypto, dec_usd

_LAST_SEEN_CACHE: Dict[str, float] = {}


def get_client_ip(request: Request) -> str:
    """Extracts peer host IP safely, prioritizing reverse-proxy X-Forwarded-For when present."""
    forwarded = request.headers.get("x-forwarded-for", "").strip()
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    if request.client and request.client.host:
        return request.client.host[:64]
    return "127.0.0.1"


def get_current_token_payload(request: Request) -> Dict[str, Any]:
    """Decodes and validates bearer/cookie JWT, throttling session heartbeat DB writes."""
    token = extract_token_from_request(request)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    payload = decode_supabase_jwt(token)
    if not payload or not payload.get("sub"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired, invalid, or revoked.",
        )
    jti = payload.get("jti", "")
    if jti:
        now_ts = time.time()
        last_ts = _LAST_SEEN_CACHE.get(jti, 0.0)
        if now_ts - last_ts >= 60.0:
            _LAST_SEEN_CACHE[jti] = now_ts
            db.execute_query(
                "UPDATE user_sessions SET last_seen_at = ? WHERE jti = ?",
                (_now_iso(), jti),
                fetch="none",
            )
    return payload


def get_current_user(
    payload: Dict[str, Any] = Depends(get_current_token_payload),
) -> Dict[str, Any]:
    """Resolves authenticated user record from PostgreSQL/SQLite."""
    user = db.execute_query(
        "SELECT * FROM users WHERE id = ?",
        (payload["sub"],),
        fetch="one",
    )
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authenticated account no longer exists.",
        )
    return user


def require_admin(
    user: Dict[str, Any] = Depends(get_current_user),
) -> Dict[str, Any]:
    """Requires authenticated staff role (ADMIN, SUPER_ADMIN, COMPLIANCE_OFFICER, TREASURY_OPS, RISK_DESK)."""
    if not is_admin_role(user.get("role")):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Institutional operations privileges required.",
        )
    return user


def require_permission(capability: str) -> Callable[[Dict[str, Any]], Dict[str, Any]]:
    """FastAPI dependency enforcing granular RBAC capability checks across operations desks."""

    def _checker(user: Dict[str, Any] = Depends(require_admin)) -> Dict[str, Any]:
        role = str(user.get("role") or "TRADER").upper()
        if not has_staff_permission(role, capability):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Role '{role}' is not authorized for '{capability}' operations.",
            )
        return user

    return _checker


def verify_step_up_2fa(user: Dict[str, Any], totp_code: Optional[str]) -> None:
    """Enforces 6-digit TOTP or recovery verification on high-risk actions when 2FA is active."""
    has_totp = bool((user.get("totp_secret_enc") or "").strip()) and bool(user.get("two_factor_enabled"))
    if not has_totp:
        return
    clean = (totp_code or "").strip()
    if not clean:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Step-up 2FA required: enter your 6-digit Authenticator code to authorize this action.",
        )
    if "-" in clean:
        ok_rec, updated_hashes = consume_recovery_code(user.get("recovery_codes_hash") or "[]", clean)
        if not ok_rec:
            raise HTTPException(status_code=401, detail="Invalid or expired emergency recovery code.")
        db.execute_query(
            "UPDATE users SET recovery_codes_hash = ?, updated_at = ? WHERE id = ?",
            (updated_hashes, _now_iso(), user["id"]),
            fetch="none",
        )
    elif not verify_totp_code(user["totp_secret_enc"], clean):
        raise HTTPException(status_code=401, detail="Invalid 6-digit step-up Authenticator code.")


def _set_auth_cookies(response: Response, token: str, request: Optional[Request] = None) -> str:
    """Issues HttpOnly session token cookie alongside readable CSRF double-submit token."""
    csrf_token = generate_csrf_token()
    max_age = settings.ACCESS_TOKEN_EXPIRE_HOURS * 3600
    is_https = False
    if request is not None:
        is_https = (
            request.url.scheme == "https"
            or request.headers.get("x-forwarded-proto", "").lower() == "https"
        )
    response.set_cookie(
        key=settings.SESSION_COOKIE_NAME,
        value=token,
        max_age=max_age,
        httponly=True,
        samesite="lax",
        secure=is_https,
        path="/",
    )
    response.set_cookie(
        key=settings.CSRF_COOKIE_NAME,
        value=csrf_token,
        max_age=max_age,
        httponly=False,
        samesite="lax",
        secure=is_https,
        path="/",
    )
    return csrf_token


def _serialize_user_safe(user: Dict[str, Any]) -> Dict[str, Any]:
    """Strips secret/hash fields and returns frontend-safe institutional user profile."""
    role = str(user.get("role") or "TRADER").upper()
    perms = sorted(ROLE_PERMISSIONS.get(role, set()))
    return {
        "id": user["id"],
        "email": user["email"],
        "full_name": user["full_name"],
        "phone": user.get("phone") or "",
        "country": user.get("country") or "United States",
        "account_tier": user.get("account_tier") or "Standard Prime",
        "subscription_tier": user.get("subscription_tier") or "STANDARD_PRIME",
        "institutional_grade": user.get("institutional_grade") or "BBB",
        "grade_score": int(user.get("grade_score") or 60),
        "account_number": user["account_number"],
        "role": role,
        "permissions": perms,
        "is_admin": is_admin_role(role),
        "entity_type": user.get("entity_type") or "INDIVIDUAL",
        "kyc_status": user.get("kyc_status") or "UNVERIFIED",
        "compliance_stage": user.get("compliance_stage") or "REGISTERED",
        "suitability_score": int(user.get("suitability_score") or 0),
        "nfa_ecp_eligible": bool(user.get("nfa_ecp_eligible")),
        "two_factor_enabled": bool(user.get("two_factor_enabled")),
        "has_totp_secret": bool((user.get("totp_secret_enc") or "").strip()),
        "anti_phishing_phrase": user.get("anti_phishing_phrase") or "",
        "withdrawal_lock_enabled": bool(user.get("withdrawal_lock_enabled")),
        "trading_frozen": bool(user.get("trading_frozen")),
        "base_currency": user.get("base_currency") or "USD",
        "cash_balance": dec_usd(user.get("cash_balance") or 0.0),
        "demo_balance": 0.0,
        "earnings_balance": dec_usd(user.get("earnings_balance") or 0.0),
        "invested_balance": dec_usd(user.get("invested_balance") or 0.0),
        "active_mode": "LIVE",
        "rebate_earned_usd": dec_usd(user.get("rebate_earned_usd") or 0.0),
        "total_volume_usd": dec_usd(user.get("total_volume_usd") or 0.0),
        "max_leverage": int(user.get("max_leverage") or 50),
        "referral_code": user.get("referral_code") or "",
        "referred_by": user.get("referred_by") or "",
        "last_login_at": user.get("last_login_at"),
        "last_login_ip": user.get("last_login_ip"),
        "created_at": user.get("created_at"),
    }


def _get_crypto_spot_price(asset: str) -> float:
    """Returns USD spot price for supported custody assets."""
    clean = str(asset or "USD").upper()
    if clean in {"USD", "USDT", "USDC"}:
        return 1.0
    inst = db.execute_query(
        "SELECT bid, ask FROM market_instruments WHERE symbol = ?",
        (f"{clean}/USD",),
        fetch="one",
    )
    if inst:
        return (float(inst["bid"]) + float(inst["ask"])) / 2.0
    defaults = {"BTC": 94200.0, "ETH": 3180.0, "SOL": 182.0, "XRP": 1.48, "BNB": 612.0}
    return defaults.get(clean, 1.0)


def _get_wallet_crypto_usd(user_id: str) -> float:
    """Computes total USD mark-to-market value across a user's crypto custody balances."""
    rows = db.execute_query(
        "SELECT asset, balance FROM crypto_balances WHERE user_id = ?",
        (user_id,),
    )
    total = 0.0
    for row in rows:
        bal = dec_crypto(row.get("balance") or 0.0)
        if bal > 0:
            total += bal * _get_crypto_spot_price(row["asset"])
    return dec_usd(total)
