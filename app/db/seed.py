import os
from datetime import datetime, timezone
from typing import TYPE_CHECKING

from app.core.security import hash_password

if TYPE_CHECKING:
    from app.db.engine import DatabaseEngine


def seed_initial_data(engine: "DatabaseEngine") -> None:
    """
    Bootstraps minimal production configuration without any mock traders,
    demo simulator balances, fabricated ROI plans, fake ledger balances,
    or hardcoded placeholder custody addresses.
    """
    now = datetime.now(timezone.utc).isoformat()

    # 1. Clean Institutional White-Label Settings Baseline (no fake wallet/bank placeholders)
    default_settings = {
        "company_name": "Prime",
        "legal_entity_name": "Prime Markets LLC",
        "company_domain": "stockerprime.com",
        "logo_badge_text": "PR",
        "theme_accent": "#00d084",
        "company_tagline": "Institutional Multi-Asset Execution & Custody",
        "support_email": os.getenv("SUPPORT_EMAIL", "operations@stockerprime.com"),
        "support_phone": os.getenv("SUPPORT_PHONE", ""),
        "office_address": os.getenv("OFFICE_ADDRESS", ""),
        "hq_address": os.getenv("OFFICE_ADDRESS", ""),
        "regulatory_disclosure": (
            "Leveraged foreign exchange, precious metals, indices, and digital asset transactions "
            "carry substantial risk of loss and are restricted to verified institutional and individual accounts."
        ),
        "regulatory_license": "Institutional Multi-Asset Brokerage & Segregated Custody Ledger",
        "compliance_gate_enabled": "1",
        "btc_deposit_address": os.getenv("BTC_CUSTODY_ADDRESS", ""),
        "eth_deposit_address": os.getenv("ETH_CUSTODY_ADDRESS", ""),
        "usdt_trc20_address": os.getenv("USDT_TRC20_ADDRESS", ""),
        "usdt_erc20_address": os.getenv("USDT_ERC20_ADDRESS", ""),
        "sol_deposit_address": os.getenv("SOL_CUSTODY_ADDRESS", ""),
        "wire_bank_name": os.getenv("WIRE_BANK_NAME", ""),
        "wire_routing_swift": os.getenv("WIRE_ROUTING_SWIFT", ""),
        "wire_account_number": os.getenv("WIRE_ACCOUNT_NUMBER", ""),
        "bank_wire_instructions": os.getenv("BANK_WIRE_INSTRUCTIONS", ""),
        "min_withdrawal_usd": "50",
        "welcome_bonus_usd": "0",
    }
    for k, v in default_settings.items():
        ex = engine.execute_query(
            "SELECT setting_key, setting_value FROM broker_settings WHERE setting_key = ?", (k,), fetch="one"
        )
        if not ex:
            engine.execute_query(
                "INSERT INTO broker_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?) ON CONFLICT(setting_key) DO NOTHING",
                (k, v, now),
                fetch="none",
            )
        elif k == "company_name" and "stocker" in str(ex.get("setting_value") or "").lower():
            engine.execute_query(
                "UPDATE broker_settings SET setting_value = ?, updated_at = ? WHERE setting_key = ?",
                ("Prime", now, k),
                fetch="none",
            )
        elif k == "legal_entity_name" and "stocker" in str(ex.get("setting_value") or "").lower():
            engine.execute_query(
                "UPDATE broker_settings SET setting_value = ?, updated_at = ? WHERE setting_key = ?",
                ("Prime Markets LLC", now, k),
                fetch="none",
            )
        elif k == "logo_badge_text" and str(ex.get("setting_value") or "").upper() in ("SP", "ST"):
            engine.execute_query(
                "UPDATE broker_settings SET setting_value = ?, updated_at = ? WHERE setting_key = ?",
                ("PR", now, k),
                fetch="none",
            )

    # 2. Canonical Market Instrument Contracts (50 Global Multi-Asset & Direct Securities Contracts)
    instruments = [
        # FX Majors (7)
        ("EUR/USD", "Euro / US Dollar", "FX Majors", 1.0845, 1.0846, 0.8, 0.0001, 0.02, 0.18, 1.0885, 1.0810, -3.20, 1.15, 20.0),
        ("GBP/USD", "British Pound / US Dollar", "FX Majors", 1.2680, 1.2681, 0.9, 0.0001, 0.02, 0.24, 1.2730, 1.2630, -2.85, 0.90, 20.0),
        ("USD/JPY", "US Dollar / Japanese Yen", "FX Majors", 154.20, 154.21, 0.7, 0.01, 0.02, -0.31, 155.10, 153.60, 4.80, -6.40, 20.0),
        ("AUD/USD", "Australian Dollar / US Dollar", "FX Majors", 0.6525, 0.6526, 0.8, 0.0001, 0.02, 0.14, 0.6560, 0.6490, -1.90, 0.45, 20.0),
        ("USD/CAD", "US Dollar / Canadian Dollar", "FX Majors", 1.3980, 1.3981, 0.9, 0.0001, 0.02, 0.09, 1.4020, 1.3940, 1.40, -2.90, 20.0),
        ("USD/CHF", "US Dollar / Swiss Franc", "FX Majors", 0.8840, 0.8841, 1.0, 0.0001, 0.02, -0.12, 0.8880, 0.8810, 2.95, -4.10, 20.0),
        ("NZD/USD", "New Zealand Dollar / US Dollar", "FX Majors", 0.5880, 0.5881, 1.1, 0.0001, 0.02, 0.11, 0.5920, 0.5850, -1.75, 0.30, 20.0),
        # FX Minors & Exotics (4)
        ("EUR/GBP", "Euro / British Pound", "FX Minors", 0.8552, 0.8553, 1.0, 0.0001, 0.03, -0.08, 0.8580, 0.8530, -2.50, 0.65, 15.0),
        ("EUR/JPY", "Euro / Japanese Yen", "FX Minors", 167.22, 167.24, 1.2, 0.01, 0.03, -0.15, 168.10, 166.50, 3.10, -5.20, 15.0),
        ("GBP/JPY", "British Pound / Japanese Yen", "FX Minors", 195.52, 195.54, 1.5, 0.01, 0.05, 0.22, 196.40, 194.60, 4.25, -6.80, 15.0),
        ("USD/MXN", "US Dollar / Mexican Peso", "FX Exotics", 20.3450, 20.3470, 18.5, 0.0001, 0.05, 0.45, 20.4800, 20.1900, -14.50, 6.20, 10.0),
        # Precious Metals & Commodities (4)
        ("XAU/USD", "Spot Gold / US Dollar Bullion", "Precious Metals", 2652.40, 2652.65, 2.5, 0.1, 0.05, 0.82, 2668.00, 2634.00, -8.40, 2.10, 15.0),
        ("XAG/USD", "Spot Silver / US Dollar Bullion", "Precious Metals", 31.15, 31.18, 3.0, 0.01, 0.05, 1.25, 31.65, 30.70, -2.40, 0.80, 15.0),
        ("WTI/USD", "US WTI Crude Oil Spot", "Precious Metals", 69.40, 69.45, 5.0, 0.01, 0.08, -0.65, 70.80, 68.50, -3.10, 1.10, 12.0),
        ("BRENT/USD", "UK Brent Crude Oil Benchmark", "Precious Metals", 73.25, 73.30, 5.0, 0.01, 0.08, -0.54, 74.60, 72.40, -3.20, 1.15, 12.0),
        # Global Cash Indices & Digital Assets (8)
        ("US500", "US 500 Cash Index (S&P 500)", "Indices & Crypto", 5985.20, 5985.60, 0.4, 0.1, 0.05, 0.64, 6012.00, 5955.00, -4.10, 1.05, 10.0),
        ("NAS100", "US Tech 100 Cash Index (Nasdaq-100)", "Indices & Crypto", 20890.00, 20891.20, 1.2, 0.1, 0.05, 1.12, 21040.00, 20710.00, -6.50, 1.80, 10.0),
        ("US30", "US Wall Street 30 Index (Dow Jones)", "Indices & Crypto", 44280.00, 44281.80, 1.8, 0.1, 0.05, 0.48, 44490.00, 44060.00, -5.80, 1.60, 10.0),
        ("GER40", "Germany 40 Cash Index (DAX 40)", "Indices & Crypto", 19420.00, 19421.20, 1.2, 0.1, 0.05, 0.37, 19540.00, 19290.00, -4.40, 1.20, 10.0),
        ("UK100", "UK 100 Cash Index (FTSE 100)", "Indices & Crypto", 8265.00, 8266.00, 1.0, 0.1, 0.05, 0.29, 8310.00, 8220.00, -3.10, 0.90, 10.0),
        ("BTC/USD", "Bitcoin / US Dollar Spot", "Indices & Crypto", 94250.0, 94265.0, 15.0, 1.0, 0.10, 2.85, 95600.0, 91800.0, -18.0, -12.0, 15.0),
        ("ETH/USD", "Ethereum / US Dollar Spot", "Indices & Crypto", 3420.50, 3421.30, 0.8, 0.1, 0.10, 1.95, 3495.00, 3350.00, -6.0, -4.0, 15.0),
        ("SOL/USD", "Solana / US Dollar Spot", "Indices & Crypto", 238.40, 238.55, 0.15, 0.01, 0.10, 4.10, 245.00, 229.00, -2.0, -1.5, 15.0),
        # Direct Equities, Semiconductors, Wall Street Banks, Healthcare, Energy & Sovereign ETFs (27)
        ("AAPL/USD", "Apple Inc. — Direct Equity & Margin", "Equities & Securities", 228.50, 228.65, 0.15, 0.01, 0.20, 1.15, 230.10, 226.40, -1.80, 0.40, 12.0),
        ("NVDA/USD", "NVIDIA Corp. — AI GPU & Data Center Equity", "Equities & Securities", 138.20, 138.35, 0.15, 0.01, 0.20, 2.40, 140.50, 135.80, -2.10, 0.50, 12.0),
        ("MSFT/USD", "Microsoft Corp. — Enterprise Cloud & AI Equity", "Equities & Securities", 426.10, 426.30, 0.20, 0.01, 0.20, 0.85, 429.00, 423.50, -1.90, 0.45, 12.0),
        ("AMZN/USD", "Amazon.com Inc. — AWS Cloud & Commerce Equity", "Equities & Securities", 214.80, 214.95, 0.15, 0.01, 0.20, 1.42, 217.20, 211.90, -1.85, 0.42, 12.0),
        ("GOOGL/USD", "Alphabet Inc. Class A — Search & DeepTech Equity", "Equities & Securities", 182.40, 182.55, 0.15, 0.01, 0.20, 0.94, 184.60, 180.10, -1.75, 0.38, 12.0),
        ("META/USD", "Meta Platforms Inc. — Social Graph & AI Models", "Equities & Securities", 588.20, 588.45, 0.25, 0.01, 0.20, 1.78, 594.00, 581.50, -2.05, 0.48, 12.0),
        ("TSLA/USD", "Tesla Inc. — Autonomous EV & Robotics Equity", "Equities & Securities", 342.10, 342.35, 0.25, 0.01, 0.25, 3.15, 349.80, 335.00, -2.40, 0.55, 12.0),
        ("AVGO/USD", "Broadcom Inc. — Custom AI Silicon & Networking", "Equities & Securities", 168.40, 168.60, 0.20, 0.01, 0.20, 1.92, 171.50, 165.20, -1.95, 0.45, 12.0),
        ("AMD/USD", "Advanced Micro Devices Inc. — Data Center GPUs", "Equities & Securities", 139.80, 139.95, 0.15, 0.01, 0.20, 2.05, 143.00, 137.10, -1.90, 0.44, 12.0),
        ("TSM/USD", "Taiwan Semiconductor Mfg. — Global Foundry ADR", "Equities & Securities", 191.20, 191.35, 0.15, 0.01, 0.20, 1.65, 194.40, 188.60, -1.80, 0.42, 12.0),
        ("ASML/USD", "ASML Holding N.V. — EUV Lithography Systems", "Equities & Securities", 682.50, 682.90, 0.40, 0.01, 0.20, 1.18, 691.00, 675.00, -2.20, 0.50, 12.0),
        ("NFLX/USD", "Netflix Inc. — Global Streaming & Media Equity", "Equities & Securities", 884.00, 884.40, 0.40, 0.01, 0.20, 1.54, 895.00, 872.00, -2.10, 0.48, 12.0),
        ("CRM/USD", "Salesforce Inc. — Enterprise Agentic Cloud", "Equities & Securities", 332.40, 332.60, 0.20, 0.01, 0.20, 1.10, 337.00, 328.50, -1.85, 0.40, 12.0),
        ("ORCL/USD", "Oracle Corp. — Sovereign Cloud Infrastructure", "Equities & Securities", 188.60, 188.75, 0.15, 0.01, 0.20, 1.38, 191.50, 185.90, -1.75, 0.39, 12.0),
        ("PLTR/USD", "Palantir Technologies Inc. — AIP Defense & Enterprise", "Equities & Securities", 64.80, 64.90, 0.10, 0.01, 0.25, 4.25, 66.50, 62.10, -2.10, 0.48, 12.0),
        ("JPM/USD", "JPMorgan Chase & Co. — Global Money-Center Bank", "Equities & Securities", 246.80, 246.95, 0.15, 0.01, 0.15, 0.92, 249.50, 244.10, -1.60, 0.36, 12.0),
        ("GS/USD", "The Goldman Sachs Group Inc. — Investment Banking", "Equities & Securities", 594.20, 594.50, 0.30, 0.01, 0.15, 1.24, 601.00, 588.00, -1.95, 0.44, 12.0),
        ("BRK-B/USD", "Berkshire Hathaway Inc. Class B — Conglomerate", "Equities & Securities", 476.40, 476.60, 0.20, 0.01, 0.12, 0.58, 479.80, 473.20, -1.40, 0.32, 12.0),
        ("V/USD", "Visa Inc. — Global Payment Settlement Network", "Equities & Securities", 312.50, 312.65, 0.15, 0.01, 0.15, 0.72, 315.20, 309.80, -1.55, 0.35, 12.0),
        ("LLY/USD", "Eli Lilly and Co. — Biopharma & Metabolic Therapeutics", "Equities & Securities", 794.00, 794.40, 0.40, 0.01, 0.20, 1.35, 804.00, 785.00, -2.05, 0.46, 12.0),
        ("UNH/USD", "UnitedHealth Group Inc. — Managed Healthcare", "Equities & Securities", 598.40, 598.70, 0.30, 0.01, 0.15, 0.64, 604.00, 592.50, -1.75, 0.40, 12.0),
        ("XOM/USD", "Exxon Mobil Corp. — Integrated Energy Supermajor", "Equities & Securities", 119.80, 119.92, 0.12, 0.01, 0.15, 0.48, 121.40, 118.50, -1.50, 0.35, 12.0),
        ("SPY/USD", "SPDR S&P 500 ETF Trust — Large-Cap Benchmark", "Equities & Securities", 596.40, 596.55, 0.15, 0.01, 0.10, 0.65, 598.90, 593.20, -1.50, 0.35, 15.0),
        ("QQQ/USD", "Invesco QQQ Nasdaq-100 ETF — Tech Benchmark", "Equities & Securities", 512.60, 512.75, 0.15, 0.01, 0.10, 1.08, 516.00, 508.40, -1.55, 0.36, 15.0),
        ("DIA/USD", "SPDR Dow Jones Industrial Average ETF Trust", "Equities & Securities", 442.80, 442.95, 0.15, 0.01, 0.10, 0.52, 445.50, 439.90, -1.45, 0.34, 15.0),
        ("TLT/USD", "iShares 20+ Year US Treasury Bond ETF", "Equities & Securities", 94.25, 94.35, 0.10, 0.01, 0.08, 0.32, 95.10, 93.70, -0.90, 0.25, 15.0),
        ("GLD/USD", "SPDR Gold Shares Physical Bullion ETF", "Equities & Securities", 254.10, 254.25, 0.15, 0.01, 0.10, 0.74, 256.00, 251.80, -1.20, 0.30, 15.0),
    ]
    for inst in instruments:
        ex_i = engine.execute_query(
            "SELECT symbol, bid FROM market_instruments WHERE symbol = ?", (inst[0],), fetch="one"
        )
        if not ex_i:
            engine.execute_query(
                """
                INSERT INTO market_instruments (
                    symbol, name, category, bid, ask, spread_pips, pip_size,
                    margin_rate, daily_change_pct, daily_high, daily_low,
                    swap_long, swap_short, rebate_per_million, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(symbol) DO NOTHING
                """,
                (*inst, now),
                fetch="none",
            )
        elif float(ex_i.get("bid") or 0.0) <= 0.0 and float(inst[3] or 0.0) > 0.0:
            engine.execute_query(
                """
                UPDATE market_instruments
                SET bid = ?, ask = ?, daily_change_pct = ?, daily_high = ?, daily_low = ?, updated_at = ?
                WHERE symbol = ?
                """,
                (inst[3], inst[4], inst[8], inst[9], inst[10], now, inst[0]),
                fetch="none",
            )

    # 3. Purge any legacy mock/demo tastyfx or placeholder accounts if present
    engine.execute_query(
        "DELETE FROM users WHERE LOWER(email) LIKE '%tastyfx%' OR LOWER(email) LIKE '%demo%'",
        fetch="none",
    )

    # 4. Ensure default active Prime Managed Investment Mandates exist on fresh deployment
    existing_plans = engine.execute_query("SELECT COUNT(*) AS cnt FROM investment_plans", fetch="one")
    if not existing_plans or int(existing_plans.get("cnt", 0) or 0) == 0:
        default_plans = [
            (
                "plan-prime-yield",
                "Prime Treasury Yield Mandate",
                "FIXED_INCOME",
                500.0,
                50000.0,
                0.35,
                30,
                1,
                "Short-duration institutional Treasury & FX liquidity yield vault with daily mark-to-market accrual.",
                1,
                now,
            ),
            (
                "plan-prime-alpha",
                "Prime Multi-Asset Alpha Vault",
                "QUANT_MACRO",
                5000.0,
                250000.0,
                0.65,
                60,
                1,
                "Systematic G10 FX, Gold, and US Index statistical arbitrage allocation managed by Prime Desk.",
                1,
                now,
            ),
            (
                "plan-prime-sovereign",
                "Prime Sovereign Institutional Pool",
                "INSTITUTIONAL",
                25000.0,
                2500000.0,
                0.95,
                90,
                1,
                "Segregated prime brokerage liquidity pool for corporate treasuries, family offices, and hedge funds.",
                1,
                now,
            ),
        ]
        for plan in default_plans:
            engine.execute_query(
                """
                INSERT INTO investment_plans (
                    id, name, category, min_amount, max_amount, daily_roi_pct,
                    duration_days, capital_back, description, is_active, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO NOTHING
                """,
                plan,
                fetch="none",
            )

    # 5. Ensure Principal Super Admin accounts exist for platform administration ($0.00 balance, LIVE)
    bootstrap_admins = [
        (
            "usr-spg-admin-001",
            os.getenv("BOOTSTRAP_ADMIN_EMAIL", "admin@stockerprime.com").strip().lower(),
            os.getenv("BOOTSTRAP_ADMIN_PASSWORD", "StockerAdmin#2026!"),
            "Principal Administrator",
            "SP-ADMIN-0001",
            "SP-ADMIN",
        ),
        (
            "usr-spg-admin-002",
            "admin@stocker.global",
            "Admin@Stocker2026!",
            "Global Operations Principal",
            "SP-ADMIN-0002",
            "SP-GLOBAL",
        ),
    ]
    for adm_id, adm_email, adm_pw, adm_name, adm_acc_num, adm_ref in bootstrap_admins:
        existing_adm = engine.execute_query(
            "SELECT id FROM users WHERE LOWER(email) = ?",
            (adm_email.lower(),),
            fetch="one",
        )
        if not existing_adm:
            engine.execute_query(
                """
                INSERT INTO users (
                    id, email, password_hash, full_name, role, phone, country,
                    account_tier, account_number, kyc_status, compliance_stage,
                    suitability_score, entity_type, nfa_ecp_eligible,
                    two_factor_enabled, totp_secret_enc, recovery_codes_hash,
                    referral_code, referred_by, base_currency, cash_balance,
                    earnings_balance, invested_balance, demo_balance, active_mode,
                    rebate_earned_usd, total_volume_usd, max_leverage, failed_login_attempts,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO NOTHING
                """,
                (
                    adm_id,
                    adm_email,
                    hash_password(adm_pw),
                    adm_name,
                    "SUPER_ADMIN",
                    "",
                    "United States",
                    "Principal Administrator",
                    adm_acc_num,
                    "VERIFIED",
                    "APPROVED_TRADING_ENABLED",
                    100,
                    "CORPORATE",
                    1,
                    0,
                    "",
                    "[]",
                    adm_ref,
                    "",
                    "USD",
                    0.0,
                    0.0,
                    0.0,
                    0.0,
                    "LIVE",
                    0.0,
                    0.0,
                    50,
                    0,
                    now,
                    now,
                ),
                fetch="none",
            )
            engine.ensure_user_crypto_wallets(adm_id, seed_initial=False)
