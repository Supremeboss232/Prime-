from pathlib import Path
import uuid
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.encryption import encrypt_pii, mask_sensitive_id
from app.core.security import hash_password, revoke_jti, sanitize_text, validate_password_strength, verify_password
from app.core.totp import (
    build_totp_qr_data_uri,
    consume_recovery_code,
    encrypt_totp_secret,
    generate_recovery_codes,
    generate_totp_secret,
    verify_totp_code,
)
from app.db.engine import _now_iso, db
from app.routers.deps import get_client_ip, get_current_token_payload, get_current_user, verify_step_up_2fa
from app.services.compliance_service import compute_suitability_score, save_kyc_document

router = APIRouter()


class TotpConfirmRequest(BaseModel):
    totp_code: str = Field(..., min_length=6, max_length=12)


class TotpDisableRequest(BaseModel):
    password: str = Field(..., min_length=1, max_length=128)
    totp_code: Optional[str] = Field(default=None, max_length=16)
    recovery_code: Optional[str] = Field(default=None, max_length=32)


class PasswordChangeRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=8, max_length=128)
    totp_code: Optional[str] = Field(default=None, max_length=24)


class OnboardingProfileRequest(BaseModel):
    entity_type: str = Field(default="INDIVIDUAL", max_length=32)
    legal_name: str = Field(..., min_length=2, max_length=140)
    company_name: str = Field(default="", max_length=160)
    registration_number: str = Field(default="", max_length=80)
    ubo_details: str = Field(default="", max_length=500)
    co_applicant_name: str = Field(default="", max_length=140)
    co_applicant_email: str = Field(default="", max_length=160)
    date_of_birth: str = Field(..., min_length=4, max_length=24)
    nationality: str = Field(..., min_length=2, max_length=80)
    residential_address: str = Field(..., min_length=5, max_length=280)
    tax_id: str = Field(default="", max_length=64)
    pep_declared: bool = False


class SecurityPreferencesRequest(BaseModel):
    anti_phishing_phrase: Optional[str] = Field(default=None, max_length=64)
    withdrawal_lock_enabled: Optional[bool] = None
    trading_frozen: Optional[bool] = None


class OnboardingSuitabilityRequest(BaseModel):
    annual_income_tier: str = Field(..., min_length=2, max_length=64)
    liquid_net_worth_tier: str = Field(..., min_length=2, max_length=64)
    source_of_funds: str = Field(..., min_length=2, max_length=80)
    trading_experience_years: str = Field(..., min_length=1, max_length=32)
    quiz_margin_answer: str = Field(..., min_length=1, max_length=64)
    quiz_leverage_answer: str = Field(..., min_length=1, max_length=64)


class OnboardingSubmitRequest(BaseModel):
    risk_acknowledged: bool = False
    digital_signature: str = Field(..., min_length=2, max_length=140)


def _ensure_onboarding_record(user: Dict[str, Any]) -> Dict[str, Any]:
    """Ensures an onboarding_applications row exists for any registered or seeded account."""
    row = db.execute_query(
        "SELECT * FROM onboarding_applications WHERE user_id = ?",
        (user["id"],),
        fetch="one",
    )
    if row:
        return row
    oid = f"onb-{uuid.uuid4().hex[:10]}"
    now = _now_iso()
    db.execute_query(
        """
        INSERT INTO onboarding_applications
        (id, user_id, entity_type, legal_name, nationality, status, updated_at)
        VALUES (?, ?, ?, ?, ?, 'DRAFT', ?)
        """,
        (
            oid,
            user["id"],
            user.get("entity_type") or "INDIVIDUAL",
            user.get("full_name") or "",
            user.get("country") or "United States",
            now,
        ),
        fetch="none",
    )
    return db.execute_query(
        "SELECT * FROM onboarding_applications WHERE user_id = ?",
        (user["id"],),
        fetch="one",
    )


