/**
 * Prime Mobile Super-App Controller (Android & iOS)
 * Supports all 4 Client Portals (Personal, Joint Family, Corporate, Institutional)
 * + Mobile Owner & Admin Control Center in a single thumb-friendly native app shell.
 */
(function () {
  "use strict";

  const SDK = window.PrimeSDK || window.StockerSDK;
  let state = {
    user: null,
    overview: null,
    adminOverview: null,
    markets: [],
    plans: [],
    selectedCat: "ALL",
    selectedSymbol: "EUR/USD",
    deferredInstallPrompt: null,
  };

  function showToast(msg, isError) {
    const el = document.getElementById("mobToast");
    if (!el) return;
    el.textContent = msg;
    el.className = "app-toast " + (isError ? "err" : "ok");
    clearTimeout(el._timer);
    el._timer = setTimeout(() => {
      el.className = "app-toast";
    }, 3600);
  }

  function fmtUsd(val) {
    const n = Number(val || 0);
    return "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtPrice(sym, val) {
    const n = Number(val || 0);
    const s = String(sym || "");
    if (s.includes("JPY")) return n.toFixed(3);
    if (s.includes("EUR/") || s.includes("GBP/") || s.includes("AUD/") || s.includes("CHF/") || s.includes("CAD/")) {
      return n.toFixed(5);
    }
    return n.toFixed(2);
  }

  function openSheet(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add("open");
    if (id === "sheetPortalFeature") renderPortalFeatureSheet();
  }

  function closeSheet(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove("open");
  }

  function switchTab(targetId) {
    document.querySelectorAll(".app-tab-pane").forEach((p) => {
      p.classList.toggle("active", p.id === targetId);
    });
    document.querySelectorAll(".app-bottom-nav .app-nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-nav-target") === targetId);
    });
  }

  // 1. Live Marquee Ticker & Markets Feed
  async function loadMarkets() {
    try {
      const res = await SDK.apiFetch("/api/v1/markets/snapshot");
      if (res && Array.isArray(res.instruments)) {
        state.markets = res.instruments;
        renderTickerStrip();
        renderMarketsLists();
        populateTradeSymbolSelect();
        updateTradeTicketPrices();
      }
    } catch (_e) {}
  }

  function renderTickerStrip() {
    const track = document.getElementById("mobTickerTrack");
    if (!track || !state.markets.length) return;
    const priority = ["BRK-B/USD", "CRM/USD", "DIA/USD", "GLD/USD", "GOOGL/USD", "AAPL/USD", "NVDA/USD", "BTC/USD", "EUR/USD"];
    const sorted = [...state.markets].sort((a, b) => {
      const ia = priority.indexOf(a.symbol);
      const ib = priority.indexOf(b.symbol);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return 0;
    });
    const buildItems = () =>
      sorted
        .map((m) => {
          const pct = Number(m.daily_change_pct || 0);
          const cls = pct >= 0 ? "app-tick-up" : "app-tick-down";
          const sign = pct >= 0 ? "+" : "";
          return `<span class="app-tick-item" data-jump-trade="${m.symbol}">
            <strong style="color:#fff;">${m.symbol}</strong>
            <span class="mono">${fmtPrice(m.symbol, m.bid)}</span>
            <span class="mono ${cls}">${sign}${pct.toFixed(2)}%</span>
          </span>`;
        })
        .join("");

    track.innerHTML = buildItems() + buildItems();
  }

  function renderMarketsLists() {
    const homeBox = document.getElementById("mobHomeMarketsList");
    const fullBox = document.getElementById("mobFullMarketsList");
    if (!state.markets.length) return;

    const priority = ["BRK-B/USD", "CRM/USD", "DIA/USD", "GLD/USD", "GOOGL/USD", "AAPL/USD", "NVDA/USD", "BTC/USD"];
    const homeItems = state.markets.filter((m) => priority.includes(m.symbol)).slice(0, 6);

    const rowHtml = (m) => {
      const pct = Number(m.daily_change_pct || 0);
      const cls = pct >= 0 ? "app-pct-up" : "app-pct-down";
      const sign = pct >= 0 ? "+" : "";
      return `<div class="app-quote-row">
        <div>
          <span class="app-quote-sym">${m.symbol}</span>
          <span class="app-quote-name">${m.name || m.category}</span>
        </div>
        <div style="display:flex;align-items:center;gap:10px;">
          <div>
            <div class="app-quote-price mono">${fmtPrice(m.symbol, m.ask)}</div>
            <div style="text-align:right;"><span class="app-pct-badge mono ${cls}">${sign}${pct.toFixed(2)}%</span></div>
          </div>
          <button type="button" class="app-pill-btn emerald" data-jump-trade="${m.symbol}">Trade</button>
        </div>
      </div>`;
    };

    if (homeBox) homeBox.innerHTML = homeItems.map(rowHtml).join("");

    if (fullBox) {
      const q = (document.getElementById("mobMarketSearch")?.value || "").trim().toLowerCase();
      const filtered = state.markets.filter((m) => {
        const catOk = state.selectedCat === "ALL" || String(m.category || "").toUpperCase() === state.selectedCat;
        const qOk = !q || m.symbol.toLowerCase().includes(q) || String(m.name || "").toLowerCase().includes(q);
        return catOk && qOk;
      });
      fullBox.innerHTML = filtered.length
        ? filtered.map(rowHtml).join("")
        : `<div class="app-card" style="text-align:center;color:var(--app-muted);font-size:12px;">No matching instruments.</div>`;
    }
  }

  function populateTradeSymbolSelect() {
    const sel = document.getElementById("mobTradeSymbol");
    if (!sel || !state.markets.length) return;
    if (sel.options.length === state.markets.length) return;
    sel.innerHTML = state.markets
      .map((m) => `<option value="${m.symbol}" ${m.symbol === state.selectedSymbol ? "selected" : ""}>${m.symbol} — ${m.name}</option>`)
      .join("");
  }

  function updateTradeTicketPrices() {
    const sel = document.getElementById("mobTradeSymbol");
    const sym = (sel && sel.value) || state.selectedSymbol || "EUR/USD";
    state.selectedSymbol = sym;
    const inst = state.markets.find((m) => m.symbol === sym) || state.markets[0];
    if (!inst) return;
    const hdr = document.getElementById("mobTradeHeaderSym");
    const spr = document.getElementById("mobTradeSpreadBadge");
    const bidEl = document.getElementById("mobTradeBid");
    const askEl = document.getElementById("mobTradeAsk");
    if (hdr) hdr.textContent = inst.symbol;
    if (spr) spr.textContent = `Spread: ${Number(inst.spread_pips || 0.8).toFixed(1)} pips`;
    if (bidEl) bidEl.textContent = fmtPrice(inst.symbol, inst.bid);
    if (askEl) askEl.textContent = fmtPrice(inst.symbol, inst.ask);
  }

  // 2. Load User Session, Account Overview, and Admin Overview
  async function syncSessionState() {
    const token = SDK.getToken();
    if (!token) {
      state.user = null;
      state.overview = null;
      state.adminOverview = null;
      renderAuthState();
      await loadPublicPlans();
      return;
    }
    try {
      const ov = await SDK.apiFetch("/api/v1/account/overview");
      if (ov && ov.user) {
        state.user = ov.user;
        state.overview = ov;
        state.plans = ov.investment_plans || [];
        SDK.setUser(ov.user);
        renderAuthState();
        renderUserOverview();
        if (ov.user.is_admin) {
          await loadAdminOverview();
        }
      }
    } catch (_e) {
      state.user = null;
      renderAuthState();
      await loadPublicPlans();
    }
  }

  async function loadPublicPlans() {
    try {
      const res = await SDK.apiFetch("/api/v1/investments/plans");
      if (res && Array.isArray(res.plans)) {
        state.plans = res.plans;
        renderMandates();
      }
    } catch (_e) {}
  }

  function renderAuthState() {
    const guestCard = document.getElementById("mobGuestAuthCard");
    const userCard = document.getElementById("mobUserAccountCard");
    const adminCenter = document.getElementById("mobAdminControlCenter");
    const topBtn = document.getElementById("mobTopAuthBtn");
    const trackBadge = document.getElementById("mobTrackBadge");
    const navAccLabel = document.getElementById("mobNavAccountLabel");

    if (!state.user) {
      if (guestCard) guestCard.style.display = "block";
      if (userCard) userCard.style.display = "none";
      if (adminCenter) adminCenter.style.display = "none";
      if (topBtn) topBtn.innerHTML = `<i class="fas fa-bolt"></i> Sign In`;
      if (trackBadge) trackBadge.textContent = "Android & iOS App";
      if (navAccLabel) navAccLabel.textContent = "Sign In";
      return;
    }

    const u = state.user;
    if (guestCard) guestCard.style.display = "none";
    if (userCard) userCard.style.display = "block";
    if (adminCenter) adminCenter.style.display = u.is_admin ? "block" : "none";

    const trackMap = {
      INDIVIDUAL: "Personal Portal",
      JOINT: "Joint Family Office",
      CORPORATE: "Corporate Treasury",
      INSTITUTIONAL: "Institutional Fund",
    };
    const label = u.is_admin ? "Owner Admin" : trackMap[u.entity_type] || "Personal Portal";
    if (trackBadge) trackBadge.textContent = label;
    if (topBtn) topBtn.innerHTML = `<i class="fas fa-user-check"></i> ${u.full_name.split(" ")[0]}`;
    if (navAccLabel) navAccLabel.textContent = u.is_admin ? "Admin" : "Profile";

    const roleBadge = document.getElementById("mobProfileRoleBadge");
    const pName = document.getElementById("mobProfileName");
    const pEmail = document.getElementById("mobProfileEmail");
    const pAcc = document.getElementById("mobProfileAccNum");
    const pEnt = document.getElementById("mobProfileEntity");
    if (roleBadge) roleBadge.textContent = u.is_admin ? `OWNER / ${u.role}` : `${u.account_tier || "PRIME"}`;
    if (pName) pName.textContent = u.full_name;
    if (pEmail) pEmail.textContent = u.email;
    if (pAcc) pAcc.textContent = u.account_number;
    if (pEnt) pEnt.textContent = label;
  }

  function renderUserOverview() {
    if (!state.user || !state.overview) return;
    const u = state.user;
    const m = state.overview.metrics || {};

    const eqEl = document.getElementById("mobTotalEquity");
    const cashEl = document.getElementById("mobCashBal");
    const invEl = document.getElementById("mobInvestedBal");
    const earnEl = document.getElementById("mobEarningsBal");
    const kycPill = document.getElementById("mobKycPill");
    const welcome = document.getElementById("mobWelcomeLine");
    const heroTrack = document.getElementById("mobHeroTrackLabel");

    const totalEq = Number(m.equity_usd || u.cash_balance || 0) + Number(u.invested_balance || 0) + Number(u.earnings_balance || 0);
    if (eqEl) eqEl.textContent = fmtUsd(totalEq);
    if (cashEl) cashEl.textContent = fmtUsd(u.cash_balance);
    if (invEl) invEl.textContent = fmtUsd(u.invested_balance);
    if (earnEl) earnEl.textContent = fmtUsd(u.earnings_balance);

    if (kycPill) {
      const verified = u.kyc_status === "VERIFIED";
      kycPill.textContent = verified ? "ID: VERIFIED" : `ID: ${u.kyc_status}`;
      kycPill.className = "app-pill-btn " + (verified ? "emerald" : "amber");
    }
    if (welcome) {
      welcome.innerHTML = `Signed in as <strong>${u.full_name}</strong> (<span class="mono">${u.account_number}</span>)`;
    }

    const smartKicker = document.getElementById("mobSmartKicker");
    const smartTitle = document.getElementById("mobSmartTitle");
    const smartDesc = document.getElementById("mobSmartDesc");
    const qLabel = document.getElementById("mobQuickFeatureBtnLabel");

    if (u.is_admin) {
      if (heroTrack) heroTrack.textContent = "OWNER & SUPER ADMIN CONSOLE";
      if (smartKicker) smartKicker.textContent = "OWNER MOBILE DESK";
      if (smartTitle) smartTitle.textContent = "Approve Deposits, Payouts & User IDs";
      if (smartDesc) smartDesc.textContent = "Open the Account/Admin tab to credit or debit user balances, approve deposits, clear withdrawals, and verify user IDs.";
      if (qLabel) qLabel.textContent = "Admin Desk";
    } else if (u.entity_type === "JOINT") {
      if (heroTrack) heroTrack.textContent = "JOINT FAMILY 50/50 VAULT";
      if (smartKicker) smartKicker.textContent = "2-OWNER CO-SIGN GOVERNANCE";
      if (smartTitle) smartTitle.textContent = "Joint Family Dual-Approval Desk";
      if (smartDesc) smartDesc.textContent = "Create and approve 50/50 co-signed family transfers and shared trust allocations.";
      if (qLabel) qLabel.textContent = "Co-Sign";
    } else if (u.entity_type === "CORPORATE") {
      if (heroTrack) heroTrack.textContent = "CORPORATE CFO TREASURY";
      if (smartKicker) smartKicker.textContent = "SUPPLIER FX RATE LOCKS";
      if (smartTitle) smartTitle.textContent = "Lock Foreign Invoice Currency Rates";
      if (smartDesc) smartDesc.textContent = "Protect company supplier invoices from currency swings with guaranteed FX forward rate locks.";
      if (qLabel) qLabel.textContent = "FX Lock";
    } else if (u.entity_type === "INSTITUTIONAL") {
      if (heroTrack) heroTrack.textContent = "INSTITUTIONAL PRIME FUND";
      if (smartKicker) smartKicker.textContent = "ALGORITHMIC EXECUTION";
      if (smartTitle) smartTitle.textContent = "TWAP / VWAP Automated Block Orders";
      if (smartDesc) smartDesc.textContent = "Slice institutional block orders across liquidity venues with minimal market impact.";
      if (qLabel) qLabel.textContent = "TWAP Algo";
    } else {
      if (heroTrack) heroTrack.textContent = "PERSONAL WEALTH & TRADING";
      if (smartKicker) smartKicker.textContent = "AUTOMATED SAVINGS & DIVIDENDS";
      if (smartTitle) smartTitle.textContent = "Personal Auto-Invest Recurring Plans";
      if (smartDesc) smartDesc.textContent = "Schedule automatic recurring purchases into stocks, gold, and ETFs.";
      if (qLabel) qLabel.textContent = "Auto-Save";
    }

    renderOpenPositions();
    renderMandates();
    renderLedgerHistory();
  }

  function renderOpenPositions() {
    const box = document.getElementById("mobPositionsList");
    const cnt = document.getElementById("mobOpenPosCount");
    const positions = (state.overview && state.overview.open_orders) || [];
    if (cnt) cnt.textContent = `${positions.length} Open`;
    if (!box) return;
    if (!positions.length) {
      box.innerHTML = `<div class="app-card" style="text-align:center;color:var(--app-muted);font-size:12px;">No open positions. Place a BUY or SELL order above.</div>`;
      return;
    }
    box.innerHTML = positions
      .map((o) => {
        const pnl = Number(o.unrealized_pnl || 0);
        const cls = pnl >= 0 ? "app-pct-up" : "app-pct-down";
        const sign = pnl >= 0 ? "+" : "";
        return `<div class="app-quote-row">
          <div>
            <span class="app-quote-sym">${o.symbol} <span style="color:${o.side === "BUY" ? "#34d399" : "#fb7185"};font-size:11px;">${o.side} ${o.lots}L</span></span>
            <span class="app-quote-name mono">Entry: ${fmtPrice(o.symbol, o.entry_price)} &bull; Margin: ${fmtUsd(o.margin_used)}</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <span class="app-pct-badge mono ${cls}">${sign}${fmtUsd(pnl)}</span>
            <button type="button" class="app-pill-btn" data-close-order="${o.id}" style="color:#fda4af;border-color:rgba(244,63,94,0.4);">Close</button>
          </div>
        </div>`;
      })
      .join("");
  }

  function renderMandates() {
    const box = document.getElementById("mobMandatesList");
    if (!box) return;
    if (!state.plans.length) {
      box.innerHTML = `<div class="app-card" style="font-size:12px;color:var(--app-muted);">Loading Prime Managed Vaults...</div>`;
      return;
    }
    box.innerHTML = state.plans
      .map(
        (p) => `<div class="app-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong style="font-size:13.5px;">${p.name}</strong>
            <span class="app-pct-badge app-pct-up mono">+${Number(p.daily_roi_pct).toFixed(2)}% / day</span>
          </div>
          <p style="margin:0 0 10px;font-size:11.5px;color:var(--app-muted);">${p.description}</p>
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span class="mono" style="font-size:11px;color:#cbd5e1;">Min: ${fmtUsd(p.min_amount)} &bull; ${p.duration_days} Days</span>
            <button type="button" class="app-pill-btn emerald" data-sub-plan="${p.id}" data-sub-min="${p.min_amount}">Allocate &rarr;</button>
          </div>
        </div>`
      )
      .join("");
  }

  function renderLedgerHistory() {
    const box = document.getElementById("mobLedgerList");
    if (!box) return;
    const txs = (state.overview && state.overview.transactions) || [];
    if (!txs.length) {
      box.innerHTML = `<div class="app-card" style="font-size:12px;color:var(--app-muted);text-align:center;">No transactions recorded yet.</div>`;
      return;
    }
    box.innerHTML = txs
      .slice(0, 10)
      .map((t) => {
        const amt = Number(t.amount_usd || 0);
        const cls = amt >= 0 ? "app-pct-up" : "app-pct-down";
        return `<div class="app-quote-row">
          <div>
            <span class="app-quote-sym" style="font-size:12.5px;">${t.tx_type}</span>
            <span class="app-quote-name">${t.notes || t.method} &bull; <span class="mono">${t.reference_code}</span></span>
          </div>
          <span class="app-pct-badge mono ${cls}">${amt >= 0 ? "+" : ""}${fmtUsd(amt)}</span>
        </div>`;
      })
      .join("");
  }

  // 3. Mobile Owner & Admin Control Center
  async function loadAdminOverview() {
    try {
      const adm = await SDK.apiFetch("/api/v1/admin/overview");
      if (!adm) return;
      state.adminOverview = adm;
      const m = adm.metrics || {};
      const uCnt = document.getElementById("mobAdmUsersCount");
      const pCnt = document.getElementById("mobAdmPendingCount");
      if (uCnt) uCnt.textContent = String(m.total_users || 0);
      if (pCnt) {
        const totalPending = Number(m.pending_deposits_count || 0) + Number(m.pending_payouts_count || 0) + Number(m.pending_kyc_count || 0);
        pCnt.textContent = String(totalPending);
      }

      // Populate user dropdown in Admin Balance Sheet
      const uSel = document.getElementById("mobAdmUserSelect");
      if (uSel && Array.isArray(adm.users)) {
        uSel.innerHTML = adm.users
          .map((u) => `<option value="${u.id}">${u.full_name} (${u.email}) — Cash: ${fmtUsd(u.cash_balance)}</option>`)
          .join("");
      }

      // Render Pending Deposits & Withdrawals
      const payBox = document.getElementById("mobAdmPayoutsList");
      if (payBox) {
        const pendDeps = (adm.deposit_requests || []).filter((d) => d.status === "PENDING");
        const pendPays = (adm.payout_requests || []).filter((p) => p.status === "PENDING");
        const itemsHtml = [
          ...pendDeps.map(
            (d) => `<div class="app-quote-row" style="margin-bottom:6px;">
              <div>
                <span class="app-kicker">DEPOSIT NOTICE</span>
                <strong class="app-quote-sym" style="display:block;">${fmtUsd(d.amount_usd)} (${d.asset})</strong>
                <span class="app-quote-name">${d.user_email || d.rail}</span>
              </div>
              <div style="display:flex;gap:5px;">
                <button type="button" class="app-pill-btn emerald" data-adm-dep="${d.id}" data-act="APPROVE">Approve</button>
                <button type="button" class="app-pill-btn" data-adm-dep="${d.id}" data-act="REJECT" style="color:#fda4af;">Reject</button>
              </div>
            </div>`
          ),
          ...pendPays.map(
            (p) => `<div class="app-quote-row" style="margin-bottom:6px;">
              <div>
                <span class="app-kicker" style="color:#fbbf24;">WITHDRAWAL REQUEST</span>
                <strong class="app-quote-sym" style="display:block;">${fmtUsd(p.amount_usd)} (${p.asset})</strong>
                <span class="app-quote-name">${p.user_email || p.destination_address}</span>
              </div>
              <div style="display:flex;gap:5px;">
                <button type="button" class="app-pill-btn emerald" data-adm-pay="${p.id}" data-act="COMPLETE">Approve</button>
                <button type="button" class="app-pill-btn" data-adm-pay="${p.id}" data-act="REJECT" style="color:#fda4af;">Reject</button>
              </div>
            </div>`
          ),
        ];
        payBox.innerHTML = itemsHtml.length ? itemsHtml.join("") : "No pending deposits or withdrawals.";
      }

      // Render Users & 1-Tap KYC Verification
      const usrBox = document.getElementById("mobAdmUsersList");
      if (usrBox && Array.isArray(adm.users)) {
        usrBox.innerHTML = adm.users
          .slice(0, 12)
          .map((u) => {
            const isVer = u.kyc_status === "VERIFIED";
            return `<div class="app-quote-row" style="margin-bottom:6px;">
              <div>
                <strong class="app-quote-sym" style="font-size:12.5px;">${u.full_name}</strong>
                <span class="app-quote-name">${u.email} &bull; Cash: <strong class="mono" style="color:#34d399;">${fmtUsd(u.cash_balance)}</strong></span>
              </div>
              <div>
                ${
                  isVer
                    ? `<span class="app-pct-badge app-pct-up">VERIFIED</span>`
                    : `<button type="button" class="app-pill-btn emerald" data-adm-kyc="${u.id}">Verify ID</button>`
                }
              </div>
            </div>`;
          })
          .join("");
      }
    } catch (_e) {}
  }

  // 4. Render 4-Portal Specialized Bottom Sheet
  function renderPortalFeatureSheet() {
    const body = document.getElementById("mobFeatSheetBody");
    const title = document.getElementById("mobFeatSheetTitle");
    if (!body) return;

    const u = state.user;
    if (!u) {
      if (title) title.textContent = "4 Dedicated Account Portals";
      body.innerHTML = `<div style="display:grid;gap:8px;font-size:12px;">
        <div class="app-card">
          <strong style="color:#34d399;display:block;margin-bottom:3px;">1. Personal Account</strong>
          Buy 27 global stocks, FX &amp; gold with automated recurring savings plans.
        </div>
        <div class="app-card">
          <strong style="color:#38bdf8;display:block;margin-bottom:3px;">2. Joint Family Account</strong>
          Shared 50/50 family ownership with 2-person co-sign approvals.
        </div>
        <div class="app-card">
          <strong style="color:#fbbf24;display:block;margin-bottom:3px;">3. Corporate Business</strong>
          Lock currency rates on foreign supplier invoices and manage department sub-accounts.
        </div>
        <div class="app-card">
          <strong style="color:#c4b5fd;display:block;margin-bottom:3px;">4. Institutional Fund</strong>
          Automated TWAP/VWAP block execution and institutional APIs.
        </div>
        <button type="button" class="app-btn app-btn-emerald" data-sheet-close="sheetPortalFeature" data-sheet-open="sheetRegister">Choose Portal &amp; Open Account &rarr;</button>
      </div>`;
      return;
    }

    if (u.is_admin) {
      closeSheet("sheetPortalFeature");
      switchTab("tab-account");
      return;
    }

    const track = u.entity_type || "INDIVIDUAL";
    if (track === "JOINT") {
      if (title) title.textContent = "Joint Family 2-Owner Co-Sign Request";
      body.innerHTML = `<form id="mobJointCosignForm" style="display:grid;gap:10px;">
        <div>
          <label class="app-label">Approval Title</label>
          <input type="text" id="mobJointTitle" class="app-input" value="Family Trust Allocation" required>
        </div>
        <div>
          <label class="app-label">Amount (USD)</label>
          <input type="number" id="mobJointAmt" class="app-input mono" value="2500" min="50" required>
        </div>
        <button type="submit" class="app-btn app-btn-emerald">Create 2-Owner Approval Request &rarr;</button>
      </form>`;
    } else if (track === "CORPORATE") {
      if (title) title.textContent = "Corporate Supplier FX Rate Lock";
      body.innerHTML = `<form id="mobCorpFxForm" style="display:grid;gap:10px;">
        <div>
          <label class="app-label">Vendor / Supplier Name</label>
          <input type="text" id="mobCorpVendor" class="app-input" value=" Munich Precision GmbH" required>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div>
            <label class="app-label">Currency Pair</label>
            <select id="mobCorpPair" class="app-select">
              <option value="EUR/USD">EUR/USD</option>
              <option value="GBP/USD">GBP/USD</option>
              <option value="USD/JPY">USD/JPY</option>
            </select>
          </div>
          <div>
            <label class="app-label">Notional (USD)</label>
            <input type="number" id="mobCorpAmt" class="app-input mono" value="15000" min="500" required>
          </div>
        </div>
        <button type="submit" class="app-btn app-btn-emerald">Lock Forward Currency Rate &rarr;</button>
      </form>`;
    } else if (track === "INSTITUTIONAL") {
      if (title) title.textContent = "Institutional TWAP / VWAP Algo Order";
      body.innerHTML = `<form id="mobInstAlgoForm" style="display:grid;gap:10px;">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div>
            <label class="app-label">Instrument</label>
            <select id="mobAlgoSym" class="app-select">
              <option value="NVDA/USD">NVDA/USD</option>
              <option value="AAPL/USD">AAPL/USD</option>
              <option value="BTC/USD">BTC/USD</option>
              <option value="EUR/USD">EUR/USD</option>
            </select>
          </div>
          <div>
            <label class="app-label">Strategy</label>
            <select id="mobAlgoType" class="app-select">
              <option value="TWAP">TWAP Slicing</option>
              <option value="VWAP">VWAP Liquidity</option>
            </select>
          </div>
        </div>
        <div>
          <label class="app-label">Total Block Lots</label>
          <input type="number" id="mobAlgoLots" class="app-input mono" value="5.0" min="0.5" step="0.5" required>
        </div>
        <button type="submit" class="app-btn app-btn-emerald">Launch Institutional Algo &rarr;</button>
      </form>`;
    } else {
      if (title) title.textContent = "Personal Auto-Invest Recurring Plan";
      body.innerHTML = `<form id="mobPersonalAutoForm" style="display:grid;gap:10px;">
        <div>
          <label class="app-label">Stock / ETF / Asset</label>
          <select id="mobAutoSym" class="app-select">
            <option value="AAPL/USD">AAPL/USD — Apple Inc.</option>
            <option value="NVDA/USD">NVDA/USD — NVIDIA Corp.</option>
            <option value="GOOGL/USD">GOOGL/USD — Alphabet Inc.</option>
            <option value="GLD/USD">GLD/USD — SPDR Gold Trust</option>
            <option value="SPY/USD">SPY/USD — S&amp;P 500 ETF</option>
          </select>
        </div>
        <div>
          <label class="app-label">Recurring Amount (USD)</label>
          <input type="number" id="mobAutoAmt" class="app-input mono" value="250" min="25" required>
        </div>
        <button type="submit" class="app-btn app-btn-emerald">Activate Auto-Save Plan &rarr;</button>
      </form>`;
    }
  }

  // 5. Event Delegation & Form Handlers
  document.addEventListener("click", async (e) => {
    const navBtn = e.target.closest("[data-nav-target]");
    if (navBtn) {
      switchTab(navBtn.getAttribute("data-nav-target"));
      return;
    }

    const openBtn = e.target.closest("[data-sheet-open]");
    if (openBtn) {
      const closeId = openBtn.getAttribute("data-sheet-close");
      if (closeId) closeSheet(closeId);
      openSheet(openBtn.getAttribute("data-sheet-open"));
      return;
    }

    const closeBtn = e.target.closest("[data-sheet-close]");
    if (closeBtn) {
      closeSheet(closeBtn.getAttribute("data-sheet-close"));
      return;
    }

    const jumpTrade = e.target.closest("[data-jump-trade]");
    if (jumpTrade) {
      const sym = jumpTrade.getAttribute("data-jump-trade");
      state.selectedSymbol = sym;
      const sel = document.getElementById("mobTradeSymbol");
      if (sel) sel.value = sym;
      updateTradeTicketPrices();
      switchTab("tab-trade");
      return;
    }

    const catBtn = e.target.closest(".mob-cat-btn");
    if (catBtn) {
      state.selectedCat = catBtn.getAttribute("data-cat") || "ALL";
      document.querySelectorAll(".mob-cat-btn").forEach((b) => b.classList.toggle("emerald", b === catBtn));
      renderMarketsLists();
      return;
    }

    const lotChip = e.target.closest(".mob-lot-chip");
    if (lotChip) {
      const inp = document.getElementById("mobTradeLots");
      if (inp) inp.value = lotChip.getAttribute("data-lot");
      return;
    }

    const quickLogin = e.target.closest(".mob-quick-login-btn");
    if (quickLogin) {
      const email = quickLogin.getAttribute("data-email");
      const password = quickLogin.getAttribute("data-pass");
      closeSheet("sheetQuickAccounts");
      await performLogin(email, password);
      return;
    }

    const closeOrderBtn = e.target.closest("[data-close-order]");
    if (closeOrderBtn) {
      const oid = closeOrderBtn.getAttribute("data-close-order");
      try {
        await SDK.apiFetch(`/api/v1/orders/${oid}/close`, { method: "POST", body: JSON.stringify({}) });
        showToast("Position closed and settled to cash.", false);
        await syncSessionState();
      } catch (err) {
        showToast(err.message || "Failed to close position.", true);
      }
      return;
    }

    const subPlanBtn = e.target.closest("[data-sub-plan]");
    if (subPlanBtn) {
      if (!state.user) {
        openSheet("sheetQuickAccounts");
        return;
      }
      const planId = subPlanBtn.getAttribute("data-sub-plan");
      const minAmt = Number(subPlanBtn.getAttribute("data-sub-min") || 500);
      try {
        await SDK.apiFetch("/api/v1/investments/subscribe", {
          method: "POST",
          body: JSON.stringify({ plan_id: planId, amount_usd: minAmt }),
        });
        showToast(`Allocated ${fmtUsd(minAmt)} to Managed Yield Vault!`, false);
        await syncSessionState();
      } catch (err) {
        showToast(err.message || "Allocation failed.", true);
      }
      return;
    }

    // Admin 1-Tap Deposit Approval/Rejection
    const admDepBtn = e.target.closest("[data-adm-dep]");
    if (admDepBtn) {
      const depId = admDepBtn.getAttribute("data-adm-dep");
      const act = admDepBtn.getAttribute("data-act");
      try {
        await SDK.apiFetch(`/api/v1/admin/deposits/${depId}/process`, {
          method: "POST",
          body: JSON.stringify({ action: act, admin_note: "Processed via Mobile Owner App" }),
        });
        showToast(`Deposit ${act}D.`, false);
        await syncSessionState();
      } catch (err) {
        showToast(err.message || "Failed to process deposit.", true);
      }
      return;
    }

    // Admin 1-Tap Withdrawal Approval/Rejection
    const admPayBtn = e.target.closest("[data-adm-pay]");
    if (admPayBtn) {
      const payId = admPayBtn.getAttribute("data-adm-pay");
      const act = admPayBtn.getAttribute("data-act");
      try {
        await SDK.apiFetch(`/api/v1/admin/payouts/${payId}/process`, {
          method: "POST",
          body: JSON.stringify({ action: act, tx_hash_or_ref: "MOBILE-TREASURY-SETTLED", admin_note: "Processed via Mobile Owner App" }),
        });
        showToast(`Withdrawal ${act}D.`, false);
        await syncSessionState();
      } catch (err) {
        showToast(err.message || "Failed to process withdrawal.", true);
      }
      return;
    }

    // Admin 1-Tap KYC Verification
    const admKycBtn = e.target.closest("[data-adm-kyc]");
    if (admKycBtn) {
      const uid = admKycBtn.getAttribute("data-adm-kyc");
      try {
        await SDK.apiFetch(`/api/v1/admin/onboarding/${uid}/review`, {
          method: "POST",
          body: JSON.stringify({ action: "APPROVE", reviewer_note: "Verified via Mobile Owner App" }),
        });
        showToast("User ID Verified & Live Trading Enabled!", false);
        await syncSessionState();
      } catch (err) {
        showToast(err.message || "Failed to verify user ID.", true);
      }
      return;
    }
  });

  async function performLogin(email, password, totpCode) {
    try {
      const res = await SDK.apiFetch("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password, totp_code: totpCode || undefined }),
      });
      if (res && res.mfa_required) {
        const wrap = document.getElementById("mobLoginTotpWrap");
        if (wrap) wrap.style.display = "block";
        switchTab("tab-account");
        showToast("Enter your 6-digit 2FA Authenticator code.", false);
        return;
      }
      if (res && res.access_token) {
        SDK.setSession(res.access_token, res.user, res.csrf_token);
        showToast(`Welcome back, ${res.user.full_name}!`, false);
        await syncSessionState();
        switchTab(res.user.is_admin ? "tab-account" : "tab-home");
      }
    } catch (err) {
      showToast(err.message || "Sign in failed.", true);
    }
  }

  async function placeMobileOrder(side) {
    if (!state.user) {
      openSheet("sheetQuickAccounts");
      return;
    }
    const symbol = document.getElementById("mobTradeSymbol")?.value || state.selectedSymbol;
    const lots = Number(document.getElementById("mobTradeLots")?.value || 0.1);
    const slRaw = document.getElementById("mobTradeSL")?.value;
    const tpRaw = document.getElementById("mobTradeTP")?.value;
    const payload = {
      symbol,
      side,
      lots,
      order_type: "MARKET",
      stop_loss: slRaw ? Number(slRaw) : null,
      take_profit: tpRaw ? Number(tpRaw) : null,
    };
    try {
      await SDK.apiFetch("/api/v1/orders/place", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      showToast(`${side} ${lots} Lots ${symbol} Executed!`, false);
      await syncSessionState();
    } catch (err) {
      showToast(err.message || "Order execution failed.", true);
    }
  }

  function wireForms() {
    document.getElementById("mobMarketSearch")?.addEventListener("input", renderMarketsLists);
    document.getElementById("mobTradeSymbol")?.addEventListener("change", updateTradeTicketPrices);
    document.getElementById("mobBtnBuy")?.addEventListener("click", () => placeMobileOrder("BUY"));
    document.getElementById("mobBtnSell")?.addEventListener("click", () => placeMobileOrder("SELL"));
    document.getElementById("mobRefreshAdminBtn")?.addEventListener("click", loadAdminOverview);

    document.getElementById("mobLogoutBtn")?.addEventListener("click", async () => {
      await SDK.logout(false);
      state.user = null;
      state.overview = null;
      renderAuthState();
      showToast("Signed out safely.", false);
    });

    document.getElementById("mobLoginForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = document.getElementById("mobLoginEmail").value.trim();
      const pass = document.getElementById("mobLoginPassword").value;
      const totp = document.getElementById("mobLoginTotp")?.value.trim();
      await performLogin(email, pass, totp);
    });

    document.getElementById("mobRegisterForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const entity_type = document.getElementById("mobRegEntity").value;
      const full_name = document.getElementById("mobRegName").value.trim();
      const email = document.getElementById("mobRegEmail").value.trim();
      const password = document.getElementById("mobRegPassword").value;
      try {
        const res = await SDK.apiFetch("/api/v1/auth/register", {
          method: "POST",
          body: JSON.stringify({
            full_name,
            email,
            password,
            entity_type,
            country: "United States",
            phone: "+1000000000",
            account_tier: "Standard Prime",
          }),
        });
        if (res && res.access_token) {
          SDK.setSession(res.access_token, res.user, res.csrf_token);
          closeSheet("sheetRegister");
          showToast(`Account created (${res.user.account_number})!`, false);
          await syncSessionState();
          switchTab("tab-home");
        }
      } catch (err) {
        showToast(err.message || "Registration failed.", true);
      }
    });

    document.getElementById("mobDepositForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.user) {
        closeSheet("sheetDeposit");
        openSheet("sheetQuickAccounts");
        return;
      }
      const asset = document.getElementById("mobDepAsset").value;
      const amount_usd = Number(document.getElementById("mobDepAmount").value || 1000);
      const tx_proof_note = document.getElementById("mobDepRef").value.trim();
      try {
        await SDK.apiFetch("/api/v1/wallet/deposit-request", {
          method: "POST",
          body: JSON.stringify({
            rail: asset === "USD" ? "FEDWIRE / SWIFT" : `${asset} Network`,
            asset,
            amount_usd,
            tx_proof_note,
          }),
        });
        closeSheet("sheetDeposit");
        showToast(`Deposit of ${fmtUsd(amount_usd)} submitted!`, false);
        await syncSessionState();
      } catch (err) {
        showToast(err.message || "Deposit request failed.", true);
      }
    });

    document.getElementById("mobWithdrawForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.user) {
        closeSheet("sheetWithdraw");
        openSheet("sheetQuickAccounts");
        return;
      }
      const asset = document.getElementById("mobWdrAsset").value;
      const amount_usd = Number(document.getElementById("mobWdrAmount").value || 500);
      const destination_address = document.getElementById("mobWdrDest").value.trim();
      try {
        await SDK.apiFetch("/api/v1/payouts/request", {
          method: "POST",
          body: JSON.stringify({
            asset,
            amount_usd,
            network_or_rail: asset === "USD" ? "FEDWIRE / SWIFT" : `${asset} Mainnet`,
            destination_address,
            source_wallet: "CASH_AND_EARNINGS",
          }),
        });
        closeSheet("sheetWithdraw");
        showToast(`Withdrawal of ${fmtUsd(amount_usd)} queued!`, false);
        await syncSessionState();
      } catch (err) {
        showToast(err.message || "Withdrawal failed.", true);
      }
    });

    document.getElementById("mobKycForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.user) {
        closeSheet("sheetKycVerify");
        openSheet("sheetQuickAccounts");
        return;
      }
      const tax_residency_country = document.getElementById("mobKycCountry").value.trim();
      const tax_id_number = document.getElementById("mobKycTaxId").value.trim();
      const source_of_funds = document.getElementById("mobKycSource").value;
      const signature_text = document.getElementById("mobKycSign").value.trim();
      try {
        await SDK.apiFetch("/api/v1/onboarding/save-step", {
          method: "POST",
          body: JSON.stringify({
            step: 2,
            entity_type: state.user.entity_type || "INDIVIDUAL",
            legal_name: state.user.full_name,
            tax_residency_country,
            tax_id_number,
            occupation_or_industry: "Private Client",
            source_of_funds,
            annual_income_bracket: "$100k-$250k",
            net_worth_bracket: "$250k-$1M",
            pep_declared: false,
            us_person_declared: true,
          }),
        });
        await SDK.apiFetch("/api/v1/onboarding/submit", {
          method: "POST",
          body: JSON.stringify({
            signature_text,
            risk_disclosure_accepted: true,
            terms_accepted: true,
          }),
        });
        closeSheet("sheetKycVerify");
        showToast("ID Verification Dossier Submitted!", false);
        await syncSessionState();
      } catch (err) {
        showToast(err.message || "Verification submission failed.", true);
      }
    });

    document.getElementById("mobAdminBalForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const userId = document.getElementById("mobAdmUserSelect").value;
      const act = document.getElementById("mobAdmActionType").value;
      const targetField = document.getElementById("mobAdmTargetField").value;
      const rawAmt = Number(document.getElementById("mobAdmAmount").value || 0);
      const reason = document.getElementById("mobAdmNote").value.trim();
      const wallet = targetField === "earnings_balance" ? "EARNINGS" : "CASH";
      const amount_usd = act === "DEBIT" ? -Math.abs(rawAmt) : Math.abs(rawAmt);
      try {
        await SDK.apiFetch(`/api/v1/admin/users/${userId}/adjust-balance`, {
          method: "POST",
          body: JSON.stringify({ wallet, amount_usd, reason }),
        });
        closeSheet("sheetAdminBalance");
        showToast(`Adjusted balance by ${fmtUsd(amount_usd)}!`, false);
        await syncSessionState();
      } catch (err) {
        showToast(err.message || "Balance adjustment failed.", true);
      }
    });
  }

  // Register Service Worker & PWA Install Handler
  function initPwa() {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      const btn = document.getElementById("mobNativePromptBtn");
      if (btn) {
        btn.style.display = "inline-flex";
        btn.onclick = async () => {
          state.deferredInstallPrompt.prompt();
          await state.deferredInstallPrompt.userChoice;
          state.deferredInstallPrompt = null;
          btn.style.display = "none";
          closeSheet("sheetInstallApp");
        };
      }
    });
  }

  document.addEventListener("DOMContentLoaded", async () => {
    wireForms();
    initPwa();
    await loadMarkets();
    await syncSessionState();
    setInterval(loadMarkets, 2500);
  });
})();
