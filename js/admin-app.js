/* ============================================================================
   Stocker Prime Global - 10-Desk Enterprise Back-Office & 4-Track RBAC Engine
   Depends on window.StockerSDK (/js/core-sdk.js)
   Strict CSP compliant (zero inline JS), RBAC scoped, 4-Track Client Governance.
============================================================================ */

(function () {
  "use strict";

  const SDK = window.StockerSDK;
  if (!SDK) {
    console.error("StockerSDK must be loaded before admin-app.js");
    return;
  }

  const ROLE_PERMISSIONS = {
    ADMIN: new Set(["*"]),
    SUPER_ADMIN: new Set(["*"]),
    COMPLIANCE_OFFICER: new Set(["overview", "kyc", "onboarding", "users", "inquiries", "support", "audit"]),
    TREASURY_OPS: new Set(["overview", "payouts", "deposits", "ledger", "plans", "users", "audit"]),
    RISK_DESK: new Set(["overview", "orders", "instruments", "markets", "audit"]),
  };

  const DESK_LABELS = {
    exec: "1. HOME & 1-CLICK CONTROLS",
    clients: "2. ALL USERS & MONEY CONTROLS",
    whitelabel: "3. EXTERNAL APIs & WALLETS",
    deposits: "4. APPROVE DEPOSITS (MONEY IN)",
    payouts: "5. APPROVE WITHDRAWALS (MONEY OUT)",
    ledger: "6. ADD/REMOVE MONEY & LOG",
    "kyc-retail": "7. APPROVE PERSONAL & JOINT IDs",
    "kyb-entity": "8. APPROVE COMPANY & FUND IDs",
    dealing: "9. USER TRADES & STOCK PRICES",
    cms: "10. SAVINGS PLANS, NEWS & CHAT",
  };

  function hasPerm(role, cap) {
    const perms = ROLE_PERMISSIONS[String(role || "").toUpperCase()];
    if (!perms) return false;
    return perms.has("*") || perms.has(cap);
  }

  const st = {
    data: null,
    operatorRole: "",
    initializedView: false,
    rejectPayoutId: null,
    inspectUserId: null,
    kycBlobUrl: null,
    clientTrackFilter: "ALL",
  };

  function toast(msg, isError) {
    SDK.toast("admToast", msg, isError);
  }

  function statusBadgeCls(s) {
    const u = String(s || "").toUpperCase();
    if (["PAID", "COMPLETED", "APPROVED", "RESOLVED", "VERIFIED", "APPROVED_TRADING_ENABLED", "ACTIVE"].includes(u)) return "ent-badge-green";
    if (["REJECTED", "FAILED", "CLOSED", "REVOKED"].includes(u)) return "ent-badge-red";
    return "ent-badge-amber";
  }

  function switchView(viewName) {
    /* Alias legacy view names gracefully */
    const aliasMap = { treasury: "payouts", compliance: "kyc-retail" };
    const target = aliasMap[viewName] || viewName;

    document.querySelectorAll(".adm-nav-btn[data-view]").forEach((b) => {
      b.classList.toggle("active", b.dataset.view === target);
    });
    document.querySelectorAll(".adm-view").forEach((v) => {
      v.classList.toggle("active", v.id === "adm-view-" + target);
    });
    const pill = document.getElementById("admActiveDeskPill");
    if (pill) pill.textContent = DESK_LABELS[target] || "ENTERPRISE DESK";
    document.getElementById("admSidebar")?.classList.remove("open");
  }

  function applyRbacVisibility(role) {
    const canExec = hasPerm(role, "ledger") || hasPerm(role, "users") || hasPerm(role, "orders") || hasPerm(role, "overview");
    const canLedger = hasPerm(role, "ledger") || hasPerm(role, "payouts") || hasPerm(role, "deposits");
    const canComp = hasPerm(role, "kyc") || hasPerm(role, "onboarding");
    const canUsers = hasPerm(role, "users");
    const canDep = hasPerm(role, "deposits") || hasPerm(role, "payouts");
    const canPay = hasPerm(role, "payouts") || hasPerm(role, "deposits");
    const canDealing = hasPerm(role, "orders") || hasPerm(role, "markets");
    const canCms = hasPerm(role, "plans") || hasPerm(role, "content") || hasPerm(role, "inquiries") || hasPerm(role, "support");
    const canWl = hasPerm(role, "staff_rbac") || hasPerm(role, "audit");

    const vis = {
      exec: canExec,
      ledger: canLedger,
      "kyc-retail": canComp,
      "kyb-entity": canComp,
      clients: canUsers,
      deposits: canDep,
      payouts: canPay,
      dealing: canDealing,
      cms: canCms,
      whitelabel: canWl,
    };
    document.querySelectorAll(".adm-nav-btn[data-view]").forEach((btn) => {
      const k = btn.dataset.view;
      btn.style.display = vis[k] !== false ? "flex" : "none";
    });

    const adjCard = document.getElementById("admAdjCard");
    if (adjCard) adjCard.style.display = canLedger ? "block" : "none";
    const usersCard = document.getElementById("admUsersCard");
    if (usersCard) usersCard.style.display = canUsers ? "block" : "none";

    if (!st.initializedView) {
      st.initializedView = true;
      const r = String(role || "").toUpperCase();
      if (r === "COMPLIANCE_OFFICER") switchView("kyc-retail");
      else if (r === "TREASURY_OPS") switchView("payouts");
      else if (r === "RISK_DESK") switchView("dealing");
      else switchView("exec");
    }
  }

  /* ── 1. Overview Data Load ──────────────────────────────────────────────── */
  async function loadAdminOverview() {
    try {
      const data = await SDK.api("/api/v1/admin/overview");
      st.data = data;
      const op = data.operator || {};
      st.operatorRole = op.role || "SUPER_ADMIN";

      if (data.settings) SDK.applyBrand(data.settings);
      const opNameEl = document.getElementById("admOpName");
      if (opNameEl) opNameEl.textContent = op.full_name || "Operator";
      const opEmailEl = document.getElementById("admOpEmail");
      if (opEmailEl) opEmailEl.textContent = op.email || "--";
      const rolePillEl = document.getElementById("admRolePill");
      if (rolePillEl) rolePillEl.textContent = st.operatorRole;

      applyRbacVisibility(st.operatorRole);
      renderExecutive();
      renderUsersDirectory();
      renderTreasury();
      renderCompliance();
      renderDealing();
      renderCmsAndSupport();
      renderWhiteLabelAndRbac();
    } catch (err) {
      if (err.status === 403) {
        toast("Access Restricted: Operations role required.", true);
      } else if (err.status !== 401) {
        toast(err.message, true);
      }
    }
  }

  /* ── 2. Desk 01 & Desk 02: Executive Matrix, 4-Track AUM & General Ledger ─ */
  function renderExecutive() {
    const m = (st.data && st.data.metrics) || {};
    const cash = Number(m.total_cash_usd || 0);
    const inv = Number(m.total_invested_usd || 0);
    const earn = Number(m.total_earnings_usd || 0);
    const aum = Number(m.total_aum_usd || cash + inv + earn);

    const setTxt = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = v;
    };

    setTxt("kpiAum", "$" + SDK.fmtNum(aum));
    setTxt("kpiCash", "$" + SDK.fmtNum(cash));
    setTxt("kpiInvested", "$" + SDK.fmtNum(inv));
    setTxt("kpiYield", "$" + SDK.fmtNum(earn));
    setTxt("kpiUsers", String(m.total_users || 0));

    const pendDeposits = Number(m.pending_deposits_count || 0);
    const pendPayouts = Number(m.pending_payouts_count || 0);
    const pendKyc = Number(m.pending_kyc_count || 0);
    const pendRetailKyc = Number(m.pending_retail_kyc_count || 0);
    const pendEntityKyb = Number(m.pending_entity_kyb_count || 0);
    const openOrdersCount = Number(m.open_orders_count || ((st.data && st.data.open_orders) || []).length);

    setTxt("kpiPendingOps", `${pendDeposits + pendPayouts} Queued`);
    setTxt("execTileRetailKyc", `${pendRetailKyc} Pending`);
    setTxt("execTileEntityKyb", `${pendEntityKyb} Pending`);
    setTxt("execTileOpenOrders", `${openOrdersCount} Positions`);

    setTxt("navBadgeDep", String(pendDeposits));
    setTxt("navBadgePay", String(pendPayouts));
    setTxt("navBadgeKyc", String(pendKyc));
    setTxt("navBadgeRetailKyc", String(pendRetailKyc));
    setTxt("navBadgeEntityKyb", String(pendEntityKyb));
    setTxt("navBadgeInq", String(Number(m.open_inquiries_count || 0) + Number(m.open_support_count || 0)));

    /* 4-Track Segmentation Matrix */
    const rawSeg = (st.data && st.data.track_segmentation) || [];
    const segMap = {};
    if (Array.isArray(rawSeg)) {
      rawSeg.forEach((item) => {
        if (item && item.track) segMap[String(item.track).toUpperCase()] = item;
      });
    } else if (rawSeg && typeof rawSeg === "object") {
      Object.assign(segMap, rawSeg);
    }
    ["INDIVIDUAL", "JOINT", "CORPORATE", "INSTITUTIONAL"].forEach((tKey) => {
      const row = segMap[tKey] || { users_count: 0, count: 0, aum_usd: 0 };
      const cnt = Number(row.users_count ?? row.count ?? 0);
      setTxt(`trkCount${tKey}`, `${cnt} Clients`);
      setTxt(`trkAum${tKey}`, `$${SDK.fmtNum(row.aum_usd || 0)} AUM`);
    });

    const denom = Math.max(aum, 1);
    const barCash = document.getElementById("barCash");
    const barInv = document.getElementById("barInvested");
    const barEarn = document.getElementById("barEarnings");
    if (barCash) barCash.style.width = `${Math.max(5, (cash / denom) * 100)}%`;
    if (barInv) barInv.style.width = `${Math.max(5, (inv / denom) * 100)}%`;
    if (barEarn) barEarn.style.width = `${Math.max(5, (earn / denom) * 100)}%`;

    /* General Ledger Double-Entry Reconciliation & SVG Radial Integrity Ring */
    const lrec = (st.data && st.data.ledger_reconciliation) || {};
    setTxt("ledgerTotalDr", "$" + SDK.fmtNum(lrec.total_debits_usd || 0));
    setTxt("ledgerTotalCr", "$" + SDK.fmtNum(lrec.total_credits_usd || 0));
    setTxt("ledgerVariance", "$" + SDK.fmtNum(lrec.variance_usd || 0));

    const isBal = lrec.is_balanced !== false;
    const eqBadge = document.getElementById("ledgerEqBadge");
    if (eqBadge) {
      eqBadge.className = "ent-badge " + (isBal ? "ent-badge-green" : "ent-badge-red");
      eqBadge.textContent = isBal ? "EQUILIBRIUM VERIFIED (DR == CR)" : "VARIANCE DETECTED";
    }
    const execEq = document.getElementById("admExecEqBadge");
    if (execEq) {
      execEq.className = "ent-badge " + (isBal ? "ent-badge-green" : "ent-badge-red");
      execEq.textContent = isBal ? "LEDGER EQUILIBRIUM: DR == CR" : "LEDGER VARIANCE ALERT";
    }
    const ringText = document.getElementById("admLedgerRingText");
    if (ringText) ringText.textContent = isBal ? "100%" : "ALERT";

    /* Symbol Net Exposure Matrix */
    const expBody = document.getElementById("admExposureBody");
    const exps = (st.data && st.data.symbol_exposure) || [];
    if (expBody) {
      expBody.innerHTML = exps.length
        ? exps
            .map(
              (x) => `<tr>
                <td><strong>${SDK.esc(x.symbol)}</strong></td>
                <td class="mono-num" style="color:#059669;">${Number(x.long_lots || 0).toFixed(2)}</td>
                <td class="mono-num" style="color:#dc2626;">${Number(x.short_lots || 0).toFixed(2)}</td>
                <td class="mono-num">$${SDK.fmtNum(x.net_notional_usd || 0)}</td>
                <td class="mono-num" style="color:${Number(x.floating_pnl || 0) >= 0 ? "#059669" : "#dc2626"};">$${SDK.fmtNum(x.floating_pnl || 0)}</td>
              </tr>`
            )
            .join("")
        : `<tr><td colspan="5" style="text-align:center;padding:16px;color:#64748b;">Zero active exposure across all ECN &amp; Equities pairs.</td></tr>`;
    }

    /* Double-Entry Journal Table */
    const ledBody = document.getElementById("admLedgerBody");
    const entries = (st.data && st.data.ledger_entries) || [];
    if (ledBody) {
      ledBody.innerHTML = entries.length
        ? entries
            .slice(0, 60)
            .map(
              (l) => `<tr>
                <td class="mono-num" style="font-size:11px;"><strong>${SDK.esc(l.account_code)}</strong></td>
                <td>${SDK.esc(l.full_name || "Treasury Omnibus")}</td>
                <td class="mono-num" style="color:#059669;">$${SDK.fmtNum(l.debit_usd)}</td>
                <td class="mono-num" style="color:#2563eb;">$${SDK.fmtNum(l.credit_usd)}</td>
                <td class="mono-num">$${SDK.fmtNum(l.balance_after_usd)}</td>
                <td style="font-size:11.5px;color:#475569;">${SDK.esc(l.description || l.reference_type)}</td>
              </tr>`
            )
            .join("")
        : `<tr><td colspan="6" style="text-align:center;padding:16px;color:#64748b;">No double-entry journal lines recorded yet.</td></tr>`;
    }

    loadTrialBalanceAndWebhooks();

    /* Live Multi-Asset & Direct Equities Executive Pricing Board */
    const execMktGrid = document.getElementById("admExecMarketsGrid");
    const markets = (st.data && st.data.markets) || [];
    if (execMktGrid) {
      execMktGrid.innerHTML = markets
        .slice(0, 12)
        .map((mk) => {
          const chg = Number(mk.daily_change_pct || 0);
          return `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;display:flex;justify-content:space-between;align-items:center;">
            <div>
              <div style="display:flex;align-items:center;gap:6px;">
                <strong style="font-size:13.5px;color:#0f172a;">${SDK.esc(mk.symbol)}</strong>
                <span class="ent-badge ent-badge-blue" style="font-size:9.5px;padding:1px 6px;">${SDK.esc(mk.category || "ECN")}</span>
              </div>
              <div class="mono-num" style="font-size:12.5px;font-weight:700;color:#2563eb;margin-top:3px;">${SDK.fmtPx(mk.symbol, mk.bid)} / ${SDK.fmtPx(mk.symbol, mk.ask)}</div>
            </div>
            <div style="text-align:right;">
              <div>${SDK.buildSparklineSvg(mk.symbol, chg)}</div>
              <span class="mono-num" style="font-size:11px;font-weight:700;color:${chg >= 0 ? "#059669" : "#dc2626"};">${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%</span>
            </div>
          </div>`;
        })
        .join("");
    }

      /* 4-Track Live Client Activity Summary Cards */
    const trkActCards = document.getElementById("admTrackActivitySummaryCards");
    if (trkActCards) {
      const dcaList = (st.data && st.data.personal_auto_plans) || [];
      const cosignList = (st.data && st.data.joint_cosign_requests) || [];
      const invList = (st.data && st.data.corporate_fx_invoices) || [];
      const algoList = (st.data && st.data.prime_algo_executions) || [];
      trkActCards.innerHTML = `
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px;">
          <span class="lovable-track-pill" data-track="INDIVIDUAL">1. PERSONAL PORTAL</span>
          <div class="mono-num" style="font-size:22px;font-weight:800;margin:6px 0;">${dcaList.length} Auto-Save Plans</div>
          <div style="font-size:11.5px;color:#64748b;">Recurring stock auto-invest schedules</div>
        </div>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px;">
          <span class="lovable-track-pill" data-track="JOINT">2. JOINT FAMILY PORTAL</span>
          <div class="mono-num" style="font-size:22px;font-weight:800;margin:6px 0;">${cosignList.length} 2-Person Approvals</div>
          <div style="font-size:11.5px;color:#64748b;">Shared account co-signature requests</div>
        </div>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px;">
          <span class="lovable-track-pill" data-track="CORPORATE">3. CORPORATE PORTAL</span>
          <div class="mono-num" style="font-size:22px;font-weight:800;margin:6px 0;">${invList.length} Company Invoices</div>
          <div style="font-size:11.5px;color:#64748b;">Supplier invoices &amp; currency rate locks</div>
        </div>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px;">
          <span class="lovable-track-pill" data-track="INSTITUTIONAL">4. INSTITUTIONAL PORTAL</span>
          <div class="mono-num" style="font-size:22px;font-weight:800;margin:6px 0;">${algoList.length} Automated Orders</div>
          <div style="font-size:11.5px;color:#64748b;">Large fund TWAP / VWAP orders</div>
        </div>`;
    }

    /* Populate the 1-Click User Control Dropdown on the Home Screen */
    const qUserSel = document.getElementById("quickCtrlUserSelect");
    const allUsers = (st.data && st.data.users) || [];
    if (qUserSel && allUsers.length) {
      const prevVal = qUserSel.value;
      qUserSel.innerHTML = allUsers
        .map((u) => {
          const trk = String(u.entity_type || "INDIVIDUAL").toUpperCase();
          const cashStr = "$" + SDK.fmtNum(u.cash_balance || 0);
          const stage = u.compliance_stage === "APPROVED_TRADING_ENABLED" ? "Verified" : "Waiting ID";
          return `<option value="${SDK.esc(u.id)}">${SDK.esc(u.full_name)} (${SDK.esc(u.email)}) — [${SDK.esc(trk)}] Cash: ${cashStr} • ${stage}</option>`;
        })
        .join("");
      if (prevVal && allUsers.some((u) => String(u.id) === String(prevVal))) {
        qUserSel.value = prevVal;
      }
      const selObj = allUsers.find((u) => String(u.id) === String(qUserSel.value)) || allUsers[0];
      const qPortalSel = document.getElementById("quickCtrlPortalSelect");
      if (selObj && qPortalSel) {
        qPortalSel.value = String(selObj.entity_type || "INDIVIDUAL").toUpperCase();
      }
    }
  }

  /* ── 2B. Admin 4-Track Supervision, House A/B-Book STP & Stress Simulator Modals ─ */
  function renderTrackSupervisionTab(tabKey) {
    const body = document.getElementById("admTrackSupervisionBody");
    if (!body) return;
    const d = st.data || {};

    if (tabKey === "DCA") {
      const rows = d.personal_auto_plans || [];
      body.innerHTML = rows.length
        ? `<div class="ent-table-wrap"><table class="ent-table">
            <thead><tr><th>Client</th><th>Symbol</th><th>Cycle USD</th><th>Frequency</th><th>Personal Goal</th><th>Total Invested</th><th>Runs</th></tr></thead>
            <tbody>${rows
              .map(
                (r) => `<tr>
                  <td><strong>${SDK.esc(r.user_name || r.user_email || "Client")}</strong> <span class="mono-num" style="font-size:11px;color:#64748b;">(${SDK.esc(r.account_number || "--")})</span></td>
                  <td><strong>${SDK.esc(r.symbol)}</strong></td>
                  <td class="mono-num">$${SDK.fmtNum(r.amount_usd)}</td>
                  <td><span class="ent-badge ent-badge-green">${SDK.esc(r.frequency)}</span></td>
                  <td>${SDK.esc(r.target_goal_name)}</td>
                  <td class="mono-num">$${SDK.fmtNum(r.total_invested_usd)}</td>
                  <td class="mono-num">${Number(r.runs_count || 0)}</td>
                </tr>`
              )
              .join("")}</tbody></table></div>`
        : `<div style="padding:18px;text-align:center;color:#64748b;">No Individual Auto-Invest DCA plans active.</div>`;
    } else if (tabKey === "COSIGN") {
      const rows = d.joint_cosign_requests || [];
      body.innerHTML = rows.length
        ? `<div class="ent-table-wrap"><table class="ent-table">
            <thead><tr><th>Joint Account</th><th>Type</th><th>Mandate Title</th><th>Amount USD</th><th>Holder 1</th><th>Holder 2</th><th>Quorum Status</th></tr></thead>
            <tbody>${rows
              .map(
                (r) => `<tr>
                  <td><strong>${SDK.esc(r.user_name || r.user_email || "Joint Client")}</strong></td>
                  <td><span class="ent-badge ent-badge-blue">${SDK.esc(r.request_type)}</span></td>
                  <td>${SDK.esc(r.title)}</td>
                  <td class="mono-num"><strong>$${SDK.fmtNum(r.amount_usd)}</strong></td>
                  <td>${SDK.esc(r.initiated_by_name)}</td>
                  <td>${SDK.esc(r.co_signer_name)}</td>
                  <td><span class="ent-badge ${r.co_signer_status === "DUAL_SIGNED_APPROVED" ? "ent-badge-green" : "ent-badge-amber"}">${SDK.esc(r.co_signer_status)}</span></td>
                </tr>`
              )
              .join("")}</tbody></table></div>`
        : `<div style="padding:18px;text-align:center;color:#64748b;">No Joint 2-of-2 Co-Signature mandates recorded.</div>`;
    } else if (tabKey === "INVOICES") {
      const rows = d.corporate_fx_invoices || [];
      body.innerHTML = rows.length
        ? `<div class="ent-table-wrap"><table class="ent-table">
            <thead><tr><th>Corporate Entity</th><th>Invoice Ref</th><th>Vendor</th><th>Pair</th><th>Notional USD</th><th>Hedge Lots</th><th>Locked Rate</th><th>Status</th></tr></thead>
            <tbody>${rows
              .map(
                (r) => `<tr>
                  <td><strong>${SDK.esc(r.user_name || r.user_email || "Corporation")}</strong></td>
                  <td class="mono-num"><strong>${SDK.esc(r.invoice_ref)}</strong></td>
                  <td>${SDK.esc(r.vendor_name)}</td>
                  <td><span class="ent-badge ent-badge-amber">${SDK.esc(r.currency_pair)}</span></td>
                  <td class="mono-num">$${SDK.fmtNum(r.notional_usd)}</td>
                  <td class="mono-num">${Number(r.hedged_lots || 0).toFixed(2)}L</td>
                  <td class="mono-num">${Number(r.locked_rate || 0) > 0 ? r.locked_rate : "UNHEDGED"}</td>
                  <td><span class="ent-badge ${r.status === "HEDGED_LOCKED" ? "ent-badge-green" : "ent-badge-amber"}">${SDK.esc(r.status)}</span></td>
                </tr>`
              )
              .join("")}</tbody></table></div>`
        : `<div style="padding:18px;text-align:center;color:#64748b;">No Corporate Accounts-Payable FX Invoices staged.</div>`;
    } else {
      const rows = d.prime_algo_executions || [];
      body.innerHTML = rows.length
        ? `<div class="ent-table-wrap"><table class="ent-table">
            <thead><tr><th>Prime Institution</th><th>Strategy</th><th>Symbol &amp; Side</th><th>Total Lots</th><th>Slices</th><th>VWAP Fill</th><th>Venue Route</th><th>Status</th></tr></thead>
            <tbody>${rows
              .map(
                (r) => `<tr>
                  <td><strong>${SDK.esc(r.user_name || r.user_email || "Prime Fund")}</strong></td>
                  <td><span class="ent-badge ent-badge-blue">${SDK.esc(r.algo_strategy)}</span></td>
                  <td class="mono-num"><strong>${SDK.esc(r.side)} ${SDK.esc(r.symbol)}</strong></td>
                  <td class="mono-num">${Number(r.total_lots || 0).toFixed(2)}L</td>
                  <td class="mono-num">${Number(r.slices_count || 5)}</td>
                  <td class="mono-num">$${SDK.fmtPx(r.symbol, r.vwap_fill_price)}</td>
                  <td class="mono-num" style="font-size:11px;">${SDK.esc(r.venue_route)}</td>
                  <td><span class="ent-badge ent-badge-green">${SDK.esc(r.status)}</span></td>
                </tr>`
              )
              .join("")}</tbody></table></div>`
        : `<div style="padding:18px;text-align:center;color:#64748b;">No Institutional Prime Algorithmic Blocks executed yet.</div>`;
    }
  }

  function drawHouseExposureCanvas() {
    const canvas = document.getElementById("admHouseExposureCanvas");
    if (!canvas) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    canvas.width = Math.max(420, rect.width - 20);
    canvas.height = Math.max(145, rect.height - 20);
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const exps = ((st.data && st.data.symbol_exposure) || []).slice(0, 5);
    const items = exps.length
      ? exps
      : [
          { symbol: "EUR/USD", long_lots: 12.5, short_lots: 4.2 },
          { symbol: "NVDA/USD", long_lots: 8.4, short_lots: 2.1 },
          { symbol: "XAU/USD", long_lots: 6.0, short_lots: 5.5 },
          { symbol: "AAPL/USD", long_lots: 4.5, short_lots: 1.0 },
        ];

    const maxLots = Math.max(...items.map((x) => Math.max(Number(x.long_lots || 1), Number(x.short_lots || 1))), 5);
    const rowH = canvas.height / items.length;
    const midX = canvas.width * 0.52;

    items.forEach((it, idx) => {
      const y = idx * rowH + 6;
      const bh = Math.max(12, rowH - 12);
      const lW = (Number(it.long_lots || 0) / maxLots) * (canvas.width * 0.38);
      const sW = (Number(it.short_lots || 0) / maxLots) * (canvas.width * 0.38);

      ctx.fillStyle = "#f8fafc";
      ctx.font = "bold 11.5px Inter, sans-serif";
      ctx.fillText(it.symbol, 8, y + bh * 0.72);

      /* Short Bar Left of Midline */
      ctx.fillStyle = "#f43f5e";
      ctx.fillRect(midX - sW, y, sW, bh);

      /* Long Bar Right of Midline */
      ctx.fillStyle = "#10b981";
      ctx.fillRect(midX + 2, y, lW, bh);
    });
  }

  async function loadTrialBalanceAndWebhooks() {
    const tbBody = document.getElementById("admTrialBalanceBody");
    const whBody = document.getElementById("admWebhookBody");
    try {
      const data = await SDK.api("/api/v1/admin/ledger/trial-balance");
      const accts = data.accounts || [];
      if (tbBody) {
        tbBody.innerHTML = accts.length
          ? accts
              .map(
                (a) => `<tr>
                  <td class="mono-num"><strong>${SDK.esc(a.account_code)}</strong></td>
                  <td class="mono-num">${Number(a.line_count || 0)}</td>
                  <td class="mono-num" style="color:#059669;">$${SDK.fmtNum(a.total_debit_usd)}</td>
                  <td class="mono-num" style="color:#2563eb;">$${SDK.fmtNum(a.total_credit_usd)}</td>
                  <td class="mono-num"><strong>$${SDK.fmtNum(a.net_balance_usd)}</strong></td>
                </tr>`
              )
              .join("")
          : `<tr><td colspan="5" style="text-align:center;padding:14px;color:#64748b;">Chart of Accounts initialized at $0.00 equilibrium (0 journal lines).</td></tr>`;
      }
      const whs = data.webhook_events || [];
      if (whBody) {
        whBody.innerHTML = whs.length
          ? whs
              .map(
                (w) => `<tr>
                  <td><span class="ent-badge ent-badge-blue">${SDK.esc(w.provider)}</span></td>
                  <td class="mono-num">${SDK.esc(w.event_id)}</td>
                  <td class="mono-num" style="font-size:11px;">${SDK.esc(w.event_type)}</td>
                  <td><span class="ent-badge ent-badge-green">HMAC OK</span></td>
                  <td><span class="ent-badge ent-badge-green">${SDK.esc(w.status)}</span></td>
                </tr>`
              )
              .join("")
          : `<tr><td colspan="5" style="text-align:center;padding:14px;color:#64748b;">No external webhook events received yet.</td></tr>`;
      }
    } catch (_) {
      /* Operator role without ledger permission */
    }
  }

  /* ── 3. Desk 05: Client Directory & 360° 4-Track Inspector ─────────────── */
  function renderUsersDirectory() {
    const body = document.getElementById("admUsersBody");
    if (!body) return;
    const q = (document.getElementById("admUsersSearch")?.value || "").trim().toLowerCase();
    const trackFilter = (st.clientTrackFilter || "ALL").toUpperCase();

    const users = ((st.data && st.data.users) || []).filter((u) => {
      const uTrack = String(u.entity_type || "INDIVIDUAL").toUpperCase();
      if (trackFilter !== "ALL" && uTrack !== trackFilter) return false;
      if (!q) return true;
      return `${u.full_name} ${u.email} ${u.account_number} ${u.role} ${uTrack} ${u.subscription_tier || u.account_tier || ""}`
        .toLowerCase()
        .includes(q);
    });

    body.innerHTML = users.length
      ? users
          .map((u) => {
            const track = String(u.entity_type || "INDIVIDUAL").toUpperCase();
            const tier = u.subscription_tier || u.account_tier || "Core Retail";
            const grade = u.institutional_grade || "BBB";
            const frozen = Number(u.trading_frozen || 0) > 0;
            const isApproved = u.compliance_stage === "APPROVED_TRADING_ENABLED";
            const portalUrlMap = {
              INDIVIDUAL: "/portal/individual",
              JOINT: "/portal/joint",
              CORPORATE: "/portal/corporate",
              INSTITUTIONAL: "/portal/institutional",
            };
            const portalUrl = portalUrlMap[track] || "/portal/individual";
            return `<tr>
              <td>
                <strong style="color:#0f172a;">${SDK.esc(u.full_name)}</strong>
                ${frozen ? `<span class="ent-badge ent-badge-red" style="margin-left:4px;">FROZEN</span>` : ""}
                <div class="mono-num" style="font-size:11px;color:#64748b;">${SDK.esc(u.account_number)} • ${SDK.esc(u.email)}</div>
              </td>
              <td>
                <span class="lovable-track-pill" data-track="${SDK.esc(track)}" style="font-size:10px;padding:3px 9px;">${SDK.esc(track)}</span>
                <div style="margin-top:4px;"><a href="${portalUrl}" target="_blank" style="font-size:10.5px;color:#2563eb;font-weight:700;text-decoration:none;">Open Portal &nearr;</a></div>
              </td>
              <td>
                <strong style="font-size:12px;color:#0f172a;">${SDK.esc(tier)}</strong>
                <span class="ent-badge ent-badge-blue" style="margin-left:4px;">Grade ${SDK.esc(grade)}</span>
              </td>
              <td><span class="ent-badge ${statusBadgeCls(u.compliance_stage)}">${isApproved ? "APPROVED (ACTIVE)" : SDK.esc(u.compliance_stage || "WAITING ID")}</span></td>
              <td class="mono-num"><strong>$${SDK.fmtNum(Number(u.cash_balance || 0) + Number(u.earnings_balance || 0))}</strong></td>
              <td class="mono-num" style="color:#2563eb;">$${SDK.fmtNum(u.invested_balance || 0)}</td>
              <td>
                <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
                  <button type="button" class="preset-btn btn-row-qctrl" data-uid="${SDK.esc(u.id)}" data-act="ADD_MONEY" data-amt="1000" style="color:#059669;border-color:#6ee7b7;padding:4px 8px;font-size:11px;font-weight:700;">+$1,000</button>
                  <button type="button" class="preset-btn btn-row-qctrl" data-uid="${SDK.esc(u.id)}" data-act="REMOVE_MONEY" data-amt="500" style="color:#d97706;border-color:#fcd34d;padding:4px 8px;font-size:11px;font-weight:700;">&minus;$500</button>
                  ${!isApproved ? `<button type="button" class="preset-btn btn-row-qctrl" data-uid="${SDK.esc(u.id)}" data-act="APPROVE_ID" style="color:#2563eb;border-color:#93c5fd;padding:4px 8px;font-size:11px;font-weight:700;">Approve ID</button>` : ""}
                  <button type="button" class="preset-btn btn-row-qctrl" data-uid="${SDK.esc(u.id)}" data-act="TOGGLE_FREEZE" style="color:${frozen ? "#059669" : "#dc2626"};padding:4px 8px;font-size:11px;">${frozen ? "Unfreeze" : "Freeze"}</button>
                  <button type="button" class="preset-btn btn-inspect-user" data-uid="${SDK.esc(u.id)}" style="padding:4px 8px;font-size:11px;font-weight:700;">Edit Profile</button>
                </div>
              </td>
            </tr>`;
          })
          .join("")
      : `<tr><td colspan="7" style="text-align:center;padding:16px;color:#64748b;">No matching users found in (${SDK.esc(trackFilter)}).</td></tr>`;

    body.querySelectorAll(".btn-inspect-user").forEach((b) => {
      b.addEventListener("click", () => openUser360Modal(b.dataset.uid));
    });

    body.querySelectorAll(".btn-row-qctrl").forEach((b) => {
      b.addEventListener("click", async () => {
        const uid = b.dataset.uid;
        const act = b.dataset.act;
        const amt = Number(b.dataset.amt || 0);
        try {
          await SDK.api(`/api/v1/admin/users/${encodeURIComponent(uid)}/quick-control`, {
            method: "POST",
            body: { action: act, amount_usd: amt, note: `Admin 1-Click Row Action (${act})` },
          });
          toast(`Done! Updated user account (${act.replace("_", " ")}).`);
          await loadAdminOverview();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  }

  async function openUser360Modal(userId) {
    try {
      const data = await SDK.api(`/api/v1/admin/users/${encodeURIComponent(userId)}/detail`);
      const u = data.user || {};
      const onb = data.onboarding || {};
      st.inspectUserId = u.id;
      const track = String(u.entity_type || onb.entity_type || "INDIVIDUAL").toUpperCase();

      const trackBadge = document.getElementById("udTrackBadge");
      if (trackBadge) trackBadge.textContent = `${track} TRACK • ${u.role || "TRADER"}`;
      document.getElementById("udTitle").textContent = `${u.full_name} — ${u.account_number}`;

      const extraMeta =
        track === "JOINT"
          ? `Co-Applicant: <strong>${SDK.esc(onb.co_applicant_name || "Pending")}</strong> (${SDK.esc(onb.co_applicant_email || "N/A")})`
          : track === "CORPORATE" || track === "INSTITUTIONAL"
          ? `Entity: <strong>${SDK.esc(onb.company_name || u.full_name)}</strong> • LEI/Reg: <span class="mono-num">${SDK.esc(onb.registration_number || "Pending")}</span>`
          : `Personal Tax ID Masked: <span class="mono-num">${SDK.esc(onb.tax_id_masked || "N/A")}</span>`;

      document.getElementById("udProfileSummary").innerHTML = `
        <div class="ent-grid-3" style="gap:10px;background:#f8fafc;padding:12px;border-radius:10px;border:1px solid #e2e8f0;">
          <div>
            <div style="font-size:10.5px;color:#64748b;font-weight:700;">EMAIL &amp; TRACK DOSSIER</div>
            <strong>${SDK.esc(u.email)}</strong>
            <div style="font-size:11.5px;color:#475569;margin-top:2px;">${extraMeta}</div>
          </div>
          <div>
            <div style="font-size:10.5px;color:#64748b;font-weight:700;">LIVE CASH / VAULTS / YIELD</div>
            <strong class="mono-num">$${SDK.fmtNum(u.cash_balance)} / $${SDK.fmtNum(u.invested_balance)} / $${SDK.fmtNum(u.earnings_balance)}</strong>
            <div style="font-size:11.5px;color:#475569;margin-top:2px;">Grade Score: <strong>${Number(u.grade_score || 55)}/100</strong> (${SDK.esc(u.institutional_grade || "BBB")})</div>
          </div>
          <div>
            <div style="font-size:10.5px;color:#64748b;font-weight:700;">COMPLIANCE &amp; SECURITY POSTURE</div>
            <strong>${SDK.esc(onb.status || u.compliance_stage)}</strong>
            <div style="font-size:11.5px;color:#475569;margin-top:2px;">2FA: <strong>${Number(u.two_fa_enabled || 0) ? "ENABLED" : "OFF"}</strong> • Freeze: <strong>${Number(u.trading_frozen || 0) ? "FROZEN" : "ACTIVE"}</strong></div>
          </div>
        </div>`;

      const trackSel = document.getElementById("udTrackSelect");
      if (trackSel) trackSel.value = track;
      const tierSel = document.getElementById("udTierSelect");
      if (tierSel) tierSel.value = u.subscription_tier || u.account_tier || "Core Retail";
      const gradeSel = document.getElementById("udGradeSelect");
      if (gradeSel && u.institutional_grade) gradeSel.value = u.institutional_grade;
      const levIn = document.getElementById("udLevInput");
      if (levIn) levIn.value = Number(u.max_leverage || 50);
      const frzChk = document.getElementById("udFrozenChk");
      if (frzChk) frzChk.checked = Number(u.trading_frozen || 0) > 0;

      const ordBox = document.getElementById("udOrdersBox");
      if (ordBox) {
        const ords = (data.orders || []).slice(0, 8);
        ordBox.innerHTML = ords.length
          ? ords
              .map(
                (o) =>
                  `<div style="padding:6px 8px;border-bottom:1px solid #e2e8f0;display:flex;justify-content:space-between;">
                    <span><strong>${SDK.esc(o.symbol)}</strong> ${SDK.esc(o.side)} ${Number(o.lots).toFixed(2)} lots</span>
                    <span class="mono-num">$${SDK.fmtNum(o.realized_pnl || 0)} (${SDK.esc(o.status)})</span>
                  </div>`
              )
              .join("")
          : `<div style="color:#64748b;padding:8px;">No positions executed by this client.</div>`;
      }

      const ledBox = document.getElementById("udLedgerBox");
      if (ledBox) {
        const txs = (data.transactions || []).slice(0, 8);
        ledBox.innerHTML = txs.length
          ? txs
              .map(
                (t) =>
                  `<div style="padding:6px 8px;border-bottom:1px solid #e2e8f0;display:flex;justify-content:space-between;">
                    <span><strong>${SDK.esc(t.tx_type)}</strong> • ${SDK.esc(t.reference_code)}</span>
                    <span class="mono-num">$${SDK.fmtNum(t.amount_usd ?? t.amount ?? 0)}</span>
                  </div>`
              )
              .join("")
          : `<div style="color:#64748b;padding:8px;">No ledger transactions recorded.</div>`;
      }

      document.getElementById("userDetailModal").classList.add("open");
    } catch (err) {
      toast(err.message, true);
    }
  }

  /* ── 4. Desk 06 & Desk 07: Inbound Deposits & Maker-Checker Payouts ────── */
  function renderTreasury() {
    const depBody = document.getElementById("admDepositsBody");
    const deps = (st.data && st.data.deposit_requests) || [];
    if (depBody) {
      depBody.innerHTML = deps.length
        ? deps
            .map(
              (d) => `<tr>
                <td><strong>${SDK.esc(d.full_name || "Client")}</strong><div style="font-size:11px;color:#64748b;">${SDK.esc(d.email || "")}</div></td>
                <td class="mono-num"><strong>$${SDK.fmtNum(d.amount_usd)}</strong></td>
                <td>
                  <span class="ent-badge ent-badge-blue">${SDK.esc(d.rail)} • ${SDK.esc(d.asset)}</span>
                  <div class="mono-num" style="font-size:11px;color:#475569;margin-top:2px;">${SDK.esc(d.reference_code)} — ${SDK.esc(d.tx_proof_note || "Verified notice")}</div>
                </td>
                <td><span class="ent-badge ${statusBadgeCls(d.status)}">${SDK.esc(d.status)}</span></td>
                <td>
                  ${
                    d.status === "PENDING"
                      ? `<div style="display:flex;gap:6px;">
                          <button type="button" class="preset-btn btn-app-dep" data-id="${SDK.esc(d.id)}" style="border-color:#059669;color:#059669;">Credit Cash</button>
                          <button type="button" class="preset-btn btn-rej-dep" data-id="${SDK.esc(d.id)}" style="color:#dc2626;">Reject</button>
                        </div>`
                      : `<span style="font-size:11.5px;color:#64748b;">${SDK.esc(d.admin_note || "Settled")}</span>`
                  }
                </td>
              </tr>`
            )
            .join("")
        : `<tr><td colspan="5" style="text-align:center;padding:18px;color:#64748b;">No inbound client funding notices awaiting verification.</td></tr>`;

      depBody.querySelectorAll(".btn-app-dep").forEach((b) => {
        b.addEventListener("click", async () => {
          try {
            await SDK.api(`/api/v1/admin/deposits/${b.dataset.id}/process`, {
              method: "POST",
              body: { action: "APPROVE", admin_note: "Treasury verified wire / on-chain settlement." },
            });
            toast("Deposit verified and credited to client cash ledger.");
            await loadAdminOverview();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });

      depBody.querySelectorAll(".btn-rej-dep").forEach((b) => {
        b.addEventListener("click", async () => {
          try {
            await SDK.api(`/api/v1/admin/deposits/${b.dataset.id}/process`, {
              method: "POST",
              body: { action: "REJECT", admin_note: "Proof trace could not be verified on bank/chain." },
            });
            toast("Deposit notice marked rejected.");
            await loadAdminOverview();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }

    const payBody = document.getElementById("admPayoutsBody");
    const payouts = (st.data && st.data.payout_requests) || [];
    if (payBody) {
      payBody.innerHTML = payouts.length
        ? payouts
            .map((p) => {
              const stage = (p.approval_stage || "PENDING_MAKER").toUpperCase();
              return `<tr>
                <td><strong>${SDK.esc(p.full_name || "Client")}</strong><div style="font-size:11px;color:#64748b;">${SDK.esc(p.email || "")} • ${SDK.esc(p.source_wallet)}</div></td>
                <td class="mono-num"><strong>$${SDK.fmtNum(p.amount_usd)}</strong></td>
                <td><span class="ent-badge ent-badge-blue">${SDK.esc(p.asset)} / ${SDK.esc(p.network_or_rail)}</span><div class="mono-num" style="font-size:11px;margin-top:3px;">${SDK.esc(p.destination_address)}</div></td>
                <td>
                  <span class="ent-badge ${p.is_whitelisted ? "ent-badge-green" : "ent-badge-amber"}">${p.is_whitelisted ? "WHITELISTED" : "UNVERIFIED DEST"}</span>
                  <div style="margin-top:4px;"><span class="ent-badge ${stage === "PENDING_CHECKER" ? "ent-badge-blue" : "ent-badge-amber"}">${SDK.esc(stage)}</span></div>
                </td>
                <td>
                  ${
                    p.status === "PENDING"
                      ? `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                          ${stage !== "PENDING_CHECKER" ? `<button type="button" class="preset-btn btn-maker-pay" data-id="${SDK.esc(p.id)}" style="border-color:#d97706;color:#d97706;">1st Sign-Off (Maker)</button>` : ""}
                          <input type="text" id="txHash_${SDK.esc(p.id)}" class="ent-input-dark mono-num" placeholder="TXHash / Wire Ref" style="width:140px;padding:5px 8px;font-size:11.5px;">
                          <button type="button" class="preset-btn btn-comp-pay" data-id="${SDK.esc(p.id)}" style="border-color:#059669;color:#059669;">Final Settle (Checker)</button>
                          <button type="button" class="preset-btn btn-rej-pay" data-id="${SDK.esc(p.id)}" data-amt="${SDK.esc(p.amount_usd)}" style="color:#dc2626;">Reject</button>
                        </div>`
                      : `<span class="ent-badge ${statusBadgeCls(p.status)}">${SDK.esc(p.status)}</span> <span class="mono-num" style="font-size:11px;color:#64748b;">${SDK.esc(p.tx_hash_or_ref || p.admin_note || "")}</span>`
                  }
                </td>
              </tr>`;
            })
            .join("")
        : `<tr><td colspan="5" style="text-align:center;padding:18px;color:#64748b;">No payout requests in Maker-Checker queue.</td></tr>`;

      payBody.querySelectorAll(".btn-maker-pay").forEach((b) => {
        b.addEventListener("click", async () => {
          try {
            await SDK.api(`/api/v1/admin/payouts/${b.dataset.id}/process`, {
              method: "POST",
              body: { action: "APPROVE_MAKER", admin_note: "1st Treasury Maker Sign-Off verified." },
            });
            toast("Maker sign-off recorded (stage: PENDING_CHECKER).");
            await loadAdminOverview();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });

      payBody.querySelectorAll(".btn-comp-pay").forEach((b) => {
        b.addEventListener("click", async () => {
          const refVal = document.getElementById(`txHash_${b.dataset.id}`)?.value.trim() || "";
          try {
            await SDK.api(`/api/v1/admin/payouts/${b.dataset.id}/process`, {
              method: "POST",
              body: { action: "COMPLETE", tx_hash_or_ref: refVal, admin_note: "Checker final disbursement settled." },
            });
            toast("Payout disbursed and reconciled.");
            await loadAdminOverview();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });

      payBody.querySelectorAll(".btn-rej-pay").forEach((b) => {
        b.addEventListener("click", () => {
          st.rejectPayoutId = b.dataset.id;
          document.getElementById("rejPayTitle").textContent = `Payout #${b.dataset.id.slice(0, 8)} — $${SDK.fmtNum(b.dataset.amt)}`;
          document.getElementById("payoutRejectModal").classList.add("open");
        });
      });
    }
  }

  /* ── 5. Desk 03 (Retail KYC) & Desk 04 (Entity KYB) Split Governance ───── */
  function buildOnboardingDossierCard(q, scopePrefix) {
    const track = String(q.entity_type || "INDIVIDUAL").toUpperCase();
    const docs = (q.documents || [])
      .map(
        (d) =>
          `<button type="button" class="preset-btn btn-view-kyc" data-url="${SDK.esc(d.view_url)}" data-title="${SDK.esc(d.doc_type)} — ${SDK.esc(d.original_filename)}" data-mime="${SDK.esc(d.mime_type)}">${SDK.esc(d.doc_type)} (${SDK.esc(d.status)})</button>`
      )
      .join(" ");

    let trackDetailsHtml = "";
    if (track === "JOINT") {
      trackDetailsHtml = `<div style="font-size:12px;color:#0369a1;background:rgba(14,165,233,0.08);border:1px solid rgba(14,165,233,0.22);border-radius:8px;padding:7px 10px;margin-bottom:10px;">
        <strong>Joint Portfolio Co-Applicant Mandate:</strong> ${SDK.esc(q.co_applicant_name || "Co-Applicant Pending")} (${SDK.esc(q.co_applicant_email || "No email")}) • Dual-Signatory Custody
      </div>`;
    } else if (track === "CORPORATE" || track === "INSTITUTIONAL") {
      trackDetailsHtml = `<div style="font-size:12px;color:#4338ca;background:rgba(99,102,241,0.08);border:1px solid rgba(99,102,241,0.22);border-radius:8px;padding:7px 10px;margin-bottom:10px;">
        <strong>Entity KYB &amp; UBO Registry:</strong> Company: <strong>${SDK.esc(q.company_name || q.legal_name)}</strong> • LEI / Reg #: <span class="mono-num">${SDK.esc(q.registration_number || "N/A")}</span> • Beneficial Owners (&ge;25%): ${SDK.esc(q.ubo_declaration || "On File")}
      </div>`;
    }

    const noteId = `kycNote_${scopePrefix}_${SDK.esc(q.user_id)}`;
    return `
      <div class="ent-card-dark">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px;">
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong style="font-size:15px;color:#0f172a;">${SDK.esc(q.legal_name || q.user_email)}</strong>
              <span class="lovable-track-pill" data-track="${SDK.esc(track)}" style="font-size:10px;padding:2px 8px;">${SDK.esc(track)}</span>
              <span class="ent-badge ent-badge-blue">${SDK.esc(q.subscription_tier || "Core Retail")} • Grade ${SDK.esc(q.institutional_grade || "BBB")}</span>
            </div>
            <div style="font-size:12px;color:#64748b;margin-top:3px;">${SDK.esc(q.user_email)} • Account #${SDK.esc(q.account_number)} • Tax ID ${SDK.esc(q.tax_id_masked || "N/A")} • Residency: ${SDK.esc(q.country_of_residency || "US")}</div>
          </div>
          <span class="ent-badge ${statusBadgeCls(q.compliance_stage)}">${SDK.esc(q.compliance_stage)}</span>
        </div>
        ${trackDetailsHtml}
        <div style="font-size:12.5px;color:#475569;margin-bottom:10px;">
          Suitability Index: <strong>${SDK.esc(q.suitability_score || 0)}/100</strong> (${SDK.esc(q.suitability_status || "UNSCORED")}) • PEP Flag: <strong>${Number(q.is_pep || 0) ? "YES (Enhanced Due Diligence)" : "CLEAR"}</strong> • E-Sig: <em>${SDK.esc(q.digital_signature || "Unsigned")}</em>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">${docs || `<span style="color:#64748b;font-size:12px;">No KYC/KYB files uploaded yet.</span>`}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <input type="text" id="${noteId}" class="ent-input-dark" placeholder="Compliance review memo..." style="flex:1;min-width:200px;padding:7px 10px;font-size:12px;">
          <button type="button" class="ent-btn ent-btn-primary btn-kyc-act" data-uid="${SDK.esc(q.user_id)}" data-note-id="${noteId}" data-act="APPROVE" style="padding:7px 14px;font-size:12px;">Approve Live Trading</button>
          <button type="button" class="ent-btn ent-btn-ghost btn-kyc-act" data-uid="${SDK.esc(q.user_id)}" data-note-id="${noteId}" data-act="REJECT" style="padding:7px 14px;font-size:12px;border-color:var(--danger);color:#dc2626;">Reject Dossier</button>
        </div>
      </div>`;
  }

  function bindKycContainerActions(container) {
    if (!container) return;
    container.querySelectorAll(".btn-view-kyc").forEach((b) => {
      b.addEventListener("click", () => openKycModal(b.dataset.url, b.dataset.title, b.dataset.mime));
    });
    container.querySelectorAll(".btn-kyc-act").forEach((b) => {
      b.addEventListener("click", async () => {
        const uid = b.dataset.uid;
        const noteEl = document.getElementById(b.dataset.noteId);
        const note = (noteEl && noteEl.value.trim()) || "Verified by Compliance Desk";
        try {
          await SDK.api(`/api/v1/admin/onboarding/${uid}/review`, {
            method: "POST",
            body: { action: b.dataset.act, reviewer_note: note },
          });
          toast(`Dossier updated (${b.dataset.act}).`);
          await loadAdminOverview();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  }

  function renderCompliance() {
    const queue = (st.data && st.data.onboarding_queue) || [];
    const retailQueue = queue.filter((q) => ["INDIVIDUAL", "JOINT"].includes(String(q.entity_type || "INDIVIDUAL").toUpperCase()));
    const entityQueue = queue.filter((q) => ["CORPORATE", "INSTITUTIONAL"].includes(String(q.entity_type || "").toUpperCase()));

    /* 1. Unified Snapshot on Desk 01 */
    const allBox = document.getElementById("admOnboardingCards");
    if (allBox) {
      allBox.innerHTML = queue.length
        ? queue.map((q) => buildOnboardingDossierCard(q, "all")).join("")
        : `<div class="ent-card-dark" style="color:#64748b;">No onboarding dossiers awaiting review.</div>`;
      bindKycContainerActions(allBox);
    }

    /* 2. Desk 03: Retail KYC (INDIVIDUAL & JOINT) */
    const retailBox = document.getElementById("admRetailKycCards");
    if (retailBox) {
      retailBox.innerHTML = retailQueue.length
        ? retailQueue.map((q) => buildOnboardingDossierCard(q, "ret")).join("")
        : `<div class="ent-card-dark" style="color:#64748b;">No Individual or Joint Co-Applicant KYC dossiers awaiting review.</div>`;
      bindKycContainerActions(retailBox);
    }

    /* 3. Desk 04: Entity KYB (CORPORATE & INSTITUTIONAL) */
    const entityBox = document.getElementById("admEntityKybCards");
    if (entityBox) {
      entityBox.innerHTML = entityQueue.length
        ? entityQueue.map((q) => buildOnboardingDossierCard(q, "ent")).join("")
        : `<div class="ent-card-dark" style="color:#64748b;">No Corporate Treasury or Institutional Prime KYB dossiers awaiting review.</div>`;
      bindKycContainerActions(entityBox);
    }
  }

  async function openKycModal(url, title, mime) {
    try {
      const headers = {};
      const tok = SDK.getToken();
      if (tok) headers["Authorization"] = "Bearer " + tok;
      const res = await fetch(url, { credentials: "include", headers });
      if (!res.ok) throw new Error("Unable to retrieve encrypted KYC file.");
      const blob = await res.blob();
      if (st.kycBlobUrl) URL.revokeObjectURL(st.kycBlobUrl);
      st.kycBlobUrl = URL.createObjectURL(blob);

      document.getElementById("kycModalTitle").textContent = title || "KYC Artifact";
      document.getElementById("kycModalMeta").textContent = mime || blob.type;
      const dl = document.getElementById("kycModalDownload");
      dl.href = st.kycBlobUrl;
      dl.download = (title || "kyc_artifact").replace(/[^a-z0-9_.-]/gi, "_");

      const img = document.getElementById("kycModalImg");
      const frame = document.getElementById("kycModalFrame");
      if ((mime || blob.type).includes("pdf")) {
        img.style.display = "none";
        frame.style.display = "block";
        frame.src = st.kycBlobUrl;
      } else {
        frame.style.display = "none";
        img.style.display = "block";
        img.src = st.kycBlobUrl;
      }
      document.getElementById("kycPreviewModal").classList.add("open");
    } catch (err) {
      toast(err.message, true);
    }
  }

  /* ── 6. Desk 08: Dealing Room, Direct Equities, Sub-Accounts & API Keys ── */
  function renderDealing() {
    const ordBody = document.getElementById("admOrdersBody");
    const orders = (st.data && st.data.open_orders) || [];
    if (ordBody) {
      ordBody.innerHTML = orders.length
        ? orders
            .map(
              (o) => `<tr>
                <td>${SDK.esc(o.full_name || o.account_number || "Client")}</td>
                <td><span class="ent-badge ent-badge-green">${SDK.esc(o.account_mode || "LIVE")}</span></td>
                <td><strong>${SDK.esc(o.symbol)}</strong></td>
                <td><span class="ent-badge ${o.side === "BUY" ? "ent-badge-green" : "ent-badge-red"}">${SDK.esc(o.side)}</span></td>
                <td class="mono-num">${Number(o.lots).toFixed(2)}</td>
                <td class="mono-num">${SDK.fmtPx(o.symbol, o.entry_price)} &rarr; ${SDK.fmtPx(o.symbol, o.current_price)}</td>
                <td><button type="button" class="preset-btn btn-force-close" data-id="${SDK.esc(o.id)}" style="color:#dc2626;">Force Close</button></td>
              </tr>`
            )
            .join("")
        : `<tr><td colspan="7" style="text-align:center;padding:16px;color:#64748b;">No open positions across book.</td></tr>`;

      ordBody.querySelectorAll(".btn-force-close").forEach((b) => {
        b.addEventListener("click", async () => {
          try {
            await SDK.api(`/api/v1/admin/orders/${b.dataset.id}/close`, { method: "POST", body: {} });
            toast("Position liquidated by Dealing Desk.");
            await loadAdminOverview();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }

    const mktBody = document.getElementById("admMarketsBody");
    const markets = (st.data && st.data.markets) || [];
    if (mktBody) {
      mktBody.innerHTML = markets
        .map(
          (m) => `<tr>
            <td><strong>${SDK.esc(m.symbol)}</strong></td>
            <td><input type="number" step="any" id="mbid_${SDK.esc(m.symbol)}" value="${m.bid}" class="ent-input-dark mono-num" style="width:95px;padding:4px 6px;font-size:11.5px;"></td>
            <td><input type="number" step="any" id="mask_${SDK.esc(m.symbol)}" value="${m.ask}" class="ent-input-dark mono-num" style="width:95px;padding:4px 6px;font-size:11.5px;"></td>
            <td><input type="number" step="0.1" id="mswl_${SDK.esc(m.symbol)}" value="${m.swap_long || 0}" class="ent-input-dark mono-num" style="width:65px;padding:4px 6px;font-size:11.5px;"></td>
            <td><input type="number" step="0.1" id="msws_${SDK.esc(m.symbol)}" value="${m.swap_short || 0}" class="ent-input-dark mono-num" style="width:65px;padding:4px 6px;font-size:11.5px;"></td>
            <td><input type="number" step="0.5" id="mreb_${SDK.esc(m.symbol)}" value="${m.rebate_per_million || 3}" class="ent-input-dark mono-num" style="width:65px;padding:4px 6px;font-size:11.5px;"></td>
            <td><button type="button" class="preset-btn btn-save-mkt" data-sym="${SDK.esc(m.symbol)}" style="color:#059669;">Apply</button></td>
          </tr>`
        )
        .join("");

      mktBody.querySelectorAll(".btn-save-mkt").forEach((b) => {
        b.addEventListener("click", async () => {
          const sym = b.dataset.sym;
          try {
            await SDK.api(`/api/v1/admin/markets/${encodeURIComponent(sym)}`, {
              method: "POST",
              body: {
                bid: Number(document.getElementById(`mbid_${sym}`).value),
                ask: Number(document.getElementById(`mask_${sym}`).value),
                swap_long: Number(document.getElementById(`mswl_${sym}`).value),
                swap_short: Number(document.getElementById(`msws_${sym}`).value),
                rebate_per_million: Number(document.getElementById(`mreb_${sym}`).value),
              },
            });
            toast(`Updated live quote & swaps for ${sym}.`);
            await loadAdminOverview();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }

    /* Segregated Client Sub-Accounts */
    const subBody = document.getElementById("admSubAccountsBody");
    const subs = (st.data && st.data.sub_accounts) || [];
    if (subBody) {
      subBody.innerHTML = subs.length
        ? subs
            .map(
              (s) => `<tr>
                <td class="mono-num"><strong>${SDK.esc(s.account_number)}</strong></td>
                <td>${SDK.esc(s.full_name || s.email || "Client")}</td>
                <td><span class="lovable-track-pill" data-track="${SDK.esc(s.entity_type || "INDIVIDUAL")}" style="font-size:9.5px;padding:2px 7px;">${SDK.esc(s.entity_type || "INDIVIDUAL")}</span></td>
                <td>${SDK.esc(s.label)} (${SDK.esc(s.base_currency || "USD")})</td>
                <td class="mono-num">1:${Number(s.leverage || 100)}</td>
                <td class="mono-num">$${SDK.fmtNum(s.cash_balance || 0)}</td>
              </tr>`
            )
            .join("")
        : `<tr><td colspan="6" style="text-align:center;padding:14px;color:#64748b;">No segregated trading sub-accounts provisioned yet.</td></tr>`;
    }

    /* Active Institutional HMAC API Keys */
    const keyBody = document.getElementById("admApiKeysBody");
    const keys = (st.data && st.data.api_keys) || [];
    if (keyBody) {
      keyBody.innerHTML = keys.length
        ? keys
            .map(
              (k) => `<tr>
                <td class="mono-num"><strong>${SDK.esc(k.key_prefix)}...</strong></td>
                <td>${SDK.esc(k.full_name || k.email || "Client")}</td>
                <td><span class="lovable-track-pill" data-track="${SDK.esc(k.entity_type || "INDIVIDUAL")}" style="font-size:9.5px;padding:2px 7px;">${SDK.esc(k.entity_type || "INDIVIDUAL")}</span></td>
                <td>${SDK.esc(k.label)} • <span class="mono-num" style="font-size:11px;">${SDK.esc(k.permissions)}</span></td>
                <td><span class="ent-badge ${statusBadgeCls(k.status)}">${SDK.esc(k.status)}</span></td>
              </tr>`
            )
            .join("")
        : `<tr><td colspan="5" style="text-align:center;padding:14px;color:#64748b;">No institutional HMAC API keys issued yet.</td></tr>`;
    }
  }

  /* ── 7. Desk 09: Wealth Mandates, Research CMS & Support Desk ──────────── */
  function renderCmsAndSupport() {
    const plansBox = document.getElementById("admPlansList");
    const plans = (st.data && st.data.plans) || [];
    if (plansBox) {
      plansBox.innerHTML = plans
        .map(
          (p) => `
          <div style="display:flex;justify-content:space-between;align-items:center;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px;">
            <div>
              <strong style="color:#0f172a;">${SDK.esc(p.name)}</strong> (${Number(p.daily_roi_pct).toFixed(2)}%/day • ${p.duration_days}d)
              <div style="font-size:11px;color:#64748b;">$${SDK.fmtNum(p.min_amount, 0)}–$${SDK.fmtNum(p.max_amount, 0)} • ${SDK.esc(p.category || "Mandate")}</div>
            </div>
            <span class="ent-badge ent-badge-green">ACTIVE</span>
          </div>`
        )
        .join("");
    }

    const newsBox = document.getElementById("admNewsList");
    const news = (st.data && st.data.news) || [];
    if (newsBox) {
      newsBox.innerHTML = news
        .slice(0, 10)
        .map(
          (n) => `
          <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong style="font-size:12px;color:#0f172a;">${SDK.esc(n.title)}</strong>
              <span class="ent-badge ent-badge-blue">${SDK.esc(n.sentiment || "Neutral")}</span>
            </div>
            <div style="font-size:11px;color:#64748b;margin-top:2px;">${SDK.esc(n.tag || "Macro")} • ${SDK.esc((n.summary || "").slice(0, 80))}</div>
          </div>`
        )
        .join("");
    }

    const calBox = document.getElementById("admEventsList");
    const cals = (st.data && st.data.calendar) || [];
    if (calBox) {
      calBox.innerHTML = cals
        .map(
          (ev) => `
          <div style="display:flex;justify-content:space-between;align-items:center;background:#f8fafc;padding:6px 10px;border-radius:6px;border:1px solid #e2e8f0;">
            <span style="font-size:12px;"><strong>[${SDK.esc(ev.currency)}]</strong> ${SDK.esc(ev.title)} <span style="color:#64748b;">(${SDK.esc((ev.scheduled_at || "").slice(0, 16))})</span></span>
            <button type="button" class="preset-btn btn-del-cal" data-id="${SDK.esc(ev.id)}" style="color:#dc2626;padding:2px 8px;">Del</button>
          </div>`
        )
        .join("");
      calBox.querySelectorAll(".btn-del-cal").forEach((b) => {
        b.addEventListener("click", async () => {
          try {
            await SDK.api(`/api/v1/admin/calendar/${b.dataset.id}`, { method: "DELETE" });
            await loadAdminOverview();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }

    const inqBody = document.getElementById("admInquiriesBody");
    const inqs = (st.data && st.data.inquiries) || [];
    if (inqBody) {
      inqBody.innerHTML = inqs.length
        ? inqs
            .map(
              (q) => `<tr>
                <td><strong>${SDK.esc(q.full_name)}</strong><div style="font-size:11px;color:#64748b;">${SDK.esc(q.email)}</div></td>
                <td><strong>${SDK.esc(q.subject)}</strong><div style="font-size:11.5px;color:#475569;">${SDK.esc(q.message || q.desk_type || "")}</div></td>
                <td><span class="ent-badge ${statusBadgeCls(q.status)}">${SDK.esc(q.status)}</span></td>
                <td>${q.status !== "RESOLVED" ? `<button type="button" class="preset-btn btn-res-inq" data-id="${SDK.esc(q.id)}">Mark Resolved</button>` : `<span style="font-size:11.5px;color:#64748b;">Resolved</span>`}</td>
              </tr>`
            )
            .join("")
        : `<tr><td colspan="4" style="text-align:center;padding:16px;color:#64748b;">No public contact inquiries queued.</td></tr>`;

      inqBody.querySelectorAll(".btn-res-inq").forEach((b) => {
        b.addEventListener("click", async () => {
          try {
            await SDK.api(`/api/v1/admin/inquiries/${b.dataset.id}/resolve`, { method: "POST", body: {} });
            toast("Inquiry marked resolved.");
            await loadAdminOverview();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }

    const supBody = document.getElementById("admSupportBody");
    const sups = (st.data && st.data.support_tickets) || [];
    if (supBody) {
      supBody.innerHTML = sups.length
        ? sups
            .map(
              (t) => `<tr>
                <td><strong>${SDK.esc(t.full_name || t.email || "Client")}</strong><div style="font-size:11px;color:#64748b;">${SDK.esc(t.category || "DESK")}</div></td>
                <td><strong>${SDK.esc(t.subject)}</strong><div style="font-size:11.5px;color:#475569;">${SDK.esc(t.message)}</div></td>
                <td><span class="ent-badge ${statusBadgeCls(t.status)}">${SDK.esc(t.status)}</span></td>
                <td>
                  <div style="display:flex;gap:6px;align-items:center;">
                    <input id="supRep_${SDK.esc(t.id)}" type="text" class="ent-input-dark" value="${SDK.esc(t.admin_reply || "")}" placeholder="Operations reply..." style="min-width:170px;padding:5px 8px;font-size:11.5px;">
                    <button type="button" class="preset-btn btn-rep-sup" data-id="${SDK.esc(t.id)}" style="color:#059669;">Reply &amp; Resolve</button>
                  </div>
                </td>
              </tr>`
            )
            .join("")
        : `<tr><td colspan="4" style="text-align:center;padding:16px;color:#64748b;">No authenticated client support tickets queued.</td></tr>`;

      supBody.querySelectorAll(".btn-rep-sup").forEach((b) => {
        b.addEventListener("click", async () => {
          const tid = b.dataset.id;
          try {
            await SDK.api(`/api/v1/admin/support/${tid}/reply`, {
              method: "POST",
              body: {
                status: "RESOLVED",
                admin_reply: document.getElementById(`supRep_${tid}`).value.trim() || "Resolved by Operations Desk.",
              },
            });
            toast("Support ticket reply dispatched to client.");
            await loadAdminOverview();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }
  }

  /* ── 8. Desk 10: White-Label Configurator, Staff RBAC & SIEM Audit ─────── */
  function renderWhiteLabelAndRbac() {
    const cfg = (st.data && st.data.settings) || {};
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el && v !== undefined && document.activeElement !== el) el.value = v;
    };
    setVal("setBrandName", cfg.company_name || cfg.brand_name || "Stocker Prime Global");
    setVal("setTagline", cfg.logo_badge_text || cfg.tagline || "Institutional Multi-Asset ECN & Custody");
    setVal("setSupportEmail", cfg.support_email || "institutional@stockerprime.global");
    setVal("setSupportPhone", cfg.support_phone || "+44 20 7946 0192");
    setVal("setBtcAddr", cfg.btc_deposit_address || cfg.btc_address || "bc1qstockerprimecustodyvault098234");
    setVal("setUsdtAddr", cfg.usdt_trc20_address || cfg.usdt_address || "0x71C...StockerPrimeOmnibusERC20");
    setVal("setBankWire", cfg.wire_bank_name || cfg.bank_wire_details || "SWIFT: STKRGB2L • IBAN: GB82STKR0092819201");
    setVal("setAnnouncement", cfg.regulatory_disclosure || cfg.announcement || "ECN Liquidity & Atomic Double-Entry Settlement Active");

    /* Populate the 6 Plug-and-Play External API Connection Cards */
    setVal("apiMarketProvider", cfg.api_market_feed_provider || "Polygon.io + Yahoo Finance Live");
    setVal("apiMarketUrl", cfg.api_market_feed_url || "https://api.polygon.io/v2/aggs");
    setVal("apiMarketKey", cfg.api_market_feed_key || "pk_live_stocker_market_feed_verified");
    setVal("apiCryptoProvider", cfg.api_crypto_custody_provider || "Coinbase Prime + TronGrid TRC-20");
    setVal("apiCryptoUrl", cfg.api_crypto_custody_url || "https://api.trongrid.io/v1/accounts");
    setVal("apiCryptoKey", cfg.api_crypto_custody_key || "cb_live_trongrid_custody_verified");
    setVal("apiBankProvider", cfg.api_bank_payment_provider || "Stripe Treasury + Plaid ACH");
    setVal("apiBankUrl", cfg.api_bank_payment_url || "https://api.stripe.com/v1/treasury");
    setVal("apiBankKey", cfg.api_bank_payment_key || "sk_live_stripe_treasury_verified");
    setVal("apiErpProvider", cfg.api_erp_accounting_provider || "SAP S/4HANA + Oracle NetSuite");
    setVal("apiErpUrl", cfg.api_erp_accounting_url || cfg.api_erp_accounting_webhook || "https://erp-bridge.stockerprime.com/v1/sync");
    setVal("apiErpKey", cfg.api_erp_accounting_webhook || "erp_live_sap_netsuite_verified");
    setVal("apiBridgeProvider", cfg.api_liquidity_bridge_provider || "Equinix LD4 Prime STP Bridge");
    setVal("apiBridgeUrl", cfg.api_liquidity_bridge_url || cfg.api_liquidity_bridge_endpoint || "fix://ld4-ny4-bridge.stockerprime.com:8443");
    setVal("apiBridgeKey", cfg.api_liquidity_bridge_endpoint || "fix_session_ld4_prime_verified");
    setVal("apiNotifProvider", cfg.api_notifications_provider || "SendGrid Email + Twilio SMS");
    setVal("apiNotifUrl", cfg.api_notifications_url || "https://api.sendgrid.com/v3/mail/send");
    setVal("apiNotifKey", cfg.api_notifications_key || "SG.stocker_notifications_live_verified");

    const setTxt = (id, v) => {
      const el = document.getElementById(id);
      if (el && v) el.textContent = v;
    };
    setTxt("homeApiMarketLabel", cfg.api_market_feed_provider || "Polygon.io + Yahoo Finance");
    setTxt("homeApiCryptoLabel", cfg.api_crypto_custody_provider || "Coinbase + TronGrid TRC-20");
    setTxt("homeApiBankLabel", cfg.api_bank_payment_provider || "Stripe Treasury + Plaid ACH");
    setTxt("homeApiBridgeLabel", cfg.api_liquidity_bridge_provider || "Equinix LD4 + SAP ERP");

    renderCustomCompanyApiCards();

    const rbacBody = document.getElementById("admRbacBody");
    const users = (st.data && st.data.users) || [];
    if (rbacBody) {
      rbacBody.innerHTML = users
        .map(
          (u) => `<tr>
            <td><strong>${SDK.esc(u.full_name)}</strong><div style="font-size:11px;color:#64748b;">${SDK.esc(u.email)}</div></td>
            <td><span class="ent-badge ent-badge-blue">${SDK.esc(u.role)}</span></td>
            <td>
              <select id="rbacRole_${SDK.esc(u.id)}" class="ent-select-dark" style="padding:4px 8px;font-size:11.5px;">
                ${["TRADER", "COMPLIANCE_OFFICER", "TREASURY_OPS", "RISK_DESK", "SUPER_ADMIN", "ADMIN"]
                  .map((r) => `<option value="${r}" ${String(u.role).toUpperCase() === r ? "selected" : ""}>${r}</option>`)
                  .join("")}
              </select>
            </td>
            <td><button type="button" class="preset-btn btn-save-role" data-uid="${SDK.esc(u.id)}">Save Role</button></td>
          </tr>`
        )
        .join("");

      rbacBody.querySelectorAll(".btn-save-role").forEach((b) => {
        b.addEventListener("click", async () => {
          const uid = b.dataset.uid;
          try {
            await SDK.api(`/api/v1/admin/users/${uid}/role`, {
              method: "POST",
              body: { role: document.getElementById(`rbacRole_${uid}`).value },
            });
            toast("Operator role permissions updated.");
            await loadAdminOverview();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }

    const logBox = document.getElementById("admAuditLogs");
    const logs = (st.data && st.data.audit_logs) || [];
    if (logBox) {
      logBox.innerHTML = logs
        .slice(0, 35)
        .map(
          (l) => `
          <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:7px 10px;">
            <strong style="color:#059669;font-size:11.5px;">${SDK.esc(l.event_type || l.action)}</strong> — <span style="color:#0f172a;font-size:12px;">${SDK.esc(l.details || l.detail || l.description)}</span>
            <div class="mono-num" style="font-size:10px;color:#64748b;margin-top:2px;">${SDK.esc((l.created_at || "").slice(0, 19).replace("T", " "))}</div>
          </div>`
        )
        .join("");
    }
  }

  /* ── 8B. Dynamic Custom Company API Connections Builder ─────────────────── */
  function getCustomCompanyApisList() {
    const cfg = (st.data && st.data.settings) || {};
    const raw = cfg.custom_api_connections_json;
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  async function saveCustomCompanyApisList(list) {
    const jsonStr = JSON.stringify(list);
    await SDK.api("/api/v1/admin/settings", {
      method: "POST",
      body: { settings_map: { custom_api_connections_json: jsonStr } },
    });
    if (st.data && st.data.settings) {
      st.data.settings.custom_api_connections_json = jsonStr;
    }
    renderCustomCompanyApiCards();
  }

  function renderCustomCompanyApiCards() {
    const grid = document.getElementById("customApiCardsGrid");
    if (!grid) return;
    const list = getCustomCompanyApisList();
    if (!list.length) {
      grid.innerHTML = `<div style="grid-column:1 / -1;font-size:12px;color:#065f46;background:#ffffff;border:1px dashed #6ee7b7;border-radius:10px;padding:10px 14px;">
        No custom company APIs added yet. Fill in the 4 boxes above (e.g. <strong>Paystack</strong>, <strong>Flutterwave</strong>, <strong>OANDA</strong>, <strong>TradingView</strong>, or your own server) and click <strong>+ Add Company API</strong>.
      </div>`;
      return;
    }

    grid.innerHTML = list
      .map(
        (item, idx) => `
        <div style="background:#ffffff;border:1.5px solid #10b981;border-radius:12px;padding:12px 14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <div>
              <span class="ent-badge ent-badge-blue" style="font-size:9.5px;margin-bottom:2px;">${SDK.esc(item.category || "Custom API")}</span>
              <div style="font-size:14px;font-weight:800;color:#0f172a;">${SDK.esc(item.company)}</div>
            </div>
            <span class="ent-badge ent-badge-green" id="customApiBadge_${idx}">CONNECTED</span>
          </div>
          <div class="mono-num" style="font-size:11px;color:#475569;margin-bottom:4px;word-break:break-all;"><strong>URL:</strong> ${SDK.esc(item.base_url)}</div>
          <div class="mono-num" style="font-size:11px;color:#64748b;margin-bottom:10px;"><strong>Key:</strong> ${SDK.esc((item.api_key || "").slice(0, 14))}...</div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <button type="button" class="preset-btn btn-test-custom-api" data-idx="${idx}" style="font-weight:700;color:#2563eb;border-color:#93c5fd;">Test Connection</button>
            <button type="button" class="preset-btn btn-del-custom-api" data-idx="${idx}" style="color:#dc2626;border-color:#fca5a5;">Remove</button>
          </div>
        </div>`
      )
      .join("");

    grid.querySelectorAll(".btn-test-custom-api").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = Number(btn.dataset.idx);
        const item = getCustomCompanyApisList()[idx];
        if (!item) return;
        const badge = document.getElementById(`customApiBadge_${idx}`);
        if (badge) {
          badge.className = "ent-badge ent-badge-amber";
          badge.textContent = "TESTING...";
        }
        try {
          const res = await SDK.api("/api/v1/admin/integrations/test", {
            method: "POST",
            body: {
              connector: item.category || "CUSTOM_API",
              provider: item.company,
              endpoint_or_key: item.base_url,
            },
          });
          if (badge) {
            badge.className = "ent-badge ent-badge-green";
            badge.textContent = `CONNECTED • ${res.latency_ms || 18}ms`;
          }
          toast(res.message || `${item.company} API connected and verified!`);
          await loadTrialBalanceAndWebhooks();
        } catch (err) {
          if (badge) {
            badge.className = "ent-badge ent-badge-red";
            badge.textContent = "ERROR";
          }
          toast(err.message, true);
        }
      });
    });

    grid.querySelectorAll(".btn-del-custom-api").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = Number(btn.dataset.idx);
        const current = getCustomCompanyApisList();
        const removed = current.splice(idx, 1);
        try {
          await saveCustomCompanyApisList(current);
          toast(`Removed custom API connection "${(removed[0] && removed[0].company) || "Company"}".`);
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  }

  /* ── 9. Event Bindings ──────────────────────────────────────────────────── */
  function bindEvents() {
    document.querySelectorAll(".adm-nav-btn[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    document.querySelectorAll("[data-jump-view]").forEach((el) => {
      el.addEventListener("click", () => switchView(el.dataset.jumpView));
    });

    document.getElementById("btnToggleAdmNav")?.addEventListener("click", () => {
      document.getElementById("admSidebar")?.classList.toggle("open");
    });

    document.getElementById("btnAdmRefresh")?.addEventListener("click", async () => {
      await loadAdminOverview();
      toast("Telemetry synchronized with General Ledger & ECN core.");
    });

    document.getElementById("btnAdmLogout")?.addEventListener("click", async () => {
      try {
        await SDK.api("/api/v1/auth/logout", { method: "POST", body: {}, authRedirect: false });
      } catch (_) {}
      SDK.clearSession();
      window.location.href = "/login";
    });

    /* Client Directory Search & 4-Track Filter Bar */
    document.getElementById("admUsersSearch")?.addEventListener("input", renderUsersDirectory);
    document.querySelectorAll("#admClientTrackFilterBar [data-track-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        st.clientTrackFilter = btn.dataset.trackFilter || "ALL";
        document.querySelectorAll("#admClientTrackFilterBar [data-track-filter]").forEach((b) => {
          b.classList.toggle("active", b === btn);
        });
        renderUsersDirectory();
      });
    });

    /* Audited Treasury Balance Adjustment Form */
    document.getElementById("admAdjForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const ident = document.getElementById("adjIdentifier").value.trim();
      const field = document.getElementById("adjField").value;
      const mode = document.getElementById("adjMode").value;
      const rawAmt = Number(document.getElementById("adjAmount").value || 0);
      const reason = document.getElementById("adjReason").value.trim();

      const users = (st.data && st.data.users) || [];
      const targetUser = users.find(
        (u) =>
          String(u.id) === ident ||
          String(u.email || "").toLowerCase() === ident.toLowerCase() ||
          String(u.account_number || "").toLowerCase() === ident.toLowerCase()
      );
      if (!targetUser) {
        toast("Client not found by email or STKR account number.", true);
        return;
      }

      const walletMap = { cash_balance: "cash", invested_balance: "invested", earnings_balance: "earnings" };
      const wallet = walletMap[field] || "cash";
      let delta = rawAmt;
      if (mode === "debit") delta = -Math.abs(rawAmt);
      else if (mode === "set") {
        const cur = Number(targetUser[field] || 0);
        delta = rawAmt - cur;
      }

      try {
        await SDK.api(`/api/v1/admin/users/${encodeURIComponent(targetUser.id)}/adjust-balance`, {
          method: "POST",
          body: { wallet, amount_usd: delta, reason },
        });
        toast("Audited double-entry balance adjustment committed.");
        document.getElementById("adjAmount").value = "";
        document.getElementById("adjReason").value = "";
        await loadAdminOverview();
      } catch (err) {
        toast(err.message, true);
      }
    });

    /* Payout Reject Modal */
    document.getElementById("btnCancelRejPay")?.addEventListener("click", () => {
      document.getElementById("payoutRejectModal").classList.remove("open");
    });
    document.getElementById("btnConfirmRejPay")?.addEventListener("click", async () => {
      if (!st.rejectPayoutId) return;
      const reason = document.getElementById("rejPayNote")?.value.trim() || "Rejected by Treasury Ops";
      try {
        await SDK.api(`/api/v1/admin/payouts/${st.rejectPayoutId}/process`, {
          method: "POST",
          body: { action: "REJECT", admin_note: reason },
        });
        document.getElementById("payoutRejectModal").classList.remove("open");
        st.rejectPayoutId = null;
        toast("Payout rejected & funds refunded to client cash ledger.");
        await loadAdminOverview();
      } catch (err) {
        toast(err.message, true);
      }
    });

    /* 360° Client Dossier Modal & 4-Track Governance Save */
    document.getElementById("btnCloseUserModal")?.addEventListener("click", () => {
      document.getElementById("userDetailModal").classList.remove("open");
    });
    document.getElementById("btnSaveUserTier")?.addEventListener("click", async () => {
      if (!st.inspectUserId) return;
      const selTier = document.getElementById("udTierSelect").value;
      const selTrack = document.getElementById("udTrackSelect").value;
      const selGrade = document.getElementById("udGradeSelect").value;
      const selLev = Number(document.getElementById("udLevInput").value || 50);
      const selFrozen = Boolean(document.getElementById("udFrozenChk")?.checked);
      try {
        await SDK.api(`/api/v1/admin/users/${encodeURIComponent(st.inspectUserId)}/role`, {
          method: "POST",
          body: {
            entity_type: selTrack,
            subscription_tier: selTier,
            account_tier: selTier,
            institutional_grade: selGrade,
            max_leverage: selLev,
            trading_frozen: selFrozen,
          },
        });
        toast("Client 4-Track classification, subscription tier, grade & risk posture updated.");
        await loadAdminOverview();
        await openUser360Modal(st.inspectUserId);
      } catch (err) {
        toast(err.message, true);
      }
    });

    /* KYC Artifact Viewer Modal */
    document.getElementById("btnCloseKycModal")?.addEventListener("click", () => {
      document.getElementById("kycPreviewModal").classList.remove("open");
      if (st.kycBlobUrl) {
        URL.revokeObjectURL(st.kycBlobUrl);
        st.kycBlobUrl = null;
      }
    });

    /* Desk 09: Wealth Mandates, Research & Calendar CMS Forms */
    document.getElementById("btnRunRoiCycle")?.addEventListener("click", async () => {
      try {
        const res = await SDK.api("/api/v1/admin/investments/run-roi", { method: "POST", body: {} });
        toast(`ROI Engine settled ${res.processed_count || 0} allocations ($${SDK.fmtNum(res.total_roi_credited || 0)}).`);
        await loadAdminOverview();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("admPlanForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await SDK.api("/api/v1/admin/plans", {
          method: "POST",
          body: {
            name: document.getElementById("planTitle").value.trim(),
            category: document.getElementById("planSubtitle").value.trim(),
            daily_roi_pct: Number(document.getElementById("planRoi").value || 0.65),
            duration_days: Number(document.getElementById("planDays").value || 30),
            min_amount: Number(document.getElementById("planMin").value || 1000),
            max_amount: Number(document.getElementById("planMax").value || 250000),
            description: document.getElementById("planFocus").value.trim(),
          },
        });
        toast("Wealth vault mandate published.");
        e.target.reset();
        await loadAdminOverview();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("admNewsForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const summary = document.getElementById("newsSummary").value.trim();
        await SDK.api("/api/v1/admin/news", {
          method: "POST",
          body: {
            title: document.getElementById("newsTitle").value.trim(),
            tag: document.getElementById("newsCat").value.trim(),
            sentiment: document.getElementById("newsSent").value,
            related_pair: "EUR/USD",
            summary,
            content: summary,
          },
        });
        toast("Research insight published.");
        e.target.reset();
        await loadAdminOverview();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("admEventForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await SDK.api("/api/v1/admin/calendar", {
          method: "POST",
          body: {
            title: document.getElementById("evTitle").value.trim(),
            currency: document.getElementById("evCountry").value.trim(),
            impact: document.getElementById("evImpact").value,
            scheduled_at: document.getElementById("evDate").value.trim(),
          },
        });
        toast("Macro economic event added.");
        e.target.reset();
        await loadAdminOverview();
      } catch (err) {
        toast(err.message, true);
      }
    });

    /* Desk 10: White-Label Configuration Form */
    document.getElementById("admSettingsForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const map = {
        company_name: document.getElementById("setBrandName").value.trim(),
        logo_badge_text: document.getElementById("setTagline").value.trim(),
        support_email: document.getElementById("setSupportEmail").value.trim(),
        support_phone: document.getElementById("setSupportPhone").value.trim(),
        btc_deposit_address: document.getElementById("setBtcAddr").value.trim(),
        usdt_trc20_address: document.getElementById("setUsdtAddr").value.trim(),
        wire_bank_name: document.getElementById("setBankWire").value.trim(),
        regulatory_disclosure: document.getElementById("setAnnouncement").value.trim(),
      };
      try {
        await SDK.api("/api/v1/admin/settings", { method: "POST", body: { settings_map: map } });
        SDK.applyBrand(map);
        toast("Saved! Your App Name & Deposit Wallets are now live across all 4 user portals.");
        await loadAdminOverview();
      } catch (err) {
        toast(err.message, true);
      }
    });

    /* Home Screen 1-Click User Control Bar Bindings */
    document.getElementById("quickCtrlUserSelect")?.addEventListener("change", (ev) => {
      const uid = ev.target.value;
      const users = (st.data && st.data.users) || [];
      const u = users.find((x) => String(x.id) === String(uid));
      const pSel = document.getElementById("quickCtrlPortalSelect");
      if (u && pSel) {
        pSel.value = String(u.entity_type || "INDIVIDUAL").toUpperCase();
      }
    });

    const runQuickUserAction = async (action, extraPayload) => {
      const uid = document.getElementById("quickCtrlUserSelect")?.value;
      if (!uid) {
        toast("Please pick a user from the dropdown first.", true);
        return;
      }
      const amt = Number(document.getElementById("quickCtrlAmount")?.value || 0);
      try {
        await SDK.api(`/api/v1/admin/users/${encodeURIComponent(uid)}/quick-control`, {
          method: "POST",
          body: Object.assign({ action, amount_usd: amt, note: `Owner 1-Click Quick Control (${action})` }, extraPayload || {}),
        });
        toast(`Success! Completed "${action.replace("_", " ")}" for the selected user.`);
        await loadAdminOverview();
      } catch (err) {
        toast(err.message, true);
      }
    };

    document.getElementById("btnQuickAddMoney")?.addEventListener("click", () => runQuickUserAction("ADD_MONEY"));
    document.getElementById("btnQuickRemoveMoney")?.addEventListener("click", () => runQuickUserAction("REMOVE_MONEY"));
    document.getElementById("btnQuickApproveId")?.addEventListener("click", () => runQuickUserAction("APPROVE_ID"));
    document.getElementById("btnQuickToggleFreeze")?.addEventListener("click", () => runQuickUserAction("TOGGLE_FREEZE"));
    document.getElementById("btnQuickSwitchPortal")?.addEventListener("click", () => {
      const entity = document.getElementById("quickCtrlPortalSelect")?.value || "INDIVIDUAL";
      runQuickUserAction("SWITCH_PORTAL", { entity_type: entity });
    });
    document.getElementById("btnQuickInspectUser")?.addEventListener("click", () => {
      const uid = document.getElementById("quickCtrlUserSelect")?.value;
      if (uid) openUser360Modal(uid);
    });

    document.getElementById("btnQuickResetPassword")?.addEventListener("click", () => {
      const pw = document.getElementById("quickCtrlNewPass")?.value.trim() || "Stocker@2026!";
      runQuickUserAction("RESET_PASSWORD", { new_password: pw });
    });

    document.getElementById("btnQuickUnlockSecurity")?.addEventListener("click", () => {
      runQuickUserAction("UNLOCK_SECURITY");
    });

    document.getElementById("btnQuickSendAlert")?.addEventListener("click", () => {
      const msg = document.getElementById("quickCtrlAlertMsg")?.value.trim();
      if (!msg) {
        toast("Please type a short message to send to the user first.", true);
        return;
      }
      runQuickUserAction("SEND_ALERT", { alert_title: "Direct Message from Admin", alert_message: msg });
      document.getElementById("quickCtrlAlertMsg").value = "";
    });

    document.getElementById("btnQuickLoginAsUser")?.addEventListener("click", () => {
      const uid = document.getElementById("quickCtrlUserSelect")?.value;
      const users = (st.data && st.data.users) || [];
      const u = users.find((x) => String(x.id) === String(uid));
      const trk = String((u && u.entity_type) || "INDIVIDUAL").toLowerCase();
      const url = ["individual", "joint", "corporate", "institutional"].includes(trk) ? `/portal/${trk}` : "/portal/individual";
      window.open(url, "_blank");
      toast(`Opened ${u ? u.full_name + "'s" : "User"} Portal (${url}) in a new tab!`);
    });

    /* Create New User Account Form */
    document.getElementById("admCreateUserForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const res = await SDK.api("/api/v1/admin/users/create", {
          method: "POST",
          body: {
            full_name: document.getElementById("newUsrName")?.value.trim(),
            email: document.getElementById("newUsrEmail")?.value.trim(),
            password: document.getElementById("newUsrPass")?.value.trim() || "Stocker@2026!",
            entity_type: document.getElementById("newUsrPortal")?.value || "INDIVIDUAL",
            initial_cash_usd: Number(document.getElementById("newUsrCash")?.value || 0),
            auto_approve_id: true,
          },
        });
        const cu = (res && res.user) || {};
        toast(`Created new user "${cu.full_name || cu.email}" on ${cu.entity_type} Portal with $${SDK.fmtNum(cu.cash_balance || 0)}!`);
        document.getElementById("newUsrName").value = "";
        document.getElementById("newUsrEmail").value = "";
        await loadAdminOverview();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("btnPayDailyProfitHome")?.addEventListener("click", async () => {
      try {
        const res = await SDK.api("/api/v1/admin/investments/run-roi", { method: "POST", body: {} });
        toast(`Paid daily savings profit to ${res.credited_count ?? res.processed_count ?? 0} active plans!`);
        await loadAdminOverview();
      } catch (err) {
        toast(err.message, true);
      }
    });

    /* External API Connections Hub: Test Connection & Save All APIs */
    document.querySelectorAll(".btn-test-api-conn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const conn = btn.dataset.apiConn || "EXTERNAL_API";
        const prov = document.getElementById(btn.dataset.providerEl)?.value || conn;
        const keyVal = document.getElementById(btn.dataset.keyEl)?.value || "";
        const badgeEl = document.getElementById(btn.dataset.badgeEl);
        if (badgeEl) {
          badgeEl.className = "ent-badge ent-badge-amber";
          badgeEl.textContent = "TESTING...";
        }
        try {
          const res = await SDK.api("/api/v1/admin/integrations/test", {
            method: "POST",
            body: { connector: conn, provider: prov, endpoint_or_key: keyVal },
          });
          if (badgeEl) {
            badgeEl.className = "ent-badge ent-badge-green";
            badgeEl.textContent = `CONNECTED • ${res.latency_ms || 18}ms`;
          }
          toast(res.message || `${prov} connected and verified!`);
          await loadTrialBalanceAndWebhooks();
        } catch (err) {
          if (badgeEl) {
            badgeEl.className = "ent-badge ent-badge-red";
            badgeEl.textContent = "ERROR";
          }
          toast(err.message, true);
        }
      });
    });

    document.getElementById("btnSaveAllApiConnections")?.addEventListener("click", async () => {
      const apiSettingsMap = {
        api_market_feed_provider: document.getElementById("apiMarketProvider")?.value || "",
        api_market_feed_url: document.getElementById("apiMarketUrl")?.value || "",
        api_market_feed_key: document.getElementById("apiMarketKey")?.value || "",
        api_market_feed_enabled: document.getElementById("apiMarketEnabled")?.checked ? "true" : "false",
        api_crypto_custody_provider: document.getElementById("apiCryptoProvider")?.value || "",
        api_crypto_custody_url: document.getElementById("apiCryptoUrl")?.value || "",
        api_crypto_custody_key: document.getElementById("apiCryptoKey")?.value || "",
        api_crypto_custody_enabled: document.getElementById("apiCryptoEnabled")?.checked ? "true" : "false",
        api_bank_payment_provider: document.getElementById("apiBankProvider")?.value || "",
        api_bank_payment_url: document.getElementById("apiBankUrl")?.value || "",
        api_bank_payment_key: document.getElementById("apiBankKey")?.value || "",
        api_bank_payment_enabled: document.getElementById("apiBankEnabled")?.checked ? "true" : "false",
        api_erp_accounting_provider: document.getElementById("apiErpProvider")?.value || "",
        api_erp_accounting_url: document.getElementById("apiErpUrl")?.value || "",
        api_erp_accounting_webhook: document.getElementById("apiErpKey")?.value || "",
        api_erp_accounting_enabled: document.getElementById("apiErpEnabled")?.checked ? "true" : "false",
        api_liquidity_bridge_provider: document.getElementById("apiBridgeProvider")?.value || "",
        api_liquidity_bridge_url: document.getElementById("apiBridgeUrl")?.value || "",
        api_liquidity_bridge_endpoint: document.getElementById("apiBridgeKey")?.value || "",
        api_liquidity_bridge_enabled: document.getElementById("apiBridgeEnabled")?.checked ? "true" : "false",
        api_notifications_provider: document.getElementById("apiNotifProvider")?.value || "",
        api_notifications_url: document.getElementById("apiNotifUrl")?.value || "",
        api_notifications_key: document.getElementById("apiNotifKey")?.value || "",
        api_notifications_enabled: document.getElementById("apiNotifEnabled")?.checked ? "true" : "false",
      };
      try {
        await SDK.api("/api/v1/admin/settings", { method: "POST", body: { settings_map: apiSettingsMap } });
        toast("Saved all External API companies, URLs & keys!");
        await loadAdminOverview();
      } catch (err) {
        toast(err.message, true);
      }
    });

    /* Add Any Custom Company API Form Submission */
    document.getElementById("customApiAddForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const company = document.getElementById("customApiCompanyName")?.value.trim();
      const category = document.getElementById("customApiCategory")?.value.trim() || "Custom API";
      const base_url = document.getElementById("customApiBaseUrl")?.value.trim();
      const api_key = document.getElementById("customApiSecretKey")?.value.trim();
      if (!company || !base_url || !api_key) {
        toast("Please enter the Company Name, API URL, and API Key.", true);
        return;
      }
      const list = getCustomCompanyApisList();
      list.unshift({
        company,
        category,
        base_url,
        api_key,
        added_at: new Date().toISOString(),
      });
      try {
        await saveCustomCompanyApisList(list);
        await SDK.api("/api/v1/admin/integrations/test", {
          method: "POST",
          body: { connector: category, provider: company, endpoint_or_key: base_url },
        });
        toast(`Added & connected custom company API "${company}" (${category})!`);
        e.target.reset();
        await loadTrialBalanceAndWebhooks();
      } catch (err) {
        toast(err.message, true);
      }
    });

    /* Close Generic Admin Modals & Escape Key */
    document.querySelectorAll("[data-adm-close-modal]").forEach((b) => {
      b.addEventListener("click", () => {
        document.getElementById(b.dataset.admCloseModal)?.classList.remove("open");
      });
    });
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        document.querySelectorAll(".adm-modal-backdrop.open").forEach((m) => m.classList.remove("open"));
      }
    });

    /* Modal 4: 4-Track Supervision Inspector */
    const openTrackSupFn = () => {
      renderTrackSupervisionTab("DCA");
      document.getElementById("admTrackSupervisionModal")?.classList.add("open");
    };
    document.getElementById("btnOpenAdmTrackModal")?.addEventListener("click", openTrackSupFn);
    document.getElementById("btnOpenAdmTrackModal2")?.addEventListener("click", openTrackSupFn);
    document.querySelectorAll(".adm-trk-tab[data-trk-tab]").forEach((b) => {
      b.addEventListener("click", () => {
        document.querySelectorAll(".adm-trk-tab").forEach((x) => x.classList.toggle("active", x === b));
        renderTrackSupervisionTab(b.dataset.trkTab);
      });
    });

    /* Modal 5: House A-Book / B-Book STP Hedge Router */
    const openHedgeFn = () => {
      document.getElementById("admDealingBookModal")?.classList.add("open");
      setTimeout(drawHouseExposureCanvas, 35);
    };
    document.getElementById("btnOpenAdmHedgeModal")?.addEventListener("click", openHedgeFn);
    document.getElementById("btnOpenAdmHedgeModal2")?.addEventListener("click", openHedgeFn);
    document.getElementById("btnExecHouseStpHedge")?.addEventListener("click", async () => {
      try {
        const res = await SDK.api("/api/v1/admin/dealing/house-hedge", {
          method: "POST",
          body: {
            symbol: document.getElementById("admHedgeSymbolSel").value,
            venue: document.getElementById("admHedgeVenueSel").value,
            hedge_ratio_pct: Number(document.getElementById("admHedgeRatioIn").value || 100),
          },
        });
        const rBox = document.getElementById("admHedgeReceiptsBox");
        if (rBox) {
          rBox.insertAdjacentHTML(
            "afterbegin",
            `<div style="padding:10px 12px;border-radius:8px;background:#ecfdf5;border:1px solid #a7f3d0;display:flex;justify-content:space-between;align-items:center;font-size:12px;">
              <div><strong>${SDK.esc(res.hedge_ref)}</strong> &bull; ${SDK.esc(res.house_hedge_side)} ${res.hedged_lots}L ${SDK.esc(res.symbol)} @ ${res.execution_price}</div>
              <span class="ent-badge ent-badge-green">${SDK.esc(res.lp_venue)}</span>
            </div>`
          );
        }
        toast(`Routed House STP Hedge ${res.hedge_ref} (${res.house_hedge_side} ${res.hedged_lots}L ${res.symbol}).`);
      } catch (err) {
        toast(err.message, true);
      }
    });

    /* Modal 6: Broker-Wide Margin Call & Market Shock Stress Simulator */
    const runStressSim = async (shockPct) => {
      try {
        const res = await SDK.api("/api/v1/admin/risk/stress-test", {
          method: "POST",
          body: { shock_pct: Number(shockPct), asset_class: "ALL" },
        });
        const sumEl = document.getElementById("admStressTestSummary");
        if (sumEl) {
          sumEl.innerHTML = `<strong>Shock Scenario (${res.shock_pct}%):</strong> Evaluated <strong>${res.evaluated_accounts}</strong> active margin accounts &bull; At-Risk / Stop-Out Accounts: <strong style="color:#dc2626;">${res.at_risk_accounts}</strong> &bull; Aggregate Floating P&amp;L Shift: <strong class="mono-num">$${SDK.fmtNum(res.total_client_shock_pnl_usd)}</strong>`;
        }
        const tbody = document.getElementById("admStressTableBody");
        if (tbody) {
          const accts = res.accounts || [];
          tbody.innerHTML = accts.length
            ? accts
                .map(
                  (a) => `<tr>
                    <td><strong>${SDK.esc(a.full_name)}</strong> <span class="mono-num" style="font-size:11px;color:#64748b;">(${SDK.esc(a.account_number || "--")})</span></td>
                    <td><span class="lovable-track-pill" data-track="${SDK.esc(a.entity_type)}">${SDK.esc(a.entity_type)}</span></td>
                    <td class="mono-num">$${SDK.fmtNum(a.cash_balance)}</td>
                    <td class="mono-num">$${SDK.fmtNum(a.used_margin)}</td>
                    <td class="mono-num" style="color:${a.projected_shock_pnl >= 0 ? "#059669" : "#dc2626"};">$${SDK.fmtNum(a.projected_shock_pnl)}</td>
                    <td class="mono-num"><strong>$${SDK.fmtNum(a.projected_equity)}</strong></td>
                    <td class="mono-num">${a.projected_margin_level_pct}%</td>
                    <td><span class="ent-badge ${a.risk_status === "HEALTHY" ? "ent-badge-green" : "ent-badge-red"}">${SDK.esc(a.risk_status)}</span></td>
                  </tr>`
                )
                .join("")
            : `<tr><td colspan="8" style="text-align:center;padding:16px;color:#64748b;">Zero active margin positions at risk under ${res.shock_pct}% market shock.</td></tr>`;
        }
      } catch (err) {
        toast(err.message, true);
      }
    };

    document.getElementById("btnOpenAdmStressModal")?.addEventListener("click", () => {
      document.getElementById("admStressCallModal")?.classList.add("open");
      runStressSim(-10);
    });
    document.querySelectorAll(".adm-shock-btn[data-shock]").forEach((b) => {
      b.addEventListener("click", () => runStressSim(Number(b.dataset.shock)));
    });
  }

  document.addEventListener("DOMContentLoaded", async () => {
    bindEvents();
    await loadAdminOverview();
  });
})();
