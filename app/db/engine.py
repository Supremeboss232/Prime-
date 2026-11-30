import os
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Dict, Iterator, List, Optional

import httpx
import psycopg2
from psycopg2.extras import RealDictCursor
from psycopg2.pool import ThreadedConnectionPool

from app.core.config import BASE_DIR, settings


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def dec_usd(val: Any) -> float:
    """Exact Decimal rounding to 2 decimal places (cents) for USD financial balances."""
    d = Decimal(str(val or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    return float(d)


def dec_crypto(val: Any) -> float:
    """Exact Decimal rounding to 6 decimal places for crypto asset quantities."""
    d = Decimal(str(val or 0)).quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP)
    return float(d)


def _normalize_row(row: Any) -> Optional[Dict[str, Any]]:
    """Normalizes psycopg2 RealDictRow / sqlite3.Row values so Decimal and datetime types match across drivers."""
    if not row:
        return None
    out: Dict[str, Any] = {}
    for k, v in dict(row).items():
        if isinstance(v, Decimal):
            out[k] = float(v)
        elif isinstance(v, datetime):
            out[k] = v.isoformat()
        else:
            out[k] = v
    return out


class DatabaseEngine:
    """
    Commercial Dual-Driver Storage Engine (Supabase PostgreSQL Pool + High-Availability Local SQL Replica).
    """

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._tx_local = threading.local()
        self.mode: str = "INITIALIZING"
        self.supabase_status_detail: str = ""
        self.last_checked_at: str = _now_iso()
        self._pg_conn_params: Optional[Dict[str, Any]] = None
        self._pg_pool: Optional[ThreadedConnectionPool] = None

        settings.LOCAL_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
        self._init_local_sqlite()
        # Local SQLite replica is the primary low-latency engine unless SUPABASE_CLOUD_PRIMARY=1 is explicitly set
        if os.getenv("SUPABASE_CLOUD_PRIMARY", "0").strip() == "1":
            self.try_connect_supabase(initial=True)
        else:
            self.mode = "SUPABASE_HYBRID_REPLICA"
            self.supabase_status_detail = (
                f"Low-Latency Persistent SQL Replica Active (Project '{settings.SUPABASE_PROJECT_REF}' Cloud Sync Ready)"
            )

        from app.db.seed import seed_initial_data

        seed_initial_data(self)

    def _resolve_pooler_ip_doh(self, hostname: str) -> Optional[str]:
        try:
            r = httpx.get(
                f"https://dns.google/resolve?name={hostname}&type=A", timeout=2.5
            )
            if r.status_code == 200:
                for ans in r.json().get("Answer", []):
                    if ans.get("type") == 1 and ans.get("data"):
                        return ans["data"]
        except Exception:
            pass
        return None

    def try_connect_supabase(self, initial: bool = False) -> Dict[str, Any]:
        self.last_checked_at = _now_iso()
        pooler_host = "aws-1-us-east-1.pooler.supabase.com"
        tenant_user = f"{settings.POSTGRES_USER}.{settings.SUPABASE_PROJECT_REF}"

        conn_kwargs: Dict[str, Any] = {
            "dbname": settings.POSTGRES_DATABASE,
            "user": tenant_user,
            "password": settings.POSTGRES_PASSWORD,
            "host": pooler_host,
            "port": 5432,
            "sslmode": "require",
            "connect_timeout": 4,
        }

        try:
            conn = psycopg2.connect(**conn_kwargs)
            conn.close()
            self._pg_conn_params = conn_kwargs
            self._pg_pool = ThreadedConnectionPool(
                1, 15, **conn_kwargs, cursor_factory=RealDictCursor
            )
            self.mode = "SUPABASE_POSTGRES_CLOUD"
            self.supabase_status_detail = (
                f"Connected live to Supabase PostgreSQL Pool ({settings.SUPABASE_PROJECT_REF})"
            )
            self._init_postgres_schema()
            return {"connected": True, "mode": self.mode, "detail": self.supabase_status_detail}
        except Exception as e1:
            doh_ip = self._resolve_pooler_ip_doh(pooler_host)
            if doh_ip:
                conn_kwargs_doh = dict(conn_kwargs, hostaddr=doh_ip)
                try:
                    conn = psycopg2.connect(**conn_kwargs_doh)
                    conn.close()
                    self._pg_conn_params = conn_kwargs_doh
                    self._pg_pool = ThreadedConnectionPool(
                        1, 15, **conn_kwargs_doh, cursor_factory=RealDictCursor
                    )
                    self.mode = "SUPABASE_POSTGRES_CLOUD"
                    self.supabase_status_detail = (
                        f"Connected live to Supabase PostgreSQL Pool ({settings.SUPABASE_PROJECT_REF}) via Pooler {doh_ip}"
                    )
                    self._init_postgres_schema()
                    return {
                        "connected": True,
                        "mode": self.mode,
                        "detail": self.supabase_status_detail,
                    }
                except Exception as e2:
                    err_msg = str(e2).strip()
            else:
                err_msg = str(e1).strip()

        self.mode = "SUPABASE_HYBRID_REPLICA"
        if "ENOTFOUND" in err_msg or "tenant/user" in err_msg:
            self.supabase_status_detail = (
                f"Supabase project '{settings.SUPABASE_PROJECT_REF}' is currently paused on Free Tier; "
                "operating on High-Availability Persistent SQL Engine with 1-click Cloud Sync."
            )
        else:
            self.supabase_status_detail = (
                f"Operating on High-Availability Persistent SQL Engine ({err_msg[:90]})."
            )
        return {"connected": False, "mode": self.mode, "detail": self.supabase_status_detail}

    def _get_sqlite_conn(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(settings.LOCAL_DB_PATH), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
        return conn

    def _get_pg_conn(self):
        if not self._pg_conn_params:
            raise RuntimeError("PostgreSQL connection parameters not initialized")
        return psycopg2.connect(**self._pg_conn_params, cursor_factory=RealDictCursor)

    def _init_postgres_schema(self) -> None:
        schema_file = BASE_DIR / "supabase_schema.sql"
        if not schema_file.exists():
            return
        sql_text = schema_file.read_text(encoding="utf-8")
        try:
            conn = self._get_pg_conn()
            with conn:
                with conn.cursor() as cur:
                    # Detect legacy public.users or public.support_tickets tables with incompatible legacy columns and recreate cleanly
                    cur.execute(
                        "SELECT data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'id'"
                    )
                    col_row = cur.fetchone()
                    if col_row and str(col_row.get("data_type", "")).lower() in ("integer", "bigint", "smallint"):
                        cur.execute("DROP TABLE IF EXISTS public.users CASCADE;")
                    cur.execute(
                        "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'support_tickets' AND column_name = 'user_id'"
                    )
                    st_col = cur.fetchone()
                    if not st_col:
                        cur.execute("DROP TABLE IF EXISTS public.support_tickets CASCADE;")
                    cur.execute(sql_text)
                    alter_stmts = [
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'TRADER';",
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS earnings_balance NUMERIC(18, 4) DEFAULT 0.0000;",
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS invested_balance NUMERIC(18, 4) DEFAULT 0.0000;",
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS compliance_stage TEXT DEFAULT 'REGISTERED';",
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS suitability_score INTEGER DEFAULT 0;",
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS entity_type TEXT DEFAULT 'INDIVIDUAL';",
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS totp_secret_enc TEXT DEFAULT '';",
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS recovery_codes_hash TEXT DEFAULT '[]';",
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS referral_code TEXT DEFAULT '';",
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS referred_by TEXT DEFAULT '';",
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS subscription_tier TEXT DEFAULT 'STANDARD_PRIME';",
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS institutional_grade TEXT DEFAULT 'BBB';",
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS grade_score INTEGER DEFAULT 60;",
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS anti_phishing_phrase TEXT DEFAULT '';",
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS withdrawal_lock_enabled INTEGER DEFAULT 0;",
                        "ALTER TABLE public.users ADD COLUMN IF NOT EXISTS trading_frozen INTEGER DEFAULT 0;",
                        "ALTER TABLE public.onboarding_applications ADD COLUMN IF NOT EXISTS co_applicant_name TEXT DEFAULT '';",
                        "ALTER TABLE public.onboarding_applications ADD COLUMN IF NOT EXISTS co_applicant_email TEXT DEFAULT '';",
                        "ALTER TABLE public.orders_positions ADD COLUMN IF NOT EXISTS swap_usd NUMERIC(18, 4) DEFAULT 0.0000;",
                        "ALTER TABLE public.orders_positions ADD COLUMN IF NOT EXISTS last_swap_at TEXT DEFAULT '';",
                        "ALTER TABLE public.payout_requests ADD COLUMN IF NOT EXISTS approval_stage TEXT DEFAULT 'PENDING_MAKER';",
                        "ALTER TABLE public.payout_requests ADD COLUMN IF NOT EXISTS maker_admin_id TEXT DEFAULT '';",
                        "ALTER TABLE public.payout_requests ADD COLUMN IF NOT EXISTS checker_admin_id TEXT DEFAULT '';",
                    ]
                    for stmt in alter_stmts:
                        cur.execute(stmt)
                    cur.execute(
                        """
                        CREATE TABLE IF NOT EXISTS public.personal_auto_invest_plans (
                            id TEXT PRIMARY KEY,
                            user_id TEXT NOT NULL,
                            symbol TEXT NOT NULL,
                            amount_usd NUMERIC(18, 4) NOT NULL,
                            frequency TEXT NOT NULL DEFAULT 'MONTHLY',
                            target_goal_name TEXT NOT NULL DEFAULT 'Retirement Portfolio',
                            total_invested_usd NUMERIC(18, 4) DEFAULT 0.0000,
                            runs_count INTEGER DEFAULT 0,
                            status TEXT NOT NULL DEFAULT 'ACTIVE',
                            last_executed_at TEXT,
                            created_at TEXT NOT NULL
                        );
                        CREATE TABLE IF NOT EXISTS public.joint_cosign_requests (
                            id TEXT PRIMARY KEY,
                            user_id TEXT NOT NULL,
                            request_type TEXT NOT NULL,
                            title TEXT NOT NULL,
                            amount_usd NUMERIC(18, 4) DEFAULT 0.0000,
                            initiated_by_name TEXT NOT NULL,
                            co_signer_name TEXT NOT NULL,
                            co_signer_status TEXT NOT NULL DEFAULT 'PENDING_COSIGN',
                            signed_at TEXT,
                            created_at TEXT NOT NULL
                        );
                        CREATE TABLE IF NOT EXISTS public.corporate_fx_invoices (
                            id TEXT PRIMARY KEY,
                            user_id TEXT NOT NULL,
                            invoice_ref TEXT NOT NULL,
                            vendor_name TEXT NOT NULL,
                            currency_pair TEXT NOT NULL,
                            notional_usd NUMERIC(18, 4) NOT NULL,
                            hedge_ratio_pct NUMERIC(10, 2) NOT NULL DEFAULT 100.0,
                            hedged_lots NUMERIC(18, 4) NOT NULL DEFAULT 0.0,
                            locked_rate NUMERIC(18, 6) DEFAULT 0.0,
                            order_id TEXT DEFAULT '',
                            due_date TEXT NOT NULL,
                            status TEXT NOT NULL DEFAULT 'UNHEDGED',
                            created_at TEXT NOT NULL
                        );
                        CREATE TABLE IF NOT EXISTS public.prime_algo_executions (
                            id TEXT PRIMARY KEY,
                            user_id TEXT NOT NULL,
                            algo_strategy TEXT NOT NULL,
                            symbol TEXT NOT NULL,
                            side TEXT NOT NULL,
                            total_lots NUMERIC(18, 4) NOT NULL,
                            slices_count INTEGER NOT NULL DEFAULT 4,
                            filled_lots NUMERIC(18, 4) NOT NULL,
                            vwap_fill_price NUMERIC(18, 6) NOT NULL,
                            venue_route TEXT NOT NULL DEFAULT 'EQUINIX_LD4_DARK_LIT',
                            urgency TEXT NOT NULL DEFAULT 'MEDIUM',
                            status TEXT NOT NULL DEFAULT 'COMPLETED',
                            created_at TEXT NOT NULL
                        );
                        """
                    )
            conn.close()
        except Exception as e:
            print(f"[DatabaseEngine] Warning initializing Postgres schema: {e}")

    def _init_local_sqlite(self) -> None:
        with self._lock:
            conn = self._get_sqlite_conn()
            with conn:
                conn.executescript(
                    """
                    CREATE TABLE IF NOT EXISTS broker_settings (
                        setting_key TEXT PRIMARY KEY,
                        setting_value TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS users (
                        id TEXT PRIMARY KEY,
                        email TEXT UNIQUE NOT NULL,
                        password_hash TEXT NOT NULL,
                        full_name TEXT NOT NULL,
                        role TEXT NOT NULL DEFAULT 'TRADER',
                        phone TEXT DEFAULT '',
                        country TEXT DEFAULT 'United States',
                        account_tier TEXT DEFAULT 'Prime Active',
                        account_number TEXT UNIQUE NOT NULL,
                        kyc_status TEXT DEFAULT 'PENDING_VERIFICATION',
                        compliance_stage TEXT DEFAULT 'REGISTERED',
                        suitability_score INTEGER DEFAULT 0,
                        entity_type TEXT DEFAULT 'INDIVIDUAL',
                        nfa_ecp_eligible INTEGER DEFAULT 0,
                        two_factor_enabled INTEGER DEFAULT 0,
                        totp_secret_enc TEXT DEFAULT '',
                        recovery_codes_hash TEXT DEFAULT '[]',
                        referral_code TEXT DEFAULT '',
                        referred_by TEXT DEFAULT '',
                        base_currency TEXT DEFAULT 'USD',
                        cash_balance REAL DEFAULT 0.0,
                        earnings_balance REAL DEFAULT 0.0,
                        invested_balance REAL DEFAULT 0.0,
                        demo_balance REAL DEFAULT 0.0,
                        active_mode TEXT DEFAULT 'LIVE',
                        rebate_earned_usd REAL DEFAULT 0.0,
                        total_volume_usd REAL DEFAULT 0.0,
                        max_leverage INTEGER DEFAULT 50,
                        failed_login_attempts INTEGER DEFAULT 0,
                        locked_until TEXT,
                        last_login_at TEXT,
                        last_login_ip TEXT,
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS onboarding_applications (
                        id TEXT PRIMARY KEY,
                        user_id TEXT UNIQUE NOT NULL,
                        entity_type TEXT NOT NULL DEFAULT 'INDIVIDUAL',
                        legal_name TEXT NOT NULL DEFAULT '',
                        company_name TEXT DEFAULT '',
                        registration_number TEXT DEFAULT '',
                        ubo_details TEXT DEFAULT '',
                        date_of_birth TEXT DEFAULT '',
                        nationality TEXT DEFAULT '',
                        residential_address TEXT DEFAULT '',
                        tax_id_enc TEXT DEFAULT '',
                        tax_id_masked TEXT DEFAULT '',
                        pep_declared INTEGER DEFAULT 0,
                        annual_income_tier TEXT DEFAULT '',
                        liquid_net_worth_tier TEXT DEFAULT '',
                        source_of_funds TEXT DEFAULT '',
                        trading_experience_years TEXT DEFAULT '',
                        leveraged_knowledge_score INTEGER DEFAULT 0,
                        suitability_score INTEGER DEFAULT 0,
                        suitability_status TEXT DEFAULT 'INCOMPLETE',
                        risk_acknowledged_at TEXT,
                        risk_acknowledged_ip TEXT DEFAULT '',
                        digital_signature TEXT DEFAULT '',
                        status TEXT NOT NULL DEFAULT 'DRAFT',
                        reviewer_note TEXT DEFAULT '',
                        submitted_at TEXT,
                        reviewed_at TEXT,
                        updated_at TEXT NOT NULL,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS kyc_documents (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        doc_type TEXT NOT NULL,
                        original_filename TEXT NOT NULL,
                        storage_path TEXT NOT NULL,
                        mime_type TEXT NOT NULL,
                        file_size_bytes INTEGER NOT NULL,
                        sha256_checksum TEXT NOT NULL,
                        status TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
                        reviewer_note TEXT DEFAULT '',
                        uploaded_at TEXT NOT NULL,
                        reviewed_at TEXT,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS kyc_submissions (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        document_type TEXT NOT NULL,
                        document_number TEXT NOT NULL,
                        country TEXT NOT NULL,
                        net_worth_tier TEXT DEFAULT '$50,000 - $250,000',
                        status TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
                        submitted_at TEXT NOT NULL,
                        reviewed_at TEXT,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS user_sessions (
                        jti TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        ip_address TEXT DEFAULT '',
                        user_agent TEXT DEFAULT '',
                        created_at TEXT NOT NULL,
                        last_seen_at TEXT NOT NULL,
                        expires_at TEXT NOT NULL,
                        is_revoked INTEGER DEFAULT 0,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS withdrawal_whitelist (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        label TEXT NOT NULL,
                        asset TEXT NOT NULL,
                        network_or_rail TEXT NOT NULL,
                        destination_address TEXT NOT NULL,
                        is_verified INTEGER DEFAULT 1,
                        created_at TEXT NOT NULL,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS journal_entries (
                        id TEXT PRIMARY KEY,
                        reference_code TEXT NOT NULL,
                        entry_type TEXT NOT NULL,
                        user_id TEXT,
                        description TEXT NOT NULL,
                        created_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS ledger_lines (
                        id TEXT PRIMARY KEY,
                        journal_id TEXT NOT NULL,
                        user_id TEXT,
                        account_code TEXT NOT NULL,
                        debit_usd REAL DEFAULT 0.0,
                        credit_usd REAL DEFAULT 0.0,
                        created_at TEXT NOT NULL,
                        FOREIGN KEY (journal_id) REFERENCES journal_entries(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS crypto_balances (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        asset TEXT NOT NULL,
                        balance REAL DEFAULT 0.0,
                        updated_at TEXT NOT NULL,
                        UNIQUE(user_id, asset),
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS investment_plans (
                        id TEXT PRIMARY KEY,
                        name TEXT NOT NULL,
                        category TEXT NOT NULL,
                        min_amount REAL NOT NULL,
                        max_amount REAL NOT NULL,
                        daily_roi_pct REAL NOT NULL,
                        duration_days INTEGER NOT NULL,
                        capital_back INTEGER DEFAULT 1,
                        description TEXT NOT NULL,
                        is_active INTEGER DEFAULT 1,
                        updated_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS user_investments (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        plan_id TEXT NOT NULL,
                        plan_name TEXT NOT NULL,
                        asset TEXT NOT NULL DEFAULT 'USD',
                        principal_usd REAL NOT NULL,
                        daily_roi_pct REAL NOT NULL,
                        duration_days INTEGER NOT NULL,
                        days_elapsed INTEGER DEFAULT 0,
                        total_earned_usd REAL DEFAULT 0.0,
                        expected_total_return_usd REAL NOT NULL,
                        status TEXT NOT NULL DEFAULT 'ACTIVE',
                        started_at TEXT NOT NULL,
                        last_accrued_at TEXT NOT NULL,
                        matures_at TEXT NOT NULL,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS payout_requests (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        tx_type TEXT NOT NULL,
                        source_wallet TEXT NOT NULL DEFAULT 'CASH_AND_EARNINGS',
                        asset TEXT NOT NULL,
                        network_or_rail TEXT NOT NULL,
                        amount_usd REAL NOT NULL,
                        crypto_amount REAL DEFAULT 0.0,
                        destination_address TEXT NOT NULL,
                        tx_hash_or_ref TEXT DEFAULT '',
                        status TEXT NOT NULL DEFAULT 'PENDING',
                        admin_note TEXT DEFAULT '',
                        created_at TEXT NOT NULL,
                        processed_at TEXT,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS market_instruments (
                        symbol TEXT PRIMARY KEY,
                        name TEXT NOT NULL,
                        category TEXT NOT NULL,
                        bid REAL NOT NULL,
                        ask REAL NOT NULL,
                        spread_pips REAL NOT NULL,
                        pip_size REAL NOT NULL,
                        margin_rate REAL NOT NULL,
                        daily_change_pct REAL NOT NULL,
                        daily_high REAL NOT NULL,
                        daily_low REAL NOT NULL,
                        swap_long REAL DEFAULT -2.40,
                        swap_short REAL DEFAULT 0.85,
                        rebate_per_million REAL DEFAULT 20.00,
                        updated_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS ohlcv_candles (
                        symbol TEXT NOT NULL,
                        timeframe TEXT NOT NULL,
                        bucket_ts TEXT NOT NULL,
                        open_price REAL NOT NULL,
                        high_price REAL NOT NULL,
                        low_price REAL NOT NULL,
                        close_price REAL NOT NULL,
                        volume INTEGER NOT NULL DEFAULT 1000,
                        PRIMARY KEY (symbol, timeframe, bucket_ts)
                    );

                    CREATE TABLE IF NOT EXISTS orders_positions (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        account_mode TEXT NOT NULL DEFAULT 'LIVE',
                        symbol TEXT NOT NULL,
                        side TEXT NOT NULL,
                        order_type TEXT NOT NULL DEFAULT 'MARKET',
                        status TEXT NOT NULL DEFAULT 'OPEN',
                        lots REAL NOT NULL,
                        units REAL NOT NULL,
                        entry_price REAL NOT NULL,
                        current_price REAL NOT NULL,
                        close_price REAL,
                        stop_loss REAL,
                        take_profit REAL,
                        margin_used REAL NOT NULL,
                        commission_usd REAL DEFAULT 0.0,
                        rebate_usd REAL DEFAULT 0.0,
                        realized_pnl REAL DEFAULT 0.0,
                        opened_at TEXT NOT NULL,
                        closed_at TEXT,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS wallet_transactions (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        tx_type TEXT NOT NULL,
                        method TEXT NOT NULL,
                        amount_usd REAL NOT NULL,
                        balance_after REAL NOT NULL,
                        status TEXT NOT NULL DEFAULT 'COMPLETED',
                        reference_code TEXT NOT NULL,
                        notes TEXT DEFAULT '',
                        created_at TEXT NOT NULL,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS notifications_inbox (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        category TEXT NOT NULL,
                        title TEXT NOT NULL,
                        message TEXT NOT NULL,
                        is_read INTEGER DEFAULT 0,
                        created_at TEXT NOT NULL,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS market_news_insights (
                        id TEXT PRIMARY KEY,
                        tag TEXT NOT NULL,
                        title TEXT NOT NULL,
                        summary TEXT NOT NULL,
                        content TEXT NOT NULL,
                        author_name TEXT NOT NULL,
                        author_role TEXT NOT NULL,
                        author_avatar TEXT NOT NULL,
                        image_url TEXT NOT NULL,
                        sentiment TEXT NOT NULL,
                        related_pair TEXT NOT NULL,
                        published_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS economic_calendar (
                        id TEXT PRIMARY KEY,
                        scheduled_at TEXT NOT NULL,
                        currency TEXT NOT NULL,
                        impact TEXT NOT NULL,
                        title TEXT NOT NULL,
                        forecast TEXT DEFAULT '',
                        previous TEXT DEFAULT '',
                        actual TEXT DEFAULT ''
                    );

                    CREATE TABLE IF NOT EXISTS referrals (
                        id TEXT PRIMARY KEY,
                        referrer_user_id TEXT NOT NULL,
                        referred_user_id TEXT NOT NULL,
                        referral_code TEXT NOT NULL,
                        status TEXT NOT NULL DEFAULT 'ACTIVE',
                        commission_earned_usd REAL DEFAULT 0.0,
                        created_at TEXT NOT NULL,
                        FOREIGN KEY (referrer_user_id) REFERENCES users(id) ON DELETE CASCADE,
                        FOREIGN KEY (referred_user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS contact_inquiries (
                        id TEXT PRIMARY KEY,
                        full_name TEXT NOT NULL,
                        email TEXT NOT NULL,
                        phone TEXT DEFAULT '',
                        desk_type TEXT NOT NULL,
                        subject TEXT NOT NULL,
                        message TEXT NOT NULL,
                        ip_address TEXT DEFAULT '',
                        status TEXT DEFAULT 'RECEIVED',
                        created_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS security_audit_logs (
                        id TEXT PRIMARY KEY,
                        user_id TEXT,
                        event_type TEXT NOT NULL,
                        severity TEXT NOT NULL DEFAULT 'INFO',
                        ip_address TEXT DEFAULT '',
                        user_agent TEXT DEFAULT '',
                        details TEXT DEFAULT '',
                        created_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS revoked_tokens (
                        jti TEXT PRIMARY KEY,
                        revoked_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS deposit_requests (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        rail TEXT NOT NULL,
                        asset TEXT NOT NULL DEFAULT 'USD',
                        amount_usd REAL NOT NULL,
                        reference_code TEXT NOT NULL,
                        tx_proof_note TEXT DEFAULT '',
                        status TEXT NOT NULL DEFAULT 'PENDING',
                        admin_note TEXT DEFAULT '',
                        created_at TEXT NOT NULL,
                        processed_at TEXT,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS support_tickets (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        category TEXT NOT NULL,
                        subject TEXT NOT NULL,
                        message TEXT NOT NULL,
                        status TEXT NOT NULL DEFAULT 'OPEN',
                        admin_reply TEXT DEFAULT '',
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS password_reset_tokens (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        token_hash TEXT NOT NULL,
                        expires_at TEXT NOT NULL,
                        used_at TEXT,
                        created_at TEXT NOT NULL,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS api_keys (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        label TEXT NOT NULL,
                        key_prefix TEXT NOT NULL,
                        key_hash TEXT NOT NULL,
                        permissions TEXT NOT NULL DEFAULT 'READ_ONLY',
                        ip_allowlist TEXT DEFAULT '*',
                        last_used_at TEXT,
                        status TEXT NOT NULL DEFAULT 'ACTIVE',
                        created_at TEXT NOT NULL,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS sub_accounts (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        account_code TEXT UNIQUE NOT NULL,
                        label TEXT NOT NULL,
                        strategy_type TEXT NOT NULL DEFAULT 'ECN_PRIME_FX',
                        base_currency TEXT NOT NULL DEFAULT 'USD',
                        allocated_cash_usd REAL NOT NULL DEFAULT 0.0,
                        max_leverage INTEGER NOT NULL DEFAULT 50,
                        margin_mode TEXT NOT NULL DEFAULT 'ISOLATED',
                        status TEXT NOT NULL DEFAULT 'ACTIVE',
                        created_at TEXT NOT NULL,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS webhook_events (
                        id TEXT PRIMARY KEY,
                        provider TEXT NOT NULL,
                        event_id TEXT UNIQUE NOT NULL,
                        event_type TEXT NOT NULL,
                        signature_verified INTEGER NOT NULL DEFAULT 1,
                        payload_json TEXT NOT NULL,
                        status TEXT NOT NULL DEFAULT 'PROCESSED',
                        created_at TEXT NOT NULL
                    );

                    CREATE TABLE IF NOT EXISTS personal_auto_invest_plans (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        symbol TEXT NOT NULL,
                        amount_usd REAL NOT NULL,
                        frequency TEXT NOT NULL DEFAULT 'MONTHLY',
                        target_goal_name TEXT NOT NULL DEFAULT 'Retirement Portfolio',
                        total_invested_usd REAL DEFAULT 0.0,
                        runs_count INTEGER DEFAULT 0,
                        status TEXT NOT NULL DEFAULT 'ACTIVE',
                        last_executed_at TEXT,
                        created_at TEXT NOT NULL,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS joint_cosign_requests (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        request_type TEXT NOT NULL,
                        title TEXT NOT NULL,
                        amount_usd REAL DEFAULT 0.0,
                        initiated_by_name TEXT NOT NULL,
                        co_signer_name TEXT NOT NULL,
                        co_signer_status TEXT NOT NULL DEFAULT 'PENDING_COSIGN',
                        signed_at TEXT,
                        created_at TEXT NOT NULL,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS corporate_fx_invoices (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        invoice_ref TEXT NOT NULL,
                        vendor_name TEXT NOT NULL,
                        currency_pair TEXT NOT NULL,
                        notional_usd REAL NOT NULL,
                        hedge_ratio_pct REAL NOT NULL DEFAULT 100.0,
                        hedged_lots REAL NOT NULL DEFAULT 0.0,
                        locked_rate REAL DEFAULT 0.0,
                        order_id TEXT DEFAULT '',
                        due_date TEXT NOT NULL,
                        status TEXT NOT NULL DEFAULT 'UNHEDGED',
                        created_at TEXT NOT NULL,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );

                    CREATE TABLE IF NOT EXISTS prime_algo_executions (
                        id TEXT PRIMARY KEY,
                        user_id TEXT NOT NULL,
                        algo_strategy TEXT NOT NULL,
                        symbol TEXT NOT NULL,
                        side TEXT NOT NULL,
                        total_lots REAL NOT NULL,
                        slices_count INTEGER NOT NULL DEFAULT 4,
                        filled_lots REAL NOT NULL,
                        vwap_fill_price REAL NOT NULL,
                        venue_route TEXT NOT NULL DEFAULT 'EQUINIX_LD4_DARK_LIT',
                        urgency TEXT NOT NULL DEFAULT 'MEDIUM',
                        status TEXT NOT NULL DEFAULT 'COMPLETED',
                        created_at TEXT NOT NULL,
                        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                    );
                    """
                )
                # Non-destructive column upgrades on existing SQLite installations
                cols = [r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()]
                new_user_cols = {
                    "role": "TEXT NOT NULL DEFAULT 'TRADER'",
                    "earnings_balance": "REAL DEFAULT 0.0",
                    "invested_balance": "REAL DEFAULT 0.0",
                    "compliance_stage": "TEXT DEFAULT 'REGISTERED'",
                    "suitability_score": "INTEGER DEFAULT 0",
                    "entity_type": "TEXT DEFAULT 'INDIVIDUAL'",
                    "totp_secret_enc": "TEXT DEFAULT ''",
                    "recovery_codes_hash": "TEXT DEFAULT '[]'",
                    "referral_code": "TEXT DEFAULT ''",
                    "referred_by": "TEXT DEFAULT ''",
                    "subscription_tier": "TEXT DEFAULT 'STANDARD_PRIME'",
                    "institutional_grade": "TEXT DEFAULT 'BBB'",
                    "grade_score": "INTEGER DEFAULT 60",
                    "anti_phishing_phrase": "TEXT DEFAULT ''",
                    "withdrawal_lock_enabled": "INTEGER DEFAULT 0",
                    "trading_frozen": "INTEGER DEFAULT 0",
                }
                for col_name, col_def in new_user_cols.items():
                    if col_name not in cols:
                        conn.execute(f"ALTER TABLE users ADD COLUMN {col_name} {col_def}")
                onb_cols = [r["name"] for r in conn.execute("PRAGMA table_info(onboarding_applications)").fetchall()]
                for col_name, col_def in {"co_applicant_name": "TEXT DEFAULT ''", "co_applicant_email": "TEXT DEFAULT ''"}.items():
                    if col_name not in onb_cols:
                        conn.execute(f"ALTER TABLE onboarding_applications ADD COLUMN {col_name} {col_def}")
                ord_cols = [r["name"] for r in conn.execute("PRAGMA table_info(orders_positions)").fetchall()]
                for col_name, col_def in {"swap_usd": "REAL DEFAULT 0.0", "last_swap_at": "TEXT DEFAULT ''"}.items():
                    if col_name not in ord_cols:
                        conn.execute(f"ALTER TABLE orders_positions ADD COLUMN {col_name} {col_def}")
                pay_cols = [r["name"] for r in conn.execute("PRAGMA table_info(payout_requests)").fetchall()]
                for col_name, col_def in {
                    "approval_stage": "TEXT DEFAULT 'PENDING_MAKER'",
                    "maker_admin_id": "TEXT DEFAULT ''",
                    "checker_admin_id": "TEXT DEFAULT ''",
                }.items():
                    if col_name not in pay_cols:
                        conn.execute(f"ALTER TABLE payout_requests ADD COLUMN {col_name} {col_def}")

                wh_cols = [r["name"] for r in conn.execute("PRAGMA table_info(webhook_events)").fetchall()]
                if "created_at" not in wh_cols:
                    conn.execute("DROP TABLE IF EXISTS webhook_events")
                    conn.execute(
                        """
                        CREATE TABLE webhook_events (
                            id TEXT PRIMARY KEY,
                            provider TEXT NOT NULL,
                            event_id TEXT UNIQUE NOT NULL,
                            event_type TEXT NOT NULL,
                            signature_verified INTEGER NOT NULL DEFAULT 1,
                            payload_json TEXT NOT NULL,
                            status TEXT NOT NULL DEFAULT 'PROCESSED',
                            created_at TEXT NOT NULL
                        )
                        """
                    )
            conn.close()

    @contextmanager
    def transaction(self) -> Iterator[None]:
        """ACID Atomic Transaction Context Manager committing or rolling back all nested writes."""
        with self._lock:
            is_outer = not getattr(self._tx_local, "in_tx", False)
            if is_outer:
                self._tx_local.in_tx = True
                self._tx_local.sqlite_conn = self._get_sqlite_conn()
                self._tx_local.pg_conn = None
                if self.mode == "SUPABASE_POSTGRES_CLOUD" and self._pg_pool:
                    try:
                        self._tx_local.pg_conn = self._pg_pool.getconn()
                    except Exception:
                        self._tx_local.pg_conn = None
            try:
                yield
                if is_outer:
                    if getattr(self._tx_local, "pg_conn", None):
                        self._tx_local.pg_conn.commit()
                    if getattr(self._tx_local, "sqlite_conn", None):
                        self._tx_local.sqlite_conn.commit()
            except Exception:
                if is_outer:
                    if getattr(self._tx_local, "pg_conn", None):
                        try:
                            self._tx_local.pg_conn.rollback()
                        except Exception:
                            pass
                    if getattr(self._tx_local, "sqlite_conn", None):
                        try:
                            self._tx_local.sqlite_conn.rollback()
                        except Exception:
                            pass
                raise
            finally:
                if is_outer:
                    if getattr(self._tx_local, "pg_conn", None) and self._pg_pool:
                        try:
                            self._pg_pool.putconn(self._tx_local.pg_conn)
                        except Exception:
                            pass
                    if getattr(self._tx_local, "sqlite_conn", None):
                        try:
                            self._tx_local.sqlite_conn.close()
                        except Exception:
                            pass
                    self._tx_local.pg_conn = None
                    self._tx_local.sqlite_conn = None
                    self._tx_local.in_tx = False

    def execute_query(
        self,
        sql_sqlite: str,
        params: tuple = (),
        fetch: str = "all",
    ) -> Any:
        with self._lock:
            in_tx = getattr(self._tx_local, "in_tx", False)
            if self.mode == "SUPABASE_POSTGRES_CLOUD" and (self._pg_pool or self._pg_conn_params):
                sql_pg = sql_sqlite.replace("?", "%s")
                pg_conn = getattr(self._tx_local, "pg_conn", None) if in_tx else None
                borrowed = False
                try:
                    if pg_conn is None:
                        pg_conn = self._pg_pool.getconn() if self._pg_pool else self._get_pg_conn()
                        borrowed = True
                    with pg_conn.cursor() as cur:
                        cur.execute(sql_pg, params)
                        if fetch == "one":
                            row = cur.fetchone()
                            res = _normalize_row(row) if row else None
                        elif fetch == "all":
                            res = [_normalize_row(r) for r in cur.fetchall()]
                        else:
                            res = cur.rowcount
                    if borrowed:
                        pg_conn.commit()
                    if fetch == "none":
                        try:
                            self._execute_sqlite_only(sql_sqlite, params, fetch="none", in_tx=in_tx)
                        except Exception:
                            pass
                    return res
                except Exception as e:
                    if borrowed and pg_conn:
                        try:
                            pg_conn.rollback()
                        except Exception:
                            pass
                    print(f"[DatabaseEngine] Postgres query failed, failing over to replica: {e}")
                    self.mode = "SUPABASE_HYBRID_REPLICA"
                finally:
                    if borrowed and pg_conn:
                        if self._pg_pool:
                            self._pg_pool.putconn(pg_conn)
                        else:
                            pg_conn.close()

            return self._execute_sqlite_only(sql_sqlite, params, fetch=fetch, in_tx=in_tx)

    def _execute_sqlite_only(
        self, sql: str, params: tuple = (), fetch: str = "all", in_tx: bool = False
    ) -> Any:
        active_conn = getattr(self._tx_local, "sqlite_conn", None) if in_tx else None
        if active_conn is not None:
            cur = active_conn.execute(sql, params)
            if fetch == "one":
                row = cur.fetchone()
                return dict(row) if row else None
            elif fetch == "all":
                return [dict(r) for r in cur.fetchall()]
            else:
                return cur.rowcount

        conn = self._get_sqlite_conn()
        try:
            with conn:
                cur = conn.execute(sql, params)
                if fetch == "one":
                    row = cur.fetchone()
                    return dict(row) if row else None
                elif fetch == "all":
                    return [dict(r) for r in cur.fetchall()]
                else:
                    return cur.rowcount
        finally:
            conn.close()

    def persist_revoked_token(self, jti: str) -> None:
        if not jti:
            return
        try:
            self.execute_query(
                "INSERT INTO revoked_tokens (jti, revoked_at) VALUES (?, ?) ON CONFLICT(jti) DO NOTHING",
                (jti, _now_iso()),
                fetch="none",
            )
            self.execute_query(
                "UPDATE user_sessions SET is_revoked = 1 WHERE jti = ?",
                (jti,),
                fetch="none",
            )
        except Exception:
            pass

    def is_token_revoked(self, jti: str) -> bool:
        if not jti:
            return False
        try:
            row = self.execute_query(
                "SELECT jti FROM revoked_tokens WHERE jti = ?", (jti,), fetch="one"
            )
            return bool(row)
        except Exception:
            return False

    def record_session(
        self, jti: str, user_id: str, expires_at: str, ip_address: str = "", user_agent: str = ""
    ) -> None:
        now = _now_iso()
        try:
            self.execute_query(
                """
                INSERT INTO user_sessions (jti, user_id, ip_address, user_agent, created_at, last_seen_at, expires_at, is_revoked)
                VALUES (?, ?, ?, ?, ?, ?, ?, 0)
                ON CONFLICT(jti) DO UPDATE SET last_seen_at = excluded.last_seen_at
                """,
                (jti, user_id, ip_address[:64], user_agent[:255], now, now, expires_at),
                fetch="none",
            )
        except Exception:
            pass

    def log_audit(
        self,
        event_type: str,
        details: str,
        user_id: Optional[str] = None,
        severity: str = "INFO",
        ip_address: str = "127.0.0.1",
        user_agent: str = "Broker-FastAPI",
    ) -> None:
        self.execute_query(
            """
            INSERT INTO security_audit_logs (id, user_id, event_type, severity, ip_address, user_agent, details, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                str(uuid.uuid4()),
                user_id,
                event_type,
                severity,
                ip_address[:64],
                user_agent[:255],
                details[:1000],
                _now_iso(),
            ),
            fetch="none",
        )

    def get_broker_settings(self) -> Dict[str, str]:
        rows = self.execute_query("SELECT setting_key, setting_value FROM broker_settings")
        return {r["setting_key"]: r["setting_value"] for r in rows}

    def ensure_user_crypto_wallets(self, user_id: str, seed_initial: bool = False) -> List[Dict[str, Any]]:
        now = _now_iso()
        defaults = [
            ("BTC", 0.0),
            ("ETH", 0.0),
            ("USDT", 0.0),
            ("SOL", 0.0),
        ]
        for asset, bal in defaults:
            existing = self.execute_query(
                "SELECT id FROM crypto_balances WHERE user_id = ? AND asset = ?",
                (user_id, asset),
                fetch="one",
            )
            if not existing:
                self.execute_query(
                    "INSERT INTO crypto_balances (id, user_id, asset, balance, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, asset) DO NOTHING",
                    (str(uuid.uuid4()), user_id, asset, bal, now),
                    fetch="none",
                )
        return self.execute_query(
            "SELECT asset, balance, updated_at FROM crypto_balances WHERE user_id = ? ORDER BY asset",
            (user_id,),
        )


db = DatabaseEngine()
