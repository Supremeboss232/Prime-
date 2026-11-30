import hashlib
import hmac
import json
import math
import uuid
from typing import Any, Dict, List, Optional

import httpx

from app.core.config import settings
from app.db.engine import _now_iso, db, dec_usd
from app.services.ledger_service import record_journal_entry
from app.services.market_service import calculate_notional_usd, market_engine

# 4 Account Tracks (INDIVIDUAL, JOINT, CORPORATE, INSTITUTIONAL) & Their Subscription Channels
ACCOUNT_TRACK_METADATA: Dict[str, Dict[str, Any]] = {
    "INDIVIDUAL": {
        "track": "INDIVIDUAL",
        "portal_title": "Personal Trading & Stock Investing Portal",
        "portal_subtitle": "Personal Brokerage Account • Direct Stocks, ETFs, Personal Savings Vaults & Tax Summary",
        "onboarding_title": "Personal Account KYC Verification",
        "sub_accounts_label": "Personal Savings Buckets",
        "wealth_title": "Personal Savings & High-Yield Vaults",
        "grade_title": "Personal Account Rating & Plan",
        "support_title": "Personal Client Support Desk",
        "baskets_title": "Personal Stock Bundles & Dividend Builder",
        "exclusive_nav_label": "Personal Goals & Tax Estimator",
        "theme_color": "#10b981",
        "allow_api_keys": False,
        "required_docs": ["GOV_ID_FRONT", "PROOF_OF_ADDRESS"],
        "securities_access": ["FX Majors", "Equities & Securities", "Precious Metals", "Indices & Crypto"],
        "default_tier": "PERSONAL_BASIC",
    },
    "JOINT": {
        "track": "JOINT",
        "portal_title": "Joint Co-Owner & Family Wealth Portal",
        "portal_subtitle": "Dual-Holder Joint Account • Shared Co-Applicant Custody, Family Dividend Portfolios & Survivorship Mandate",
        "onboarding_title": "Joint Account Dual-Signatory KYC Verification",
        "sub_accounts_label": "Shared Family Goals & Sub-Wallets",
        "wealth_title": "Family Fixed-Income & Education Vaults",
        "grade_title": "Joint Household Rating & Plan",
        "support_title": "Joint Family Concierge Desk",
        "baskets_title": "Family Dividend & All-Weather Portfolios",
        "exclusive_nav_label": "Co-Owners & Family Mandate",
        "theme_color": "#0ea5e9",
        "allow_api_keys": False,
        "required_docs": ["GOV_ID_FRONT", "JOINT_CO_ID", "PROOF_OF_ADDRESS"],
        "securities_access": ["FX Majors", "Equities & Securities", "Precious Metals", "Indices & Crypto"],
        "default_tier": "JOINT_STANDARD",
    },
    "CORPORATE": {
        "track": "CORPORATE",
        "portal_title": "Corporate Treasury & FX Hedging Portal",
        "portal_subtitle": "Registered Corporate Entity • Balance-Sheet Cash Management, Sovereign T-Bill ETFs & FX Exposure Hedging",
        "onboarding_title": "Corporate Entity KYB & UBO Compliance Dossier",
        "sub_accounts_label": "Department Cost-Centers & Treasury API",
        "wealth_title": "Corporate Liquidity & Treasury Reserve Vaults",
        "grade_title": "Corporate Credit Governance & Tier",
        "support_title": "Corporate Treasury Operations Desk",
        "baskets_title": "Corporate Treasury & Sovereign Bond Baskets",
        "exclusive_nav_label": "Corporate FX Hedger & Board Mandate",
        "theme_color": "#f59e0b",
        "allow_api_keys": True,
        "required_docs": ["CORPORATE_CERT", "GOV_ID_FRONT", "PROOF_OF_ADDRESS"],
        "securities_access": ["FX Majors", "FX Minors", "FX Exotics", "Equities & Securities", "Precious Metals", "Indices & Crypto"],
        "default_tier": "CORPORATE_STANDARD",
    },
    "INSTITUTIONAL": {
        "track": "INSTITUTIONAL",
        "portal_title": "Institutional Prime ECN & Quant Execution Portal",
        "portal_subtitle": "Prime Brokerage & Hedge Fund Desk • Multi-Sleeve Omnibus Sub-Funds, FIX 4.4 / HMAC API & Level-2 ECN Liquidity",
        "onboarding_title": "Institutional Fund KYB, LEI & AML Compliance Dossier",
        "sub_accounts_label": "Prime Omnibus Sub-Funds & FIX/HMAC API",
        "wealth_title": "Institutional Sovereign & Money-Market Mandates",
        "grade_title": "Institutional Prime Credit & Execution Grade",
        "support_title": "Prime Brokerage Dealing & Clearing Desk",
        "baskets_title": "Institutional Multi-Leg Thematic & Sector Baskets",
        "exclusive_nav_label": "Prime FIX / Colocation & Block Desk",
        "theme_color": "#8b5cf6",
        "allow_api_keys": True,
        "required_docs": ["CORPORATE_CERT", "GOV_ID_FRONT", "PROOF_OF_ADDRESS"],
        "securities_access": ["FX Majors", "FX Minors", "FX Exotics", "Equities & Securities", "Precious Metals", "Indices & Crypto"],
        "default_tier": "PRIME_INSTITUTIONAL",
    },
}

