import base64
import hashlib
import os
import secrets
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent.parent
load_dotenv(BASE_DIR / ".env")


class Settings:
    """Centralized brokerage configuration loaded from environment variables."""

    APP_NAME: str = "Prime | Institutional Forex, Crypto & Wealth Brokerage"
    APP_VERSION: str = "4.0.0-institutional"
    APP_ENV: str = os.getenv("APP_ENV", "production")

    # CourierSUPABASE & Standard SUPABASE Credentials
    COURIER_SUPABASE_URL: str = os.getenv("CourierSUPABASE_URL", "")
    COURIER_SUPABASE_ANON_KEY: str = os.getenv("CourierSUPABASE_ANON_KEY", "")
    COURIER_SUPABASE_PUBLISHABLE_KEY: str = os.getenv("CourierSUPABASE_PUBLISHABLE_KEY", "")

    SUPABASE_URL: str = os.getenv("SUPABASE_URL") or COURIER_SUPABASE_URL
    SUPABASE_ANON_KEY: str = os.getenv("SUPABASE_ANON_KEY") or COURIER_SUPABASE_ANON_KEY
    SUPABASE_PUBLISHABLE_KEY: str = (
        os.getenv("SUPABASE_PUBLISHABLE_KEY") or COURIER_SUPABASE_PUBLISHABLE_KEY
    )
    SUPABASE_SERVICE_ROLE_KEY: str = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
    SUPABASE_SECRET_KEY: str = os.getenv("SUPABASE_SECRET_KEY", "")
    SUPABASE_JWT_SECRET: str = (
        os.getenv("SUPABASE_JWT_SECRET")
        or os.getenv("SUPABASE_SECRET_KEY")
        or secrets.token_urlsafe(48)
    )
    SUPABASE_PROJECT_REF: str = os.getenv("SUPABASE_PROJECT_REF", "vzklbpudzszvzqdltmnv")

    # PostgreSQL Direct & Pooler URLs
    POSTGRES_DATABASE: str = os.getenv("POSTGRES_DATABASE", "postgres")
    POSTGRES_HOST: str = os.getenv("POSTGRES_HOST", "db.vzklbpudzszvzqdltmnv.supabase.co")
    POSTGRES_PASSWORD: str = os.getenv("POSTGRES_PASSWORD", "")
    POSTGRES_USER: str = os.getenv("POSTGRES_USER", "postgres")
    POSTGRES_URL: str = os.getenv("POSTGRES_URL", "")
    POSTGRES_URL_NON_POOLING: str = os.getenv("POSTGRES_URL_NON_POOLING", "")
    POSTGRES_PRISMA_URL: str = os.getenv("POSTGRES_PRISMA_URL", "")

    # Dedicated Fernet PII encryption key (derived deterministically from env key or JWT secret)
    PII_ENCRYPTION_KEY: str = os.getenv("PII_ENCRYPTION_KEY", "")

    @property
    def legacy_fernet_key(self) -> bytes:
        """Legacy JWT-derived Fernet key retained solely for zero-downtime decryption fallback."""
        digest = hashlib.sha256(self.SUPABASE_JWT_SECRET.encode("utf-8")).digest()
        return base64.urlsafe_b64encode(digest)

    @property
    def fernet_key(self) -> bytes:
        """Returns dedicated 32-byte url-safe base64 Fernet key isolated from JWT signing secret."""
        if self.PII_ENCRYPTION_KEY:
            raw = self.PII_ENCRYPTION_KEY.strip().encode("utf-8")
            if len(raw) == 44:
                return raw
            digest = hashlib.sha256(raw).digest()
            return base64.urlsafe_b64encode(digest)
        return self.legacy_fernet_key

    # Persistent local replica & private KYC document vault (strictly outside static mounts)
    LOCAL_DB_PATH: Path = BASE_DIR / "data" / "stocker_supabase_replica.db"
    KYC_STORAGE_DIR: Path = BASE_DIR / "storage" / "kyc_docs"
    MAX_KYC_FILE_BYTES: int = 8 * 1024 * 1024  # 8 MB limit per verification document

    # Security & Compliance policy
    SESSION_COOKIE_NAME: str = os.getenv("SESSION_COOKIE_NAME", "stocker_session")
    CSRF_COOKIE_NAME: str = os.getenv("CSRF_COOKIE_NAME", "stocker_csrf")
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_HOURS: int = 24
    MAX_LOGIN_ATTEMPTS: int = 5
    LOCKOUT_MINUTES: int = 15
    TOTP_ISSUER: str = os.getenv("TOTP_ISSUER", "Stocker Prime Global")

    # External Webhook & AI Quant Adapters (Graceful deterministic fallback when unconfigured)
    WEBHOOK_KYC_SECRET: str = os.getenv("WEBHOOK_KYC_SECRET", "whsec_stocker_kyc_live_default")
    WEBHOOK_TREASURY_SECRET: str = os.getenv("WEBHOOK_TREASURY_SECRET", "whsec_stocker_treasury_live_default")
    WEBHOOK_CUSTODY_SECRET: str = os.getenv("WEBHOOK_CUSTODY_SECRET", "whsec_stocker_custody_live_default")
    GEMINI_API_KEY: str = os.getenv("GEMINI_API_KEY", "")
    RESEND_API_KEY: str = os.getenv("RESEND_API_KEY", "")
    EMAIL_FROM_ADDRESS: str = os.getenv("EMAIL_FROM_ADDRESS", "treasury@stockerprime.com")


settings = Settings()
settings.KYC_STORAGE_DIR.mkdir(parents=True, exist_ok=True)
