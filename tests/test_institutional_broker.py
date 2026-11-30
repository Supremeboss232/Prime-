import inspect
import shutil
import uuid

import pyotp
import pytest
from fastapi.testclient import TestClient

from app.core.config import settings
from app.core.encryption import decrypt_pii
from app.db.engine import db
from app.services import market_service
from app.services.execution_service import process_pending_orders
from app.services.institutional_service import compute_Webhook_hmac
from app.services.ledger_service import _csv_safe, verify_ledger_integrity
from main import app

VALID_PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
VALID_PDF_BYTES = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF"


def _login_bearer(client: TestClient, email: str, password: str, totp_code: str = None, recovery_code: str = None):
    payload = {"email": email, "password": password}
    if totp_code:
        payload["totp_code"] = totp_code
    if recovery_code:
        payload["recovery_code"] = recovery_code
    return client.post("/api/v1/auth/login", json=payload)


def _auth_headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(scope="module")
def test_client():
    created_emails = []
    created_plan_ids = []
    created_cal_ids = []
    with TestClient(app) as client:
        yield client, created_emails, created_plan_ids, created_cal_ids

    # Remove all test-created users, operational rows & artifacts leaving DB spotless
    for pid in created_plan_ids:
        db.execute_query("DELETE FROM investment_plans WHERE id = ?", (pid,), fetch="none")
    for cid in created_cal_ids:
        db.execute_query("DELETE FROM economic_calendar WHERE id = ?", (cid,), fetch="none")

    for email in created_emails:
        row = db.execute_query("SELECT id FROM users WHERE LOWER(email) = ?", (email.lower(),), fetch="one")
        if row:
            uid = row["id"]
            kyc_dir = settings.KYC_STORAGE_DIR / uid
            if kyc_dir.exists():
                shutil.rmtree(kyc_dir, ignore_errors=True)
            for tbl in (
                "api_keys",
                "sub_accounts",
                "ledger_lines",
                "journal_entries",
                "wallet_transactions",
                "payout_requests",
                "deposit_requests",
                "support_tickets",
                "orders_positions",
                "user_investments",
                "withdrawal_whitelist",
                "crypto_balances",
                "onboarding_applications",
                "kyc_documents",
                "notifications_inbox",
                "password_reset_tokens",
                "user_sessions",
                "security_audit_logs",
            ):
                db.execute_query(f"DELETE FROM {tbl} WHERE user_id = ?", (uid,), fetch="none")
            db.execute_query("DELETE FROM users WHERE id = ?", (uid,), fetch="none")

    db.execute_query("DELETE FROM contact_inquiries WHERE email LIKE 'pytest_%'", (), fetch="none")
    db.execute_query("DELETE FROM webhook_events WHERE event_id LIKE 'pytest_%'", (), fetch="none")
    db.execute_query("DELETE FROM security_audit_logs WHERE event_type = 'ADMIN_INQUIRY_RESOLVED' OR details LIKE '%pytest_%'", (), fetch="none")


def _provision_staff(client: TestClient, created_emails: list, admin_token: str, role: str) -> tuple[str, str]:
    suffix = uuid.uuid4().hex[:8]
    email = f"pytest_{role.lower()}_{suffix}@stockerprime.com"
    pw = "StaffSecure#2026!"
    created_emails.append(email)
    reg = client.post(
        "/api/v1/auth/register",
        json={"full_name": f"Staff {role}", "email": email, "password": pw, "country": "United States"},
    )
    assert reg.status_code == 201, reg.text
    uid = reg.json()["user"]["id"]
    up = client.post(
        f"/api/v1/admin/users/{uid}/role",
        headers=_auth_headers(admin_token),
        json={"role": role},
    )
    assert up.status_code == 200, up.text
    tok = _login_bearer(client, email, pw).json()["access_token"]
    return email, tok