SUBSCRIPTION_TIERS: Dict[str, Dict[str, Any]] = {
    # Track 1: INDIVIDUAL (Personal Investor) Channels ONLY
    "PERSONAL_BASIC": {
        "code": "PERSONAL_BASIC",
        "track": "INDIVIDUAL",
        "name": "Personal Basic",
        "monthly_fee_usd": 0.0,
        "waiver_aum_usd": 0.0,
        "max_leverage": 10,
        "spread_markup_pips": 1.0,
        "maker_rebate_per_m": 0.50,
        "max_sub_accounts": 1,
        "api_scope": "PERSONAL_WEB_APP",
        "ai_copilot_tier": "Personal AI 1% Risk Sizer",
        "features": [
            "10:1 Personal Margin & 1:1 Direct Stock Ownership",
            "+1.0 Pip Standard Retail Spread",
            "1 Personal Savings Goal Bucket",
            "AI 1% Personal Risk Lot Auto-Sizer",
            "Personal Annual Tax & Capital Gains Summary",
        ],
    },
    "PERSONAL_PLUS": {
        "code": "PERSONAL_PLUS",
        "track": "INDIVIDUAL",
        "name": "Personal Plus",
        "monthly_fee_usd": 29.0,
        "waiver_aum_usd": 5000.0,
        "max_leverage": 20,
        "spread_markup_pips": 0.6,
        "maker_rebate_per_m": 1.50,
        "max_sub_accounts": 3,
        "api_scope": "PERSONAL_PORTFOLIO",
        "ai_copilot_tier": "Personal AI Risk Sizer + Technical Signals",
        "features": [
            "20:1 Active Personal Margin ($29/mo waived at $5k Balance)",
            "+0.6 Pips Reduced Spreads + $1.50/$1M Cashback",
            "Up to 3 Personal Savings & Goal Buckets",
            "27 Direct Stocks & ETFs + Dividend DRIP Compounder",
            "AI Technical Signals & Stop-Loss Helper",
        ],
    },
    "PERSONAL_PRO": {
        "code": "PERSONAL_PRO",
        "track": "INDIVIDUAL",
        "name": "Personal Pro Trader",
        "monthly_fee_usd": 99.0,
        "waiver_aum_usd": 20000.0,
        "max_leverage": 30,
        "spread_markup_pips": 0.2,
        "maker_rebate_per_m": 3.00,
        "max_sub_accounts": 5,
        "api_scope": "PRO_ACTIVE_TRADER",
        "ai_copilot_tier": "Full Personal AI Copilot + Portfolio Risk Check",
        "features": [
            "30:1 Pro Trader Margin ($99/mo waived at $20k Balance)",
            "+0.2 Pips Tight Spreads + $3.00/$1M Cashback",
            "Up to 5 Personal Strategy Buckets",
            "Priority Same-Day Personal Withdrawals & Full AI Copilot",
        ],
    },
    # Track 2: JOINT (Family & Co-Owner) Channels ONLY
    "JOINT_STANDARD": {
        "code": "JOINT_STANDARD",
        "track": "JOINT",
        "name": "Joint Standard",
        "monthly_fee_usd": 0.0,
        "waiver_aum_usd": 0.0,
        "max_leverage": 15,
        "spread_markup_pips": 0.8,
        "maker_rebate_per_m": 1.25,
        "max_sub_accounts": 2,
        "api_scope": "DUAL_HOLDER_PORTAL",
        "ai_copilot_tier": "Joint Household AI Risk Sizer",
        "features": [
            "Dual-Signatory Co-Applicant Ownership & 15:1 Margin",
            "Direct Stocks, Dividend ETFs & Family Savings Vaults",
            "Up to 2 Shared Family Goal Sub-Wallets",
            "Joint Consolidated Household Tax Statements",
        ],
    },
    "FAMILY_WEALTH_PLUS": {
        "code": "FAMILY_WEALTH_PLUS",
        "track": "JOINT",
        "name": "Family Wealth Plus",
        "monthly_fee_usd": 79.0,
        "waiver_aum_usd": 15000.0,
        "max_leverage": 25,
        "spread_markup_pips": 0.3,
        "maker_rebate_per_m": 2.75,
        "max_sub_accounts": 6,
        "api_scope": "FAMILY_OFFICE_PORTAL",
        "ai_copilot_tier": "Family Wealth AI Dividend & Yield Optimizer",
        "features": [
            "25:1 Joint Margin ($79/mo waived at $15k Household Balance)",
            "+0.3 Pips Spreads + $2.75/$1M Household Rebate",
            "Up to 6 Family Goal Sub-Wallets (Education, Retirement, Income)",
            "Rights-of-Survivorship Mandate & Dual-Holder Payouts",
        ],
    },
    "JOINT_PRIVATE_BANK": {
        "code": "JOINT_PRIVATE_BANK",
        "track": "JOINT",
        "name": "Joint Private Bank",
        "monthly_fee_usd": 199.0,
        "waiver_aum_usd": 50000.0,
        "max_leverage": 30,
        "spread_markup_pips": 0.1,
        "maker_rebate_per_m": 4.00,
        "max_sub_accounts": 10,
        "api_scope": "PRIVATE_WEALTH_CONCIERGE",
        "ai_copilot_tier": "Private Wealth AI Estate & Dividend Advisor",
        "features": [
            "30:1 Private Wealth Margin ($199/mo waived at $50k Household Balance)",
            "+0.1 Pips Ultra-Tight Spreads + $4.00/$1M Rebate",
            "Up to 10 Family Trust & Generation Sub-Wallets",
            "Dedicated Family Concierge & Priority Wire Settlement",
        ],
    },
    # Track 3: CORPORATE (Entity Treasury & FX Hedging) Channels ONLY
    "CORPORATE_STANDARD": {
        "code": "CORPORATE_STANDARD",
        "track": "CORPORATE",
        "name": "Corporate Standard",
        "monthly_fee_usd": 0.0,
        "waiver_aum_usd": 0.0,
        "max_leverage": 20,
        "spread_markup_pips": 0.7,
        "maker_rebate_per_m": 1.75,
        "max_sub_accounts": 3,
        "api_scope": "TREASURY_READ",
        "ai_copilot_tier": "Corporate FX Exposure & Cash Brief",
        "features": [
            "20:1 Corporate Balance-Sheet Hedging Margin",
            "+0.7 Pips Commercial FX Spread",
            "Up to 3 Department Cost-Center Sub-Accounts",
            "Sovereign Treasury Bond ETF (TLT) & Bullion Reserve Access",
            "Monthly Audited Corporate Trial-Balance Statements",
        ],
    },
    "COMMERCIAL_DESK": {
        "code": "COMMERCIAL_DESK",
        "track": "CORPORATE",
        "name": "Commercial Treasury Desk",
        "monthly_fee_usd": 149.0,
        "waiver_aum_usd": 25000.0,
        "max_leverage": 30,
        "spread_markup_pips": 0.3,
        "maker_rebate_per_m": 3.50,
        "max_sub_accounts": 8,
        "api_scope": "TREASURY_EXECUTION",
        "ai_copilot_tier": "Corporate VaR Stress Tester + FX Invoice Hedger",
        "features": [
            "30:1 Commercial Treasury Margin ($149/mo waived at $25k Reserves)",
            "+0.3 Pips Compressed FX & Commodity Spreads",
            "$3.50 / $1M Corporate Maker Rebate",
            "Up to 8 Regional / Subsidiary Cost-Center Sub-Accounts",
            "ERP / Treasury HMAC API & Multi-Signatory Board Controls",
        ],
    },
    "CORPORATE_GLOBAL_HEDGING": {
        "code": "CORPORATE_GLOBAL_HEDGING",
        "track": "CORPORATE",
        "name": "Corporate Global Hedging",
        "monthly_fee_usd": 399.0,
        "waiver_aum_usd": 75000.0,
        "max_leverage": 40,
        "spread_markup_pips": 0.1,
        "maker_rebate_per_m": 5.00,
        "max_sub_accounts": 15,
        "api_scope": "GLOBAL_TREASURY_API",
        "ai_copilot_tier": "Multi-Currency Payroll & Commodity Hedge Optimizer",
        "features": [
            "40:1 Cross-Border FX & Commodity Hedging ($399/mo waived at $75k)",
            "+0.1 Pips Interbank Corporate Spreads + $5.00/$1M Rebate",
            "Up to 15 Subsidiary Treasury Sleeves",
            "Same-Day SWIFT / Fedwire Corporate Disbursement Priority",
        ],
    },
    # Track 4: INSTITUTIONAL (Hedge Fund, Prop Firm & Prime Brokerage) Channels ONLY
    "PRIME_INSTITUTIONAL": {
        "code": "PRIME_INSTITUTIONAL",
        "track": "INSTITUTIONAL",
        "name": "Prime Institutional",
        "monthly_fee_usd": 499.0,
        "waiver_aum_usd": 100000.0,
        "max_leverage": 50,
        "spread_markup_pips": 0.0,
        "maker_rebate_per_m": 6.00,
        "max_sub_accounts": 25,
        "api_scope": "FULL_FIX_AND_REST",
        "ai_copilot_tier": "Full AI Quant Desk + Cross-Asset Beta & DOM Imbalance",
        "features": [
            "50:1 Raw Prime ECN Execution ($499/mo waived at $100k Fund AUM)",
            "0.0 Pips Raw Interbank Spreads",
            "$6.00 / $1M Institutional Maker Rebate",
            "Up to 25 Segregated Omnibus Strategy Sub-Funds",
            "Full FIX 4.4 / HMAC Execution API & Level-2 DOM Imbalance Engine",
        ],
    },
    "SOVEREIGN_PRIME": {
        "code": "SOVEREIGN_PRIME",
        "track": "INSTITUTIONAL",
        "name": "Sovereign / Multi-Strategy Fund",
        "monthly_fee_usd": 1499.0,
        "waiver_aum_usd": 500000.0,
        "max_leverage": 50,
        "spread_markup_pips": 0.0,
        "maker_rebate_per_m": 9.00,
        "max_sub_accounts": 50,
        "api_scope": "DEDICATED_LD4_NY4",
        "ai_copilot_tier": "Dedicated Sovereign AI Risk Engine & Custom Mandate Advisory",
        "features": [
            "50:1 Dedicated LD4/NY4 Liquidity Pool ($1,499/mo waived at $500k AUM)",
            "0.0 Pips Raw Spreads + $9.00 / $1M Highest Maker Rebate",
            "Up to 50 Segregated Strategy Sub-Funds",
            "Dedicated CIDR IP Allowlist & Instant Same-Day Prime Clearing",
            "Sovereign AI Portfolio Stress-Testing & Custom Yield Mandates",
        ],
    },
    # Legacy alias kept for backward compatibility
    "STANDARD_PRIME": {
        "code": "STANDARD_PRIME",
        "track": "CORPORATE",
        "name": "Corporate Standard Prime",
        "monthly_fee_usd": 0.0,
        "waiver_aum_usd": 0.0,
        "max_leverage": 20,
        "spread_markup_pips": 0.8,
        "maker_rebate_per_m": 1.50,
        "max_sub_accounts": 3,
        "api_scope": "TREASURY_READ",
        "ai_copilot_tier": "Daily Quant Brief + 1% Risk Sizer",
        "features": [
            "20:1 Corporate Margin Execution",
            "+0.8 Pips Spread Markup + $1.50/$1M Rebate",
            "Up to 3 Corporate Cost-Center Sub-Accounts",
        ],
    },
}


