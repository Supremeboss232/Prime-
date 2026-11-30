import json
import uuid
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field

from app.adapters.providers import integrations_registry
from app.core.config import settings
from app.core.security import sanitize_text
from app.db.engine import _now_iso, db, dec_crypto, dec_usd
from app.routers.deps import get_client_ip, require_admin
from app.services.execution_service import _EXECUTION_LOCK
from app.services.institutional_service import verify_webhook_signature
from app.services.ledger_service import record_journal_entry

router = APIRouter()


class ContactRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., min_length=5, max_length=160)
    phone: str = Field(default="", max_length=40)
    desk_type: str = Field(default="Institutional Sales", max_length=80)
    subject: str = Field(..., min_length=3, max_length=180)
    message: str = Field(..., min_length=10, max_length=3000)


@router.get("/api/v1/company/public")
async def get_public_company_profile():
    """Returns white-label company identity, custody details, theme tokens, and regulatory disclosures."""
    return {"company": db.get_broker_settings()}


@router.get("/api/v1/system/health")
async def get_system_health():
    """Returns live database engine mode, integration provider status, and server timestamp."""
    return {
        "status": "HEALTHY",
        "db_mode": db.mode,
        "supabase_url": settings.SUPABASE_URL,
        "supabase_project_ref": settings.SUPABASE_PROJECT_REF,
        "supabase_status_detail": db.supabase_status_detail,
        "last_checked_at": db.last_checked_at,
        "server_time": _now_iso(),
        "integrations": integrations_registry.status_summary(),
    }


@router.post("/api/v1/system/reconnect-supabase")
async def reconnect_supabase(admin: Dict[str, Any] = Depends(require_admin)):
    """Re-attempts PostgreSQL primary pool connection on demand for Principal Admins."""
    connected = db.try_connect_supabase(initial=False)
    db.log_audit(
        "SUPABASE_RECONNECT_ATTEMPT",
        f"Outcome={'POSTGRES' if connected else 'HYBRID_REPLICA'}: {db.supabase_status_detail}",
        user_id=admin["id"],
    )
    return {
        "connected": connected,
        "db_mode": db.mode,
        "supabase_status_detail": db.supabase_status_detail,
        "last_checked_at": db.last_checked_at,
    }


@router.get("/api/v1/news")
async def get_market_news(tag: Optional[str] = None, limit: int = 12):
    """Returns published institutional research briefs and macro analysis articles."""
    safe_limit = max(1, min(50, int(limit)))
    if tag and tag.upper() != "ALL":
        rows = db.execute_query(
            "SELECT * FROM market_news_insights WHERE UPPER(tag) = UPPER(?) ORDER BY published_at DESC LIMIT ?",
            (tag.strip(), safe_limit),
        )
    else:
        rows = db.execute_query(
            "SELECT * FROM market_news_insights ORDER BY published_at DESC LIMIT ?",
            (safe_limit,),
        )
    return {"articles": rows}


@router.get("/api/v1/calendar")
async def get_economic_calendar(impact: Optional[str] = None):
    """Returns macro economic calendar events sorted chronologically."""
    if impact and impact.upper() != "ALL":
        rows = db.execute_query(
            "SELECT * FROM economic_calendar WHERE UPPER(impact) = UPPER(?) ORDER BY scheduled_at ASC",
            (impact.strip(),),
        )
    else:
        rows = db.execute_query(
            "SELECT * FROM economic_calendar ORDER BY scheduled_at ASC",
        )
    return {"events": rows}