def test_clean_zero_mock_architecture_and_routes(test_client):
    client, _, created_plan_ids, created_cal_ids = test_client

    # Verify synthetic random simulation has been removed from market_service
    src = inspect.getsource(market_service)
    assert "random.uniform" not in src
    assert "random.randint" not in src
    assert "random.Random" not in src

    # Verify clean baseline DB contains zero fake traders or legacy tastyfx accounts
    users = db.execute_query("SELECT email, role, demo_balance, active_mode FROM users")
    assert all("tastyfx" not in u["email"].lower() for u in users)
    assert all(float(u.get("demo_balance") or 0.0) == 0.0 for u in users)
    assert any(u["role"] == "SUPER_ADMIN" for u in users)

    # Disabled simulator / self-minting endpoints reject cleanly
    adm_tok = _login_bearer(client, "admin@stockerprime.com", "StockerAdmin#2026!").json()["access_token"]
    assert client.post("/api/v1/account/mode", headers=_auth_headers(adm_tok), json={"mode": "DEMO"}).status_code in (404, 405, 410)
    assert client.post("/api/v1/account/demo-reset", headers=_auth_headers(adm_tok)).status_code in (404, 405, 410)
    assert client.post("/api/v1/wallet/transaction", headers=_auth_headers(adm_tok), json={"tx_type": "DEPOSIT", "amount_usd": 1000}).status_code == 410

    # Sync real market quote feed before testing instrument & snapshot routes
    market_service.market_engine.tick_markets(force=True)
    snap = client.get("/api/v1/markets/snapshot")
    assert snap.status_code == 200
    inst_syms = {item["symbol"] for item in snap.json()["instruments"]}
    assert len(inst_syms) >= 50
    for eq_sym in (
        "AAPL/USD", "NVDA/USD", "MSFT/USD", "SPY/USD", "AMZN/USD", "GOOGL/USD", "META/USD", "TSLA/USD",
        "AVGO/USD", "AMD/USD", "TSM/USD", "ASML/USD", "NFLX/USD", "CRM/USD", "ORCL/USD", "PLTR/USD",
        "JPM/USD", "GS/USD", "BRK-B/USD", "V/USD", "LLY/USD", "UNH/USD", "XOM/USD",
        "QQQ/USD", "DIA/USD", "TLT/USD", "GLD/USD",
        "XAG/USD", "WTI/USD", "BRENT/USD", "NAS100", "US30", "GER40", "UK100",
    ):
        assert eq_sym in inst_syms, f"Missing direct equity / ETF / global instrument {eq_sym}"

    scr = client.get("/api/v1/securities/screener")
    assert scr.status_code == 200
    assert scr.json()["total_securities"] >= 27
    assert len(scr.json()["model_baskets"]) == 4

    # Verify all public/auth HTML routes + strict CSP zero inline JS + zero legacy placeholders
    routes = [
        "/", "/markets", "/platforms", "/accounts", "/tools", "/research",
        "/about", "/legal", "/contact", "/login", "/register",
        "/onboarding", "/dashboard", "/portal/individual", "/portal/joint",
        "/portal/corporate", "/portal/institutional", "/admin", "/forgot-password",
        "/instrument/EUR%2FUSD",
    ]
    forbidden = [
        'href="#"',
        "1330 W Fulton",
        "tastyfx",
        "Marcus Vance",
        "Elena Rostova",
        "$100,000 Practice",
        "Practice Mode",
        "Virtual Equity",
        "Simulated ECN",
        "Web Workstation",
        "HATRUS44",
        "bc1qxy",
    ]
    for path in routes:
        res = client.get(path)
        assert res.status_code == 200, f"Route {path} returned {res.status_code}"
        html = res.text
        assert "/css/enterprise.css" in html
        assert "/js/core-sdk.js" in html
        for bad in forbidden:
            assert bad.lower() not in html.lower(), f"Mock placeholder '{bad}' found in {path}"

    for strict_path in (
        "/login", "/register", "/forgot-password", "/onboarding",
        "/dashboard", "/portal/individual", "/portal/joint", "/portal/corporate", "/portal/institutional",
        "/admin",
    ):
        body = client.get(strict_path).text
        assert "<script>" not in body
        assert "onclick=" not in body.lower()

    # Verify 10-Desk Admin Console & 4-Track Client Portal DOM markers
    adm_html = client.get("/admin").text
    for desk_id in (
        "adm-view-exec",
        "adm-view-ledger",
        "adm-view-kyc-retail",
        "adm-view-kyb-entity",
        "adm-view-clients",
        "adm-view-deposits",
        "adm-view-payouts",
        "adm-view-dealing",
        "adm-view-cms",
        "adm-view-whitelabel",
        "admTrackCardsGrid",
        "admRetailKycCards",
        "admEntityKybCards",
        "udTrackSelect",
    ):
        assert desk_id in adm_html, f"Missing 10-Desk Admin marker {desk_id}"

    # Public contact & health endpoints
    health = client.get("/api/v1/system/health")
    assert health.status_code == 200
    assert health.json()["integrations"]["market_liquidity"]["mode"] == "LIVE_EXTERNAL_MARKET_FEED"

    inq = client.post(
        "/api/v1/contact",
        json={
            "full_name": "Institutional Evaluator",
            "email": "pytest_eval@example.com",
            "desk_type": "Institutional Sales",
            "subject": "Prime Execution Inquiry",
            "message": "Evaluating institutional custody architecture and double-entry reconciliation.",
        },
    )
    assert inq.status_code == 201


