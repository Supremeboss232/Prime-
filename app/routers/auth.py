from datetime import datetime, timedelta, timezone
import hashlib
import re
import secrets
import uuid
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.security import (
    extract_token_from_request,
    hash_password,
    issue_jwt_with_metadata,
    revoke_jwt,
    sanitize_text,
    validate_password_strength,
    verify_password,
)
from app.core.totp import consume_recovery_code, verify_totp_code
from app.db.engine import _now_iso, db
from app.routers.deps import (
    _serialize_user_safe,
    _set_auth_cookies,
    get_client_ip,
    get_current_user,
)

router = APIRouter()

EMAIL_RE = re.compile(r"^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$")


class RegisterRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., min_length=5, max_length=160)
    password: str = Field(..., min_length=8, max_length=128)
    phone: str = Field(default="", max_length=40)
    country: str = Field(default="United States", max_length=80)
    account_tier: str = Field(default="Personal Basic", max_length=60)
    entity_type: str = Field(default="INDIVIDUAL", max_length=32)
    company_name: str = Field(default="", max_length=160)
    registration_number: str = Field(default="", max_length=80)
    co_applicant_name: str = Field(default="", max_length=120)
    co_applicant_email: str = Field(default="", max_length=160)
    referral_code: str = Field(default="", max_length=40)


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=4, max_length=160)
    password: str = Field(..., min_length=1, max_length=128)
    totp_code: Optional[str] = Field(default=None, max_length=16)
    recovery_code: Optional[str] = Field(default=None, max_length=32)


class PasswordResetReq(BaseModel):
    email: str = Field(..., min_length=5, max_length=160)


class PasswordResetConfirmReq(BaseModel):
    email: str = Field(..., min_length=5, max_length=160)
    reset_token: str = Field(..., min_length=8, max_length=128)
    new_password: str = Field(..., min_length=8, max_length=128)


def _record_auth_failure(
    user: Dict[str, Any],
    now_dt: datetime,
    ip: str,
    event_type: str,
    detail: str,
) -> None:
    """Increments failed attempts uniformly for password and 2FA challenges, enforcing lockout."""
    attempts = int(user.get("failed_login_attempts") or 0) + 1
    lock_str = None
    if attempts >= settings.MAX_LOGIN_ATTEMPTS:
        lock_str = (now_dt + timedelta(minutes=settings.LOCKOUT_MINUTES)).isoformat()
    db.execute_query(
        "UPDATE users SET failed_login_attempts = ?, locked_until = ?, updated_at = ? WHERE id = ?",
        (attempts, lock_str, _now_iso(), user["id"]),
        fetch="none",
    )
    db.log_audit(
        event_type,
        f"{detail} (attempt #{attempts})",
        user_id=user["id"],
        severity="WARNING",
        ip_address=ip,
    )


