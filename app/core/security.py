import hashlib
import hmac
import re
import secrets
import time
import uuid
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional, Tuple
from urllib.parse import urlparse

import bcrypt
import jwt
from fastapi import HTTPException, Request, Response, status
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import settings

_REVOKED_TOKENS: set[str] = set()

# Role-based back-office segregation
ADMIN_ROLES = {"ADMIN", "SUPER_ADMIN", "COMPLIANCE_OFFICER", "TREASURY_OPS", "RISK_DESK"}

ROLE_PERMISSIONS: Dict[str, set[str]] = {
    "ADMIN": {"*"},
    "SUPER_ADMIN": {"*"},
    "COMPLIANCE_OFFICER": {"overview", "kyc", "onboarding", "users", "inquiries", "support", "audit"},
    "TREASURY_OPS": {"overview", "payouts", "deposits", "ledger", "plans", "users", "audit"},
    "RISK_DESK": {"overview", "orders", "instruments", "markets", "audit"},
}


def is_admin_role(role: Optional[str]) -> bool:
    return str(role or "").upper() in ADMIN_ROLES


def has_staff_permission(role: Optional[str], capability: str) -> bool:
    norm = str(role or "").upper()
    perms = ROLE_PERMISSIONS.get(norm, set())
    return "*" in perms or capability.lower() in perms


def _is_jti_revoked(jti: str) -> bool:
    if not jti:
        return False
    if jti in _REVOKED_TOKENS:
        return True
    try:
        from app.database import db

        if db.is_token_revoked(jti):
            _REVOKED_TOKENS.add(jti)
            return True
    except Exception:
        pass
    return False


def _persist_revoked_jti(jti: str) -> None:
    if not jti:
        return
    _REVOKED_TOKENS.add(jti)
    try:
        from app.database import db

        db.persist_revoked_token(jti)
    except Exception:
        pass


def hash_password(plain_password: str) -> str:
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(plain_password.encode("utf-8"), salt).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return bcrypt.checkpw(
            plain_password.encode("utf-8"), hashed_password.encode("utf-8")
        )
    except Exception:
        return False


def validate_password_strength(password: str) -> Optional[str]:
    if len(password) < 8:
        return "Password must be at least 8 characters long."
    if not re.search(r"[A-Z]", password):
        return "Password must include at least one uppercase letter."
    if not re.search(r"[a-z]", password):
        return "Password must include at least one lowercase letter."
    if not re.search(r"\d", password):
        return "Password must include at least one number."
    return None


def issue_jwt_with_metadata(
    user_id: str,
    email: str,
    account_tier: str = "Prime Active",
    app_role: str = "TRADER",
) -> Tuple[str, str, str]:
    """Issues a signed JWT and returns (token, jti, expires_at_iso)."""
    now = datetime.now(timezone.utc)
    exp = now + timedelta(hours=settings.ACCESS_TOKEN_EXPIRE_HOURS)
    jti = str(uuid.uuid4())
    payload = {
        "aud": "authenticated",
        "exp": int(exp.timestamp()),
        "iat": int(now.timestamp()),
        "iss": f"{settings.SUPABASE_URL}/auth/v1",
        "ref": settings.SUPABASE_PROJECT_REF,
        "sub": str(user_id),
        "email": email,
        "role": "authenticated",
        "app_role": app_role,
        "account_tier": account_tier,
        "jti": jti,
    }
    token = jwt.encode(payload, settings.SUPABASE_JWT_SECRET, algorithm=settings.JWT_ALGORITHM)
    return token, jti, exp.isoformat()


def create_supabase_jwt(
    user_id: str,
    email: str,
    account_tier: str = "Prime Active",
    app_role: str = "TRADER",
) -> str:
    token, _, _ = issue_jwt_with_metadata(user_id, email, account_tier, app_role)
    return token


def decode_supabase_jwt(token: str) -> Dict[str, Any]:
    try:
        payload = jwt.decode(
            token,
            settings.SUPABASE_JWT_SECRET,
            algorithms=[settings.JWT_ALGORITHM],
            options={"verify_aud": False},
        )
        jti = payload.get("jti")
        if jti and _is_jti_revoked(jti):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Session token has been revoked. Please sign in again.",
            )
        return payload
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired. Please sign in again.",
        )
    except jwt.InvalidTokenError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
        )