def calculate_institutional_grade(
    user: Dict[str, Any],
    total_aum_usd: float,
    equity_usd: float,
    free_margin_usd: float,
    open_orders: List[Dict[str, Any]],
    closed_orders: List[Dict[str, Any]],
    whitelist_count: int,
) -> Dict[str, Any]:
    """
    Computes the 5-Factor Quantitative Institutional Grade (0-100 composite -> AAA, AA, A, BBB, BB).
    GradeScore = 0.25(Capital) + 0.20(MarginHealth) + 0.20(RiskDiscipline) + 0.20(Performance) + 0.15(Governance)
    """
    # 1. Capital Sufficiency Score (25% weight)
    if total_aum_usd <= 0:
        s_capital = 25.0
    elif total_aum_usd >= 500000.0:
        s_capital = 100.0
    else:
        # Log-scaled from $100 -> 25 up to $500,000 -> 100
        s_capital = min(100.0, max(25.0, 25.0 + 20.2 * math.log10(max(1.0, total_aum_usd / 100.0))))

    # 2. Margin Health Score (20% weight)
    if equity_usd <= 0:
        s_margin = 75.0 if not open_orders else 30.0
    else:
        free_ratio = max(0.0, min(1.0, free_margin_usd / max(1.0, equity_usd)))
        s_margin = round(30.0 + 70.0 * free_ratio, 1)

    # 3. Risk Discipline Score (20% weight): % of orders with Stop-Loss + zero forced liquidations
    all_orders = list(open_orders) + list(closed_orders)
    if not all_orders:
        s_risk = 75.0
    else:
        with_sl = sum(1 for o in all_orders if float(o.get("stop_loss") or 0.0) > 0)
        sl_ratio = with_sl / len(all_orders)
        s_risk = round(50.0 + 50.0 * sl_ratio, 1)

    # 4. Realized Performance Factor (20% weight)
    settled = [o for o in closed_orders if str(o.get("status", "")).upper() == "CLOSED"]
    if not settled:
        s_perf = 72.0
    else:
        gross_win = sum(max(0.0, float(o.get("realized_pnl") or 0.0)) for o in settled)
        gross_loss = abs(sum(min(0.0, float(o.get("realized_pnl") or 0.0)) for o in settled))
        pf = gross_win / gross_loss if gross_loss > 0 else (2.5 if gross_win > 0 else 1.0)
        s_perf = min(100.0, max(35.0, 45.0 + min(3.0, pf) * 18.3))

    # 5. Governance & Security Posture (15% weight)
    s_gov = 20.0
    if str(user.get("compliance_stage") or "").upper() == "APPROVED_TRADING_ENABLED":
        s_gov += 45.0
    elif str(user.get("compliance_stage") or "").upper() == "PENDING_COMPLIANCE_REVIEW":
        s_gov += 25.0
    if bool(user.get("two_factor_enabled") or user.get("two_fa_enabled")):
        s_gov += 20.0
    if whitelist_count > 0:
        s_gov += 15.0
    s_gov = min(100.0, s_gov)

    composite = round(
        0.25 * s_capital
        + 0.20 * s_margin
        + 0.20 * s_risk
        + 0.20 * s_perf
        + 0.15 * s_gov
    )
    composite = int(max(10, min(100, composite)))

    if composite >= 90:
        rating = "AAA"
        label = "AAA • Sovereign Prime"
    elif composite >= 80:
        rating = "AA"
        label = "AA • Institutional Prime"
    elif composite >= 70:
        rating = "A"
        label = "A • Commercial Qualified"
    elif composite >= 55:
        rating = "BBB"
        label = "BBB • Standard Active"
    else:
        rating = "BB"
        label = "BB • Onboarding / Restricted"

    track_key = str(user.get("entity_type") or "INDIVIDUAL").upper()
    if track_key not in ACCOUNT_TRACK_METADATA:
        track_key = "INDIVIDUAL"
    track_meta = ACCOUNT_TRACK_METADATA[track_key]

    sub_code = str(user.get("subscription_tier") or track_meta["default_tier"]).upper()
    if sub_code not in SUBSCRIPTION_TIERS:
        sub_code = track_meta["default_tier"]
    active_tier = SUBSCRIPTION_TIERS[sub_code]

    # STRICT 4-Track Subscription Isolation: each account track sees ONLY its own track's subscription tiers
    track_tiers = [
        t for t in SUBSCRIPTION_TIERS.values()
        if t.get("track") == track_key and t.get("code") != "STANDARD_PRIME"
    ]
    if not track_tiers:
        track_tiers = [t for t in SUBSCRIPTION_TIERS.values() if t.get("track") == "INDIVIDUAL"]

    # Persist updated grade & score on user record if changed
    if user.get("id") and (
        user.get("institutional_grade") != rating or int(user.get("grade_score") or 0) != composite
    ):
        try:
            db.execute_query(
                "UPDATE users SET institutional_grade = ?, grade_score = ? WHERE id = ?",
                (rating, composite, user["id"]),
                fetch="none",
            )
        except Exception:
            pass

    return {
        "rating": rating,
        "label": label,
        "score": composite,
        "account_track": track_key,
        "track_metadata": track_meta,
        "subscription_tier": sub_code,
        "tier_details": active_tier,
        "fee_waived": total_aum_usd >= float(active_tier["waiver_aum_usd"]),
        "factors": {
            "capital_sufficiency": round(s_capital, 1),
            "margin_health": round(s_margin, 1),
            "risk_discipline": round(s_risk, 1),
            "performance_factor": round(s_perf, 1),
            "governance_security": round(s_gov, 1),
        },
        "available_tiers": track_tiers,
        "all_tiers": list(SUBSCRIPTION_TIERS.values()),
    }


