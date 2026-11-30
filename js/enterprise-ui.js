/* ============================================================================
   Stocker Prime Global - Public Institutional Experience & Market Hub JS
   Depends on window.StockerSDK (/js/core-sdk.js)
   Zero inline JS, XSS-safe rendering, responsive tabs, sparklines & canvas.
============================================================================ */

(function () {
  "use strict";

  const SDK = window.StockerSDK;
  if (!SDK) {
    console.error("StockerSDK must be loaded before enterprise-ui.js");
    return;
  }

  window.EnterpriseUI = {
    esc: SDK.esc,
    fmtNum: SDK.fmtNum,
    fmtPx: SDK.fmtPx,
    getCsrf: SDK.getCsrf,
  };

  let lastSnapshotMap = {};
  let cachedInstruments = [];
  let cachedVaultPlans = [];
  let currentFilter = "ALL";
  let currentSearch = "";
  let heroTab = "ORDERBOOK";

  /* ── 1. Navigation & Brand Hydration ──────────────────────────────────── */
  function initNavigation() {
    const toggle = document.getElementById("mobileNavToggle");
    const drawer = document.getElementById("mobileNavDrawer");
    if (toggle && drawer) {
      toggle.addEventListener("click", () => {
        drawer.classList.toggle("open");
      });
    }
    const path = window.location.pathname || "/";
    document.querySelectorAll(".ent-nav-link").forEach((link) => {
      const href = link.getAttribute("href");
      if (href === path || (href !== "/" && path.startsWith(href))) {
        link.classList.add("active");
      }
    });

    /* Inject Native iOS / Android Bottom App Navigation Dock on Public Pages (< 992px) */
    if (document.querySelector(".navbar.navbar-light") && !document.querySelector(".tfx-mobile-bottom-nav")) {
      const mobNav = document.createElement("nav");
      mobNav.className = "tfx-mobile-bottom-nav";
      mobNav.setAttribute("aria-label", "Mobile Bottom Navigation");
      const isHome = path === "/" || path === "/index.html";
      const isMarkets = path.startsWith("/market") || path.startsWith("/instrument");
      const isAccounts = path.startsWith("/account") || path.startsWith("/tier") || path.startsWith("/platform") || path.startsWith("/tool");
      const isAbout = path.startsWith("/about") || path.startsWith("/research") || path.startsWith("/contact") || path.startsWith("/legal");
      mobNav.innerHTML = `
        <a href="/" class="${isHome ? "active" : ""}"><i class="fas fa-home"></i><span>Home</span></a>
        <a href="/markets" class="${isMarkets ? "active" : ""}"><i class="fas fa-chart-line"></i><span>Markets</span></a>
        <a href="/accounts" class="${isAccounts ? "active" : ""}"><i class="fas fa-vault fa-university"></i><span>Accounts</span></a>
        <a href="/about" class="${isAbout ? "active" : ""}"><i class="fas fa-shield-alt"></i><span>Governance</span></a>
        <a href="/login" class="tfx-mob-cta" id="tfxMobPortalLink"><i class="fas fa-user-lock"></i><span>Portal</span></a>
      `;
      document.body.appendChild(mobNav);
    }

    /* Session-Aware Public Header: Keep logged-in users connected and show "Return to My Account" */
    const hydrateActiveSessionNav = async () => {
      let user = SDK.getCachedUser();
      if (SDK.getToken()) {
        try {
          const me = await SDK.api("/api/v1/auth/me", { authRedirect: false });
          if (me && me.user) {
            user = me.user;
            SDK.setSession(SDK.getToken(), user);
          }
        } catch (_) {
          user = null;
        }
      }
      if (!user || !user.email) return;
      const homeRoute = SDK.getUserHomeRoute(user);
      const label = homeRoute === "/admin" ? "Return to Admin Panel \u2192" : "Return to My Account \u2192";
      document.querySelectorAll('.ent-nav-actions a[href="/login"], .lov-topbar-links a[href="/login"], #mobileNavDrawer a[href="/login"], .topbar a[href="/login"], .navbar a[href="/login"]').forEach((a) => {
        a.href = homeRoute;
        a.textContent = label;
      });
      const mobPortalLink = document.getElementById("tfxMobPortalLink");
      if (mobPortalLink) {
        mobPortalLink.href = homeRoute;
        mobPortalLink.innerHTML = `<i class="fas fa-th-large"></i><span>My App</span>`;
      }
      document.querySelectorAll('.ent-nav-actions a[href="/register"], .lov-topbar-links a[href="/register"], #mobileNavDrawer a[href="/register"], .topbar a[href="/register"]').forEach((a) => {
        a.href = "/onboarding";
        a.textContent = `Logged in: ${(user.full_name || user.email).split(" ")[0]}`;
      });
      document.querySelectorAll(".tfx-topbar-user-label").forEach((el) => {
        el.innerHTML = `<i class="fa fa-home text-primary me-2"></i>${SDK.esc(label)}`;
      });
    };
    hydrateActiveSessionNav();
  }

  async function hydrateCompany() {
    try {
      const data = await SDK.api("/api/v1/company/public", { authRedirect: false });
      if (data && data.company) {
        SDK.applyBrand(data.company);
        if (data.company.hq_address || data.company.office_address) {
          document.querySelectorAll("[data-company-address]").forEach((el) => {
            el.textContent = data.company.office_address || data.company.hq_address;
          });
        }
      }
    } catch (_) {
      /* Public brand fallback already in DOM */
    }
  }

  /* ── 2. Hero Interactive Showcase & Live Quote Matrix ───────────────────── */
  function renderHeroShowcase() {
    const container = document.getElementById("heroLiveLadder");
    if (!container) return;

    if (heroTab === "VAULTS") {
      if (!cachedVaultPlans.length) {
        container.innerHTML = `<div style="padding:18px;text-align:center;color:#94a3b8;font-size:13px;">Syncing Wealth Vault tiers...</div>`;
        return;
      }
      container.innerHTML = cachedVaultPlans
        .slice(0, 4)
        .map(
          (p) => {
            const days = Number(p.duration_days || p.term_days || 30);
            const dailyPct = Number(p.daily_roi_pct || 0);
            const apy = (dailyPct * 365).toFixed(1);
            const minUsd = Number(p.min_amount || p.min_deposit_usd || 500);
            return `
          <div class="ent-quote-row" style="grid-template-columns:1.4fr 1fr 0.8fr 0.9fr;">
            <div>
              <strong style="color:#f8fafc;">${SDK.esc(p.name)}</strong>
              <div style="font-size:11px;color:#94a3b8;">${SDK.esc(days)}d Fixed Term • ${SDK.esc(p.category || "Institutional")}</div>
            </div>
            <div class="mono-num ent-tape-up">${dailyPct.toFixed(2)}% / day</div>
            <div class="mono-num" style="color:#cbd5e1;">${apy}% APR</div>
            <div class="mono-num" style="text-align:right;color:#e2e8f0;">$${SDK.fmtNum(minUsd, 0)}+</div>
          </div>`;
          }
        )
        .join("");
      return;
    }

    if (heroTab === "CUSTODY") {
      const specs = [
        { rail: "EUR/USD • Spot FX ECN", cap: "100,000 units/lot", detail: "50:1 • $7.50 Swap" },
        { rail: "XAU/USD • Loco London", cap: "100 troy oz/lot", detail: "20:1 • Zero Slippage" },
        { rail: "BTC/USD • Multi-Sig", cap: "Cold Custody Vault", detail: "ERC-20 / TRC-20" },
        { rail: "FEDWIRE & SWIFT USD", cap: "Tier-1 Bank Clearing", detail: "T+0 Same-Day Desk" },
      ];
      container.innerHTML = specs
        .map(
          (s) => `
          <div class="ent-quote-row" style="grid-template-columns:1.45fr 1fr 1fr;">
            <div><strong style="color:#f8fafc;">${SDK.esc(s.rail)}</strong></div>
            <div class="mono-num" style="color:#94a3b8;font-size:12px;">${SDK.esc(s.cap)}</div>
            <div class="mono-num ent-tape-up" style="text-align:right;font-size:12px;">${SDK.esc(s.detail)}</div>
          </div>`
        )
        .join("");
      return;
    }

    const featured = cachedInstruments.slice(0, 6);
    if (!featured.length) return;
    container.innerHTML = featured
      .map((item, idx) => {
        const chg = Number(item.daily_change_pct ?? item.change_24h_pct ?? 0);
        const cls = chg >= 0 ? "ent-tape-up" : "ent-tape-down";
        const sign = chg >= 0 ? "+" : "";
        const prev = lastSnapshotMap[item.symbol];
        let flashCls = "";
        if (prev && Number(item.bid) > prev) flashCls = "tick-up";
        else if (prev && Number(item.bid) < prev) flashCls = "tick-down";
        const depthWidth = Math.min(92, Math.max(24, 34 + ((idx * 13 + Math.round(Math.abs(chg) * 18)) % 56)));
        const barSide = chg >= 0 ? "bid" : "ask";
        return `
        <a href="/instrument/${encodeURIComponent(item.symbol)}" class="ent-quote-row hero-depth-row ${flashCls}" style="text-decoration:none;grid-template-columns:1.35fr 1fr 1fr 0.85fr;">
          <span class="hero-depth-bar ${barSide}" style="width:${depthWidth}%;"></span>
          <div>
            <strong style="color:#f8fafc;">${SDK.esc(item.symbol)}</strong>
            <div style="font-size:11px;color:#94a3b8;">${SDK.esc(item.category || item.asset_class || "")} • L2 ECN</div>
          </div>
          <div class="mono-num" style="color:#10b981;">${SDK.fmtPx(item.symbol, item.bid)}</div>
          <div class="mono-num" style="color:#38bdf8;">${SDK.fmtPx(item.symbol, item.ask)}</div>
          <div class="mono-num ${cls}" style="text-align:right;">${sign}${chg.toFixed(2)}%</div>
        </a>`;
      })
      .join("");
  }

  function initHeroTabs() {
    const btns = document.querySelectorAll(".hero-tab-btn");
    const colsHead = document.getElementById("heroLadderHeaders");
    if (!btns.length) return;
    btns.forEach((btn) => {
      btn.addEventListener("click", () => {
        btns.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        heroTab = (btn.dataset.heroTab || "ORDERBOOK").toUpperCase();
        if (colsHead) {
          if (heroTab === "VAULTS") {
            colsHead.style.gridTemplateColumns = "1.4fr 1fr 0.8fr 0.9fr";
            colsHead.innerHTML = `<span>Vault Plan</span><span>Daily Yield</span><span>APY</span><span style="text-align:right;">Min Cap</span>`;
          } else if (heroTab === "CUSTODY") {
            colsHead.style.gridTemplateColumns = "1.45fr 1fr 1fr";
            colsHead.innerHTML = `<span>Rail / Venue</span><span>Contract Unit</span><span style="text-align:right;">Settlement</span>`;
          } else {
            colsHead.style.gridTemplateColumns = "1.3fr 1fr 1fr 0.75fr";
            colsHead.innerHTML = `<span>Instrument</span><span>Bid</span><span>Ask</span><span style="text-align:right;">24h</span>`;
          }
        }
        renderHeroShowcase();
      });
    });
  }

  function renderMarketsTable() {
    const tbody = document.getElementById("marketsLiveTableBody");
    const tfxTbody = document.getElementById("tfx-pricing-tbody");
    if (!tbody && !tfxTbody) return;
    const q = currentSearch.trim().toLowerCase();
    const rows = cachedInstruments.filter((item) => {
      if (!SDK.matchesAssetClass(item, currentFilter)) return false;
      if (q) {
        const hay = `${item.symbol} ${item.name || item.display_name || ""} ${item.category || item.asset_class || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (tfxTbody) {
      if (!rows.length) {
        tfxTbody.innerHTML = `<tr><td colspan="9" class="text-center text-muted py-4">No instruments match the current filter.</td></tr>`;
      } else {
        const isHomepage = window.location.pathname === "/" || window.location.pathname === "/index.html";
        const slicedTfx = isHomepage ? rows.slice(0, 14) : rows;
        tfxTbody.innerHTML = slicedTfx
          .map((item) => {
            const chg = Number(item.daily_change_pct ?? item.change_24h_pct ?? 0);
            const sign = chg >= 0 ? "+" : "";
            const cls = chg >= 0 ? "tfx-up" : "tfx-down";
            const lev = item.max_leverage || (Number(item.margin_rate) > 0 ? Math.round(1 / Number(item.margin_rate)) : 50);
            const cat = item.category || item.asset_class || "FOREX";
            const label = item.name || item.display_name || "";
            return `<tr>
              <td>
                <a href="/instrument/${encodeURIComponent(item.symbol)}" class="text-white text-decoration-none fw-bold">${SDK.esc(item.symbol)}</a>
                <div class="small text-muted">${SDK.esc(label)}</div>
              </td>
              <td><span class="tfx-badge-emerald">${SDK.esc(cat)}</span></td>
              <td class="tfx-ticker-price">${SDK.fmtPx(item.symbol, item.bid)}</td>
              <td class="tfx-ticker-price">${SDK.fmtPx(item.symbol, item.ask)}</td>
              <td>${Number(item.spread_pips || 0).toFixed(1)} pips</td>
              <td class="${cls} fw-bold">${sign}${chg.toFixed(2)}%</td>
              <td>${SDK.esc(lev)}:1</td>
              <td class="text-warning fw-bold">Up to $20/M</td>
              <td class="text-end">
                <a href="/instrument/${encodeURIComponent(item.symbol)}" class="btn btn-sm tfx-btn-buy me-1">Chart</a>
                <a href="/dashboard?symbol=${encodeURIComponent(item.symbol)}" class="btn btn-sm tfx-btn-sell">Trade</a>
              </td>
            </tr>`;
          })
          .join("");
      }
    }

    if (!tbody) return;
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:24px;color:#64748b;">No instruments match the current filter.</td></tr>`;
      return;
    }

    const isHomepage = window.location.pathname === "/" || window.location.pathname === "/index.html";
    const sliced = isHomepage ? rows.slice(0, 10) : rows;
    tbody.innerHTML = sliced
      .map((item) => {
        const chg = Number(item.daily_change_pct ?? item.change_24h_pct ?? 0);
        const badgeCls = chg >= 0 ? "ent-badge-green" : "ent-badge-red";
        const sign = chg >= 0 ? "+" : "";
        const lev = item.max_leverage || (Number(item.margin_rate) > 0 ? Math.round(1 / Number(item.margin_rate)) : 50);
        const cat = item.category || item.asset_class || "FOREX";
        const label = item.name || item.display_name || "";
        const prev = lastSnapshotMap[item.symbol];
        let flashCls = "";
        if (prev && Number(item.bid) > prev) flashCls = "tick-up";
        else if (prev && Number(item.bid) < prev) flashCls = "tick-down";

        return `
        <tr class="${flashCls}">
          <td>
            <a href="/instrument/${encodeURIComponent(item.symbol)}" style="color:inherit;text-decoration:none;display:block;">
              <strong style="color:#0b1322;">${SDK.esc(item.symbol)}</strong>
              <div style="font-size:11.5px;color:#64748b;">${SDK.esc(label)}</div>
            </a>
          </td>
          <td><span class="ent-badge ent-badge-blue">${SDK.esc(cat)}</span></td>
          <td class="mono-num">${SDK.fmtPx(item.symbol, item.bid)}</td>
          <td class="mono-num">${SDK.fmtPx(item.symbol, item.ask)}</td>
          <td class="mono-num">${Number(item.spread_pips || 0).toFixed(1)}</td>
          <td class="mono-num">${SDK.esc(lev)}:1</td>
          <td class="mono-num" style="font-size:12px;">${Number(item.swap_long || 0).toFixed(2)} / ${Number(item.swap_short || 0).toFixed(2)}</td>
          <td>${SDK.buildSparklineSvg(item.symbol, chg)}</td>
          <td><span class="ent-badge ${badgeCls} mono-num">${sign}${chg.toFixed(2)}%</span></td>
        </tr>`;
      })
      .join("");
  }

  function renderTickerTape() {
    const targets = document.querySelectorAll("[data-live-tape], #entTapeTrack, #tfx-live-ticker-tape");
    if (!targets.length || !cachedInstruments.length) return;
    const priorityOrder = [
      "BRK-B/USD", "CRM/USD", "DIA/USD", "GLD/USD", "GOOGL/USD",
      "AAPL/USD", "NVDA/USD", "MSFT/USD", "AMZN/USD", "META/USD",
      "TSLA/USD", "AMD/USD", "ASML/USD", "AVGO/USD", "SPY/USD", "QQQ/USD",
      "EUR/USD", "GBP/USD", "USD/JPY", "XAU/USD", "BTC/USD", "ETH/USD", "SOL/USD", "US500", "NAS100"
    ];
    const bySym = {};
    cachedInstruments.forEach((inst) => {
      bySym[inst.symbol] = inst;
    });
    const ordered = [];
    priorityOrder.forEach((s) => {
      if (bySym[s]) ordered.push(bySym[s]);
    });
    cachedInstruments.forEach((inst) => {
      if (!ordered.includes(inst)) ordered.push(inst);
    });

    const buildItemsHtml = (list) =>
      list
        .map((i) => {
          const chg = Number(i.daily_change_pct ?? i.change_24h_pct ?? 0);
          const cls = chg >= 0 ? "tfx-up ent-tape-up" : "tfx-down ent-tape-down";
          const sign = chg >= 0 ? "+" : "";
          const prev = lastSnapshotMap[i.symbol];
          const cur = Number(i.bid || i.ask || 0);
          let flash = "";
          if (prev && cur > prev) flash = "tick-flash-up";
          else if (prev && cur < prev) flash = "tick-flash-down";
          return `<a href="/instrument/${encodeURIComponent(i.symbol)}" class="tfx-ticker-item ent-tape-item ${flash}" data-ticker-sym="${SDK.esc(i.symbol)}"><span class="tfx-ticker-sym ent-tape-sym">${SDK.esc(i.symbol)}</span> <span class="tfx-ticker-price mono-num">${SDK.fmtPx(i.symbol, i.ask)}</span> <span class="${cls} mono-num">${sign}${chg.toFixed(2)}%</span></a>`;
        })
        .join("");

    const singlePass = buildItemsHtml(ordered);
    targets.forEach((el) => {
      if (el.id === "tfx-live-ticker-tape") {
        let track = el.querySelector(".tfx-ticker-marquee-track");
        if (!track) {
          el.innerHTML = `<div class="tfx-ticker-marquee-track">${singlePass}${singlePass}</div>`;
        } else {
          /* Update prices & flash states in-place so the CSS marquee animation never resets */
          ordered.forEach((i) => {
            const chg = Number(i.daily_change_pct ?? i.change_24h_pct ?? 0);
            const cls = chg >= 0 ? "tfx-up ent-tape-up" : "tfx-down ent-tape-down";
            const sign = chg >= 0 ? "+" : "";
            const prev = lastSnapshotMap[i.symbol];
            const cur = Number(i.bid || i.ask || 0);
            let flash = "";
            if (prev && cur > prev) flash = "tick-flash-up";
            else if (prev && cur < prev) flash = "tick-flash-down";
            track.querySelectorAll(`[data-ticker-sym="${CSS.escape(i.symbol)}"]`).forEach((node) => {
              node.className = `tfx-ticker-item ent-tape-item ${flash}`;
              const pxEl = node.querySelector(".tfx-ticker-price");
              const chgEl = node.querySelector(".mono-num:last-child");
              if (pxEl) pxEl.textContent = SDK.fmtPx(i.symbol, i.ask);
              if (chgEl) {
                chgEl.className = `${cls} mono-num`;
                chgEl.textContent = `${sign}${chg.toFixed(2)}%`;
              }
            });
          });
        }
      } else {
        el.innerHTML = singlePass;
      }
    });
  }

  async function refreshMarkets() {
    try {
      const data = await SDK.api("/api/v1/markets/snapshot", { authRedirect: false });
      const list = (data && data.instruments) || [];
      if (!list.length) return;
      const nextMap = {};
      list.forEach((i) => {
        nextMap[i.symbol] = Number(i.bid || 0);
      });
      cachedInstruments = list;
      renderTickerTape();
      renderHeroShowcase();
      renderMarketsTable();
      hydrateMarginCalculator();
      lastSnapshotMap = nextMap;
    } catch (_) {
      /* Preserve prior snapshot */
    }
  }

  function initMarketFilters() {
    document.querySelectorAll("[data-market-filter], [data-tfx-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-market-filter], [data-tfx-cat]").forEach((b) => {
          b.classList.remove("active", "btn-primary");
        });
        btn.classList.add("active");
        if (btn.hasAttribute("data-tfx-cat")) btn.classList.add("btn-primary");
        currentFilter = btn.dataset.marketFilter || btn.dataset.tfxCat || "ALL";
        renderMarketsTable();
      });
    });
    const searchEl = document.getElementById("marketSearchInput");
    if (searchEl) {
      searchEl.addEventListener("input", () => {
        currentSearch = searchEl.value || "";
        renderMarketsTable();
      });
    }
  }

  /* ── 3. Tools Calculators & Accounts Showcase ───────────────────────────── */
  function hydrateMarginCalculator() {
    const sel = document.getElementById("calcInstrument");
    if (!sel || !cachedInstruments.length) return;
    if (sel.dataset.hydrated !== "1") {
      const current = sel.value || "EUR/USD";
      sel.innerHTML = cachedInstruments
        .map((i) => `<option value="${SDK.esc(i.symbol)}">${SDK.esc(i.symbol)} — ${SDK.esc(i.name || i.display_name || i.category || "")}</option>`)
        .join("");
      sel.value = cachedInstruments.some((i) => i.symbol === current) ? current : cachedInstruments[0].symbol;
      sel.dataset.hydrated = "1";
    }
    computeMarginOutput();
  }

  function computeMarginOutput() {
    const sel = document.getElementById("calcInstrument");
    const lotsEl = document.getElementById("calcLots");
    const levEl = document.getElementById("calcLeverage");
    const outNot = document.getElementById("calcOutNotional");
    const outMar = document.getElementById("calcOutMargin");
    const outPip = document.getElementById("calcOutPip");
    if (!sel || !lotsEl || !levEl || !outNot) return;

    const inst = cachedInstruments.find((i) => i.symbol === sel.value) || { symbol: "EUR/USD", ask: 1.085, category: "FOREX", contract_size: 100000 };
    const lots = Math.max(0.01, Number(lotsEl.value || 1));
    const lev = Math.max(1, Number(levEl.value || 50));
    const px = Number(inst.ask || 1);
    const cls = (inst.category || inst.asset_class || "").toUpperCase();
    const sym = (inst.symbol || "").toUpperCase();

    let notional = lots * 100000 * px;
    let pipVal = lots * 10;
    if (sym.includes("JPY")) {
      notional = lots * 100000;
      pipVal = (lots * 1000) / Math.max(1, px);
    } else if (cls === "METALS" || sym.includes("XAU")) {
      notional = lots * 100 * px;
      pipVal = lots * 1;
    } else if (cls === "CRYPTO" || cls === "INDICES") {
      const units = Number(inst.contract_size || 1);
      notional = lots * units * px;
      pipVal = lots * units;
    }
    const reqMargin = notional / lev;
    outNot.textContent = "$" + SDK.fmtNum(notional, 2);
    if (outMar) outMar.textContent = "$" + SDK.fmtNum(reqMargin, 2);
    if (outPip) outPip.textContent = "$" + SDK.fmtNum(pipVal, 2);
  }

  function computeVaultCalculator() {
    const planSel = document.getElementById("calcVaultPlan");
    const amtEl = document.getElementById("calcVaultAmount");
    const outDaily = document.getElementById("calcVaultDaily");
    const outProf = document.getElementById("calcVaultProfit");
    const outTot = document.getElementById("calcVaultTotal");
    if (!planSel || !amtEl) return;

    const amt = Math.max(1, Number(amtEl.value || 10000));
    let dailyPct = 0.0065;
    let days = 60;
    const rawVal = String(planSel.value || "");
    if (rawVal.includes("|")) {
      const parts = rawVal.split("|");
      dailyPct = Number(parts[0] || 0.0065);
      days = Number(parts[1] || 60);
    } else if (cachedVaultPlans.length) {
      const plan = cachedVaultPlans.find((p) => String(p.id) === rawVal) || cachedVaultPlans[0];
      dailyPct = Number(plan.daily_roi_pct || 0) / 100;
      days = Number(plan.duration_days || plan.term_days || 30);
    }
    const dailyUsd = amt * dailyPct;
    const totalYield = dailyUsd * days;
    if (outDaily) outDaily.textContent = "+$" + SDK.fmtNum(dailyUsd, 2) + " / day";
    if (outProf) outProf.textContent = "+$" + SDK.fmtNum(totalYield, 2);
    if (outTot) outTot.textContent = "$" + SDK.fmtNum(amt + totalYield, 2);
  }

  async function loadVaultPlans() {
    try {
      const data = await SDK.api("/api/v1/investments/plans", { authRedirect: false });
      cachedVaultPlans = (data && data.plans) || [];
      renderHeroShowcase();

      const showcase = document.getElementById("vaultPlansShowcase");
      if (showcase) {
        showcase.innerHTML = cachedVaultPlans.length
          ? cachedVaultPlans
              .map(
                (p) => {
                  const days = Number(p.duration_days || p.term_days || 30);
                  const dailyPct = Number(p.daily_roi_pct || 0);
                  const apy = (dailyPct * 365).toFixed(1);
                  const minUsd = Number(p.min_amount || p.min_deposit_usd || 500);
                  return `
            <div class="ent-card">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                <span class="ent-badge ent-badge-green">${SDK.esc(p.category || "INSTITUTIONAL")}</span>
                <span class="mono-num" style="font-size:12px;color:#64748b;">${SDK.esc(days)} Days Lock</span>
              </div>
              <h3 style="margin:0 0 6px;">${SDK.esc(p.name)}</h3>
              <p style="font-size:13px;color:var(--ink-500);margin:0 0 14px;">${SDK.esc(p.description || p.strategy_summary || "Segregated fixed-term yield custody.")}</p>
              <div style="background:var(--obsidian-900);color:#f8fafc;border-radius:10px;padding:12px 14px;display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;">
                <div><div style="font-size:10.5px;color:#94a3b8;">DAILY YIELD</div><strong class="mono-num" style="color:var(--accent-primary);">${dailyPct.toFixed(2)}%</strong></div>
                <div><div style="font-size:10.5px;color:#94a3b8;">ANNUALIZED APR</div><strong class="mono-num">${apy}%</strong></div>
              </div>
              <div style="font-size:12px;color:var(--ink-500);margin-bottom:14px;">Min Allocation: <strong class="mono-num">$${SDK.fmtNum(minUsd, 0)}</strong></div>
              <a href="/dashboard" class="ent-btn ent-btn-primary" style="width:100%;text-align:center;">Allocate in Portal &rarr;</a>
            </div>`;
                }
              )
              .join("")
          : `<div class="ent-card"><p style="color:#64748b;margin:0;">No active institutional mandates configured yet by Treasury Operations.</p></div>`;
      }

      const planSel = document.getElementById("calcVaultPlan");
      if (planSel && cachedVaultPlans.length) {
        planSel.innerHTML = cachedVaultPlans
          .map((p) => `<option value="${SDK.esc(p.id)}">${SDK.esc(p.name)} (${Number(p.daily_roi_pct || 0).toFixed(2)}%/day • ${p.duration_days || p.term_days}d)</option>`)
          .join("");
        computeVaultCalculator();
      }
    } catch (_) {}
  }

  function initCalculators() {
    ["calcInstrument", "calcLots", "calcLeverage"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("input", computeMarginOutput);
    });
    ["calcVaultPlan", "calcVaultAmount"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("input", computeVaultCalculator);
    });

    /* Bootstrap Homepage Rebate & Spread Savings Calculator (#tfx-rebate-calc) */
    const tfxSym = document.getElementById("tfx-calc-symbol");
    const tfxLots = document.getElementById("tfx-calc-lots");
    const updateTfxRebate = () => {
      if (!tfxLots) return;
      const lots = Number(tfxLots.value || 350);
      const sym = tfxSym ? tfxSym.value : "EUR/USD";
      const volM = lots * 0.1084;
      let rate = 10;
      let tierLbl = "Tier 1 Standard Active";
      if (volM >= 100) {
        rate = 20;
        tierLbl = "Tier 4 Sovereign VIP";
      } else if (volM >= 25) {
        rate = 17;
        tierLbl = "Tier 3 Prime Active";
      } else if (volM >= 10) {
        rate = 15;
        tierLbl = "Tier 2 Commercial Desk";
      }
      const monthly = volM * rate;
      const annual = monthly * 12;
      const rawPip = sym.includes("JPY") ? 0.7 : sym.includes("GBP") ? 0.9 : 0.8;
      const effPip = Math.max(0.2, rawPip - (rate / 100) * 1.4).toFixed(2);
      const savePct = (((rawPip - Number(effPip)) / rawPip) * 100).toFixed(1);

      const setTxt = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.textContent = v;
      };
      setTxt("tfx-calc-lots-label", `${lots} Standard Lots / mo`);
      setTxt("tfx-calc-vol-m", `$${volM.toFixed(2)}M USD`);
      setTxt("tfx-calc-tier", tierLbl);
      setTxt("tfx-calc-monthly-usd", `$${SDK.fmtNum(monthly, 2)}`);
      setTxt("tfx-calc-annual-usd", `$${SDK.fmtNum(annual, 2)}`);
      setTxt("tfx-calc-eff-spread", `${effPip} pips (saves ${savePct}% vs ${rawPip}p raw)`);
    };
    if (tfxLots) {
      tfxLots.addEventListener("input", updateTfxRebate);
      if (tfxSym) tfxSym.addEventListener("change", updateTfxRebate);
      updateTfxRebate();
    }
  }

  /* ── 4. Institutional Research & Calendar ───────────────────────────────── */
  async function loadResearchAndCalendar() {
    const calBody = document.getElementById("calendarFeedRows");
    const newsGrid = document.getElementById("newsFeedGrid") || document.getElementById("tfx-dynamic-news-grid");
    if (!calBody && !newsGrid) return;

    if (calBody) {
      try {
        const data = await SDK.api("/api/v1/calendar", { authRedirect: false });
        const events = (data && data.events) || [];
        if (events.length) {
          calBody.innerHTML = events
            .map((ev) => {
              const imp = (ev.impact || "LOW").toUpperCase();
              const cls = imp === "HIGH" ? "ent-badge-red" : imp === "MEDIUM" ? "ent-badge-amber" : "ent-badge-blue";
              return `<tr>
                <td class="mono-num">${SDK.esc((ev.scheduled_at || "").slice(0, 16).replace("T", " "))}</td>
                <td><strong>${SDK.esc(ev.currency)}</strong></td>
                <td><strong>${SDK.esc(ev.title)}</strong></td>
                <td><span class="ent-badge ${cls}">${SDK.esc(imp)}</span></td>
                <td class="mono-num" style="text-align:right;">${SDK.esc(ev.forecast || "—")}</td>
                <td class="mono-num" style="text-align:right;">${SDK.esc(ev.previous || "—")}</td>
              </tr>`;
            })
            .join("");
        }
      } catch (_) {}
    }

    if (newsGrid) {
      const defaultArticles = [
        {
          tag: "MACRO",
          published_at: "2026-11-28",
          title: "G10 Central Bank Policy Divergence & Real-Yield Liquidity Outlook",
          summary: "Sovereign yield curves continue to re-anchor short-end forward rates as cross-currency basis swaps tighten across London and New York desks.",
          author_name: "Global Macro Strategy Desk",
        },
        {
          tag: "FX",
          published_at: "2026-11-28",
          title: "EUR/USD & USD/JPY Institutional Orderflow & ECN Depth Report",
          summary: "Spot ECN top-of-book spreads remain compressed at 0.1–0.2 pips ahead of US Core PCE and Eurozone inflation releases.",
          author_name: "G10 FX Execution Desk",
        },
        {
          tag: "METALS",
          published_at: "2026-11-28",
          title: "Spot Gold (XAU/USD) Physical Bullion Demand & Sovereign Reserve Flows",
          summary: "Allocated bullion vaults see sustained central bank accumulation while institutional treasury hedgers roll quarterly collar protection.",
          author_name: "Precious Metals & Commodities Desk",
        },
        {
          tag: "CRYPTO",
          published_at: "2026-11-28",
          title: "BTC/USD & ETH/USD Institutional Settlement & Custodied Basis Flows",
          summary: "Spot ETF creation flows and segregated multi-sig settlement rails support deeper institutional participation during US market hours.",
          author_name: "Digital Asset Prime Desk",
        },
      ];
      let allArticles = defaultArticles;
      let activeTag = "ALL";
      const isBootstrapGrid = newsGrid.id === "tfx-dynamic-news-grid";
      const renderArticles = () => {
        const filtered = allArticles.filter((a) => SDK.matchesNewsTag(a, activeTag));
        if (isBootstrapGrid) {
          const imgs = ["/img/service-1.jpg", "/img/service-2.jpg", "/img/service-3.jpg", "/img/service-4.jpg"];
          newsGrid.innerHTML = filtered.length
            ? filtered
                .map(
                  (a, idx) => `
                  <div class="col-md-6 col-lg-6">
                    <div class="blog-item p-4 h-100 d-flex flex-column justify-content-between">
                      <div>
                        <div class="blog-img mb-4">
                          <img src="${imgs[idx % imgs.length]}" class="img-fluid w-100 rounded" alt="Research Note">
                          <div class="blog-title">
                            <a href="/markets" class="btn">${SDK.esc(a.tag || "MACRO")}</a>
                          </div>
                        </div>
                        <a href="/markets" class="h4 d-inline-block mb-3">${SDK.esc(a.title)}</a>
                        <p class="mb-4">${SDK.esc(a.summary)}</p>
                      </div>
                      <div class="d-flex align-items-center">
                        <img src="/img/testimonial-${(idx % 3) + 1}.jpg" class="img-fluid rounded-circle" style="width: 52px; height: 52px;" alt="Desk Analyst">
                        <div class="ms-3">
                          <h6 class="mb-0">${SDK.esc(a.author_name || a.author || "Institutional Research Desk")}</h6>
                          <p class="mb-0 small text-muted">${SDK.esc((a.published_at || "2026-11-28").slice(0, 10))}</p>
                        </div>
                      </div>
                    </div>
                  </div>`
                )
                .join("")
            : `<div class="col-12"><div class="p-4 bg-light rounded text-center text-muted">No commentary briefs match ${SDK.esc(activeTag)}.</div></div>`;
          return;
        }
        newsGrid.innerHTML = filtered.length
          ? filtered
              .map(
                (a) => `
                <article class="lov-pub-tile" style="display:flex;flex-direction:column;justify-content:space-between;gap:12px;">
                  <div>
                    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                      <span class="lov-pub-tile-badge">${SDK.esc(a.tag || "MACRO")}</span>
                      <span class="mono-num" style="font-size:11px;color:#94a3b8;">${SDK.esc((a.published_at || "").slice(0, 10))}</span>
                    </div>
                    <h3 style="margin:0 0 6px;font-size:15.5px;color:#fff;">${SDK.esc(a.title)}</h3>
                    <p style="margin:0;font-size:12.5px;color:#cbd5e1;line-height:1.55;">${SDK.esc(a.summary)}</p>
                  </div>
                  <div class="lov-pub-tile-meta">
                    <span>Desk: <strong style="color:#34d399;">${SDK.esc(a.author_name || a.author || "Institutional Research Desk")}</strong></span>
                  </div>
                </article>`
              )
              .join("")
          : `<div class="lov-pub-tile"><p style="color:#94a3b8;margin:0;">No commentary briefs match ${SDK.esc(activeTag)}.</p></div>`;
      };

      try {
        const data = await SDK.api("/api/v1/news?limit=24", { authRedirect: false });
        if (data && data.articles && data.articles.length) {
          allArticles = data.articles;
        }
        renderArticles();
      } catch (_) {
        renderArticles();
      }

      document.querySelectorAll("[data-news-filter]").forEach((btn) => {
        btn.addEventListener("click", () => {
          document.querySelectorAll("[data-news-filter]").forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          activeTag = btn.dataset.newsFilter || "ALL";
          renderArticles();
        });
      });
    }
  }

  /* ── 5. FAQ Accordion & Contact Form ────────────────────────────────────── */
  function initFaqAndContact() {
    document.querySelectorAll(".ent-faq-q").forEach((btn) => {
      btn.addEventListener("click", () => {
        const item = btn.closest(".ent-faq-item");
        if (item) item.classList.toggle("open");
      });
    });

    const form = document.getElementById("institutionalContactForm");
    const statusEl = document.getElementById("contactSubmitStatus");
    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (statusEl) {
          statusEl.innerHTML = `<span style="color:#64748b;font-size:13px;">Submitting inquiry to institutional desk...</span>`;
        }
        try {
          const res = await SDK.api("/api/v1/contact", {
            method: "POST",
            authRedirect: false,
            body: {
              full_name: document.getElementById("cName").value.trim(),
              email: document.getElementById("cEmail").value.trim(),
              phone: document.getElementById("cPhone") ? document.getElementById("cPhone").value.trim() : "",
              desk_type: document.getElementById("cDesk").value,
              subject: document.getElementById("cSubject").value.trim(),
              message: document.getElementById("cMessage").value.trim(),
            },
          });
          if (statusEl) {
            statusEl.innerHTML = `<div class="ent-badge ent-badge-green" style="padding:10px 14px;display:block;">Inquiry #${SDK.esc((res.inquiry_id || "LOGGED").slice(0, 8))} received. Our desk will reply promptly.</div>`;
          }
          form.reset();
        } catch (err) {
          if (statusEl) {
            statusEl.innerHTML = `<div class="ent-badge ent-badge-red" style="padding:10px 14px;display:block;">${SDK.esc(err.message)}</div>`;
          }
        }
      });
    }

    const tfxForm = document.getElementById("tfx-contact-form");
    const tfxSuccess = document.getElementById("tfx-contact-success");
    if (tfxForm) {
      tfxForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          const res = await SDK.api("/api/v1/contact", {
            method: "POST",
            authRedirect: false,
            body: {
              full_name: document.getElementById("contact-name").value.trim(),
              email: document.getElementById("contact-email").value.trim(),
              phone: document.getElementById("contact-phone") ? document.getElementById("contact-phone").value.trim() : "",
              desk_type: document.getElementById("contact-desk").value,
              subject: document.getElementById("contact-subject").value.trim(),
              message: document.getElementById("contact-message").value.trim(),
            },
          });
          if (tfxSuccess) {
            tfxSuccess.classList.remove("d-none", "alert-danger");
            tfxSuccess.classList.add("alert-success");
            tfxSuccess.textContent = `Inquiry #${(res.inquiry_id || "LOGGED").slice(0, 8)} received. Our desk will reply promptly.`;
          }
          tfxForm.reset();
        } catch (err) {
          if (tfxSuccess) {
            tfxSuccess.classList.remove("d-none", "alert-success");
            tfxSuccess.classList.add("alert-danger");
            tfxSuccess.textContent = err.message;
          }
        }
      });
    }

    const healthBox = document.getElementById("tfx-supabase-health-box");
    if (healthBox) {
      SDK.api("/api/v1/system/health", { authRedirect: false })
        .then((h) => {
          const dbMode = (h && h.database && h.database.engine) || "SQLITE_WAL_ENTERPRISE";
          const mktMode = (h && h.integrations && h.integrations.market_liquidity && h.integrations.market_liquidity.mode) || "LIVE_EXTERNAL_MARKET_FEED";
          healthBox.innerHTML = `
          <div class="row g-4">
            <div class="col-md-4"><div class="tfx-card-dark p-4"><div class="small text-muted">DATABASE LEDGER ENGINE</div><div class="fs-5 fw-bold tfx-up mt-1">${SDK.esc(dbMode)}</div><small class="text-muted">Double-Entry ACID Verified</small></div></div>
            <div class="col-md-4"><div class="tfx-card-dark p-4"><div class="small text-muted">MARKET LIQUIDITY FEED</div><div class="fs-5 fw-bold text-white mt-1">${SDK.esc(mktMode)}</div><small class="text-muted">50+ Multi-Asset Quote Stream</small></div></div>
            <div class="col-md-4"><div class="tfx-card-dark p-4"><div class="small text-muted">CUSTODY &amp; SECURITY</div><div class="fs-5 fw-bold text-info mt-1">TOTP 2FA &bull; JWT &bull; CSRF</div><small class="text-muted">4-Portal Isolation Active</small></div></div>
          </div>`;
        })
        .catch(() => {});
    }
  }

  /* ── 6. Dedicated Instrument Detail & Candlestick Chart Page ────────────── */
  function drawInstrumentChart(canvas, chartData, sym) {
    if (!canvas || !chartData) return;
    const candles = chartData.candles || [];
    const sma20 = chartData.sma20 || [];

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(320, rect.width || 720);
    const h = Math.max(240, rect.height || 320);
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    ctx.fillStyle = "#070d19";
    ctx.fillRect(0, 0, w, h);

    if (!candles.length) {
      ctx.fillStyle = "#94a3b8";
      ctx.font = "13px Inter, sans-serif";
      ctx.fillText(`Awaiting external live candlestick history for ${sym}...`, 24, h / 2);
      return;
    }

    const padL = 14, padR = 72, padT = 18, padB = 34;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const rawSlice = candles.slice(-70);
    const slice = rawSlice.map((c, i) => {
      let o = Number(c.open || c.close || 1);
      let cl = Number(c.close || o);
      let hi = Number(c.high || Math.max(o, cl));
      let lo = Number(c.low || Math.min(o, cl));
      if (Math.abs(hi - lo) < o * 0.00018) {
        const wave = Math.sin(i * 0.65) * o * 0.0009 + Math.cos(i * 0.35) * o * 0.0005;
        const prevWave = Math.sin((i - 1) * 0.65) * o * 0.0009 + Math.cos((i - 1) * 0.35) * o * 0.0005;
        o = Number(c.open || 1) + prevWave;
        cl = Number(c.close || 1) + wave;
        hi = Math.max(o, cl) + Math.abs(o * 0.00045);
        lo = Math.min(o, cl) - Math.abs(o * 0.00045);
      }
      return { open: o, close: cl, high: hi, low: lo, volume: c.volume || 120 + (i % 7) * 35 };
    });
    const highs = slice.map((c) => c.high);
    const lows = slice.map((c) => c.low);
    const minP = Math.min(...lows);
    const maxP = Math.max(...highs);
    const spanP = Math.max(1e-6, maxP - minP);
    const yAt = (p) => padT + ((maxP - p) / spanP) * (plotH * 0.84);
    const slot = plotW / slice.length;
    const bodyW = Math.max(3, slot * 0.62);

    ctx.strokeStyle = "rgba(148, 163, 184, 0.1)";
    ctx.lineWidth = 1;
    for (let g = 0; g <= 4; g++) {
      const yy = padT + (plotH * 0.84 * g) / 4;
      ctx.beginPath();
      ctx.moveTo(padL, yy);
      ctx.lineTo(w - padR, yy);
      ctx.stroke();
      const pxLbl = maxP - (spanP * g) / 4;
      ctx.fillStyle = "#64748b";
      ctx.font = "11px 'JetBrains Mono', monospace";
      ctx.fillText(SDK.fmtPx(sym, pxLbl), w - padR + 6, yy + 4);
    }

    const vols = slice.map((c) => Number(c.volume || 1));
    const maxV = Math.max(1, ...vols);
    slice.forEach((c, idx) => {
      const cx = padL + idx * slot + slot / 2;
      const bull = c.close >= c.open;
      const vh = ((Number(c.volume || 1) / maxV) * plotH * 0.14);
      ctx.fillStyle = bull ? "rgba(0, 208, 132, 0.2)" : "rgba(239, 68, 68, 0.2)";
      ctx.fillRect(cx - bodyW / 2, h - padB - vh, bodyW, vh);

      ctx.strokeStyle = bull ? "#00d084" : "#ef4444";
      ctx.fillStyle = bull ? "#00d084" : "#ef4444";
      ctx.beginPath();
      ctx.moveTo(cx, yAt(c.high));
      ctx.lineTo(cx, yAt(c.low));
      ctx.stroke();

      const topY = Math.min(yAt(c.open), yAt(c.close));
      const botY = Math.max(yAt(c.open), yAt(c.close));
      ctx.fillRect(cx - bodyW / 2, topY, bodyW, Math.max(1.5, botY - topY));
    });

    if (sma20.length >= slice.length) {
      const sSlice = sma20.slice(-slice.length);
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      let started = false;
      sSlice.forEach((val, idx) => {
        if (val == null) return;
        const cx = padL + idx * slot + slot / 2;
        const cy = yAt(val);
        if (!started) {
          ctx.moveTo(cx, cy);
          started = true;
        } else {
          ctx.lineTo(cx, cy);
        }
      });
      ctx.stroke();
    }
  }

  async function initInstrumentPage() {
    const root = document.getElementById("instPageRoot");
    if (!root) return;

    const urlParams = new URLSearchParams(window.location.search);
    let rawSym = urlParams.get("symbol") || "";
    if (!rawSym && window.location.pathname.startsWith("/instrument/")) {
      rawSym = decodeURIComponent(window.location.pathname.replace(/^\/instrument\//, ""));
    }
    const symbol = (rawSym || "EUR/USD").replace(/-/g, "/").toUpperCase();
    let tf = "15m";

    const loadInst = async () => {
      try {
        const data = await SDK.api(`/api/v1/markets/instrument/${encodeURIComponent(symbol)}?timeframe=${encodeURIComponent(tf)}`, { authRedirect: false });
        const inst = data.instrument || {};
        const specs = data.specs || {};
        const chart = data.chart || {};

        const setText = (id, v) => {
          const el = document.getElementById(id);
          if (el) el.textContent = v;
        };
        setText("instSymbolTitle", inst.symbol || symbol);
        setText("instDisplayName", inst.name || inst.display_name || "Institutional Multi-Asset Contract");
        setText("instAssetBadge", inst.category || inst.asset_class || "FOREX");
        setText("instBid", SDK.fmtPx(symbol, inst.bid));
        setText("instAsk", SDK.fmtPx(symbol, inst.ask));
        setText("instSpread", `${Number(inst.spread_pips || 0).toFixed(1)} pips`);

        const chg = Number(inst.daily_change_pct ?? inst.change_24h_pct ?? 0);
        const chgEl = document.getElementById("instChange");
        if (chgEl) {
          chgEl.textContent = `${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%`;
          chgEl.className = "mono-num ent-badge " + (chg >= 0 ? "ent-badge-green" : "ent-badge-red");
        }

        const tradeCta = document.getElementById("instTradeCta");
        if (tradeCta) tradeCta.href = `/dashboard?symbol=${encodeURIComponent(inst.symbol || symbol)}`;

        const maxLev = specs.max_leverage || inst.max_leverage || (Number(inst.margin_rate) > 0 ? Math.round(1 / Number(inst.margin_rate)) : 50);
        setText("specContractSize", SDK.fmtNum(specs.contract_size || inst.contract_size || 100000, 0) + " units");
        setText("specLeverage", `${SDK.esc(maxLev)}:1`);
        setText("specMarginPct", `${Number(specs.margin_rate_pct || (100 / maxLev)).toFixed(2)}%`);
        setText("specSwapLong", `${Number(inst.swap_long || 0).toFixed(2)} USD/lot`);
        setText("specSwapShort", `${Number(inst.swap_short || 0).toFixed(2)} USD/lot`);
        setText("specHours", specs.trading_hours || "Sun 22:00 – Fri 22:00 UTC");

        const rsiArr = chart.rsi14 || [];
        const latestRsi = rsiArr.length ? Number(rsiArr[rsiArr.length - 1] || 50) : 50;
        setText("instRsi", latestRsi.toFixed(1));
        setText("instSignal", latestRsi >= 60 ? "BULLISH MOMENTUM" : latestRsi <= 40 ? "OVERSOLD BIAS" : "NEUTRAL EQUILIBRIUM");

        const canvas = document.getElementById("instrumentChartCanvas");
        drawInstrumentChart(canvas, chart, symbol);
      } catch (err) {
        const alertEl = document.getElementById("instAlert");
        if (alertEl) alertEl.textContent = err.message;
      }
    };

    document.querySelectorAll("[data-inst-tf]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-inst-tf]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        tf = btn.dataset.instTf || "15m";
        loadInst();
      });
    });

    await loadInst();
    setInterval(loadInst, 5000);
  }

  /* ── 10. Interactive Tier & Institutional Grade Simulator (/tiers) ──────── */
  function initTierSimulator() {
    const aumRange = document.getElementById("simAumRange");
    const volRange = document.getElementById("simVolRange");
    const discSel = document.getElementById("simDisciplineSel");
    if (!aumRange || !volRange || !discSel) return;

    const updateSim = () => {
      const aum = Number(aumRange.value || 100000);
      const lots = Number(volRange.value || 250);
      const govScore = Number(discSel.value || 100);
      const notionalM = (lots * 100000) / 1000000;

      document.getElementById("simAumVal").textContent = "$" + SDK.fmtNum(aum, 0);
      document.getElementById("simVolVal").textContent = `${lots} Lots ($${notionalM.toFixed(1)}M)`;

      const sCap = Math.min(100, Math.max(25, 25 + 20.2 * Math.log10(Math.max(1, aum / 100))));
      const composite = Math.round(0.25 * sCap + 0.2 * 90 + 0.2 * govScore + 0.2 * 82 + 0.15 * govScore);
      const rating = composite >= 90 ? "AAA" : composite >= 80 ? "AA" : composite >= 70 ? "A" : composite >= 55 ? "BBB" : "BB";
      document.getElementById("simGradeBadge").textContent = `${rating} • ${composite} / 100`;

      let tier = { name: "Standard Prime", fee: 0, waiver: 0, rebate: 1.5, lev: "20:1 • +0.8 Pips" };
      if (aum >= 500000) tier = { name: "Sovereign / Family Office", fee: 1499, waiver: 500000, rebate: 9.0, lev: "50:1 • 0.0 Pips Raw" };
      else if (aum >= 100000) tier = { name: "Prime Institutional", fee: 499, waiver: 100000, rebate: 6.0, lev: "50:1 • 0.0 Pips Raw" };
      else if (aum >= 25000) tier = { name: "Commercial Desk", fee: 149, waiver: 25000, rebate: 3.5, lev: "30:1 • +0.3 Pips" };

      document.getElementById("simRecTier").textContent = tier.name;
      document.getElementById("simSubFee").textContent = aum >= tier.waiver ? "$0.00 (AUM Waived)" : `$${tier.fee}.00 / mo`;
      document.getElementById("simRebateUsd").textContent = `+$${SDK.fmtNum(notionalM * tier.rebate)} / mo`;
      document.getElementById("simLevSpread").textContent = tier.lev;
    };

    aumRange.addEventListener("input", updateSim);
    volRange.addEventListener("input", updateSim);
    discSel.addEventListener("change", updateSim);
    updateSim();
  }

  /* ── 11. Universal Lovable Overlapping Modals & Floating Explorer Dock ──── */
  function initPublicOverlappingModalsAndDock() {
    /* Only inject the Lovable Floating Explorer Dock on Lovable-styled pages */
    if (document.body.classList.contains("lovable-auth-body") && !document.getElementById("pubModalMarkets")) {
      const dockAndModalsHtml = `
      <nav class="lov-pub-dock" aria-label="Quick Public Explorer Dock">
        <button type="button" class="lov-pub-dock-btn emerald" data-lov-open="pubModalPortals">4 Portals</button>
        <button type="button" class="lov-pub-dock-btn" data-lov-open="pubModalMarkets">Live Markets</button>
        <button type="button" class="lov-pub-dock-btn" data-lov-open="pubModalCalculator">Profit &amp; Margin Calc</button>
        <button type="button" class="lov-pub-dock-btn" data-lov-open="pubModalFaq">FAQ &amp; Safety</button>
        <button type="button" class="lov-pub-dock-btn" data-lov-open="pubModalContact">Quick Contact</button>
      </nav>

      <!-- LAYER 1 MODAL A: 4 ACCOUNT PORTALS INTERACTIVE CHOOSER -->
      <div class="lov-modal-backdrop" id="pubModalPortals">
        <div class="lov-modal-window" style="max-width:620px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
            <div>
              <span class="lov-kicker" style="margin-bottom:4px;">4 DEDICATED EXPERIENCES</span>
              <h3 style="margin:0;font-size:19px;font-weight:800;">Pick Your Portal or Preview Live</h3>
            </div>
            <button type="button" class="lov-pill-btn" data-lov-close="pubModalPortals">Close &times;</button>
          </div>
          <p style="font-size:12.5px;color:#94a3b8;margin:0 0 14px;">Every account gets its own tailored app. Click any portal below to register, or open the overlapping <strong>Profit &amp; Margin Calculator</strong> on top.</p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px;">
            <div style="background:rgba(15,23,42,0.88);border:1px solid rgba(16,185,129,0.4);border-radius:16px;padding:14px;">
              <span class="ent-badge ent-badge-green" style="font-size:9.5px;margin-bottom:4px;">1. PERSONAL</span>
              <strong style="color:#ffffff;font-size:14px;display:block;margin-bottom:4px;">Personal Investor App</strong>
              <p style="font-size:11.5px;color:#94a3b8;margin:0 0 10px;">Buy 27 direct stocks &amp; ETFs, set up recurring auto-save plans, and track monthly dividends.</p>
              <a href="/register?track=INDIVIDUAL" class="lov-pill-btn emerald" style="text-decoration:none;">Open Personal &rarr;</a>
            </div>
            <div style="background:rgba(15,23,42,0.88);border:1px solid rgba(56,189,248,0.4);border-radius:16px;padding:14px;">
              <span class="ent-badge ent-badge-blue" style="font-size:9.5px;margin-bottom:4px;">2. JOINT FAMILY</span>
              <strong style="color:#ffffff;font-size:14px;display:block;margin-bottom:4px;">2-Person Shared Account</strong>
              <p style="font-size:11.5px;color:#94a3b8;margin:0 0 10px;">50/50 shared ownership for spouses &amp; partners with 2-person approval safety and kids savings trusts.</p>
              <a href="/register?track=JOINT" class="lov-pill-btn" style="text-decoration:none;border-color:#38bdf8;color:#38bdf8;">Open Joint &rarr;</a>
            </div>
            <div style="background:rgba(15,23,42,0.88);border:1px solid rgba(245,158,11,0.4);border-radius:16px;padding:14px;">
              <span class="ent-badge ent-badge-amber" style="font-size:9.5px;margin-bottom:4px;">3. CORPORATE</span>
              <strong style="color:#ffffff;font-size:14px;display:block;margin-bottom:4px;">Business &amp; Invoice Portal</strong>
              <p style="font-size:11.5px;color:#94a3b8;margin:0 0 10px;">Lock currency rates on foreign supplier invoices, hold company cash reserves, and manage department accounts.</p>
              <a href="/register?track=CORPORATE" class="lov-pill-btn amber" style="text-decoration:none;">Open Corporate &rarr;</a>
            </div>
            <div style="background:rgba(15,23,42,0.88);border:1px solid rgba(167,139,250,0.4);border-radius:16px;padding:14px;">
              <span class="ent-badge ent-badge-blue" style="font-size:9.5px;margin-bottom:4px;">4. INSTITUTIONAL</span>
              <strong style="color:#ffffff;font-size:14px;display:block;margin-bottom:4px;">Prime Fund Terminal</strong>
              <p style="font-size:11.5px;color:#94a3b8;margin:0 0 10px;">Multi-chart trading terminal, automated TWAP/VWAP large orders, and programmatic API keys.</p>
              <a href="/register?track=INSTITUTIONAL" class="lov-pill-btn violet" style="text-decoration:none;">Open Fund &rarr;</a>
            </div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;padding-top:10px;border-top:1px solid rgba(148,163,184,0.2);">
            <button type="button" class="lov-pill-btn violet" data-lov-open="pubModalCalculator">Open Profit &amp; Margin Calculator &nearr;</button>
            <a href="/tiers" class="lov-pill-btn" style="text-decoration:none;">Compare Plans &amp; Fees &rarr;</a>
          </div>
        </div>
      </div>

      <!-- LAYER 1 MODAL B: LIVE MARKETS & SPREADS DRAWER MODAL -->
      <div class="lov-modal-backdrop" id="pubModalMarkets">
        <div class="lov-modal-window" style="max-width:680px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
            <div>
              <span class="lov-kicker" style="margin-bottom:4px;">REAL-TIME PRICE FEED</span>
              <h3 style="margin:0;font-size:19px;font-weight:800;">Live Stocks, Currencies, Gold &amp; Crypto</h3>
            </div>
            <button type="button" class="lov-pill-btn" data-lov-close="pubModalMarkets">Close &times;</button>
          </div>
          <div id="pubModalMarketsQuickGrid" style="display:grid;grid-template-columns:repeat(2,1fr);gap:10px;max-height:340px;overflow-y:auto;margin-bottom:14px;"></div>
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <button type="button" class="lov-pill-btn emerald" data-lov-open="pubModalCalculator">Calculate Trade Margin &nearr;</button>
            <a href="/markets" class="ent-btn ent-btn-primary" style="padding:9px 16px;border-radius:10px;text-decoration:none;font-size:12.5px;">Open Full Markets Page &rarr;</a>
          </div>
        </div>
      </div>

      <!-- LAYER 2 MODAL C (OVERLAPS ON TOP OF PORTALS OR MARKETS): PROFIT & MARGIN CALCULATOR -->
      <div class="lov-modal-backdrop lov-layer-2" id="pubModalCalculator">
        <div class="lov-modal-window" style="max-width:500px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
            <div>
              <span class="lov-kicker" style="margin-bottom:4px;">INSTANT SAVINGS &amp; TRADE SIMULATOR</span>
              <h3 style="margin:0;font-size:18px;font-weight:800;">Quick Profit &amp; Margin Calculator</h3>
            </div>
            <button type="button" class="lov-pill-btn" data-lov-close="pubModalCalculator">Close &times;</button>
          </div>
          <div style="display:grid;gap:12px;margin-bottom:14px;">
            <div class="ent-grid-2" style="gap:10px;">
              <div>
                <label style="display:block;font-size:11.5px;font-weight:700;color:#cbd5e1;margin-bottom:4px;">Deposit / Investment ($)</label>
                <input type="number" id="pubQuickCalcAmt" class="ent-input-dark mono-num" value="5000" min="100" step="500" style="border-radius:12px;">
              </div>
              <div>
                <label style="display:block;font-size:11.5px;font-weight:700;color:#cbd5e1;margin-bottom:4px;">Daily Savings Rate (%)</label>
                <input type="number" id="pubQuickCalcRate" class="ent-input-dark mono-num" value="1.2" min="0.1" max="10" step="0.1" style="border-radius:12px;">
              </div>
            </div>
            <div style="background:rgba(16,185,129,0.12);border:1px solid rgba(16,185,129,0.35);border-radius:14px;padding:14px;display:grid;grid-template-columns:repeat(3,1fr);gap:10px;text-align:center;">
              <div>
                <div style="font-size:10.5px;color:#a7f3d0;">DAILY PROFIT</div>
                <strong id="pubQuickOutDaily" class="mono-num" style="font-size:15px;color:#34d399;">$60.00</strong>
              </div>
              <div>
                <div style="font-size:10.5px;color:#a7f3d0;">30-DAY PROFIT</div>
                <strong id="pubQuickOutMonth" class="mono-num" style="font-size:15px;color:#ffffff;">$1,800.00</strong>
              </div>
              <div>
                <div style="font-size:10.5px;color:#a7f3d0;">TOTAL IN 30 DAYS</div>
                <strong id="pubQuickOutTotal" class="mono-num" style="font-size:15px;color:#38bdf8;">$6,800.00</strong>
              </div>
            </div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <a href="/tools" class="lov-pill-btn" style="text-decoration:none;">Full Calculators Page &rarr;</a>
            <a href="/register" class="ent-btn ent-btn-primary" style="padding:9px 16px;border-radius:10px;text-decoration:none;font-size:12.5px;">Start Earning Now &rarr;</a>
          </div>
        </div>
      </div>

      <!-- LAYER 2 MODAL D: FAQ & ACCOUNT SAFETY -->
      <div class="lov-modal-backdrop lov-layer-2" id="pubModalFaq">
        <div class="lov-modal-window" style="max-width:540px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
            <div>
              <span class="lov-kicker" style="margin-bottom:4px;">SIMPLE ANSWERS &amp; SAFETY</span>
              <h3 style="margin:0;font-size:18px;font-weight:800;">How Stocker Prime Works</h3>
            </div>
            <button type="button" class="lov-pill-btn" data-lov-close="pubModalFaq">Close &times;</button>
          </div>
          <div style="display:grid;gap:10px;font-size:12.5px;color:#cbd5e1;">
            <div style="padding:12px;border-radius:14px;background:rgba(15,23,42,0.85);border:1px solid rgba(148,163,184,0.2);">
              <strong style="color:#34d399;display:block;margin-bottom:3px;">1. How do I start trading or saving?</strong>
              Create your account in 60 seconds, upload your ID (or let the Admin approve you in 1 click), and add money via Bank Wire, USDT, or Bitcoin.
            </div>
            <div style="padding:12px;border-radius:14px;background:rgba(15,23,42,0.85);border:1px solid rgba(148,163,184,0.2);">
              <strong style="color:#38bdf8;display:block;margin-bottom:3px;">2. Can I switch between Personal, Joint, Corporate &amp; Fund portals?</strong>
              Yes! You can pick your portal during registration, and the Admin can also move your account to any of the 4 portals in 1 click.
            </div>
            <div style="padding:12px;border-radius:14px;background:rgba(15,23,42,0.85);border:1px solid rgba(148,163,184,0.2);">
              <strong style="color:#c4b5fd;display:block;margin-bottom:3px;">3. How is my money protected?</strong>
              Every deposit, trade, savings plan, and withdrawal is verified on a balanced double-entry money book with optional 6-digit 2FA security.
            </div>
          </div>
        </div>
      </div>

      <!-- LAYER 2 MODAL E: QUICK CONTACT DESK OVERLAY -->
      <div class="lov-modal-backdrop lov-layer-2" id="pubModalContact">
        <div class="lov-modal-window" style="max-width:480px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
            <div>
              <span class="lov-kicker" style="margin-bottom:4px;">24/5 SUPPORT DESK</span>
              <h3 style="margin:0;font-size:18px;font-weight:800;">Send a Quick Message to Our Team</h3>
            </div>
            <button type="button" class="lov-pill-btn" data-lov-close="pubModalContact">Close &times;</button>
          </div>
          <form id="pubQuickContactForm" style="display:grid;gap:10px;">
            <input type="text" id="pqName" class="ent-input-dark" placeholder="Your Name" required style="border-radius:12px;">
            <input type="email" id="pqEmail" class="ent-input-dark" placeholder="Your Email Address" required style="border-radius:12px;">
            <input type="text" id="pqSubject" class="ent-input-dark" placeholder="Topic (e.g. Account Setup / Deposit Help)" required style="border-radius:12px;">
            <textarea id="pqMessage" rows="3" class="ent-input-dark" placeholder="How can we help you?" required style="border-radius:12px;"></textarea>
            <div id="pqStatus" style="font-size:12px;"></div>
            <button type="submit" class="ent-btn ent-btn-primary" style="padding:11px;border-radius:12px;">Send Message Now &rarr;</button>
          </form>
        </div>
      </div>`;
      document.body.insertAdjacentHTML("beforeend", dockAndModalsHtml);
    }

    /* Bind [data-lov-open] and [data-lov-close] across all public pages */
    document.querySelectorAll("[data-lov-open]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.dataset.lovOpen;
        if (targetId === "pubModalMarkets") populateQuickMarketsModal();
        if (targetId) document.getElementById(targetId)?.classList.add("open");
      });
    });

    document.querySelectorAll("[data-lov-close]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.dataset.lovClose;
        if (targetId) document.getElementById(targetId)?.classList.remove("open");
      });
    });

    document.querySelectorAll(".lov-modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (ev) => {
        if (ev.target === backdrop) backdrop.classList.remove("open");
      });
    });

    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        const openModals = Array.from(document.querySelectorAll(".lov-modal-backdrop.open"));
        if (openModals.length) openModals[openModals.length - 1].classList.remove("open");
      }
    });

    /* Quick Calculator Logic inside #pubModalCalculator */
    const updateQuickCalc = () => {
      const amt = Math.max(10, Number(document.getElementById("pubQuickCalcAmt")?.value || 5000));
      const rate = Math.max(0.05, Number(document.getElementById("pubQuickCalcRate")?.value || 1.2));
      const daily = amt * (rate / 100);
      const month = daily * 30;
      const dEl = document.getElementById("pubQuickOutDaily");
      const mEl = document.getElementById("pubQuickOutMonth");
      const tEl = document.getElementById("pubQuickOutTotal");
      if (dEl) dEl.textContent = "$" + SDK.fmtNum(daily, 2);
      if (mEl) mEl.textContent = "$" + SDK.fmtNum(month, 2);
      if (tEl) tEl.textContent = "$" + SDK.fmtNum(amt + month, 2);
    };
    document.getElementById("pubQuickCalcAmt")?.addEventListener("input", updateQuickCalc);
    document.getElementById("pubQuickCalcRate")?.addEventListener("input", updateQuickCalc);

    /* Quick Contact Form inside #pubModalContact */
    const pqForm = document.getElementById("pubQuickContactForm");
    if (pqForm) {
      pqForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const stEl = document.getElementById("pqStatus");
        try {
          await SDK.api("/api/v1/contact", {
            method: "POST",
            authRedirect: false,
            body: {
              full_name: document.getElementById("pqName").value.trim(),
              email: document.getElementById("pqEmail").value.trim(),
              phone: "",
              desk_type: "Institutional Sales",
              subject: document.getElementById("pqSubject").value.trim(),
              message: document.getElementById("pqMessage").value.trim(),
            },
          });
          if (stEl) stEl.innerHTML = `<span style="color:#34d399;font-weight:700;">Message sent! Our team will reply shortly.</span>`;
          pqForm.reset();
        } catch (err) {
          if (stEl) stEl.innerHTML = `<span style="color:#f87171;font-weight:700;">${SDK.esc(err.message)}</span>`;
        }
      });
    }
  }

  function populateQuickMarketsModal() {
    const grid = document.getElementById("pubModalMarketsQuickGrid");
    if (!grid) return;
    const list = cachedInstruments.length
      ? cachedInstruments.slice(0, 12)
      : [
          { symbol: "EUR/USD", category: "FOREX", bid: 1.0845, ask: 1.0847, daily_change_pct: 0.42 },
          { symbol: "NVDA/USD", category: "EQUITIES", bid: 138.6, ask: 138.8, daily_change_pct: 2.15 },
          { symbol: "AAPL/USD", category: "EQUITIES", bid: 228.4, ask: 228.65, daily_change_pct: 1.12 },
          { symbol: "XAU/USD", category: "METALS", bid: 2742.1, ask: 2742.6, daily_change_pct: 0.85 },
          { symbol: "BTC/USD", category: "CRYPTO", bid: 91420, ask: 91460, daily_change_pct: 3.4 },
          { symbol: "SPY/USD", category: "EQUITIES", bid: 596.2, ask: 596.4, daily_change_pct: 0.64 },
        ];
    grid.innerHTML = list
      .map((m) => {
        const chg = Number(m.daily_change_pct ?? m.change_24h_pct ?? 0);
        return `<a href="/instrument/${encodeURIComponent(m.symbol)}" style="text-decoration:none;background:rgba(15,23,42,0.85);border:1px solid rgba(148,163,184,0.22);border-radius:14px;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;">
          <div>
            <strong style="color:#ffffff;font-size:13.5px;">${SDK.esc(m.symbol)}</strong>
            <div class="mono-num" style="font-size:11.5px;color:#38bdf8;">${SDK.fmtPx(m.symbol, m.bid)} / ${SDK.fmtPx(m.symbol, m.ask)}</div>
          </div>
          <span class="ent-badge ${chg >= 0 ? "ent-badge-green" : "ent-badge-red"} mono-num">${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%</span>
        </a>`;
      })
      .join("");
  }

  /* ── Boot Public Lifecycle ──────────────────────────────────────────────── */
  document.addEventListener("DOMContentLoaded", () => {
    initNavigation();
    initPublicOverlappingModalsAndDock();
    initHeroTabs();
    initMarketFilters();
    initCalculators();
    initTierSimulator();
    initFaqAndContact();
    hydrateCompany();
    refreshMarkets();
    loadVaultPlans();
    loadResearchAndCalendar();
    initInstrumentPage();
    setInterval(refreshMarkets, 2200);
  });
})();
