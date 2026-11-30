-- =============================================================================
-- COMMERCIAL INSTITUTIONAL MULTI-ASSET BROKERAGE — POSTGRESQL / SUPABASE SCHEMA
-- Project Reference: vzklbpudzszvzqdltmnv (https://vzklbpudzszvzqdltmnv.supabase.co)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. WHITE-LABEL COMPANY, THEME & PAYMENT RAILS SETTINGS
CREATE TABLE IF NOT EXISTS public.broker_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. USERS, ROLES, COMPLIANCE STATE & TOTP 2FA
CREATE TABLE IF NOT EXISTS public.users (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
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
    cash_balance NUMERIC(18, 4) DEFAULT 0.0000,
    earnings_balance NUMERIC(18, 4) DEFAULT 0.0000,
    invested_balance NUMERIC(18, 4) DEFAULT 0.0000,
    demo_balance NUMERIC(18, 4) DEFAULT 0.0000,
    active_mode TEXT DEFAULT 'LIVE',
    rebate_earned_usd NUMERIC(18, 4) DEFAULT 0.0000,
    total_volume_usd NUMERIC(18, 2) DEFAULT 0.00,
    max_leverage INTEGER DEFAULT 50,
    failed_login_attempts INTEGER DEFAULT 0,
    locked_until TIMESTAMPTZ,
    last_login_at TIMESTAMPTZ,
    last_login_ip TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. MULTI-STEP INSTITUTIONAL & RETAIL ONBOARDING APPLICATIONS
CREATE TABLE IF NOT EXISTS public.onboarding_applications (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT UNIQUE NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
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
    risk_acknowledged_at TIMESTAMPTZ,
    risk_acknowledged_ip TEXT DEFAULT '',
    digital_signature TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'DRAFT',
    reviewer_note TEXT DEFAULT '',
    submitted_at TIMESTAMPTZ,
    reviewed_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. PRIVATE KYC VERIFICATION DOCUMENT UPLOADS
CREATE TABLE IF NOT EXISTS public.kyc_documents (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    doc_type TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size_bytes INTEGER NOT NULL,
    sha256_checksum TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
    reviewer_note TEXT DEFAULT '',
    uploaded_at TIMESTAMPTZ DEFAULT NOW(),
    reviewed_at TIMESTAMPTZ
);

-- 5. LEGACY / SUMMARY KYC SUBMISSIONS
CREATE TABLE IF NOT EXISTS public.kyc_submissions (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    document_type TEXT NOT NULL,
    document_number TEXT NOT NULL,
    country TEXT NOT NULL,
    net_worth_tier TEXT DEFAULT '$50,000 - $250,000',
    status TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
    submitted_at TIMESTAMPTZ DEFAULT NOW(),
    reviewed_at TIMESTAMPTZ
);

-- 6. ACTIVE SESSIONS & DEVICE TRACKING
CREATE TABLE IF NOT EXISTS public.user_sessions (
    jti TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    ip_address TEXT DEFAULT '',
    user_agent TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    is_revoked INTEGER DEFAULT 0
);

-- 7. WITHDRAWAL DESTINATION WHITELIST
CREATE TABLE IF NOT EXISTS public.withdrawal_whitelist (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    asset TEXT NOT NULL,
    network_or_rail TEXT NOT NULL,
    destination_address TEXT NOT NULL,
    is_verified INTEGER DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 8. DOUBLE-ENTRY GENERAL LEDGER
CREATE TABLE IF NOT EXISTS public.journal_entries (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    reference_code TEXT NOT NULL,
    entry_type TEXT NOT NULL,
    user_id TEXT,
    description TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.ledger_lines (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    journal_id TEXT NOT NULL REFERENCES public.journal_entries(id) ON DELETE CASCADE,
    user_id TEXT,
    account_code TEXT NOT NULL,
    debit_usd NUMERIC(18, 4) DEFAULT 0.0000,
    credit_usd NUMERIC(18, 4) DEFAULT 0.0000,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 9. MULTI-CURRENCY & CRYPTO SPOT BALANCES (BTC, ETH, USDT, SOL)
CREATE TABLE IF NOT EXISTS public.crypto_balances (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    asset TEXT NOT NULL,
    balance NUMERIC(18, 8) DEFAULT 0.00000000,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE(user_id, asset)
);

-- 10. MANAGED INVESTMENT & COPY-TRADING PLANS
CREATE TABLE IF NOT EXISTS public.investment_plans (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    min_amount NUMERIC(18, 2) NOT NULL,
    max_amount NUMERIC(18, 2) NOT NULL,
    daily_roi_pct NUMERIC(8, 3) NOT NULL,
    duration_days INTEGER NOT NULL,
    capital_back INTEGER DEFAULT 1,
    description TEXT NOT NULL,
    is_active INTEGER DEFAULT 1,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 11. CUSTOMER ACTIVE INVESTMENTS & ROI ACCRUALS
CREATE TABLE IF NOT EXISTS public.user_investments (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    plan_id TEXT NOT NULL,
    plan_name TEXT NOT NULL,
    asset TEXT NOT NULL DEFAULT 'USD',
    principal_usd NUMERIC(18, 4) NOT NULL,
    daily_roi_pct NUMERIC(8, 3) NOT NULL,
    duration_days INTEGER NOT NULL,
    days_elapsed INTEGER DEFAULT 0,
    total_earned_usd NUMERIC(18, 4) DEFAULT 0.0000,
    expected_total_return_usd NUMERIC(18, 4) NOT NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    started_at TIMESTAMPTZ DEFAULT NOW(),
    last_accrued_at TIMESTAMPTZ DEFAULT NOW(),
    matures_at TIMESTAMPTZ NOT NULL
);

-- 12. CUSTOMER DEPOSIT & EARNING PAYOUT / WITHDRAWAL QUEUE
CREATE TABLE IF NOT EXISTS public.payout_requests (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    tx_type TEXT NOT NULL CHECK (tx_type IN ('DEPOSIT', 'WITHDRAWAL')),
    source_wallet TEXT NOT NULL DEFAULT 'CASH_AND_EARNINGS',
    asset TEXT NOT NULL,
    network_or_rail TEXT NOT NULL,
    amount_usd NUMERIC(18, 4) NOT NULL,
    crypto_amount NUMERIC(18, 8) DEFAULT 0.00000000,
    destination_address TEXT NOT NULL,
    tx_hash_or_ref TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'PAID', 'REJECTED')),
    admin_note TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    processed_at TIMESTAMPTZ
);

-- 13. LIVE FOREX, CRYPTO & COMMODITY INSTRUMENTS
CREATE TABLE IF NOT EXISTS public.market_instruments (
    symbol TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    bid NUMERIC(18, 6) NOT NULL,
    ask NUMERIC(18, 6) NOT NULL,
    spread_pips NUMERIC(10, 2) NOT NULL,
    pip_size NUMERIC(10, 6) NOT NULL,
    margin_rate NUMERIC(6, 4) NOT NULL,
    daily_change_pct NUMERIC(8, 3) NOT NULL,
    daily_high NUMERIC(18, 6) NOT NULL,
    daily_low NUMERIC(18, 6) NOT NULL,
    swap_long NUMERIC(10, 2) DEFAULT -2.40,
    swap_short NUMERIC(10, 2) DEFAULT 0.85,
    rebate_per_million NUMERIC(10, 2) DEFAULT 20.00,
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 14. PERSISTED OHLCV CANDLES
CREATE TABLE IF NOT EXISTS public.ohlcv_candles (
    symbol TEXT NOT NULL,
    timeframe TEXT NOT NULL,
    bucket_ts TEXT NOT NULL,
    open_price NUMERIC(18, 6) NOT NULL,
    high_price NUMERIC(18, 6) NOT NULL,
    low_price NUMERIC(18, 6) NOT NULL,
    close_price NUMERIC(18, 6) NOT NULL,
    volume INTEGER NOT NULL DEFAULT 1000,
    PRIMARY KEY (symbol, timeframe, bucket_ts)
);

-- 15. ORDERS & POSITIONS
CREATE TABLE IF NOT EXISTS public.orders_positions (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    account_mode TEXT NOT NULL DEFAULT 'LIVE',
    symbol TEXT NOT NULL,
    side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
    order_type TEXT NOT NULL DEFAULT 'MARKET' CHECK (order_type IN ('MARKET', 'LIMIT', 'STOP')),
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'PENDING', 'CLOSED', 'CANCELLED')),
    lots NUMERIC(12, 2) NOT NULL CHECK (lots > 0),
    units NUMERIC(18, 2) NOT NULL,
    entry_price NUMERIC(18, 6) NOT NULL,
    current_price NUMERIC(18, 6) NOT NULL,
    close_price NUMERIC(18, 6),
    stop_loss NUMERIC(18, 6),
    take_profit NUMERIC(18, 6),
    margin_used NUMERIC(18, 4) NOT NULL,
    commission_usd NUMERIC(12, 4) DEFAULT 0.0000,
    rebate_usd NUMERIC(12, 4) DEFAULT 0.0000,
    realized_pnl NUMERIC(18, 4) DEFAULT 0.0000,
    opened_at TIMESTAMPTZ DEFAULT NOW(),
    closed_at TIMESTAMPTZ
);

-- 16. WALLET & TREASURY LEDGER TRANSACTIONS
CREATE TABLE IF NOT EXISTS public.wallet_transactions (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    tx_type TEXT NOT NULL,
    method TEXT NOT NULL,
    amount_usd NUMERIC(18, 4) NOT NULL,
    balance_after NUMERIC(18, 4) NOT NULL,
    status TEXT NOT NULL DEFAULT 'COMPLETED',
    reference_code TEXT NOT NULL,
    notes TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 17. NOTIFICATIONS & CLIENT INBOX
CREATE TABLE IF NOT EXISTS public.notifications_inbox (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    is_read INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 18. MARKET RESEARCH, FX SIGNALS & NEWS
CREATE TABLE IF NOT EXISTS public.market_news_insights (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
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
    published_at TIMESTAMPTZ DEFAULT NOW()
);

-- 19. MACRO ECONOMIC CALENDAR EVENTS
CREATE TABLE IF NOT EXISTS public.economic_calendar (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    scheduled_at TEXT NOT NULL,
    currency TEXT NOT NULL,
    impact TEXT NOT NULL,
    title TEXT NOT NULL,
    forecast TEXT DEFAULT '',
    previous TEXT DEFAULT '',
    actual TEXT DEFAULT ''
);

-- 20. CLIENT AFFILIATE / INTRODUCING BROKER REFERRALS
CREATE TABLE IF NOT EXISTS public.referrals (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    referrer_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    referred_user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    referral_code TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    commission_earned_usd NUMERIC(18, 4) DEFAULT 0.0000,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 21. INSTITUTIONAL & CLIENT DESK INQUIRIES
CREATE TABLE IF NOT EXISTS public.contact_inquiries (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    full_name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT DEFAULT '',
    desk_type TEXT NOT NULL,
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    ip_address TEXT DEFAULT '',
    status TEXT DEFAULT 'RECEIVED',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 22. SECURITY & COMPLIANCE AUDIT TRAIL
CREATE TABLE IF NOT EXISTS public.security_audit_logs (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT,
    event_type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'INFO',
    ip_address TEXT DEFAULT '',
    user_agent TEXT DEFAULT '',
    details TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 23. PERSISTENT REVOKED JWT SESSION TOKENS
CREATE TABLE IF NOT EXISTS public.revoked_tokens (
    jti TEXT PRIMARY KEY,
    revoked_at TIMESTAMPTZ DEFAULT NOW()
);

-- 24. CLIENT DEPOSIT CONFIRMATION TICKETS
CREATE TABLE IF NOT EXISTS public.deposit_requests (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    rail TEXT NOT NULL,
    asset TEXT NOT NULL DEFAULT 'USD',
    amount_usd NUMERIC(18, 4) NOT NULL,
    reference_code TEXT NOT NULL,
    tx_proof_note TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'PENDING',
    admin_note TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    processed_at TIMESTAMPTZ
);

-- 25. AUTHENTICATED CLIENT SUPPORT & DISPUTE TICKETS
CREATE TABLE IF NOT EXISTS public.support_tickets (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    category TEXT NOT NULL,
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'OPEN',
    admin_reply TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- 26. TIME-LIMITED PASSWORD RECOVERY TOKENS
CREATE TABLE IF NOT EXISTS public.password_reset_tokens (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 27. PROGRAMMATIC INSTITUTIONAL HMAC API KEYS
CREATE TABLE IF NOT EXISTS public.api_keys (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL,
    permissions TEXT NOT NULL DEFAULT 'READ_ONLY',
    ip_allowlist TEXT NOT NULL DEFAULT '*',
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    last_used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 28. SEGREGATED INSTITUTIONAL SUB-ACCOUNTS
CREATE TABLE IF NOT EXISTS public.sub_accounts (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    account_code TEXT UNIQUE NOT NULL,
    label TEXT NOT NULL,
    strategy_type TEXT NOT NULL DEFAULT 'MULTI_ASSET',
    base_currency TEXT NOT NULL DEFAULT 'USD',
    allocated_cash_usd NUMERIC(18, 4) NOT NULL DEFAULT 0.0,
    margin_mode TEXT NOT NULL DEFAULT 'ISOLATED',
    max_leverage INTEGER NOT NULL DEFAULT 20,
    status TEXT NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 29. CRYPTOGRAPHICALLY VERIFIED EXTERNAL WEBHOOK EVENTS
CREATE TABLE IF NOT EXISTS public.webhook_events (
    id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    provider TEXT NOT NULL,
    event_id TEXT UNIQUE NOT NULL,
    event_type TEXT NOT NULL,
    signature_verified BOOLEAN NOT NULL DEFAULT TRUE,
    payload_json TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PROCESSED',
    created_at TIMESTAMPTZ DEFAULT NOW()
);