@router.post("/api/v1/contact", status_code=status.HTTP_201_CREATED)
async def submit_contact_inquiry(req: ContactRequest, request: Request):
    """Stores public client desk / institutional support inquiries."""
    email = req.email.strip().lower()
    if "@" not in email or "." not in email.split("@")[-1]:
        raise HTTPException(status_code=400, detail="Valid business or personal email required.")

    iid = f"inq-{uuid.uuid4().hex[:10]}"
    now = _now_iso()
    db.execute_query(
        """
        INSERT INTO contact_inquiries
        (id, full_name, email, phone, desk_type, subject, message, ip_address, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'RECEIVED', ?)
        """,
        (
            iid,
            sanitize_text(req.full_name, 120),
            email,
            sanitize_text(req.phone, 40),
            sanitize_text(req.desk_type, 80),
            sanitize_text(req.subject, 180),
            sanitize_text(req.message, 3000),
            get_client_ip(request),
            now,
        ),
        fetch="none",
    )
    db.log_audit(
        "CONTACT_INQUIRY",
        f"Desk={req.desk_type} | From={email} | Subject={req.subject[:80]}",
        ip_address=get_client_ip(request),
    )
    return {
        "id": iid,
        "status": "RECEIVED",
        "message": "Your institutional desk inquiry has been logged and assigned a ticket ID.",
    }