def revoke_jwt(token: str) -> Optional[str]:
    try:
        payload = jwt.decode(
            token,
            settings.SUPABASE_JWT_SECRET,
            algorithms=[settings.JWT_ALGORITHM],
            options={"verify_aud": False, "verify_exp": False},
        )
        jti = payload.get("jti")
        if jti:
            _persist_revoked_jti(jti)
            return jti
    except Exception:
        pass
    return None


def revoke_jti(jti: str) -> None:
    if jti:
        _persist_revoked_jti(jti)


def generate_csrf_token(session_hint: str = "anon") -> str:
    nonce = secrets.token_urlsafe(24)
    ts = str(int(time.time()))
    raw = f"{nonce}.{ts}.anon"
    sig = hmac.new(
        settings.SUPABASE_JWT_SECRET.encode("utf-8"),
        raw.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()[:32]
    return f"{nonce}.{ts}.{sig}"


def verify_csrf_token(token: str, session_hint: str = "anon") -> bool:
    if not token or token.count(".") != 2:
        return False
    nonce, ts, sig = token.split(".")
    try:
        ts_int = int(ts)
        if abs(time.time() - ts_int) > 86400 * 2:
            return False
    except ValueError:
        return False
    for hint in (session_hint, "anon"):
        raw = f"{nonce}.{ts}.{hint}"
        expected = hmac.new(
            settings.SUPABASE_JWT_SECRET.encode("utf-8"),
            raw.encode("utf-8"),
            hashlib.sha256,
        ).hexdigest()[:32]
        if hmac.compare_digest(sig, expected):
            return True
    return False


def sanitize_text(value: Optional[str], max_len: int = 1000) -> str:
    if not value:
        return ""
    cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", str(value)).strip()
    cleaned = re.sub(r"<[^>]*?>", "", cleaned).replace("<", "").replace(">", "")
    return cleaned[:max_len]


def extract_token_from_request(request: Request) -> Optional[str]:
    auth_header = request.headers.get("Authorization", "")
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    cookie_token = request.cookies.get(settings.SESSION_COOKIE_NAME)
    if cookie_token:
        return cookie_token
    return None


class SlidingWindowRateLimiter:
    def __init__(self) -> None:
        self._buckets: Dict[str, deque] = defaultdict(deque)

    def check(self, key: str, limit: int, window_seconds: int) -> tuple[bool, int]:
        now = time.time()
        bucket = self._buckets[key]
        while bucket and bucket[0] <= now - window_seconds:
            bucket.popleft()
        if len(bucket) >= limit:
            retry_after = max(1, int(window_seconds - (now - bucket[0])))
            return False, retry_after
        bucket.append(now)
        return True, limit - len(bucket)


rate_limiter = SlidingWindowRateLimiter()


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Enterprise financial-grade HTTP security headers, CSRF verification & rate limiting middleware."""

    async def dispatch(self, request: Request, call_next) -> Response:
        forwarded_for = request.headers.get("x-forwarded-for", "").strip()
        if forwarded_for:
            client_ip = forwarded_for.split(",")[0].strip()[:64]
        else:
            client_ip = request.client.host if request.client else "127.0.0.1"
        path = request.url.path

        if path.startswith("/api/"):
            is_auth = "/auth/" in path or "/contact" in path
            limit = 45 if is_auth else 300
            window = 60
            bucket_key = f"{client_ip}:{'auth' if is_auth else 'api'}"
            allowed, remaining_or_retry = rate_limiter.check(bucket_key, limit, window)
            if not allowed:
                from fastapi.responses import JSONResponse

                return JSONResponse(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    content={
                        "detail": "Rate limit exceeded for security protection. Please wait before retrying.",
                        "retry_after_seconds": remaining_or_retry,
                    },
                    headers={"Retry-After": str(remaining_or_retry)},
                )

            if request.method in ("POST", "PUT", "PATCH", "DELETE"):
                csrf_header = request.headers.get("X-CSRF-Token", "").strip()
                csrf_cookie = request.cookies.get(settings.CSRF_COOKIE_NAME, "").strip()
                auth_header = request.headers.get("Authorization", "")
                origin = request.headers.get("Origin", "")
                host = request.headers.get("Host", "")
                forwarded_host = request.headers.get("X-Forwarded-Host", "").split(",")[0].strip()

                if origin and (host or forwarded_host):
                    parsed_origin = urlparse(origin)
                    origin_netloc = parsed_origin.netloc.lower()
                    origin_hostname = (parsed_origin.hostname or "").lower()
                    allowed_netlocs = {
                        h.lower() for h in (host, forwarded_host) if h
                    }
                    allowed_hostnames = {
                        h.lower().split(":")[0] for h in (host, forwarded_host) if h
                    }
                    if (
                        origin_netloc not in allowed_netlocs
                        and origin_hostname not in allowed_hostnames
                    ):
                        from fastapi.responses import JSONResponse

                        return JSONResponse(
                            status_code=status.HTTP_403_FORBIDDEN,
                            content={"detail": "Cross-origin state mutation blocked by broker security policy."},
                        )

                has_valid_csrf = (
                    bool(csrf_header)
                    and bool(csrf_cookie)
                    and hmac.compare_digest(csrf_header, csrf_cookie)
                    and verify_csrf_token(csrf_header)
                )
                has_bearer = auth_header.lower().startswith("bearer ") and len(auth_header) > 12

                is_public_post = path in (
                    "/api/v1/auth/login",
                    "/api/v1/auth/register",
                    "/api/v1/auth/password-reset/request",
                    "/api/v1/auth/password-reset/confirm",
                    "/api/v1/contact",
                    "/api/v1/markets/calculate-rebate",
                    "/api/v1/webhooks/kyc",
                    "/api/v1/webhooks/treasury",
                    "/api/v1/webhooks/custody",
                )
                if is_public_post:
                    if csrf_header and not verify_csrf_token(csrf_header):
                        from fastapi.responses import JSONResponse

                        return JSONResponse(
                            status_code=status.HTTP_403_FORBIDDEN,
                            content={"detail": "Invalid or expired CSRF security token."},
                        )
                else:
                    if not (has_valid_csrf or has_bearer):
                        from fastapi.responses import JSONResponse

                        return JSONResponse(
                            status_code=status.HTTP_403_FORBIDDEN,
                            content={"detail": "CSRF security token verification failed. Refresh the page and try again."},
                        )

        response: Response = await call_next(request)

        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "SAMEORIGIN"
        response.headers["X-XSS-Protection"] = "1; mode=block"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = (
            "geolocation=(), microphone=(), camera=(), payment=(), usb=()"
        )
        response.headers["Strict-Transport-Security"] = (
            "max-age=63072000; includeSubDomains; preload"
        )
        response.headers["Content-Security-Policy"] = (
            "default-src 'self'; "
            "script-src 'self' https://cdn.jsdelivr.net https://ajax.googleapis.com; "
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://use.fontawesome.com https://cdn.jsdelivr.net; "
            "font-src 'self' data: https://fonts.gstatic.com https://use.fontawesome.com https://cdn.jsdelivr.net; "
            "img-src 'self' data: blob: https:; "
            "frame-src 'self' blob: data: https://www.google.com; "
            "connect-src 'self' ws: wss: https:;"
        )

        if any(
            path.startswith(prefix)
            for prefix in (
                "/api/v1/account",
                "/api/v1/auth",
                "/api/v1/security",
                "/api/v1/onboarding",
                "/api/v1/orders",
                "/api/v1/wallet",
                "/api/v1/payouts",
                "/api/v1/treasury",
                "/api/v1/investments",
                "/api/v1/crypto",
                "/api/v1/reports",
                "/api/v1/support",
                "/api/v1/notifications",
                "/api/v1/referrals",
                "/api/v1/admin",
                "/api/v1/system",
            )
        ):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, private"
            response.headers["Pragma"] = "no-cache"
        elif (
            path == "/"
            or path.endswith((".html", ".js", ".css"))
            or ("." not in path and not path.startswith("/api/"))
        ):
            response.headers["Cache-Control"] = "no-cache, must-revalidate"

        existing_csrf = request.cookies.get(settings.CSRF_COOKIE_NAME, "")
        if not verify_csrf_token(existing_csrf):
            is_https = (
                request.url.scheme == "https"
                or request.headers.get("x-forwarded-proto", "").lower() == "https"
            )
            csrf_val = generate_csrf_token()
            response.set_cookie(
                key=settings.CSRF_COOKIE_NAME,
                value=csrf_val,
                httponly=False,
                samesite="lax",
                secure=is_https,
                path="/",
                max_age=86400 * 2,
            )

        return response