@router.post("/api/v1/security/2fa/setup")
async def setup_totp_2fa(
    request: Request,
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Generates a new TOTP secret and QR PNG data URI for Authenticator app enrollment."""
    if bool(user.get("two_factor_enabled")) and bool((user.get("totp_secret_enc") or "").strip()):
        raise HTTPException(
            status_code=400,
            detail="Authenticator 2FA is already active. Disable it before enrolling a new device.",
        )
    secret = generate_totp_secret()
    enc_secret = encrypt_totp_secret(secret)
    broker_cfg = db.get_broker_settings()
    issuer = broker_cfg.get("company_name") or "Stocker Prime Global"
    otpauth_uri, qr_data_uri = build_totp_qr_data_uri(user["email"], secret, issuer=issuer)

    db.execute_query(
        "UPDATE users SET totp_secret_enc = ?, two_factor_enabled = 0, updated_at = ? WHERE id = ?",
        (enc_secret, _now_iso(), user["id"]),
        fetch="none",
    )
    db.log_audit(
        "SECURITY_2FA_SETUP_INIT",
        "Generated TOTP QR enrollment secret",
        user_id=user["id"],
        ip_address=get_client_ip(request),
    )
    return {
        "secret_manual": secret,
        "otpauth_uri": otpauth_uri,
        "qr_data_uri": qr_data_uri,
    }


@router.post("/api/v1/security/2fa/confirm")
async def confirm_totp_2fa(
    req: TotpConfirmRequest,
    request: Request,
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Verifies initial 6-digit TOTP token, activates 2FA, and returns 8 single-use recovery codes."""
    stored_enc = (user.get("totp_secret_enc") or "").strip()
    if not stored_enc:
        raise HTTPException(status_code=400, detail="Initialize 2FA setup first before confirming.")

    if not verify_totp_code(stored_enc, req.totp_code):
        raise HTTPException(status_code=400, detail="Invalid 6-digit verification code. Check your device clock.")

    plain_codes, hashed_json = generate_recovery_codes(8)
    now = _now_iso()
    with db.transaction():
        db.execute_query(
            "UPDATE users SET two_factor_enabled = 1, recovery_codes_hash = ?, updated_at = ? WHERE id = ?",
            (hashed_json, now, user["id"]),
            fetch="none",
        )
        db.execute_query(
            """
            INSERT INTO notifications_inbox (id, user_id, category, title, message, is_read, created_at)
            VALUES (?, ?, 'SECURITY', 'TOTP Two-Factor Authentication Enabled', 'Hardware/App TOTP MFA is now protecting logins. Store your 8 emergency recovery codes safely.', 0, ?)
            """,
            (str(uuid.uuid4()), user["id"], now),
            fetch="none",
        )
    db.log_audit(
        "SECURITY_2FA_ENABLED",
        "Confirmed TOTP secret and generated recovery codes",
        user_id=user["id"],
        ip_address=get_client_ip(request),
    )
    return {
        "enabled": True,
        "recovery_codes": plain_codes,
        "message": "2FA activated. Save these recovery codes offline; they will not be shown again.",
    }


@router.post("/api/v1/security/2fa/disable")
async def disable_totp_2fa(
    req: TotpDisableRequest,
    request: Request,
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Disables 2FA after verifying current account password plus an active TOTP or recovery code."""
    if not verify_password(req.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Current password incorrect.")

    has_totp = bool((user.get("totp_secret_enc") or "").strip()) and bool(user.get("two_factor_enabled"))
    if has_totp:
        totp_in = (req.totp_code or "").strip()
        rec_in = (req.recovery_code or "").strip()
        if totp_in:
            if not verify_totp_code(user["totp_secret_enc"], totp_in):
                raise HTTPException(status_code=401, detail="Invalid 6-digit authenticator code.")
        elif rec_in:
            ok_rec, _ = consume_recovery_code(user.get("recovery_codes_hash") or "[]", rec_in)
            if not ok_rec:
                raise HTTPException(status_code=401, detail="Invalid emergency recovery code.")
        else:
            raise HTTPException(status_code=400, detail="Provide current TOTP code or recovery code.")

    db.execute_query(
        "UPDATE users SET two_factor_enabled = 0, totp_secret_enc = '', recovery_codes_hash = '[]', updated_at = ? WHERE id = ?",
        (_now_iso(), user["id"]),
        fetch="none",
    )
    db.log_audit(
        "SECURITY_2FA_DISABLED",
        "Disabled TOTP 2FA on user request",
        user_id=user["id"],
        severity="WARNING",
        ip_address=get_client_ip(request),
    )
    return {"enabled": False, "message": "Two-factor authentication has been removed."}


@router.post("/api/v1/security/password/change")
async def change_account_password(
    req: PasswordChangeRequest,
    request: Request,
    payload: Dict[str, Any] = Depends(get_current_token_payload),
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Changes user password after validating current password, complexity, and optional step-up 2FA."""
    if not verify_password(req.current_password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Current password incorrect.")
    pw_err = validate_password_strength(req.new_password)
    if pw_err:
        raise HTTPException(status_code=400, detail=pw_err)
    verify_step_up_2fa(user, req.totp_code)

    current_jti = payload.get("jti", "")
    now = _now_iso()
    db.execute_query(
        "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
        (hash_password(req.new_password), now, user["id"]),
        fetch="none",
    )
    others = db.execute_query(
        "SELECT jti FROM user_sessions WHERE user_id = ? AND is_revoked = 0 AND jti != ?",
        (user["id"], current_jti),
    )
    for row in others:
        db.execute_query("UPDATE user_sessions SET is_revoked = 1 WHERE jti = ?", (row["jti"],), fetch="none")
        db.persist_revoked_token(row["jti"])
        revoke_jti(row["jti"])
    db.log_audit(
        "SECURITY_PASSWORD_CHANGED",
        f"Password changed; {len(others)} other session(s) revoked",
        user_id=user["id"],
        severity="WARNING",
        ip_address=get_client_ip(request),
    )
    return {"status": "UPDATED", "revoked_other_sessions": len(others)}


@router.get("/api/v1/security/sessions")
async def list_active_sessions(
    payload: Dict[str, Any] = Depends(get_current_token_payload),
):
    """Lists active, unexpired login sessions for the authenticated user."""
    current_jti = payload.get("jti", "")
    rows = db.execute_query(
        """
        SELECT jti, ip_address, user_agent, created_at, last_seen_at, expires_at, is_revoked
        FROM user_sessions
        WHERE user_id = ? AND is_revoked = 0 AND expires_at > ?
        ORDER BY last_seen_at DESC
        LIMIT 25
        """,
        (payload["sub"], _now_iso()),
    )
    for row in rows:
        row["is_current"] = row["jti"] == current_jti
        row["is_revoked"] = bool(row.get("is_revoked"))
    return {"sessions": rows}


@router.post("/api/v1/security/sessions/{jti}/revoke")
async def revoke_specific_session(
    jti: str,
    request: Request,
    payload: Dict[str, Any] = Depends(get_current_token_payload),
):
    """Remotely revokes a specific device session belonging to the authenticated user."""
    session = db.execute_query(
        "SELECT * FROM user_sessions WHERE jti = ? AND user_id = ?",
        (jti, payload["sub"]),
        fetch="one",
    )
    if not session:
        raise HTTPException(status_code=404, detail="Session not found.")
    db.execute_query("UPDATE user_sessions SET is_revoked = 1 WHERE jti = ?", (jti,), fetch="none")
    db.persist_revoked_token(jti)
    revoke_jti(jti)
    db.log_audit(
        "SECURITY_SESSION_REVOKED",
        f"Revoked device session {jti[:8]}",
        user_id=payload["sub"],
        ip_address=get_client_ip(request),
    )
    return {"revoked": jti}


@router.post("/api/v1/security/sessions/revoke-others")
async def revoke_other_sessions(
    request: Request,
    payload: Dict[str, Any] = Depends(get_current_token_payload),
):
    """Revokes all sessions for the user except the current request's JWT."""
    current_jti = payload.get("jti", "")
    others = db.execute_query(
        "SELECT jti FROM user_sessions WHERE user_id = ? AND is_revoked = 0 AND jti != ?",
        (payload["sub"], current_jti),
    )
    for row in others:
        db.execute_query("UPDATE user_sessions SET is_revoked = 1 WHERE jti = ?", (row["jti"],), fetch="none")
        db.persist_revoked_token(row["jti"])
        revoke_jti(row["jti"])
    db.log_audit(
        "SECURITY_REVOKE_ALL_OTHERS",
        f"Revoked {len(others)} other sessions",
        user_id=payload["sub"],
        ip_address=get_client_ip(request),
    )
    return {"revoked_count": len(others)}


@router.post("/api/v1/security/preferences")
async def update_client_security_preferences(
    req: SecurityPreferencesRequest,
    request: Request,
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Updates Client-Side Security Vault controls: Anti-Phishing Seal Phrase, 24h Withdrawal Lock, and Emergency Trading Kill-Switch."""
    phrase = (
        sanitize_text(req.anti_phishing_phrase, 64)
        if req.anti_phishing_phrase is not None
        else (user.get("anti_phishing_phrase") or "")
    )
    w_lock = (
        1 if req.withdrawal_lock_enabled else 0
    ) if req.withdrawal_lock_enabled is not None else int(user.get("withdrawal_lock_enabled") or 0)
    t_freeze = (
        1 if req.trading_frozen else 0
    ) if req.trading_frozen is not None else int(user.get("trading_frozen") or 0)
    now = _now_iso()

    db.execute_query(
        "UPDATE users SET anti_phishing_phrase = ?, withdrawal_lock_enabled = ?, trading_frozen = ?, updated_at = ? WHERE id = ?",
        (phrase, w_lock, t_freeze, now, user["id"]),
        fetch="none",
    )
    db.log_audit(
        "SECURITY_VAULT_PREFERENCES_UPDATED",
        f"anti_phishing={'SET' if phrase else 'NONE'} withdrawal_lock={bool(w_lock)} trading_frozen={bool(t_freeze)}",
        user_id=user["id"],
        ip_address=get_client_ip(request),
    )
    return {
        "status": "UPDATED",
        "anti_phishing_phrase": phrase,
        "withdrawal_lock_enabled": bool(w_lock),
        "trading_frozen": bool(t_freeze),
    }


@router.get("/api/v1/onboarding/status")
async def get_onboarding_status(user: Dict[str, Any] = Depends(get_current_user)):
    """Returns 5-step onboarding application progress, masked tax ID, and uploaded KYC doc summary."""
    app_row = _ensure_onboarding_record(user)
    safe_app = {
        k: v
        for k, v in app_row.items()
        if k != "tax_id_enc"
    }
    safe_app["pep_declared"] = bool(app_row.get("pep_declared"))
    docs = db.execute_query(
        """
        SELECT id, doc_type, original_filename, mime_type, file_size_bytes,
               sha256_checksum, status, reviewer_note, uploaded_at, reviewed_at
        FROM kyc_documents
        WHERE user_id = ?
        ORDER BY uploaded_at DESC
        """,
        (user["id"],),
    )
    return {
        "compliance_stage": user.get("compliance_stage") or "REGISTERED",
        "kyc_status": user.get("kyc_status") or "UNVERIFIED",
        "entity_type": (safe_app.get("entity_type") or user.get("entity_type") or "INDIVIDUAL").upper(),
        "suitability_score": int(user.get("suitability_score") or 0),
        "application": safe_app,
        "documents": docs,
    }


@router.post("/api/v1/onboarding/profile")
async def save_onboarding_profile(
    req: OnboardingProfileRequest,
    request: Request,
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Steps 1 & 2: Saves entity legal identity, PEP flag, and Fernet-encrypted Tax/SSN ID."""
    _ensure_onboarding_record(user)
    entity = str(req.entity_type or "INDIVIDUAL").upper()
    if entity not in {"INDIVIDUAL", "CORPORATE", "JOINT", "INSTITUTIONAL"}:
        raise HTTPException(status_code=400, detail="Unsupported entity_type.")
    if entity in {"CORPORATE", "INSTITUTIONAL"} and not req.company_name.strip():
        raise HTTPException(status_code=400, detail="Registered entity or fund legal name is required for Corporate/Institutional accounts.")

    existing = db.execute_query(
        "SELECT tax_id_enc, tax_id_masked FROM onboarding_applications WHERE user_id = ?",
        (user["id"],),
        fetch="one",
    ) or {}

    raw_tax = req.tax_id.strip()
    if raw_tax:
        tax_enc = encrypt_pii(raw_tax)
        tax_masked = mask_sensitive_id(raw_tax)
    else:
        tax_enc = existing.get("tax_id_enc") or ""
        tax_masked = existing.get("tax_id_masked") or ""

    now = _now_iso()
    current_stage = user.get("compliance_stage") or "REGISTERED"
    next_stage = "PROFILE_COMPLETE" if current_stage in {"REGISTERED", "REJECTED"} else current_stage

    with db.transaction():
        db.execute_query(
            """
            UPDATE onboarding_applications
            SET entity_type = ?, legal_name = ?, company_name = ?, registration_number = ?,
                ubo_details = ?, co_applicant_name = ?, co_applicant_email = ?,
                date_of_birth = ?, nationality = ?, residential_address = ?,
                tax_id_enc = ?, tax_id_masked = ?, pep_declared = ?, updated_at = ?
            WHERE user_id = ?
            """,
            (
                entity,
                sanitize_text(req.legal_name, 140),
                sanitize_text(req.company_name, 160),
                sanitize_text(req.registration_number, 80),
                sanitize_text(req.ubo_details, 500),
                sanitize_text(req.co_applicant_name, 140),
                sanitize_text(req.co_applicant_email, 160),
                sanitize_text(req.date_of_birth, 24),
                sanitize_text(req.nationality, 80),
                sanitize_text(req.residential_address, 280),
                tax_enc,
                tax_masked,
                1 if req.pep_declared else 0,
                now,
                user["id"],
            ),
            fetch="none",
        )
        db.execute_query(
            """
            UPDATE users
            SET full_name = ?, entity_type = ?, country = ?, compliance_stage = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                sanitize_text(req.legal_name, 120),
                entity,
                sanitize_text(req.nationality, 80),
                next_stage,
                now,
                user["id"],
            ),
            fetch="none",
        )

    db.log_audit(
        "ONBOARDING_PROFILE_SAVED",
        f"Saved {entity} intake profile (tax_masked={tax_masked or 'N/A'})",
        user_id=user["id"],
        ip_address=get_client_ip(request),
    )
    return {"status": "SAVED", "compliance_stage": next_stage, "tax_id_masked": tax_masked}


@router.post("/api/v1/onboarding/suitability")
async def save_onboarding_suitability(
    req: OnboardingSuitabilityRequest,
    request: Request,
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Step 3: Computes regulatory appropriateness & financial suitability score."""
    _ensure_onboarding_record(user)
    score, suit_status = compute_suitability_score(
        req.annual_income_tier,
        req.liquid_net_worth_tier,
        req.trading_experience_years,
        req.quiz_margin_answer,
        req.quiz_leverage_answer,
    )
    now = _now_iso()
    current_stage = user.get("compliance_stage") or "REGISTERED"
    next_stage = (
        "SUITABILITY_COMPLETE"
        if current_stage in {"REGISTERED", "PROFILE_COMPLETE", "REJECTED"}
        else current_stage
    )
    knowledge_pts = (25 if "margin" in req.quiz_margin_answer.lower() or "liquidation" in req.quiz_margin_answer.lower() else 10) + (
        25 if "amplif" in req.quiz_leverage_answer.lower() or "both" in req.quiz_leverage_answer.lower() else 10
    )

    with db.transaction():
        db.execute_query(
            """
            UPDATE onboarding_applications
            SET annual_income_tier = ?, liquid_net_worth_tier = ?, source_of_funds = ?,
                trading_experience_years = ?, leveraged_knowledge_score = ?,
                suitability_score = ?, suitability_status = ?, updated_at = ?
            WHERE user_id = ?
            """,
            (
                sanitize_text(req.annual_income_tier, 64),
                sanitize_text(req.liquid_net_worth_tier, 64),
                sanitize_text(req.source_of_funds, 80),
                sanitize_text(req.trading_experience_years, 32),
                knowledge_pts,
                score,
                suit_status,
                now,
                user["id"],
            ),
            fetch="none",
        )
        db.execute_query(
            "UPDATE users SET suitability_score = ?, compliance_stage = ?, updated_at = ? WHERE id = ?",
            (score, next_stage, now, user["id"]),
            fetch="none",
        )

    db.log_audit(
        "ONBOARDING_SUITABILITY_SCORED",
        f"Score={score}/100 ({suit_status})",
        user_id=user["id"],
        ip_address=get_client_ip(request),
    )
    return {
        "suitability_score": score,
        "suitability_status": suit_status,
        "compliance_stage": next_stage,
    }


@router.post("/api/v1/onboarding/kyc-upload")
async def upload_onboarding_kyc_document(
    request: Request,
    doc_type: str = Form(...),
    file: UploadFile = File(...),
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Step 4: Accepts PNG/JPEG/PDF KYC document upload via multipart/form-data with magic-byte checks."""
    content = await file.read()
    try:
        meta = save_kyc_document(
            user_id=user["id"],
            doc_type=doc_type,
            filename=file.filename or "document.pdf",
            content=content,
            mime_type=file.content_type or "application/octet-stream",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    current_stage = user.get("compliance_stage") or "REGISTERED"
    if current_stage in {"REGISTERED", "PROFILE_COMPLETE", "SUITABILITY_COMPLETE", "REJECTED"}:
        db.execute_query(
            "UPDATE users SET compliance_stage = 'KYC_UPLOADED', updated_at = ? WHERE id = ?",
            (_now_iso(), user["id"]),
            fetch="none",
        )

    db.log_audit(
        "ONBOARDING_KYC_UPLOAD",
        f"Uploaded {meta['doc_type']} ({meta['file_size_bytes']} bytes, sha256={meta['sha256_checksum'][:12]})",
        user_id=user["id"],
        ip_address=get_client_ip(request),
    )
    return {"document": meta, "message": f"{meta['doc_type']} uploaded securely."}


@router.delete("/api/v1/onboarding/kyc/{doc_id}")
async def delete_uploaded_kyc_document(
    doc_id: str,
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Removes a pending KYC document belonging to the applicant prior to final approval."""
    doc = db.execute_query(
        "SELECT * FROM kyc_documents WHERE id = ? AND user_id = ?",
        (doc_id, user["id"]),
        fetch="one",
    )
    if not doc:
        raise HTTPException(status_code=404, detail="KYC document not found.")
    if doc.get("status") == "VERIFIED" or user.get("compliance_stage") == "APPROVED_TRADING_ENABLED":
        raise HTTPException(status_code=400, detail="Verified KYC artifacts cannot be deleted.")

    vault_root = settings.KYC_STORAGE_DIR.resolve()
    raw_path = Path(doc["storage_path"])
    target = (raw_path if raw_path.is_absolute() else (vault_root / raw_path)).resolve()
    if target.is_relative_to(vault_root) and target.is_file():
        target.unlink(missing_ok=True)
    db.execute_query("DELETE FROM kyc_documents WHERE id = ? AND user_id = ?", (doc_id, user["id"]), fetch="none")
    return {"deleted": doc_id}


@router.post("/api/v1/onboarding/submit")
async def submit_onboarding_for_review(
    req: OnboardingSubmitRequest,
    request: Request,
    user: Dict[str, Any] = Depends(get_current_user),
):
    """Step 5: Validates risk disclosures, digital signature, and uploaded KYC docs, submitting dossier to Compliance."""
    if not req.risk_acknowledged:
        raise HTTPException(status_code=400, detail="Mandatory risk disclosure acknowledgement is required.")

    app_row = _ensure_onboarding_record(user)
    if not (app_row.get("legal_name") or "").strip():
        raise HTTPException(status_code=400, detail="Complete Entity Profile (Steps 1-2) before submitting.")

    docs = db.execute_query(
        "SELECT doc_type FROM kyc_documents WHERE user_id = ?",
        (user["id"],),
    )
    doc_types = {d["doc_type"] for d in docs}
    if "GOV_ID_FRONT" not in doc_types or "PROOF_OF_ADDRESS" not in doc_types:
        raise HTTPException(
            status_code=400,
            detail="Upload both Government ID Front and Proof of Address (Step 4) before submitting.",
        )

    now = _now_iso()
    ip = get_client_ip(request)
    sig = sanitize_text(req.digital_signature, 140)
    with db.transaction():
        db.execute_query(
            """
            UPDATE onboarding_applications
            SET risk_acknowledged_at = ?, risk_acknowledged_ip = ?,
                digital_signature = ?, status = 'PENDING_REVIEW',
                submitted_at = ?, updated_at = ?
            WHERE user_id = ?
            """,
            (now, ip, sig, now, now, user["id"]),
            fetch="none",
        )
        db.execute_query(
            """
            UPDATE users
            SET compliance_stage = 'PENDING_COMPLIANCE_REVIEW',
                kyc_status = 'PENDING_REVIEW',
                updated_at = ?
            WHERE id = ?
            """,
            (now, user["id"]),
            fetch="none",
        )
        db.execute_query(
            """
            INSERT INTO notifications_inbox (id, user_id, category, title, message, is_read, created_at)
            VALUES (?, ?, 'COMPLIANCE', 'Onboarding Application Submitted', 'Your identity dossier and signed risk disclosures are now in the Compliance Officer verification queue.', 0, ?)
            """,
            (str(uuid.uuid4()), user["id"], now),
            fetch="none",
        )

    db.log_audit(
        "ONBOARDING_SUBMITTED",
        f"Dossier submitted with e-signature '{sig}'",
        user_id=user["id"],
        ip_address=ip,
    )
    return {
        "status": "PENDING_REVIEW",
        "compliance_stage": "PENDING_COMPLIANCE_REVIEW",
        "message": "Onboarding application submitted to Compliance Officer queue.",
    }