@router.post("/api/v1/auth/register", status_code=status.HTTP_201_CREATED)
async def register_account(req: RegisterRequest, request: Request, response: Response):
    """Registers a new institutional trader/entity account on the LIVE ledger with Compliance Gate tracking."""
    email = req.email.strip().lower()
    if not EMAIL_RE.match(email):
        raise HTTPException(status_code=400, detail="Valid email address required.")

    pw_err = validate_password_strength(req.password)
    if pw_err:
        raise HTTPException(status_code=400, detail=pw_err)

    existing = db.execute_query(
        "SELECT id FROM users WHERE LOWER(email) = ?",
        (email,),
        fetch="one",
    )
    if existing:
        raise HTTPException(status_code=409, detail="An account with this email already exists.")

    broker_cfg = db.get_broker_settings()
    strict_gate = str(broker_cfg.get("compliance_gate_enabled", "1")) != "0"

    entity = str(req.entity_type or "INDIVIDUAL").upper()
    if entity not in {"INDIVIDUAL", "CORPORATE", "JOINT", "INSTITUTIONAL"}:
        entity = "INDIVIDUAL"

    default_tier_map = {
        "INDIVIDUAL": ("PERSONAL_BASIC", "Personal Basic", 10),
        "JOINT": ("JOINT_STANDARD", "Joint Standard", 15),
        "CORPORATE": ("CORPORATE_STANDARD", "Corporate Standard", 20),
        "INSTITUTIONAL": ("PRIME_INSTITUTIONAL", "Prime Institutional", 50),
    }
    sub_code, default_tier_name, default_lev = default_tier_map[entity]
    chosen_tier_name = sanitize_text(req.account_tier, 60) or default_tier_name

    uid = f"usr-{uuid.uuid4().hex[:12]}"
    account_number = f"SP-{uuid.uuid4().hex[:6].upper()}"
    my_ref_code = f"SP{uuid.uuid4().hex[:6].upper()}"
    now = _now_iso()
    ip = get_client_ip(request)
    pw_hash = hash_password(req.password)

    referrer = None
    ref_code_in = req.referral_code.strip().upper()
    if ref_code_in:
        referrer = db.execute_query(
            "SELECT id, referral_code FROM users WHERE UPPER(referral_code) = ?",
            (ref_code_in,),
            fetch="one",
        )

    init_cash = 0.0
    init_mode = "LIVE"
    init_stage = "REGISTERED" if strict_gate else "APPROVED_TRADING_ENABLED"
    init_kyc = "UNVERIFIED" if strict_gate else "VERIFIED"

    with db.transaction():
        db.execute_query(
            """
            INSERT INTO users
            (id, email, password_hash, full_name, phone, country, account_tier, subscription_tier, max_leverage, account_number,
             role, kyc_status, compliance_stage, entity_type, two_factor_enabled,
             cash_balance, demo_balance, earnings_balance, invested_balance, active_mode,
             referral_code, referred_by, last_login_at, last_login_ip, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'TRADER', ?, ?, ?, 0, ?, 0.0, 0.0, 0.0, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                uid,
                email,
                pw_hash,
                sanitize_text(req.full_name, 120),
                sanitize_text(req.phone, 40),
                sanitize_text(req.country, 80),
                chosen_tier_name,
                sub_code,
                default_lev,
                account_number,
                init_kyc,
                init_stage,
                entity,
                init_cash,
                init_mode,
                my_ref_code,
                referrer["id"] if referrer else "",
                now,
                ip,
                now,
                now,
            ),
            fetch="none",
        )
        db.execute_query(
            """
            INSERT INTO onboarding_applications
            (id, user_id, entity_type, legal_name, company_name, registration_number, co_applicant_name, co_applicant_email, nationality, status, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?)
            """,
            (
                f"onb-{uuid.uuid4().hex[:10]}",
                uid,
                entity,
                sanitize_text(req.full_name, 120),
                sanitize_text(req.company_name, 160),
                sanitize_text(req.registration_number, 80),
                sanitize_text(req.co_applicant_name, 120),
                sanitize_text(req.co_applicant_email, 160),
                sanitize_text(req.country, 80),
                now,
            ),
            fetch="none",
        )
        if referrer:
            db.execute_query(
                """
                INSERT INTO referrals
                (id, referrer_user_id, referred_user_id, referral_code, status, commission_earned_usd, created_at)
                VALUES (?, ?, ?, ?, 'ACTIVE', 0.0, ?)
                """,
                (str(uuid.uuid4()), referrer["id"], uid, ref_code_in, now),
                fetch="none",
            )
        db.execute_query(
            """
            INSERT INTO notifications_inbox (id, user_id, category, title, message, is_read, created_at)
            VALUES (?, ?, 'COMPLIANCE', ?, ?, 0, ?)
            """,
            (
                str(uuid.uuid4()),
                uid,
                "Institutional Live Account Provisioned — KYC Verification Required",
                "Your Live ECN & Custody account is active at $0.00 balance. Complete the 5-Step Institutional Onboarding Dossier to unlock Live capital funding, ECN execution, and Maker-Checker treasury payouts.",
                now,
            ),
            fetch="none",
        )

    db.ensure_user_crypto_wallets(uid, seed_initial=False)
    token, jti, expires_at = issue_jwt_with_metadata(uid, email, req.account_tier, "TRADER")
    db.record_session(jti, uid, expires_at, ip, request.headers.get("user-agent", ""))
    csrf_token = _set_auth_cookies(response, token, request)
    db.log_audit("AUTH_REGISTER", f"Registered {entity} account {email}", user_id=uid, ip_address=ip)

    user = db.execute_query("SELECT * FROM users WHERE id = ?", (uid,), fetch="one")
    return {
        "status": "REGISTERED",
        "requires_2fa": False,
        "onboarding_required": strict_gate,
        "access_token": token,
        "csrf_token": csrf_token,
        "user": _serialize_user_safe(user),
    }


@router.post("/api/v1/auth/login")
async def login_account(req: LoginRequest, request: Request, response: Response):
    """Authenticates user with lockout protection across both password and TOTP/recovery MFA challenges."""
    email = req.email.strip().lower()
    ip = get_client_ip(request)
    user_agent = request.headers.get("user-agent", "")

    user = db.execute_query(
        "SELECT * FROM users WHERE LOWER(email) = ?",
        (email,),
        fetch="one",
    )
    if not user:
        db.log_audit("AUTH_LOGIN_FAILED", f"Unknown account: {email}", severity="WARNING", ip_address=ip)
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    now_dt = datetime.now(timezone.utc)
    locked_until = user.get("locked_until")
    if locked_until:
        try:
            lock_dt = datetime.fromisoformat(str(locked_until).replace("Z", "+00:00"))
            if lock_dt.tzinfo is None:
                lock_dt = lock_dt.replace(tzinfo=timezone.utc)
            if lock_dt > now_dt:
                mins = max(1, int((lock_dt - now_dt).total_seconds() // 60) + 1)
                raise HTTPException(
                    status_code=429,
                    detail=f"Account temporarily locked after repeated failures. Try again in {mins} min.",
                )
        except ValueError:
            pass

    if not verify_password(req.password, user["password_hash"]):
        _record_auth_failure(user, now_dt, ip, "AUTH_LOGIN_FAILED", f"Bad password for {email}")
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    has_totp = bool((user.get("totp_secret_enc") or "").strip()) and bool(user.get("two_factor_enabled"))
    if has_totp:
        totp_in = (req.totp_code or "").strip()
        rec_in = (req.recovery_code or "").strip()
        if not totp_in and not rec_in:
            return {
                "status": "2FA_REQUIRED",
                "requires_2fa": True,
                "mfa_methods": ["totp", "recovery_code"],
                "message": "Enter the 6-digit code from your Authenticator app or an emergency recovery code.",
            }
        if totp_in:
            if not verify_totp_code(user["totp_secret_enc"], totp_in):
                _record_auth_failure(user, now_dt, ip, "AUTH_2FA_FAILED", f"Invalid TOTP code for {email}")
                raise HTTPException(status_code=401, detail="Invalid 6-digit authenticator code.")
        else:
            ok_rec, updated_hashes = consume_recovery_code(
                user.get("recovery_codes_hash") or "[]",
                rec_in,
            )
            if not ok_rec:
                _record_auth_failure(user, now_dt, ip, "AUTH_2FA_FAILED", f"Invalid recovery code for {email}")
                raise HTTPException(status_code=401, detail="Invalid or already redeemed emergency recovery code.")
            db.execute_query(
                "UPDATE users SET recovery_codes_hash = ?, updated_at = ? WHERE id = ?",
                (updated_hashes, _now_iso(), user["id"]),
                fetch="none",
            )
            db.log_audit("AUTH_RECOVERY_CODE_USED", f"Emergency recovery code redeemed by {email}", user_id=user["id"], severity="WARNING", ip_address=ip)

    now_iso = now_dt.isoformat()
    db.execute_query(
        """
        UPDATE users
        SET failed_login_attempts = 0, locked_until = NULL,
            last_login_at = ?, last_login_ip = ?, updated_at = ?
        WHERE id = ?
        """,
        (now_iso, ip, now_iso, user["id"]),
        fetch="none",
    )
    db.ensure_user_crypto_wallets(user["id"], seed_initial=False)

    role = str(user.get("role") or "TRADER").upper()
    token, jti, expires_at = issue_jwt_with_metadata(
        user["id"], user["email"], user.get("account_tier") or "Prime Active", role
    )
    db.record_session(jti, user["id"], expires_at, ip, user_agent)
    csrf_token = _set_auth_cookies(response, token, request)
    db.log_audit("AUTH_LOGIN", f"Authenticated role={role}", user_id=user["id"], ip_address=ip)

    fresh_user = db.execute_query("SELECT * FROM users WHERE id = ?", (user["id"],), fetch="one")
    return {
        "status": "AUTHENTICATED",
        "requires_2fa": False,
        "access_token": token,
        "csrf_token": csrf_token,
        "user": _serialize_user_safe(fresh_user),
    }


@router.post("/api/v1/auth/logout")
async def logout_account(request: Request, response: Response):
    """Revokes current JWT session token, logs AUTH_LOGOUT audit trail, and clears cookies."""
    token = extract_token_from_request(request)
    if token:
        jti = revoke_jwt(token)
        if jti:
            db.persist_revoked_token(jti)
            sess = db.execute_query("SELECT user_id FROM user_sessions WHERE jti = ?", (jti,), fetch="one")
            db.execute_query(
                "UPDATE user_sessions SET is_revoked = 1 WHERE jti = ?",
                (jti,),
                fetch="none",
            )
            db.log_audit(
                "AUTH_LOGOUT",
                f"Session {jti[:8]} signed out",
                user_id=sess["user_id"] if sess else None,
                ip_address=get_client_ip(request),
            )
    response.delete_cookie(settings.SESSION_COOKIE_NAME, path="/")
    response.delete_cookie(settings.CSRF_COOKIE_NAME, path="/")
    return {"status": "logged_out"}


@router.get("/api/v1/auth/me")
async def get_authenticated_me(user: Dict[str, Any] = Depends(get_current_user)):
    """Returns currently authenticated profile with permissions and compliance status."""
    return {"user": _serialize_user_safe(user)}


@router.post("/api/v1/auth/password-reset/request")
async def request_password_reset(req: PasswordResetReq, request: Request):
    """Generates a single-use 15-minute SHA-256 hashed password reset request without email enumeration."""
    email = req.email.strip().lower()
    user = db.execute_query("SELECT id, email FROM users WHERE LOWER(email) = ?", (email,), fetch="one")
    if user:
        raw_token = f"RST-{secrets.token_urlsafe(18)}"
        tok_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
        now_dt = datetime.now(timezone.utc)
        exp_iso = (now_dt + timedelta(minutes=15)).isoformat()
        with db.transaction():
            db.execute_query(
                "INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)",
                (f"pr-{uuid.uuid4().hex[:10]}", user["id"], tok_hash, exp_iso, now_dt.isoformat()),
                fetch="none",
            )
            db.execute_query(
                """
                INSERT INTO contact_inquiries (id, full_name, email, phone, desk_type, subject, message, ip_address, status, created_at)
                VALUES (?, 'Password Recovery Desk', ?, '', 'Compliance & KYC Desk', 'Password Reset Verification Request', ?, ?, 'RECEIVED', ?)
                """,
                (
                    f"inq-{uuid.uuid4().hex[:10]}",
                    email,
                    "Automated recovery request queued. Admin/Compliance can issue temporary reset via RBAC desk if SMTP is inactive.",
                    get_client_ip(request),
                    now_dt.isoformat(),
                ),
                fetch="none",
            )
        db.log_audit(
            "AUTH_PASSWORD_RESET_REQUESTED",
            f"Issued 15m reset token (hash prefix {tok_hash[:10]})",
            user_id=user["id"],
            severity="WARNING",
            ip_address=get_client_ip(request),
        )
    return {
        "status": "QUEUED",
        "message": "If an institutional account matches this email, recovery instructions have been dispatched / routed to Compliance Desk.",
    }


@router.post("/api/v1/auth/password-reset/confirm")
async def confirm_password_reset(req: PasswordResetConfirmReq, request: Request):
    """Validates hashed password reset token, rotates password, and revokes all active sessions."""
    email = req.email.strip().lower()
    pw_err = validate_password_strength(req.new_password)
    if pw_err:
        raise HTTPException(status_code=400, detail=pw_err)

    user = db.execute_query("SELECT id FROM users WHERE LOWER(email) = ?", (email,), fetch="one")
    if not user:
        raise HTTPException(status_code=400, detail="Invalid or expired password recovery token.")

    tok_hash = hashlib.sha256(req.reset_token.strip().encode("utf-8")).hexdigest()
    rec = db.execute_query(
        """
        SELECT * FROM password_reset_tokens
        WHERE user_id = ? AND token_hash = ? AND used_at IS NULL
        ORDER BY created_at DESC LIMIT 1
        """,
        (user["id"], tok_hash),
        fetch="one",
    )
    if not rec:
        raise HTTPException(status_code=400, detail="Invalid or expired password recovery token.")

    now_dt = datetime.now(timezone.utc)
    try:
        exp_dt = datetime.fromisoformat(str(rec["expires_at"]).replace("Z", "+00:00"))
        if exp_dt.tzinfo is None:
            exp_dt = exp_dt.replace(tzinfo=timezone.utc)
        if exp_dt < now_dt:
            raise HTTPException(status_code=400, detail="Password recovery token has expired.")
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid token expiry.")

    now = now_dt.isoformat()
    active_sessions = db.execute_query(
        "SELECT jti FROM user_sessions WHERE user_id = ? AND is_revoked = 0",
        (user["id"],),
    )
    with db.transaction():
        db.execute_query(
            "UPDATE users SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL, updated_at = ? WHERE id = ?",
            (hash_password(req.new_password), now, user["id"]),
            fetch="none",
        )
        db.execute_query("UPDATE password_reset_tokens SET used_at = ? WHERE id = ?", (now, rec["id"]), fetch="none")
        for s in active_sessions:
            db.execute_query("UPDATE user_sessions SET is_revoked = 1 WHERE jti = ?", (s["jti"],), fetch="none")
            db.persist_revoked_token(s["jti"])

    db.log_audit("AUTH_PASSWORD_RESET_COMPLETED", "Password rotated via recovery token", user_id=user["id"], severity="WARNING", ip_address=get_client_ip(request))
    return {"status": "RESET_COMPLETE", "message": "Password updated cleanly. Sign in with your new credentials."}