def test_live_institutional_lifecycle_zero_demo(test_client):
    client, created_emails, created_plan_ids, created_cal_ids = test_client
    suffix = uuid.uuid4().hex[:8]
    trader_email = f"pytest_live_{suffix}@stockerprime.com"
    created_emails.append(trader_email)

    adm_login = _login_bearer(client, "admin@stockerprime.com", "StockerAdmin#2026!")
    assert adm_login.status_code == 200, adm_login.text
    adm_token = adm_login.json()["access_token"]

    _, comp_token = _provision_staff(client, created_emails, adm_token, "COMPLIANCE_OFFICER")
    _, tres_token = _provision_staff(client, created_emails, adm_token, "TREASURY_OPS")
    _, risk_token = _provision_staff(client, created_emails, adm_token, "RISK_DESK")

    # 1. Register client -> starts STRICTLY at $0.00 LIVE balance & REGISTERED stage
    reg = client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Institutional Client Account",
            "email": trader_email,
            "password": "Str0ngVault!Password",
            "country": "Switzerland",
            "entity_type": "CORPORATE",
        },
    )
    assert reg.status_code == 201, reg.text
    token = reg.json()["access_token"]
    user = reg.json()["user"]
    assert user["active_mode"] == "LIVE"
    assert user["demo_balance"] == 0.0
    assert user["cash_balance"] == 0.0
    assert user["compliance_stage"] == "REGISTERED"

    # 2. Compliance Gate blocks LIVE trading and LIVE deposit requests until approved
    blocked_ord = client.post(
        "/api/v1/orders/place",
        headers=_auth_headers(token),
        json={"symbol": "EUR/USD", "side": "BUY", "lots": 0.1, "order_type": "MARKET"},
    )
    assert blocked_ord.status_code == 403

    # 3. Complete 5-Step Institutional Onboarding + Fernet PII encryption + KYC PNG/PDF magic-byte verification
    prof = client.post(
        "/api/v1/onboarding/profile",
        headers=_auth_headers(token),
        json={
            "entity_type": "CORPORATE",
            "legal_name": "Authorized Signatory",
            "company_name": "Zurich Quant Capital AG",
            "registration_number": "CHE-409.118.202",
            "ubo_details": "Primary Beneficial Owner 100%",
            "date_of_birth": "1986-04-12",
            "nationality": "Switzerland",
            "residential_address": "Bahnhofstrasse 42, Zurich",
            "tax_id": "756-9821-4410-89",
            "pep_declared": False,
        },
    )
    assert prof.status_code == 200, prof.text
    oa_row = db.execute_query("SELECT tax_id_enc FROM onboarding_applications WHERE user_id = ?", (user["id"],), fetch="one")
    assert decrypt_pii(oa_row["tax_id_enc"]) == "756-9821-4410-89"

    suit = client.post(
        "/api/v1/onboarding/suitability",
        headers=_auth_headers(token),
        json={
            "annual_income_tier": "$250,000 - $500,000",
            "liquid_net_worth_tier": "$1,000,000+",
            "source_of_funds": "Corporate Treasury Reserves",
            "trading_experience_years": "5+ Years Institutional FX",
            "quiz_margin_answer": "Automatic margin liquidation stops out positions",
            "quiz_leverage_answer": "Amplifies both gains and losses",
        },
    )
    assert suit.status_code == 200 and suit.json()["suitability_score"] >= 80

    up_id = client.post(
        "/api/v1/onboarding/kyc-upload",
        headers=_auth_headers(token),
        data={"doc_type": "GOV_ID_FRONT"},
        files={"file": ("passport.png", VALID_PNG_BYTES, "image/png")},
    )
    assert up_id.status_code == 200
    doc_id = up_id.json()["document"]["id"]

    up_poa = client.post(
        "/api/v1/onboarding/kyc-upload",
        headers=_auth_headers(token),
        data={"doc_type": "PROOF_OF_ADDRESS"},
        files={"file": ("statement.pdf", VALID_PDF_BYTES, "application/pdf")},
    )
    assert up_poa.status_code == 200

    sub = client.post(
        "/api/v1/onboarding/submit",
        headers=_auth_headers(token),
        json={"risk_acknowledged": True, "digital_signature": "Authorized Signatory"},
    )
    assert sub.status_code == 200 and sub.json()["compliance_stage"] == "PENDING_COMPLIANCE_REVIEW"

    # RBAC separation checks
    assert client.post("/api/v1/admin/settings", headers=_auth_headers(comp_token), json={"settings_map": {"company_name": "X"}}).status_code == 403
    assert client.post("/api/v1/admin/settings", headers=_auth_headers(risk_token), json={"settings_map": {"company_name": "X"}}).status_code == 403
    assert client.post(f"/api/v1/admin/onboarding/{user['id']}/review", headers=_auth_headers(tres_token), json={"action": "APPROVE"}).status_code == 403

    view_doc = client.get(f"/api/v1/admin/kyc/documents/{doc_id}", headers=_auth_headers(comp_token))
    assert view_doc.status_code == 200 and view_doc.content.startswith(b"\x89PNG")

    assert client.post(
        f"/api/v1/admin/onboarding/{user['id']}/review",
        headers=_auth_headers(comp_token),
        json={"action": "APPROVE", "reviewer_note": "KYC & LEI verified"},
    ).status_code == 200

    # 4. Deposit Funding Request -> Treasury Ops Settlement -> Cash Credited
    dep_req = client.post(
        "/api/v1/wallet/deposit-request",
        headers=_auth_headers(token),
        json={"rail": "FEDWIRE", "asset": "USD", "amount_usd": 40000.0, "tx_proof_note": "FED-LIVE-9001"},
    )
    assert dep_req.status_code == 201, dep_req.text
    dep_id = dep_req.json()["deposit"]["id"]

    dep_ok = client.post(
        f"/api/v1/admin/deposits/{dep_id}/process",
        headers=_auth_headers(tres_token),
        json={"action": "APPROVE", "admin_note": "Wire settled in custody bank"},
    )
    assert dep_ok.status_code == 200 and dep_ok.json()["status"] == "COMPLETED"

    # 5. Live Market Execution + Partial Close + Flatten All + Analytics + Pending Margin Guard
    o1 = client.post(
        "/api/v1/orders/place",
        headers=_auth_headers(token),
        json={"symbol": "EUR/USD", "side": "BUY", "lots": 0.50, "order_type": "MARKET"},
    )
    assert o1.status_code == 201, o1.text
    oid1 = o1.json()["order"]["id"]

    part = client.post(f"/api/v1/orders/{oid1}/close", headers=_auth_headers(token), json={"lots": 0.20})
    assert part.status_code == 200 and part.json()["settled"]["partial"] is True

    o2 = client.post(
        "/api/v1/orders/place",
        headers=_auth_headers(token),
        json={"symbol": "GBP/USD", "side": "SELL", "lots": 0.10, "order_type": "MARKET"},
    )
    assert o2.status_code == 201

    # 5a-bis. Institutional Multi-Leg Securities Basket Execution & Dividend Yield Harvesting
    bsk_res = client.post(
        "/api/v1/orders/basket",
        headers=_auth_headers(token),
        json={
            "basket_name": "Magnificent Tech & Sovereign Yield Test Basket",
            "legs": [
                {"symbol": "AAPL/USD", "side": "BUY", "lots": 0.01},
                {"symbol": "NVDA/USD", "side": "BUY", "lots": 0.01},
                {"symbol": "JPM/USD", "side": "BUY", "lots": 0.01},
                {"symbol": "TLT/USD", "side": "BUY", "lots": 0.02},
            ],
        },
    )
    assert bsk_res.status_code == 201, bsk_res.text
    assert bsk_res.json()["legs_filled"] == 4

    div_res = client.post("/api/v1/securities/claim-dividend", headers=_auth_headers(token))
    assert div_res.status_code == 200, div_res.text
    assert float(div_res.json()["dividend_credited_usd"]) >= 2.0
    assert len(div_res.json()["distributions"]) == 4

    flat = client.post("/api/v1/orders/close-all", headers=_auth_headers(token))
    assert flat.status_code == 200 and flat.json()["closed_count"] >= 6

    ana = client.get("/api/v1/account/analytics", headers=_auth_headers(token))
    assert ana.status_code == 200 and ana.json()["total_trades"] >= 3

    # 5b. Level-2 Order Book Depth Ladder (DOM), Segregated Sub-Accounts & HMAC API Keys
    depth_res = client.get("/api/v1/markets/depth/EUR/USD")
    assert depth_res.status_code == 200
    depth_json = depth_res.json()
    assert len(depth_json["bids"]) == 8 and len(depth_json["asks"]) == 8
    assert depth_json["total_bid_lots"] > 0 and depth_json["total_ask_lots"] > 0

    sub_create = client.post(
        "/api/v1/institutional/sub-accounts",
        headers=_auth_headers(token),
        json={"label": "Systematic FX Sleeve", "strategy_type": "FX_MACRO", "margin_mode": "ISOLATED", "max_leverage": 20},
    )
    assert sub_create.status_code == 201, sub_create.text
    sub_id = sub_create.json()["sub_account"]["id"]

    sub_tx_in = client.post(
        f"/api/v1/institutional/sub-accounts/{sub_id}/transfer",
        headers=_auth_headers(token),
        json={"direction": "TO_SUB", "amount_usd": 5000.0},
    )
    assert sub_tx_in.status_code == 200 and float(sub_tx_in.json()["sub_account"]["allocated_cash_usd"]) == 5000.0

    sub_tx_out = client.post(
        f"/api/v1/institutional/sub-accounts/{sub_id}/transfer",
        headers=_auth_headers(token),
        json={"direction": "FROM_SUB", "amount_usd": 2000.0},
    )
    assert sub_tx_out.status_code == 200 and float(sub_tx_out.json()["sub_account"]["allocated_cash_usd"]) == 3000.0

    key_create = client.post(
        "/api/v1/institutional/api-keys",
        headers=_auth_headers(token),
        json={"label": "LD4 FIX Engine", "permissions": "TRADE_EXECUTION", "ip_allowlist": "198.51.100.10"},
    )
    assert key_create.status_code == 201, key_create.text
    assert key_create.json()["raw_secret_once"].startswith("sp_live_")
    key_id = key_create.json()["api_key"]["id"]
    assert client.delete(f"/api/v1/institutional/api-keys/{key_id}", headers=_auth_headers(token)).status_code == 200

    # 5c. Quantitative Institutional Grade (AAA-BB), Strict Track-Isolated Subscription Channels, AI Risk Copilot & HMAC Webhooks
    assert client.get("/tiers").status_code == 200
    grade_res = client.get("/api/v1/account/grade", headers=_auth_headers(token))
    assert grade_res.status_code == 200
    g_json = grade_res.json()
    assert g_json["rating"] in {"AAA", "AA", "A", "BBB", "BB"}
    assert "factors" in g_json
    assert g_json["account_track"] == "CORPORATE"
    assert all(t["track"] == "CORPORATE" for t in g_json["available_tiers"]), "Cross-track subscription leakage detected!"

    dash_html = client.get("/dashboard").text
    assert "portal-router.js" in dash_html, "Missing portal router script in /dashboard"

    # Verify the 4 Physically Distinct Portal HTML Architectures (/portal/individual, /portal/joint, /portal/corporate, /portal/institutional)
    p_ind_html = client.get("/portal/individual").text
    p_jnt_html = client.get("/portal/joint").text
    p_crp_html = client.get("/portal/corporate").text
    p_ins_html = client.get("/portal/institutional").text

    assert "ind-app-body" in p_ind_html and "ind-bottom-dock" in p_ind_html and "indStockDrawerBackdrop" in p_ind_html and "indDcaForm" in p_ind_html
    assert "indWealthCanvas" in p_ind_html and "indStockDetailModal" in p_ind_html and "indBundleBuilderModal" in p_ind_html and "indFireSimulatorModal" in p_ind_html and "indTaxHarvestModal" in p_ind_html
    assert "jnt-symmetry-bridge" not in p_ind_html and "crp-ledger-strip" not in p_ind_html and "ins-quadrant-grid" not in p_ind_html

    assert "jnt-app-body" in p_jnt_html and "jnt-symmetry-bridge" in p_jnt_html and "jnt-pillar-bar" in p_jnt_html and "jCosignForm" in p_jnt_html
    assert "jntEstateSankeyCanvas" in p_jnt_html and "jntSignatureCeremonyModal" in p_jnt_html and "jntCounterProposalModal" in p_jnt_html and "jntSuccessionModal" in p_jnt_html and "jntTrustScheduleModal" in p_jnt_html
    assert "ind-bottom-dock" not in p_jnt_html

    assert "crp-app-body" in p_crp_html and "crp-ledger-strip" in p_crp_html and "crp-tier2-bar" in p_crp_html and "cInvoiceForm" in p_crp_html
    assert "crpCashflowLadderCanvas" in p_crp_html and "crpNostroMatrix" in p_crp_html and "crpSwiftAdviceModal" in p_crp_html and "crpFxStressModal" in p_crp_html and "crpBatchInvoiceModal" in p_crp_html and "crpIntercompanySweepModal" in p_crp_html
    assert "ind-bottom-dock" not in p_crp_html

    assert "ins-terminal-body" in p_ins_html and "ins-quadrant-grid" in p_ins_html and "ins-icon-rail" in p_ins_html and "insExecMode" in p_ins_html
    assert "insTimeAndSales" in p_ins_html and "insCommandPaletteModal" in p_ins_html and "insTcaInspectorModal" in p_ins_html and "insRiskMatrixModal" in p_ins_html and "insFixInspectorModal" in p_ins_html
    assert "ind-bottom-dock" not in p_ins_html

    # Test Track 1 Backend State Machine: Personal Auto-Invest DCA Plan Creation, Cycle Execution & Tax-Loss Harvest Swap
    dca_create = client.post(
        "/api/v1/personal/auto-invest",
        headers=_auth_headers(token),
        json={"symbol": "AAPL/USD", "amount_usd": 300.0, "frequency": "MONTHLY", "target_goal_name": "Retirement Portfolio"},
    )
    assert dca_create.status_code == 201, dca_create.text
    dca_id = dca_create.json()["plan"]["id"]
    dca_exec = client.post(f"/api/v1/personal/auto-invest/{dca_id}/execute", headers=_auth_headers(token))
    assert dca_exec.status_code == 200 and dca_exec.json()["shares_acquired"] >= 1
    assert int(dca_exec.json()["plan"]["runs_count"]) == 1
    dca_order_id = dca_exec.json()["order_id"]

    harvest_res = client.post(
        "/api/v1/personal/tax-harvest",
        headers=_auth_headers(token),
        json={"position_id": dca_order_id, "replacement_symbol": "SPY/USD"},
    )
    assert harvest_res.status_code == 200 and harvest_res.json()["replacement_symbol"] == "SPY/USD"

    # Test Track 2 Backend State Machine: Joint Dual-Owner Co-Signature Mandate Creation, Partner 2 Counter-Proposal & 2-of-2 Seal
    jcs_create = client.post(
        "/api/v1/joint/cosign-requests",
        headers=_auth_headers(token),
        json={"request_type": "JOINT_DISBURSEMENT", "title": "Approve $10,000 Family College Trust Transfer", "amount_usd": 10000.0},
    )
    assert jcs_create.status_code == 201, jcs_create.text
    jcs_id = jcs_create.json()["cosign_request"]["id"]
    jcs_amend = client.post(
        f"/api/v1/joint/cosign-requests/{jcs_id}/amend",
        headers=_auth_headers(token),
        json={"title": "Approve $12,500 Family College Trust Transfer", "amount_usd": 12500.0, "note": "Partner 2 Tuition Adjustment"},
    )
    assert jcs_amend.status_code == 200 and jcs_amend.json()["cosign_request"]["co_signer_status"] == "AMENDED_BY_PARTNER_2"
    jcs_app = client.post(f"/api/v1/joint/cosign-requests/{jcs_id}/approve", headers=_auth_headers(token))
    assert jcs_app.status_code == 200 and jcs_app.json()["cosign_request"]["co_signer_status"] == "DUAL_SIGNED_APPROVED"

    # Test Track 3 Backend State Machine: Corporate Accounts-Payable FX Invoice Registration, Batch Import & 1-Click Rate Lock Hedge
    cinv_create = client.post(
        "/api/v1/corporate/fx-invoices",
        headers=_auth_headers(token),
        json={"invoice_ref": "INV-EUR-2026-99", "vendor_name": "Munich Precision GmbH", "currency_pair": "EUR/USD", "notional_usd": 50000.0, "hedge_ratio_pct": 100.0, "due_date": "2026-12-31"},
    )
    assert cinv_create.status_code == 201, cinv_create.text
    cinv_id = cinv_create.json()["invoice"]["id"]
    cinv_hedge = client.post(f"/api/v1/corporate/fx-invoices/{cinv_id}/hedge", headers=_auth_headers(token))
    assert cinv_hedge.status_code == 200 and cinv_hedge.json()["invoice"]["status"] == "HEDGED_LOCKED"

    batch_inv = client.post(
        "/api/v1/corporate/fx-invoices/batch",
        headers=_auth_headers(token),
        json={
            "invoices": [
                {"invoice_ref": "SAP-901", "vendor_name": "Siemens AG", "currency_pair": "EUR/USD", "notional_usd": 75000.0, "hedge_ratio_pct": 100.0, "due_date": "2026-12-31"},
                {"invoice_ref": "NET-902", "vendor_name": "Rolls-Royce PLC", "currency_pair": "GBP/USD", "notional_usd": 60000.0, "hedge_ratio_pct": 90.0, "due_date": "2027-01-15"},
            ],
            "auto_lock_rates": True,
        },
    )
    assert batch_inv.status_code == 201 and batch_inv.json()["created_count"] == 2

    # Test Track 4 Backend State Machine: Institutional Prime Algorithmic Slicing Order (VWAP Dark/Lit Sweep) & Options Chain Greeks
    algo_res = client.post(
        "/api/v1/institutional/algo-orders",
        headers=_auth_headers(token),
        json={"algo_strategy": "VWAP_DARK_LIT", "symbol": "NVDA/USD", "side": "BUY", "total_lots": 0.10, "slices_count": 5, "venue_route": "EQUINIX_LD4_DARK_POOL"},
    )
    assert algo_res.status_code == 201, algo_res.text
    assert algo_res.json()["algo_execution"]["status"] == "COMPLETED"

    opt_res = client.get("/api/v1/institutional/options-chain?symbol=NVDA/USD", headers=_auth_headers(token))
    assert opt_res.status_code == 200 and len(opt_res.json()["chain"]) == 7

    ifrs_res = client.get("/api/v1/corporate/ifrs9-effectiveness", headers=_auth_headers(token))
    assert ifrs_res.status_code == 200 and "camt053_xml" in ifrs_res.json()

    est_res = client.post(
        "/api/v1/joint/estate-assets",
        headers=_auth_headers(token),
        json={"asset_name": "Geneva Family Residence", "category": "REAL_ESTATE", "valuation_usd": 1200000.0},
    )
    assert est_res.status_code == 201 and est_res.json()["estate_asset"]["holder_1_share_usd"] == 600000.0

    alrt_res = client.post(
        "/api/v1/personal/price-alerts",
        headers=_auth_headers(token),
        json={"symbol": "NVDA/USD", "target_price": 135.0, "condition": "BELOW", "auto_buy_shares": 2},
    )
    assert alrt_res.status_code == 201 and alrt_res.json()["alert"]["status"] == "ARMED_ACTIVE"

    adm_html = client.get("/admin").text
    assert "admTrackSupervisionModal" in adm_html and "admDealingBookModal" in adm_html and "admStressCallModal" in adm_html

    hdg_res = client.post(
        "/api/v1/admin/dealing/house-hedge",
        headers=_auth_headers(adm_token),
        json={"symbol": "NVDA/USD", "venue": "EQUINIX_LD4_STP", "hedge_ratio_pct": 100.0},
    )
    assert hdg_res.status_code == 200 and hdg_res.json()["status"] == "STP_HEDGED_CONFIRMED"

    str_res = client.post(
        "/api/v1/admin/risk/stress-test",
        headers=_auth_headers(adm_token),
        json={"shock_pct": -10.0, "asset_class": "ALL"},
    )
    assert str_res.status_code == 200 and "evaluated_accounts" in str_res.json()

    # Cleanly flatten any open positions created by the 4 track state machine tests before the pending-order margin test
    client.post("/api/v1/orders/close-all", headers=_auth_headers(token))

    tier_up = client.post(
        "/api/v1/account/tier/upgrade",
        headers=_auth_headers(token),
        json={"tier_code": "COMMERCIAL_DESK"},
    )
    assert tier_up.status_code == 200 and tier_up.json()["subscription_tier"] == "COMMERCIAL_DESK"

    ai_res = client.post(
        "/api/v1/ai/risk-copilot",
        headers=_auth_headers(token),
        json={"symbol": "EUR/USD", "risk_pct": 1.0},
    )
    assert ai_res.status_code == 200
    assert ai_res.json()["sizing"]["recommended_lots"] >= 0.01
    assert "var_95_1d_usd" in ai_res.json()["portfolio_risk"]

    # HMAC-SHA256 Treasury Webhook verification + idempotency
    import json as _json
    wh_event_id = f"pytest_wh_{uuid.uuid4().hex[:8]}"
    wh_body = _json.dumps({
        "event_id": wh_event_id,
        "event_type": "WIRE_SETTLED",
        "user_id": user["id"],
        "amount_usd": 1250.0,
        "rail": "STRIPE_TREASURY_WIRE",
    }).encode("utf-8")
    wh_ts = "1732710000"
    wh_sig = compute_Webhook_hmac(settings.WEBHOOK_TREASURY_SECRET, wh_ts, wh_body)

    # Invalid signature must be rejected 401
    assert client.post(
        "/api/v1/webhooks/treasury",
        content=wh_body,
        headers={"Content-Type": "application/json", "X-Stocker-Timestamp": wh_ts, "X-Stocker-Signature": "bad_sig"},
    ).status_code == 401

    wh_ok = client.post(
        "/api/v1/webhooks/treasury",
        content=wh_body,
        headers={"Content-Type": "application/json", "X-Stocker-Timestamp": wh_ts, "X-Stocker-Signature": wh_sig},
    )
    assert wh_ok.status_code == 200 and wh_ok.json()["status"] == "PROCESSED"

    wh_dup = client.post(
        "/api/v1/webhooks/treasury",
        content=wh_body,
        headers={"Content-Type": "application/json", "X-Stocker-Timestamp": wh_ts, "X-Stocker-Signature": wh_sig},
    )
    assert wh_dup.status_code == 200 and wh_dup.json()["status"] == "IDEMPOTENT_DUPLICATE"

    tb_res = client.get("/api/v1/admin/ledger/trial-balance", headers=_auth_headers(adm_token))
    assert tb_res.status_code == 200 and tb_res.json()["integrity"]["balanced"] is True

    # 5d. Client Security Vault (Anti-Phishing Seal, Withdrawal Lock & Emergency Trading Kill-Switch) + Direct Equities
    sec_freeze = client.post(
        "/api/v1/security/preferences",
        headers=_auth_headers(token),
        json={"anti_phishing_phrase": "ZURICH-SEAL-99", "withdrawal_lock_enabled": True, "trading_frozen": True},
    )
    assert sec_freeze.status_code == 200 and sec_freeze.json()["trading_frozen"] is True
    # While frozen, placing an order must be rejected 403
    assert client.post(
        "/api/v1/orders/place",
        headers=_auth_headers(token),
        json={"symbol": "AAPL/USD", "side": "BUY", "lots": 0.01, "order_type": "MARKET"},
    ).status_code == 403
    # Unfreeze account and acquire 1 share (0.01 lot) of AAPL/USD
    assert client.post(
        "/api/v1/security/preferences",
        headers=_auth_headers(token),
        json={"trading_frozen": False},
    ).status_code == 200
    eq_ord = client.post(
        "/api/v1/orders/place",
        headers=_auth_headers(token),
        json={"symbol": "AAPL/USD", "side": "BUY", "lots": 0.01, "order_type": "MARKET"},
    )
    assert eq_ord.status_code == 201
    assert client.post(f"/api/v1/orders/{eq_ord.json()['order']['id']}/close", headers=_auth_headers(token), json={}).status_code == 200

    # 6. Custody Swap USD -> BTC & Whitelisted Dual-Control Maker-Checker Payout Settlement
    assert client.post(
        "/api/v1/crypto/swap",
        headers=_auth_headers(token),
        json={"from_asset": "USD", "to_asset": "BTC", "amount": 2000.0},
    ).status_code == 200

    assert client.post(
        "/api/v1/treasury/whitelist",
        headers=_auth_headers(token),
        json={
            "label": "Treasury Cold Vault",
            "asset": "USDT",
            "network_or_rail": "TRC-20",
            "destination_address": "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb",
        },
    ).status_code == 201

    pay = client.post(
        "/api/v1/payouts/request",
        headers=_auth_headers(token),
        json={
            "amount_usd": 500.0,
            "asset": "USDT",
            "network_or_rail": "TRC-20",
            "destination_address": "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb",
            "source_wallet": "CASH_ONLY",
        },
    )
    assert pay.status_code == 201 and pay.json()["whitelisted"] is True
    payout_id = pay.json()["payout"]["id"]

    maker_proc = client.post(
        f"/api/v1/admin/payouts/{payout_id}/process",
        headers=_auth_headers(tres_token),
        json={"action": "APPROVE_MAKER", "admin_note": "1st Maker Sign-Off verified"},
    )
    assert maker_proc.status_code == 200 and maker_proc.json()["approval_stage"] == "PENDING_CHECKER"

    proc = client.post(
        f"/api/v1/admin/payouts/{payout_id}/process",
        headers=_auth_headers(adm_token),
        json={"action": "COMPLETE", "tx_hash_or_ref": "0xTXSETTLE001", "admin_note": "2nd Checker Released"},
    )
    assert proc.status_code == 200 and proc.json()["status"] == "COMPLETED"

    # CSV Formula Neutralization + Statements
    assert _csv_safe("=CMD|'/C calc'!A0").startswith("'=")
    csv_res = client.get("/api/v1/reports/statement?format=csv", headers=_auth_headers(token))
    assert csv_res.status_code == 200 and "LEDGER" in csv_res.text

    # 7. CSRF Double-Submit & Strict Origin Enforcement
    cookie_client = TestClient(app)
    assert cookie_client.post("/api/v1/auth/login", json={"email": trader_email, "password": "Str0ngVault!Password"}).status_code == 200
    csrf_val = cookie_client.cookies.get(settings.CSRF_COOKIE_NAME)
    assert csrf_val
    assert cookie_client.post(
        "/api/v1/support/tickets",
        headers={"Origin": "https://host.evil.com", "X-CSRF-Token": csrf_val},
        json={"category": "GENERAL", "subject": "Origin Check", "message": "Should be rejected by origin check."},
    ).status_code == 403
    assert cookie_client.post(
        "/api/v1/support/tickets",
        headers={"X-CSRF-Token": "wrong-csrf"},
        json={"category": "GENERAL", "subject": "CSRF Check", "message": "Should be rejected by csrf check."},
    ).status_code == 403
    sup_ok = cookie_client.post(
        "/api/v1/support/tickets",
        headers={"X-CSRF-Token": csrf_val},
        json={"category": "KYC", "subject": "Compliance Check", "message": "Verified support ticket flow."},
    )
    assert sup_ok.status_code == 201
    sup_id = sup_ok.json()["ticket"]["id"]
    assert client.post(
        f"/api/v1/admin/support/{sup_id}/reply",
        headers=_auth_headers(comp_token),
        json={"status": "RESOLVED", "admin_reply": "Verified by Compliance Desk"},
    ).status_code == 200

    # 8. Admin Mandate & Calendar creation cleanup test
    plan_res = client.post(
        "/api/v1/admin/plans",
        headers=_auth_headers(tres_token),
        json={
            "name": "Pytest Treasury Mandate",
            "category": "Treasury",
            "min_amount": 500.0,
            "max_amount": 50000.0,
            "daily_roi_pct": 0.10,
            "duration_days": 30,
            "capital_back": True,
            "description": "Treasury bill liquidity allocation test.",
        },
    )
    assert plan_res.status_code == 200
    created_plan_ids.append(plan_res.json()["plan"]["id"])

    cal_res = client.post(
        "/api/v1/admin/calendar",
        headers=_auth_headers(adm_token),
        json={"scheduled_at": "2026-12-01T14:00:00Z", "currency": "USD", "impact": "HIGH", "title": "Pytest Macro Event"},
    )
    assert cal_res.status_code == 201
    created_cal_ids.append(cal_res.json()["event"]["id"])

    # 8b. Admin 10-Desk Overview 4-Track Segmentation & 360° Governance Override
    adm_ov = client.get("/api/v1/admin/overview", headers=_auth_headers(adm_token))
    assert adm_ov.status_code == 200
    ov_data = adm_ov.json()
    assert "track_segmentation" in ov_data
    returned_tracks = {item["track"] for item in ov_data["track_segmentation"]}
    for trk_key in ("INDIVIDUAL", "JOINT", "CORPORATE", "INSTITUTIONAL"):
        assert trk_key in returned_tracks
    assert "pending_retail_kyc_count" in ov_data["metrics"]
    assert "pending_entity_kyb_count" in ov_data["metrics"]
    assert "sub_accounts" in ov_data and "api_keys" in ov_data

    gov_up = client.post(
        f"/api/v1/admin/users/{user['id']}/role",
        headers=_auth_headers(adm_token),
        json={
            "entity_type": "INSTITUTIONAL",
            "subscription_tier": "Institutional Prime",
            "account_tier": "Institutional Prime",
            "institutional_grade": "AAA",
            "max_leverage": 200,
            "trading_frozen": False,
        },
    )
    assert gov_up.status_code == 200
    u_detail = client.get(f"/api/v1/admin/users/{user['id']}/detail", headers=_auth_headers(adm_token))
    assert u_detail.status_code == 200
    assert u_detail.json()["user"]["entity_type"] == "INSTITUTIONAL"
    assert u_detail.json()["user"]["institutional_grade"] == "AAA"
    assert int(u_detail.json()["user"]["max_leverage"]) == 200

    # 8c. Owner 1-Click Quick Controls & External API Connection Handshake Verification
    api_test_res = client.post(
        "/api/v1/admin/integrations/test",
        headers=_auth_headers(adm_token),
        json={
            "connector": "MARKET_DATA",
            "provider": "Polygon.io + Yahoo Finance Live",
            "endpoint_or_key": "pk_live_stocker_market_feed_verified",
        },
    )
    assert api_test_res.status_code == 200
    assert api_test_res.json()["status"] == "CONNECTED"

    q_add = client.post(
        f"/api/v1/admin/users/{user['id']}/quick-control",
        headers=_auth_headers(adm_token),
        json={"action": "ADD_MONEY", "amount_usd": 500.0, "note": "Pytest 1-click add money"},
    )
    assert q_add.status_code == 200

    q_portal = client.post(
        f"/api/v1/admin/users/{user['id']}/quick-control",
        headers=_auth_headers(adm_token),
        json={"action": "SWITCH_PORTAL", "entity_type": "CORPORATE"},
    )
    assert q_portal.status_code == 200
    assert q_portal.json()["entity_type"] == "CORPORATE"

    q_alert = client.post(
        f"/api/v1/admin/users/{user['id']}/quick-control",
        headers=_auth_headers(adm_token),
        json={"action": "SEND_ALERT", "alert_title": "Admin Direct Notice", "alert_message": "Welcome to Corporate Portal!"},
    )
    assert q_alert.status_code == 200
    assert q_alert.json()["status"] == "ALERT_SENT"

    new_u_email = f"owner_created_{uuid.uuid4().hex[:6]}@stocker.global"
    create_u_res = client.post(
        "/api/v1/admin/users/create",
        headers=_auth_headers(adm_token),
        json={
            "full_name": "Owner Created Client",
            "email": new_u_email,
            "password": "Str0ngVault!Password",
            "entity_type": "JOINT",
            "initial_cash_usd": 2500.0,
            "auto_approve_id": True,
        },
    )
    assert create_u_res.status_code == 201
    created_u_obj = create_u_res.json()["user"]
    assert created_u_obj["entity_type"] == "JOINT"
    assert float(created_u_obj["cash_balance"]) == 2500.0
    created_emails.append(new_u_email)

    # 9. Pending worker cancellation on insufficient margin
    eur_row = db.execute_query("SELECT ask FROM market_instruments WHERE symbol = 'EUR/USD'", (), fetch="one")
    db.execute_query("UPDATE users SET cash_balance = 5.0 WHERE id = ?", (user["id"],), fetch="none")
    pend_id = f"ord-pend-{uuid.uuid4().hex[:8]}"
    db.execute_query(
        """INSERT INTO orders_positions
           (id, user_id, account_mode, symbol, side, order_type, status, lots, units, entry_price, current_price, margin_used, opened_at)
           VALUES (?, ?, 'LIVE', 'EUR/USD', 'BUY', 'LIMIT', 'PENDING', 5.0, 500000, ?, ?, 10000.0, '2026-01-01T00:00:00+00:00')""",
        (pend_id, user["id"], float(eur_row["ask"]) * 1.1, float(eur_row["ask"])),
        fetch="none",
    )
    process_pending_orders()
    assert db.execute_query("SELECT status FROM orders_positions WHERE id = ?", (pend_id,), fetch="one")["status"] == "CANCELLED"

    # 10. 2FA Enrollment, Recovery Code, Password Change, Session Revocation & Global Ledger Audit
    t_setup = client.post("/api/v1/security/2fa/setup", headers=_auth_headers(token))
    secret = t_setup.json()["secret_manual"]
    t_conf = client.post("/api/v1/security/2fa/confirm", headers=_auth_headers(token), json={"totp_code": pyotp.TOTP(secret).now()})
    assert t_conf.status_code == 200
    rec_codes = t_conf.json()["recovery_codes"]

    assert client.post(
        "/api/v1/security/password/change",
        headers=_auth_headers(token),
        json={"current_password": "Str0ngVault!Password", "new_password": "Rotated#Password99", "totp_code": pyotp.TOTP(secret).now()},
    ).status_code == 200

    tok2 = _login_bearer(client, trader_email, "Rotated#Password99", recovery_code=rec_codes[0]).json()["access_token"]
    assert client.get("/api/v1/auth/me", headers=_auth_headers(tok2)).status_code == 200

    assert verify_ledger_integrity()["balanced"] is True