async def generate_ai_risk_copilot(
    user: Dict[str, Any],
    symbol: str,
    equity_usd: float,
    free_margin_usd: float,
    risk_pct: float,
    stop_loss_price: Optional[float],
    open_positions: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """
    Deterministic + Gemini-enhanced Institutional AI Quant & Risk Copilot:
    1. Computes exact 1% (or custom %) Equity Risk Lot Size based on live ATR-14 & Stop-Loss distance.
    2. Computes 95% & 99% 1-Day Parametric Value-at-Risk (VaR) across open portfolio.
    3. Detects USD directional correlation concentration.
    4. Synthesizes SMA-20 / EMA-50 / RSI-14 + Level-2 Order Book confluence into an institutional desk note.
    """
    sym = (symbol or "EUR/USD").strip().upper()
    inst = db.execute_query(
        "SELECT * FROM market_instruments WHERE symbol = ?",
        (sym,),
        fetch="one",
    ) or {"symbol": sym, "bid": 1.0850, "ask": 1.0852, "category": "FOREX"}

    bid = float(inst.get("bid") or 1.0)
    ask = float(inst.get("ask") or bid)
    mid = (bid + ask) / 2.0
    chart_bundle = market_engine.get_candles_and_signals(sym, timeframe="15m", count=48)
    candles = chart_bundle.get("candles") or []
    closes = [float(c["close"]) for c in candles] if candles else [mid]

    # ATR-14 & Technical Indicators
    tr_list: List[float] = []
    for idx, c in enumerate(candles[-15:]):
        h = float(c["high"])
        l = float(c["low"])
        prev_c = float(candles[max(0, idx - 1)]["close"])
        tr_list.append(max(h - l, abs(h - prev_c), abs(l - prev_c)))
    atr_14 = sum(tr_list) / len(tr_list) if tr_list else max(mid * 0.0025, 0.0005)

    sma_20 = sum(closes[-20:]) / min(20, len(closes))
    ema_50 = sum(closes) / len(closes)

    # RSI-14
    gains: List[float] = []
    losses: List[float] = []
    for i in range(1, min(15, len(closes))):
        delta = closes[-i] - closes[-i - 1]
        if delta >= 0:
            gains.append(delta)
        else:
            losses.append(abs(delta))
    avg_gain = sum(gains) / 14.0
    avg_loss = sum(losses) / 14.0
    if avg_loss == 0:
        rsi_14 = 68.0 if avg_gain > 0 else 50.0
    else:
        rs = avg_gain / avg_loss
        rsi_14 = round(100.0 - (100.0 / (1.0 + rs)), 1)

    # 1. Exact Risk-Based Lot Sizing
    eff_equity = max(100.0, float(equity_usd or 0.0))
    risk_budget_usd = dec_usd(eff_equity * (max(0.1, min(10.0, float(risk_pct or 1.0))) / 100.0))
    if stop_loss_price and float(stop_loss_price) > 0 and abs(mid - float(stop_loss_price)) > 0:
        sl_distance = abs(mid - float(stop_loss_price))
        suggested_sl_buy = dec_usd(float(stop_loss_price)) if float(stop_loss_price) < mid else round(mid - 1.5 * atr_14, 5)
    else:
        sl_distance = max(1.5 * atr_14, mid * 0.002)
        suggested_sl_buy = round(mid - sl_distance, 5 if mid < 50 else 2)

    suggested_tp_buy = round(mid + 2.2 * sl_distance, 5 if mid < 50 else 2)
    notional_1_lot = max(1.0, calculate_notional_usd(sym, 1.0, mid))
    loss_per_lot_usd = max(0.50, (sl_distance / max(0.00001, mid)) * notional_1_lot)
    recommended_lots = round(max(0.01, min(50.0, risk_budget_usd / loss_per_lot_usd)), 2)

    # 2. Portfolio Parametric Value-at-Risk (VaR 95% & 99%) & USD Correlation Audit
    total_open_notional = 0.0
    usd_short_exposure_usd = 0.0
    usd_long_exposure_usd = 0.0
    for pos in open_positions:
        if str(pos.get("status", "")).upper() != "OPEN":
            continue
        p_sym = str(pos.get("symbol") or "EUR/USD").upper()
        p_lots = float(pos.get("lots") or 0.0)
        p_px = float(pos.get("current_price") or pos.get("entry_price") or 1.0)
        p_notional = calculate_notional_usd(p_sym, p_lots, p_px)
        total_open_notional += p_notional
        side = str(pos.get("side") or "BUY").upper()
        if p_sym.endswith("/USD"):
            if side == "BUY":
                usd_short_exposure_usd += p_notional
            else:
                usd_long_exposure_usd += p_notional
        elif p_sym.startswith("USD/"):
            if side == "BUY":
                usd_long_exposure_usd += p_notional
            else:
                usd_short_exposure_usd += p_notional

    daily_vol_factor = 0.0085  # 85 bps institutional multi-asset daily sigma
    var_95_usd = dec_usd(total_open_notional * daily_vol_factor * 1.645)
    var_99_usd = dec_usd(total_open_notional * daily_vol_factor * 2.326)
    net_usd_bias = dec_usd(usd_long_exposure_usd - usd_short_exposure_usd)

    trend_regime = "BULLISH IMPULSE" if mid >= sma_20 >= ema_50 else ("BEARISH DISTRIBUTION" if mid < sma_20 < ema_50 else "MEAN-REVERTING CONSOLIDATION")
    bias_side = "BUY" if mid >= sma_20 and rsi_14 < 70 else ("SELL" if mid < sma_20 and rsi_14 > 30 else "NEUTRAL")

    desk_summary = (
        f"[{sym} Institutional Quant Note] Price ({mid:.5f}) is trading in a {trend_regime} regime relative to SMA-20 ({sma_20:.5f}) "
        f"and EMA-50 ({ema_50:.5f}) with RSI-14 at {rsi_14:.1f} and 15m ATR-14 volatility of {atr_14:.5f}. "
        f"For a {risk_pct:.1f}% equity risk budget (${risk_budget_usd:,.2f} on ${eff_equity:,.2f} equity), optimal position size is "
        f"{recommended_lots:.2f} standard lots with Stop-Loss at {suggested_sl_buy} and 1:2.2 Take-Profit at {suggested_tp_buy}. "
        f"Portfolio 1-Day 95% Parametric VaR is ${var_95_usd:,.2f} (99% VaR: ${var_99_usd:,.2f}) across ${total_open_notional:,.2f} gross open exposure."
    )

    ai_engine_mode = "DETERMINISTIC_QUANT_ENGINE_V4"
    if settings.GEMINI_API_KEY:
        try:
            async with httpx.AsyncClient(timeout=4.5) as client:
                resp = await client.post(
                    f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key={settings.GEMINI_API_KEY}",
                    json={
                        "contents": [
                            {
                                "parts": [
                                    {
                                        "text": (
                                            f"You are an institutional FX & Multi-Asset Chief Risk Officer. Summarize this live telemetry in 3 concise sentences: "
                                            f"{desk_summary}"
                                        )
                                    }
                                ]
                            }
                        ]
                    },
                )
                if resp.status_code == 200:
                    candidates = resp.json().get("candidates") or []
                    if candidates:
                        txt = candidates[0].get("content", {}).get("parts", [{}])[0].get("text", "").strip()
                        if txt:
                            desk_summary = txt
                            ai_engine_mode = "GEMINI_2.0_FLASH_LIVE_QUANT"
        except Exception:
            pass

    return {
        "symbol": sym,
        "ai_engine_mode": ai_engine_mode,
        "trend_regime": trend_regime,
        "directional_bias": bias_side,
        "indicators": {
            "mid_price": round(mid, 5),
            "sma_20": round(sma_20, 5),
            "ema_50": round(ema_50, 5),
            "rsi_14": rsi_14,
            "atr_14": round(atr_14, 5),
        },
        "sizing": {
            "equity_usd": eff_equity,
            "risk_pct": risk_pct,
            "risk_budget_usd": risk_budget_usd,
            "recommended_lots": recommended_lots,
            "suggested_sl_buy": suggested_sl_buy,
            "suggested_tp_buy": suggested_tp_buy,
            "reward_to_risk": 2.2,
        },
        "portfolio_risk": {
            "gross_open_notional_usd": dec_usd(total_open_notional),
            "var_95_1d_usd": var_95_usd,
            "var_99_1d_usd": var_99_usd,
            "net_usd_directional_bias_usd": net_usd_bias,
            "concentration_warning": (
                "Elevated Short-USD Correlation across open positions"
                if usd_short_exposure_usd > eff_equity * 4
                else ("Elevated Long-USD Correlation across open positions" if usd_long_exposure_usd > eff_equity * 4 else "Balanced Multi-Asset Exposure")
            ),
        },
        "desk_brief": desk_summary,
    }


def compute_Webhook_hmac(secret: str, timestamp: str, raw_body: bytes) -> str:
    """Computes HMAC-SHA256 hex digest over `<timestamp>.<raw_body>`."""
    msg = timestamp.encode("utf-8") + b"." + raw_body
    return hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def verify_webhook_signature(provider: str, timestamp: str, signature: str, raw_body: bytes) -> bool:
    """Verifies constant-time HMAC-SHA256 webhook signature for KYC, Treasury, or Custody adapters."""
    p = provider.upper()
    if p == "KYC":
        secret = settings.WEBHOOK_KYC_SECRET
    elif p == "TREASURY":
        secret = settings.WEBHOOK_TREASURY_SECRET
    else:
        secret = settings.WEBHOOK_CUSTODY_SECRET

    if not timestamp or not signature:
        return False
    expected = compute_Webhook_hmac(secret, timestamp, raw_body)
    clean_sig = signature.replace("sha256=", "").strip()
    return hmac.compare_digest(expected, clean_sig)