@router.post("/api/v1/webhooks/{provider}")
async def receive_external_adapter_webhook(provider: str, request: Request):
    """
    Cryptographically verified external webhook adapter receiver for:
    - `kyc` (Sumsub / Persona biometric KYC/KYB verification)
    - `treasury` (Stripe Treasury / Open-Banking fiat wire settlement)
    - `custody` (Fireblocks / BitGo / Alchemy on-chain deposit confirmation)
    Enforces HMAC-SHA256 signature verification (`X-Stocker-Timestamp` + `X-Stocker-Signature`)
    and replay idempotency via `webhook_events`.
    """
    prov = provider.strip().upper()
    if prov not in {"KYC", "TREASURY", "CUSTODY"}:
        raise HTTPException(status_code=404, detail="Unsupported webhook adapter provider.")

    raw_body = await request.body()
    ts = request.headers.get("X-Stocker-Timestamp", "").strip()
    sig = request.headers.get("X-Stocker-Signature", "").strip()
    if not verify_webhook_signature(prov, ts, sig, raw_body):
        db.log_audit(
            "WEBHOOK_SIGNATURE_REJECTED",
            f"Rejected invalid HMAC signature on /api/v1/webhooks/{prov.lower()}",
            severity="WARN",
            ip_address=get_client_ip(request),
        )
        raise HTTPException(status_code=401, detail="Webhook HMAC-SHA256 signature verification failed.")

    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except Exception:
        raise HTTPException(status_code=400, detail="Malformed JSON webhook payload.")

    event_id = str(payload.get("event_id") or "").strip()
    event_type = str(payload.get("event_type") or f"{prov}_EVENT").strip().upper()
    if not event_id:
        raise HTTPException(status_code=400, detail="Webhook payload must include a unique event_id.")

    existing = db.execute_query(
        "SELECT id, status FROM webhook_events WHERE event_id = ?",
        (event_id,),
        fetch="one",
    )
    if existing:
        return {"status": "IDEMPOTENT_DUPLICATE", "event_id": event_id, "provider": prov}

    now = _now_iso()
    user_id = str(payload.get("user_id") or "").strip()
    outcome_detail = "Recorded"

    with _EXECUTION_LOCK:
        with db.transaction():
            db.execute_query(
                """
                INSERT INTO webhook_events (id, provider, event_id, event_type, signature_verified, payload_json, status, created_at)
                VALUES (?, ?, ?, ?, 1, ?, 'PROCESSED', ?)
                """,
                (f"wh-{uuid.uuid4().hex[:10]}", prov, event_id, event_type, raw_body.decode("utf-8")[:4000], now),
                fetch="none",
            )

            if prov == "KYC" and user_id:
                decision = str(payload.get("decision") or "APPROVED").upper()
                new_stage = "APPROVED_TRADING_ENABLED" if decision == "APPROVED" else "ACTION_REQUIRED"
                new_kyc = "VERIFIED" if decision == "APPROVED" else "REJECTED"
                db.execute_query(
                    "UPDATE users SET compliance_stage = ?, kyc_status = ?, updated_at = ? WHERE id = ?",
                    (new_stage, new_kyc, now, user_id),
                    fetch="none",
                )
                db.execute_query(
                    "UPDATE onboarding_applications SET status = ?, reviewer_note = ?, reviewed_at = ?, updated_at = ? WHERE user_id = ?",
                    ("APPROVED" if decision == "APPROVED" else "REJECTED", f"Verified via KYC Webhook ({event_id})", now, now, user_id),
                    fetch="none",
                )
                outcome_detail = f"KYC stage updated to {new_stage}"

            elif prov == "TREASURY" and user_id:
                amount_usd = dec_usd(payload.get("amount_usd") or 0.0)
                rail = sanitize_text(str(payload.get("rail") or "FEDWIRE_WEBHOOK"), 40)
                if amount_usd > 0:
                    u_row = db.execute_query("SELECT cash_balance FROM users WHERE id = ?", (user_id,), fetch="one")
                    if u_row:
                        new_bal = dec_usd(float(u_row["cash_balance"] or 0.0) + amount_usd)
                        ref_code = f"WH-DEP-{event_id[:10].upper()}"
                        db.execute_query("UPDATE users SET cash_balance = ?, updated_at = ? WHERE id = ?", (new_bal, now, user_id), fetch="none")
                        db.execute_query(
                            """
                            INSERT INTO wallet_transactions
                            (id, reference_code, user_id, tx_type, method, amount_usd, balance_after, status, notes, created_at)
                            VALUES (?, ?, ?, 'DEPOSIT', ?, ?, ?, 'COMPLETED', ?, ?)
                            """,
                            (f"tx-{uuid.uuid4().hex[:10]}", ref_code, user_id, rail, amount_usd, new_bal, f"Webhook Settlement ({event_id})", now),
                            fetch="none",
                        )
                        outcome_detail = f"Credited ${amount_usd:,.2f} via {rail}"

            elif prov == "CUSTODY" and user_id:
                asset = str(payload.get("asset") or "USDT").strip().upper()
                amount_asset = dec_crypto(payload.get("amount") or 0.0)
                if amount_asset > 0:
                    db.ensure_user_crypto_wallets(user_id, seed_initial=False)
                    w_row = db.execute_query(
                        "SELECT id, balance FROM crypto_balances WHERE user_id = ? AND asset = ?",
                        (user_id, asset),
                        fetch="one",
                    )
                    if w_row:
                        new_c_bal = dec_crypto(float(w_row["balance"] or 0.0) + amount_asset)
                        db.execute_query(
                            "UPDATE crypto_balances SET balance = ?, updated_at = ? WHERE id = ?",
                            (new_c_bal, now, w_row["id"]),
                            fetch="none",
                        )
                        outcome_detail = f"Credited {amount_asset} {asset} on-chain"

        if prov == "TREASURY" and user_id and dec_usd(payload.get("amount_usd") or 0.0) > 0:
            amt = dec_usd(payload.get("amount_usd") or 0.0)
            record_journal_entry(
                reference_code=f"WH-DEP-{event_id[:10].upper()}",
                entry_type="WEBHOOK_TREASURY_DEPOSIT",
                description=f"Webhook Fiat Deposit Settlement ({event_id})",
                lines=[
                    ("1100-TREASURY-SETTLEMENT", amt, 0.0),
                    ("2100-CLIENT-CASH-LIABILITY", 0.0, amt),
                ],
                user_id=user_id,
            )

    db.log_audit(
        f"WEBHOOK_{prov}_VERIFIED",
        f"Event={event_id} ({event_type}) -> {outcome_detail}",
        user_id=user_id or None,
        ip_address=get_client_ip(request),
    )
    return {
        "status": "PROCESSED",
        "provider": prov,
        "event_id": event_id,
        "detail": outcome_detail,
    }
