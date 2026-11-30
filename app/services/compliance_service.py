import uuid
from pathlib import Path
from typing import Any, Dict, Tuple

from fastapi import HTTPException, status

from app.core.config import settings
from app.core.encryption import sha256_bytes
from app.core.security import is_admin_role, sanitize_text
from app.db.engine import _now_iso, db

ALLOWED_DOC_EXTENSIONS = {"pdf", "png", "jpg", "jpeg"}
ALLOWED_MIME_TYPES = {"application/pdf", "image/png", "image/jpeg"}


def compute_suitability_score(
    annual_income_tier: str,
    liquid_net_worth_tier: str,
    trading_experience_years: str,
    quiz_margin_answer: str,
    quiz_leverage_answer: str,
) -> Tuple[int, str]:
    """Scores financial suitability and leveraged trading appropriateness (0-100)."""
    score = 30  # Baseline onboarding completion score

    income_weights = {
        "$25,000 - $50,000": 8,
        "$50,000 - $100,000": 14,
        "$100,000 - $250,000": 18,
        "$250,000 - $500,000": 20,
        "$500,000+": 22,
    }
    worth_weights = {
        "$10,000 - $50,000": 8,
        "$50,000 - $250,000": 15,
        "$250,000 - $1,000,000": 20,
        "$1,000,000+": 22,
    }
    exp_weights = {
        "Under 1 Year": 6,
        "1-3 Years Active": 14,
        "3-5 Years Multi-Asset": 18,
        "5+ Years Institutional FX": 22,
    }

    score += income_weights.get(annual_income_tier, 10)
    score += worth_weights.get(liquid_net_worth_tier, 12)
    score += exp_weights.get(trading_experience_years, 8)

    quiz_score = 0
    if "liquidation" in quiz_margin_answer.lower() or "stop-out" in quiz_margin_answer.lower() or "50%" in quiz_margin_answer.lower():
        quiz_score += 50
    if "amplifies both" in quiz_leverage_answer.lower() or "losses" in quiz_leverage_answer.lower():
        quiz_score += 50

    score = min(100, score + int(round(quiz_score * 0.25)))

    if score >= 80:
        return score, "SUITABLE_HIGH_EXPERIENCE"
    if score >= 55:
        return score, "SUITABLE_STANDARD"
    return score, "LOW_EXPERIENCE_CAUTION"


def _validate_file_magic(content: bytes, ext: str) -> bool:
    """Verifies file magic header bytes match the declared file extension."""
    if ext == "pdf":
        return content.startswith(b"%PDF")
    if ext == "png":
        return content.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in ("jpg", "jpeg"):
        return content.startswith(b"\xff\xd8\xff")
    return False


def save_kyc_document(
    user_id: str,
    doc_type: str,
    filename: str,
    content: bytes,
    mime_type: str,
) -> Dict[str, Any]:
    """Validates and saves a KYC file strictly outside the public webroot."""
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded document file is empty.")
    if len(content) > settings.MAX_KYC_FILE_BYTES:
        raise HTTPException(
            status_code=400,
            detail="Uploaded file exceeds 8 MB maximum institutional compliance limit.",
        )

    safe_orig = sanitize_text(Path(filename or "document.png").name, 140)
    ext = safe_orig.rsplit(".", 1)[-1].lower() if "." in safe_orig else ""
    if ext not in ALLOWED_DOC_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail="Only PDF, PNG, and JPG/JPEG identity or proof-of-address documents are permitted.",
        )

    clean_mime = (mime_type or "").lower().split(";")[0].strip()
    if clean_mime and clean_mime not in ALLOWED_MIME_TYPES:
        raise HTTPException(status_code=400, detail="Invalid document MIME type.")

    if not _validate_file_magic(content, ext):
        raise HTTPException(
            status_code=400,
            detail=f"File content signature does not match .{ext.upper()} format.",
        )

    doc_id = f"doc-{uuid.uuid4().hex[:12]}"
    user_dir = settings.KYC_STORAGE_DIR / user_id
    user_dir.mkdir(parents=True, exist_ok=True)
    disk_name = f"{doc_id}.{ext}"
    disk_path = user_dir / disk_name
    disk_path.write_bytes(content)

    checksum = sha256_bytes(content)
    now = _now_iso()
    rel_path = f"{user_id}/{disk_name}"
    clean_doc_type = sanitize_text(doc_type, 60)

    db.execute_query(
        """
        INSERT INTO kyc_documents (
            id, user_id, doc_type, original_filename, storage_path,
            mime_type, file_size_bytes, sha256_checksum, status, uploaded_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_REVIEW', ?)
        """,
        (
            doc_id,
            user_id,
            clean_doc_type,
            safe_orig,
            rel_path,
            clean_mime or f"image/{ext}",
            len(content),
            checksum,
            now,
        ),
        fetch="none",
    )
    return {
        "id": doc_id,
        "doc_type": clean_doc_type,
        "original_filename": safe_orig,
        "mime_type": clean_mime or f"image/{ext}",
        "file_size_bytes": len(content),
        "sha256_checksum": checksum,
        "status": "PENDING_REVIEW",
        "uploaded_at": now,
    }


def enforce_live_compliance_gate(user: Dict[str, Any], action_label: str = "live trading") -> None:
    """
    Blocks Live-Money actions if the client activated their Emergency Account Freeze / Trading Kill-Switch
    or until the client finishes their Track-Specific KYC/KYB Onboarding Intake and receives Compliance approval.
    """
    if bool(user.get("trading_frozen")):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"Emergency Account Freeze Active: {action_label} is currently locked by your Security Vault Kill-Switch. "
                "Unfreeze your account in Security & Access Control to resume activity."
            ),
        )
    if is_admin_role(user.get("role")):
        return
    b_settings = db.get_broker_settings()
    if str(b_settings.get("compliance_gate_enabled", "1")) != "1":
        return

    stage = str(user.get("compliance_stage") or "REGISTERED").upper()
    if stage != "APPROVED_TRADING_ENABLED":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"Compliance Intake Required before {action_label}: Your account stage is currently '{stage}'. "
                "Complete your Account KYC/KYB Verification (/onboarding) to unlock live capabilities."
            ),
        )
