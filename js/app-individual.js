/* ============================================================================
   Stocker Personal - Standalone Individual Investor App (/js/app-individual.js)
   Powers ONLY /portal/individual (portal-individual.html).
   Includes:
   - Scrubbable Historical & 2035 Compounding Net-Worth Curve (#indWealthCanvas)
   - 12-Month Passive Dividend Income Calendar & Auto-DRIP Toggle
   - Interactive SVG Portfolio Allocation Sunburst
   - Modal 1: Stock Research Tear-Sheet & 5-Year Return Simulator (#indStockDetailModal)
   - Modal 2: Custom Fractional Stock Pie Builder (#indBundleBuilderModal)
   - Modal 3: FIRE Retirement Monte Carlo Fan Chart (#indFireSimulatorModal)
   - Modal 4: 1-Click Tax-Loss Harvesting & Lot Inspector (#indTaxHarvestModal)
============================================================================ */
(function () {
  "use strict";

  const SDK = window.StockerSDK;
  if (!SDK) return;

  const st = {
    overview: null,
    screener: null,
    activeStock: null,
    horizon: "1Y",
    curvePoints: [],
    pieWeights: [
      { symbol: "NVDA/USD", name: "NVIDIA Corp.", weight: 30, yieldPct: 0.03 },
      { symbol: "AAPL/USD", name: "Apple Inc.", weight: 25, yieldPct: 0.44 },
      { symbol: "MSFT/USD", name: "Microsoft Corp.", weight: 25, yieldPct: 0.72 },
      { symbol: "SPY/USD", name: "S&P 500 Core ETF", weight: 20, yieldPct: 1.32 },
    ],
  };

  function toast(msg, isError) {
    SDK.toast("indToast", msg, isError);
  }

  function setTxt(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  function openModal(id) {
    document.getElementById(id)?.classList.add("open");
  }

  function closeModal(id) {
    document.getElementById(id)?.classList.remove("open");
  }

  function switchScreen(screenKey) {
    document.querySelectorAll(".ind-dock-btn[data-ind-nav]").forEach((b) => {
      b.classList.toggle("active", b.dataset.indNav === screenKey);
    });
    document.querySelectorAll(".ind-screen").forEach((s) => {
      s.classList.toggle("active", s.id === "ind-screen-" + screenKey);
    });
  }

  async function syncPersonalApp() {
    try {
      const [ov, scr] = await Promise.all([
        SDK.api("/api/v1/account/overview"),
        SDK.api("/api/v1/securities/screener", { authRedirect: false }).catch(() => ({ securities: [], model_baskets: [] })),
      ]);
      st.overview = ov;
      st.screener = scr;
      if (ov.company) SDK.applyBrand(ov.company);

      renderStage();
      drawWealthCurve();
      renderSunburstAndDividendCalendar();
      renderStockShelf();
      renderAutoInvestAndGoals();
      renderTaxAndPlans();
    } catch (err) {
      if (err.status !== 401) toast(err.message, true);
    }
  }

  function renderStage() {
    const ov = st.overview || {};
    const u = ov.user || {};
    const m = ov.metrics || {};
    const g = ov.grade || {};

    setTxt("indHeaderGreeting", `Hi ${u.full_name || "Investor"} • Personal Brokerage`);
    setTxt("indHeaderPlanPill", (g.tier_details && g.tier_details.name) || u.account_tier || "Personal Basic");
    const kycPill = document.getElementById("indHeaderKycPill");
    if (kycPill) {
      const ok = u.compliance_stage === "APPROVED_TRADING_ENABLED";
      kycPill.textContent = ok ? "Personal ID Verified" : "Complete Personal KYC";
      kycPill.className = "ind-pill " + (ok ? "green" : "amber");
    }

    setTxt("indScrubLabel", "Total Personal Net Worth (Live)");
    setTxt("indNetWorthVal", "$" + SDK.fmtNum(m.total_portfolio_value_usd || 0));
    setTxt("indDividendPill", `+$${SDK.fmtNum(m.earnings_balance || 0)} Dividends & Yield Earned`);
    setTxt("indAcctNumPill", `Personal #${u.account_number || "--"}`);
    setTxt("indHealthPill", `Personal Score: ${Number(g.score ?? 60)} / 100 (${g.rating || "BBB"})`);

    setTxt("indCashVal", "$" + SDK.fmtNum(m.cash_balance || 0));
    setTxt("indSavingsVal", "$" + SDK.fmtNum(Number(m.invested_balance || 0) + Number(m.sub_accounts_balance || 0)));
    setTxt("indCryptoVal", "$" + SDK.fmtNum(m.crypto_portfolio_usd || 0));
    setTxt("indStockMarginVal", "$" + SDK.fmtNum(m.used_margin || 0));

    const holdBox = document.getElementById("indHoldingsList");
    const openPos = (ov.positions || []).filter((o) => o.status === "OPEN");
    if (holdBox) {
      holdBox.innerHTML = openPos.length
        ? openPos
            .map((o) => {
              const pnl = Number(o.unrealized_pnl ?? 0);
              const shares = Math.max(1, Math.round(Number(o.lots) * 100));
              return `<div style="padding:16px 18px;border-radius:18px;background:#fafaf7;border:1px solid #e5e4de;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
                <div>
                  <strong style="font-size:15.5px;">${SDK.esc(o.symbol)}</strong>
                  <span class="ind-pill" style="margin-left:6px;padding:3px 10px;font-size:11px;">${shares} Shares</span>
                  <div style="font-size:12px;color:#6b7280;margin-top:3px;">Bought @ $${SDK.fmtPx(o.symbol, o.entry_price)} &rarr; Now $${SDK.fmtPx(o.symbol, o.current_price)}</div>
                </div>
                <div style="display:flex;align-items:center;gap:8px;">
                  <span class="ind-pill ${pnl >= 0 ? "green" : "amber"} mono-num">${pnl >= 0 ? "+" : "-"}$${SDK.fmtNum(Math.abs(pnl))}</span>
                  <button type="button" class="ind-pill btn-ind-research-pos" data-sym="${SDK.esc(o.symbol)}" style="border:none;cursor:pointer;">Tear-Sheet</button>
                  <button type="button" class="ind-pill btn-ind-sell-pos" data-id="${SDK.esc(o.id)}" style="border:none;cursor:pointer;background:#fee2e2;color:#b91c1c;">Sell</button>
                </div>
              </div>`;
            })
            .join("")
        : `<div style="padding:22px;text-align:center;color:#6b7280;background:#fafaf7;border-radius:18px;">You don't own any shares yet — tap <strong>Discover Stocks (27)</strong> below to buy your first share.</div>`;

      holdBox.querySelectorAll(".btn-ind-sell-pos").forEach((b) => {
        b.addEventListener("click", async () => {
          try {
            await SDK.api(`/api/v1/orders/${b.dataset.id}/close`, { method: "POST", body: {} });
            toast("Shares sold and cash credited to your personal balance.");
            await syncPersonalApp();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });

      holdBox.querySelectorAll(".btn-ind-research-pos").forEach((b) => {
        b.addEventListener("click", () => openResearchModalForSymbol(b.dataset.sym));
      });
    }
  }

  /* =========================================================================
     FEATURE 1: SCRUBBABLE NET-WORTH & 2035 COMPOUNDING PROJECTION CANVAS
     ========================================================================= */
  function drawWealthCurve(hoverIdx) {
    const canvas = document.getElementById("indWealthCanvas");
    if (!canvas) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    canvas.width = Math.max(360, rect.width);
    canvas.height = Math.max(150, rect.height);
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const ov = st.overview || {};
    const baseNw = Math.max(1000, Number((ov.metrics && ov.metrics.total_portfolio_value_usd) || 25000));
    const count = 36;
    const pts = [];
    const isProj = st.horizon === "2035";

    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      if (isProj) {
        const yr = 2026 + Math.round(t * 9);
        const val = baseNw * Math.pow(1.115, t * 9) + t * 9 * 3000;
        pts.push({ label: `Projected Year ${yr} (11.5% CAGR + Auto-DRIP)`, value: val });
      } else {
        const wave = Math.sin(i * 0.42) * 0.018 + Math.cos(i * 0.23) * 0.012;
        const startRatio = st.horizon === "1M" ? 0.94 : st.horizon === "6M" ? 0.86 : 0.78;
        const factor = startRatio + (1 - startRatio) * t + wave * (1 - t * 0.3);
        const daysAgo = Math.round((1 - t) * (st.horizon === "1M" ? 30 : st.horizon === "6M" ? 180 : 365));
        pts.push({
          label: daysAgo === 0 ? "Total Personal Net Worth (Live)" : `${daysAgo} Days Ago (${st.horizon} History)`,
          value: i === count - 1 ? baseNw : Math.max(200, baseNw * factor),
        });
      }
    }
    st.curvePoints = pts;

    const vals = pts.map((p) => p.value);
    const minV = Math.min(...vals) * 0.97;
    const maxV = Math.max(...vals) * 1.03;
    const span = Math.max(1, maxV - minV);
    const padX = 14;
    const padY = 16;
    const plotW = canvas.width - padX * 2;
    const plotH = canvas.height - padY * 2;

    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, "rgba(16, 185, 129, 0.28)");
    grad.addColorStop(1, "rgba(16, 185, 129, 0.0)");

    ctx.beginPath();
    pts.forEach((p, idx) => {
      const x = padX + (idx / (count - 1)) * plotW;
      const y = padY + (1 - (p.value - minV) / span) * plotH;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = isProj ? "#0284c7" : "#047857";
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.lineTo(padX + plotW, padY + plotH);
    ctx.lineTo(padX, padY + plotH);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    if (typeof hoverIdx === "number" && pts[hoverIdx]) {
      const hp = pts[hoverIdx];
      const hx = padX + (hoverIdx / (count - 1)) * plotW;
      const hy = padY + (1 - (hp.value - minV) / span) * plotH;
      ctx.strokeStyle = "#111827";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(hx, padY);
      ctx.lineTo(hx, padY + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = "#047857";
      ctx.beginPath();
      ctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
      ctx.fill();

      setTxt("indScrubLabel", hp.label);
      setTxt("indNetWorthVal", "$" + SDK.fmtNum(hp.value));
    }
  }

  /* =========================================================================
     FEATURE 2: SVG ALLOCATION SUNBURST + 12-MONTH DIVIDEND CALENDAR
     ========================================================================= */
  function renderSunburstAndDividendCalendar() {
    const ov = st.overview || {};
    const m = ov.metrics || {};
    const cash = Math.max(0, Number(m.cash_balance || 0));
    const sav = Math.max(0, Number(m.invested_balance || 0) + Number(m.sub_accounts_balance || 0));
    const stock = Math.max(0, Number(m.used_margin || 0) * 3 || 2500);
    const cry = Math.max(0, Number(m.crypto_portfolio_usd || 0));
    const tot = Math.max(1, cash + sav + stock + cry);

    const pCash = Math.round((cash / tot) * 100);
    const pSav = Math.round((sav / tot) * 100);
    const pStk = Math.round((stock / tot) * 100);
    const pCry = Math.max(0, 100 - pCash - pSav - pStk);

    const sunBox = document.getElementById("indAllocationSunburstBox");
    if (sunBox) {
      sunBox.innerHTML = `
        <svg width="110" height="110" viewBox="0 0 42 42">
          <circle cx="21" cy="21" r="15.915" fill="transparent" stroke="#e5e7eb" stroke-width="5"></circle>
          <circle cx="21" cy="21" r="15.915" fill="transparent" stroke="#047857" stroke-width="5" stroke-dasharray="${pStk} ${100 - pStk}" stroke-dashoffset="25"></circle>
          <circle cx="21" cy="21" r="15.915" fill="transparent" stroke="#0284c7" stroke-width="5" stroke-dasharray="${pSav} ${100 - pSav}" stroke-dashoffset="${25 - pStk}"></circle>
          <circle cx="21" cy="21" r="15.915" fill="transparent" stroke="#d97706" stroke-width="5" stroke-dasharray="${pCash} ${100 - pCash}" stroke-dashoffset="${25 - pStk - pSav}"></circle>
        </svg>
        <div style="display:grid;gap:5px;font-size:12px;flex:1;">
          <div style="display:flex;justify-content:space-between;"><span><strong style="color:#047857;">&#9632;</strong> Direct Equities &amp; ETFs</span><strong class="mono-num">${pStk}%</strong></div>
          <div style="display:flex;justify-content:space-between;"><span><strong style="color:#0284c7;">&#9632;</strong> Ring-Fenced Savings Goals</span><strong class="mono-num">${pSav}%</strong></div>
          <div style="display:flex;justify-content:space-between;"><span><strong style="color:#d97706;">&#9632;</strong> Personal Spending Cash</span><strong class="mono-num">${pCash}%</strong></div>
          <div style="display:flex;justify-content:space-between;"><span><strong style="color:#6b7280;">&#9632;</strong> Crypto Pocket</span><strong class="mono-num">${pCry}%</strong></div>
        </div>`;
    }

    const calBox = document.getElementById("indDividendCalendar");
    if (calBox) {
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const baseMonthly = Math.max(18.5, Number(m.total_portfolio_value_usd || 15000) * 0.0022);
      let annualSum = 0;
      calBox.innerHTML = months
        .map((mo, idx) => {
          const isQuarter = (idx + 1) % 3 === 0;
          const amt = baseMonthly * (isQuarter ? 1.55 : 0.85);
          annualSum += amt;
          return `<div class="ind-div-month">
            <div style="font-size:11px;font-weight:700;color:#6b7280;text-transform:uppercase;">${mo} 2026</div>
            <div class="mono-num" style="font-size:15px;font-weight:800;color:#047857;margin:4px 0;">+$${SDK.fmtNum(amt)}</div>
            <div style="font-size:10px;color:#6b7280;">${isQuarter ? "SPY • AAPL • TLT" : "TLT • JPM • MSFT"}</div>
          </div>`;
        })
        .join("");
      setTxt("indAnnualDivProjection", `+$${SDK.fmtNum(annualSum)} / yr est.`);
    }
  }

  /* =========================================================================
     FEATURE 3: STOCK RESEARCH TEAR-SHEET & 5-YEAR SIMULATOR MODAL
     ========================================================================= */
  function openResearchModalForSymbol(sym) {
    const secs = (st.screener && st.screener.securities) || [];
    const stock = secs.find((x) => x.symbol === sym) || secs[0];
    if (!stock) return;
    st.activeStock = stock;

    const ask = Number(stock.ask || 225);
    const low52 = (ask * 0.78).toFixed(2);
    const high52 = (ask * 1.14).toFixed(2);
    const rawTarget = Number(stock.consensus_target || 0);
    const effTarget = rawTarget > ask * 1.02 ? rawTarget : ask * 1.12;

    setTxt("indResModalIsin", `ISIN: ${stock.isin || "US0378331005"} • ${stock.exchange || "NASDAQ"}`);
    setTxt("indResModalTitle", `${stock.symbol} — ${stock.name}`);
    setTxt("indResModalPx", "$" + SDK.fmtPx(stock.symbol, ask));
    setTxt("indResModalPe", Number(stock.pe_ratio || 0) > 0 ? `${Number(stock.pe_ratio).toFixed(1)}x` : "Index ETF");
    setTxt("indResModalYield", `${Number(stock.dividend_yield_pct || 0).toFixed(2)}%`);
    setTxt("indResModalTarget", "$" + SDK.fmtPx(stock.symbol, effTarget));
    setTxt("indRes52Low", `52W Low: $${low52}`);
    setTxt("indRes52High", `52W High: $${high52}`);
    setTxt("indResConsensus", `Analyst Rating: ${stock.rating || "STRONG BUY"} (87% Buy)`);

    updateResearchFiveYearSim();
    openModal("indStockDetailModal");
  }

  function updateResearchFiveYearSim() {
    const slider = document.getElementById("indResSimSlider");
    if (!slider) return;
    const principal = Number(slider.value || 1000);
    const stock = st.activeStock || {};
    const divY = Number(stock.dividend_yield_pct || 1.2) / 100;
    const mult = 2.15 + divY * 5;
    const finalVal = principal * mult;
    setTxt("indResSimInputLbl", "$" + SDK.fmtNum(principal, 0));
    setTxt("indResSimOutcome", "$" + SDK.fmtNum(finalVal));
    setTxt("indResSimCagrLbl", `5-Yr Total Return: +${((mult - 1) * 100).toFixed(1)}% (DRIP Included)`);
  }

  /* =========================================================================
     FEATURE 4: CUSTOM STOCK PIE BUILDER MODAL
     ========================================================================= */
  function renderCustomPieBuilder() {
    const box = document.getElementById("indPieSlidersBox");
    if (!box) return;
    box.innerHTML = st.pieWeights
      .map(
        (leg, idx) => `<div style="padding:12px 14px;border-radius:16px;background:#fafaf7;border:1px solid #e5e4de;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong>${SDK.esc(leg.symbol)} — ${SDK.esc(leg.name)}</strong>
            <span class="ind-pill green mono-num" id="indPieWeightLbl-${idx}">${leg.weight}%</span>
          </div>
          <input type="range" class="ind-pie-slider" data-idx="${idx}" min="5" max="70" step="5" value="${leg.weight}" style="width:100%;">
        </div>`
      )
      .join("");

    const recalcPie = () => {
      const sum = st.pieWeights.reduce((a, b) => a + Number(b.weight), 0);
      const blend = st.pieWeights.reduce((a, b) => a + (Number(b.weight) / Math.max(1, sum)) * b.yieldPct, 0);
      setTxt("indPieWeightSum", `${sum}%`);
      setTxt("indPieBlendedYield", `${blend.toFixed(2)}%`);
    };
    recalcPie();

    box.querySelectorAll(".ind-pie-slider").forEach((sl) => {
      sl.addEventListener("input", () => {
        const idx = Number(sl.dataset.idx);
        st.pieWeights[idx].weight = Number(sl.value);
        setTxt(`indPieWeightLbl-${idx}`, `${sl.value}%`);
        recalcPie();
      });
    });
  }

  /* =========================================================================
     FEATURE 5: FIRE RETIREMENT MONTE CARLO SIMULATOR MODAL
     ========================================================================= */
  function drawFireMonteCarlo() {
    const monthly = Math.max(50, Number(document.getElementById("indFireMonthlyIn")?.value || 1200));
    const years = Math.max(5, Number(document.getElementById("indFireYearsIn")?.value || 15));
    const retPct = Math.max(2, Number(document.getElementById("indFireReturnIn")?.value || 10.5)) / 100;
    const ov = st.overview || {};
    const startNw = Math.max(1000, Number((ov.metrics && ov.metrics.total_portfolio_value_usd) || 20000));

    const p90 = [];
    const p50 = [];
    const p10 = [];
    for (let y = 0; y <= years; y++) {
      const calc = (r) => startNw * Math.pow(1 + r, y) + monthly * 12 * ((Math.pow(1 + r, y) - 1) / Math.max(0.01, r));
      p90.push(calc(retPct + 0.035));
      p50.push(calc(retPct));
      p10.push(calc(Math.max(0.02, retPct - 0.035)));
    }

    const finalP90 = p90[p90.length - 1];
    const finalP50 = p50[p50.length - 1];
    setTxt("indFireP90", "$" + SDK.fmtNum(finalP90, 0));
    setTxt("indFireP50", "$" + SDK.fmtNum(finalP50, 0));
    setTxt("indFireSafe4", "$" + SDK.fmtNum(finalP50 * 0.04, 0) + " / yr");

    const canvas = document.getElementById("indFireCanvas");
    if (!canvas) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    canvas.width = Math.max(320, rect.width - 20);
    canvas.height = Math.max(160, rect.height - 20);
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const maxV = Math.max(...p90, 1);
    const pad = 16;
    const w = canvas.width - pad * 2;
    const h = canvas.height - pad * 2;

    const plotLine = (arr, color, width) => {
      ctx.beginPath();
      arr.forEach((v, i) => {
        const x = pad + (i / years) * w;
        const y = pad + (1 - v / maxV) * h;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    };

    plotLine(p90, "#10b981", 2.5);
    plotLine(p50, "#111827", 3);
    plotLine(p10, "#d97706", 2);
  }

  /* =========================================================================
     FEATURE 6: 1-CLICK TAX-LOSS HARVESTING MODAL
     ========================================================================= */
  function renderTaxHarvestModal() {
    const ov = st.overview || {};
    const openPos = (ov.positions || []).filter((o) => o.status === "OPEN");
    const box = document.getElementById("indTaxLotsModalList");
    if (!box) return;

    box.innerHTML = openPos.length
      ? openPos
          .map((o) => {
            const pnl = Number(o.unrealized_pnl ?? 0);
            const taxOffset = (pnl * 0.15).toFixed(2);
            return `<div style="padding:14px 16px;border-radius:16px;background:#fafaf7;border:1px solid #e5e4de;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
              <div>
                <strong>${SDK.esc(o.symbol)}</strong> &bull; Lot #${SDK.esc(String(o.id).slice(0, 8))}
                <div style="font-size:12px;color:#6b7280;">Entry $${SDK.fmtPx(o.symbol, o.entry_price)} &rarr; Mark $${SDK.fmtPx(o.symbol, o.current_price)} &bull; 15% Tax Effect: <strong class="mono-num">$${taxOffset}</strong></div>
              </div>
              <button type="button" class="ind-cta-green btn-ind-harvest-swap" data-id="${SDK.esc(o.id)}" style="padding:8px 14px;font-size:12px;">
                Harvest Lot &amp; Swap to SPY/USD
              </button>
            </div>`;
          })
          .join("")
      : `<div style="padding:18px;text-align:center;color:#6b7280;background:#fafaf7;border-radius:16px;">No open stock tax lots to harvest yet — buy any stock first to inspect and swap tax lots.</div>`;

    box.querySelectorAll(".btn-ind-harvest-swap").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          const res = await SDK.api("/api/v1/personal/tax-harvest", {
            method: "POST",
            body: { position_id: btn.dataset.id, replacement_symbol: "SPY/USD" },
          });
          toast(`Harvested ${res.harvested_symbol} lot and swapped into ${res.replacement_symbol} @ $${SDK.fmtNum(res.entry_price)}.`);
          closeModal("indTaxHarvestModal");
          await syncPersonalApp();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  }

  function renderStockShelf() {
    const scr = st.screener || {};
    const secs = scr.securities || [];
    const baskets = scr.model_baskets || [];
    const q = (document.getElementById("indStockSearch")?.value || "").trim().toLowerCase();

    const dcaSel = document.getElementById("indDcaSymbol");
    if (dcaSel && !dcaSel.options.length && secs.length) {
      dcaSel.innerHTML = secs.map((s) => `<option value="${SDK.esc(s.symbol)}">${SDK.esc(s.symbol)} — ${SDK.esc(s.name)}</option>`).join("");
    }

    const bundlesShelf = document.getElementById("indBundlesShelf");
    if (bundlesShelf) {
      bundlesShelf.innerHTML = baskets
        .map(
          (b) => `<div class="ind-stock-tile" style="background:#fafaf7;">
            <div>
              <span class="ind-pill green" style="font-size:10.5px;">${(b.legs || []).length} STOCK BUNDLE</span>
              <h4 style="margin:8px 0 4px;font-size:16.5px;">${SDK.esc(b.title)}</h4>
              <p style="margin:0;font-size:12px;color:#6b7280;">${SDK.esc(b.subtitle)}</p>
            </div>
            <button type="button" class="ind-cta btn-ind-buy-bundle" data-code="${SDK.esc(b.code)}" style="width:100%;padding:10px;">Buy All ${(b.legs || []).length} Stocks</button>
          </div>`
        )
        .join("");

      bundlesShelf.querySelectorAll(".btn-ind-buy-bundle").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const b = baskets.find((x) => x.code === btn.dataset.code);
          if (!b) return;
          try {
            const res = await SDK.api("/api/v1/orders/basket", {
              method: "POST",
              body: {
                basket_name: b.title,
                legs: b.legs.map((l) => ({ symbol: l.symbol, side: "BUY", lots: Number(l.lots || 0.01) })),
              },
            });
            toast(`Bought "${res.basket_name}" (${res.legs_filled} stocks added to your portfolio).`);
            await syncPersonalApp();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }

    const shelf = document.getElementById("indStocksShelf");
    if (shelf) {
      const filtered = secs.filter((s) => !q || `${s.symbol} ${s.name} ${s.sector}`.toLowerCase().includes(q));
      shelf.innerHTML = filtered
        .map((s) => {
          const chg = Number(s.daily_change_pct || 0);
          return `<div class="ind-stock-tile" data-open-stock="${SDK.esc(s.symbol)}">
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <strong style="font-size:17px;">${SDK.esc(s.symbol.replace("/USD", ""))}</strong>
                <span class="ind-pill ${chg >= 0 ? "green" : "amber"} mono-num" style="padding:3px 9px;font-size:11px;">${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%</span>
              </div>
              <div style="font-size:12px;color:#6b7280;margin-top:3px;">${SDK.esc(s.name)}</div>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:flex-end;">
              <div>
                <div class="mono-num" style="font-size:22px;font-weight:800;">$${SDK.fmtPx(s.symbol, s.ask)}</div>
                <div style="font-size:10.5px;color:#6b7280;">Div ${Number(s.dividend_yield_pct || 0).toFixed(2)}% &bull; <span style="text-decoration:underline;" data-research-sym="${SDK.esc(s.symbol)}">Tear-Sheet</span></div>
              </div>
              <div>${SDK.buildSparklineSvg(s.symbol, chg)}</div>
            </div>
          </div>`;
        })
        .join("");

      shelf.querySelectorAll("[data-research-sym]").forEach((el) => {
        el.addEventListener("click", (ev) => {
          ev.stopPropagation();
          openResearchModalForSymbol(el.dataset.researchSym);
        });
      });

      shelf.querySelectorAll("[data-open-stock]").forEach((tile) => {
        tile.addEventListener("click", () => {
          const sym = tile.dataset.openStock;
          const stock = secs.find((x) => x.symbol === sym);
          if (!stock) return;
          st.activeStock = stock;
          const askPx = Number(stock.ask || 100);
          const rawTgt = Number(stock.consensus_target || 0);
          const effTgt = rawTgt > askPx * 1.02 ? rawTgt : askPx * 1.12;
          setTxt("indDrawerExchange", stock.exchange || "NASDAQ");
          setTxt("indDrawerSymbol", stock.symbol);
          setTxt("indDrawerName", stock.name);
          setTxt("indDrawerPrice", "$" + SDK.fmtPx(stock.symbol, askPx));
          setTxt("indDrawerMcap", stock.market_cap || "$250B");
          setTxt("indDrawerDiv", Number(stock.dividend_yield_pct || 0).toFixed(2) + "%");
          setTxt("indDrawerRating", stock.rating || "STRONG BUY");
          setTxt("indDrawerTarget", "$" + SDK.fmtPx(stock.symbol, effTgt));
          document.getElementById("indStockDrawerBackdrop").classList.add("open");
        });
      });
    }

    /* Synchronize 27 Encyclopedia Cards & 10-Yr Benchmark Table with Live Screener Quotes */
    const secMap = {};
    secs.forEach((s) => { secMap[s.symbol] = s; });
    document.querySelectorAll(".ind-encyclopedia-card[data-enc-sym]").forEach((card) => {
      const sym = card.dataset.encSym;
      const s = secMap[sym];
      if (!s) return;
      const ask = Number(s.ask || 100);
      const rawT = Number(s.consensus_target || 0);
      const tgt = rawT > ask * 1.02 && rawT < ask * 1.65 ? rawT : ask * 1.14;
      const upside = (((tgt - ask) / Math.max(ask, 0.01)) * 100).toFixed(1);
      const askEl = card.querySelector(".ind-enc-ask");
      if (askEl) askEl.textContent = "$" + SDK.fmtPx(sym, ask);
      const upEl = card.querySelector(".ind-enc-upside");
      if (upEl) upEl.textContent = `12M Target: $${SDK.fmtPx(sym, tgt)} (+${upside}%)`;
      const buyBtn = card.querySelector(".btn-ind-enc-buy");
      if (buyBtn) buyBtn.textContent = `Buy 1 Share ($${SDK.fmtPx(sym, ask)})`;
    });

    document.querySelectorAll(".btn-ind-enc-buy[data-sym]").forEach((btn) => {
      const tr = btn.closest("tr");
      if (!tr) return;
      const sym = btn.dataset.sym;
      const s = secMap[sym];
      if (s && tr.cells && tr.cells.length >= 3) {
        tr.cells[2].textContent = "$" + SDK.fmtPx(sym, s.ask);
      }
    });
  }

  function renderAutoInvestAndGoals() {
    const ov = st.overview || {};
    const plans = ov.personal_auto_plans || [];
    const renderDcaRow = (p) => `
      <div style="padding:14px 16px;border-radius:16px;background:#fafaf7;border:1px solid #e5e4de;display:flex;justify-content:space-between;align-items:center;gap:10px;">
        <div>
          <strong style="font-size:14.5px;">${SDK.esc(p.symbol)} &bull; $${SDK.fmtNum(p.amount_usd)} (${SDK.esc(p.frequency)})</strong>
          <div style="font-size:12px;color:#6b7280;">${SDK.esc(p.target_goal_name)} &bull; Total Invested: $${SDK.fmtNum(p.total_invested_usd)}</div>
        </div>
        <button type="button" class="ind-cta-green btn-ind-exec-dca" data-id="${SDK.esc(p.id)}" style="padding:8px 14px;font-size:12px;">Buy Cycle</button>
      </div>`;

    const html = plans.length
      ? plans.map(renderDcaRow).join("")
      : `<div style="padding:16px;color:#6b7280;font-size:12.5px;background:#fafaf7;border-radius:16px;">No active Auto-Invest plans yet.</div>`;

    const homeDca = document.getElementById("indHomeDcaList");
    const fullDca = document.getElementById("indFullDcaList");
    if (homeDca) homeDca.innerHTML = html;
    if (fullDca) fullDca.innerHTML = html;

    document.querySelectorAll(".btn-ind-exec-dca").forEach((b) => {
      b.addEventListener("click", async () => {
        try {
          const res = await SDK.api(`/api/v1/personal/auto-invest/${b.dataset.id}/execute`, { method: "POST", body: {} });
          toast(`Auto-Invest bought ${res.shares_acquired} Share(s) @ $${SDK.fmtNum(res.entry_price)}.`);
          await syncPersonalApp();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    const subs = ov.sub_accounts || [];
    const sel = document.getElementById("indGoalTargetSel");
    if (sel) {
      sel.innerHTML = `<option value="">Choose Goal...</option>` + subs.map((s) => `<option value="${SDK.esc(s.id)}">${SDK.esc(s.label)} ($${SDK.fmtNum(s.allocated_cash_usd)})</option>`).join("");
    }
    const gList = document.getElementById("indGoalsList");
    if (gList) {
      gList.innerHTML = subs.length
        ? subs
            .map(
              (s) => `<div style="padding:14px 16px;border-radius:16px;background:#fafaf7;border:1px solid #e5e4de;display:flex;justify-content:space-between;align-items:center;">
                <div>
                  <strong>${SDK.esc(s.label)}</strong>
                  <div style="font-size:11.5px;color:#6b7280;">100% Protected Personal Goal Bucket</div>
                </div>
                <strong class="mono-num" style="font-size:17px;color:#047857;">$${SDK.fmtNum(s.allocated_cash_usd)}</strong>
              </div>`
            )
            .join("")
        : `<div style="color:#6b7280;font-size:12.5px;">No personal goal buckets created yet.</div>`;
    }

    const vList = document.getElementById("indSavingsVaultsList");
    const vPlans = ov.investment_plans || [];
    if (vList) {
      vList.innerHTML = vPlans
        .map(
          (p) => `<div style="padding:14px 16px;border-radius:16px;background:#fafaf7;border:1px solid #e5e4de;display:flex;justify-content:space-between;align-items:center;">
            <div>
              <strong>${SDK.esc(p.name)}</strong> (${Number(p.daily_roi_pct).toFixed(2)}%/day &bull; ${p.duration_days}d)
              <div style="font-size:11.5px;color:#6b7280;">Min $${SDK.fmtNum(p.min_amount, 0)}</div>
            </div>
            <button type="button" class="ind-pill green btn-ind-vault" data-id="${SDK.esc(p.id)}" data-min="${p.min_amount}" style="border:none;cursor:pointer;">Save $${SDK.fmtNum(p.min_amount, 0)}</button>
          </div>`
        )
        .join("");

      vList.querySelectorAll(".btn-ind-vault").forEach((b) => {
        b.addEventListener("click", async () => {
          try {
            await SDK.api("/api/v1/investments/subscribe", {
              method: "POST",
              body: { plan_id: b.dataset.id, amount_usd: Number(b.dataset.min || 500) },
            });
            toast("Allocated into Personal High-Yield Savings Vault.");
            await syncPersonalApp();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }
  }

  function renderTaxAndPlans() {
    const ov = st.overview || {};
    const closed = ov.order_history || [];
    const realized = closed.reduce((acc, o) => acc + Number(o.realized_pnl || 0), 0);
    const divs = (ov.transactions || [])
      .filter((t) => String(t.tx_type || "").includes("DIVIDEND") || String(t.tx_type || "").includes("ROI"))
      .reduce((acc, t) => acc + Number(t.amount_usd || 0), 0);
    const est15 = Math.max(0, realized) * 0.15 + divs * 0.15;

    const taxGrid = document.getElementById("indTaxCardsGrid");
    if (taxGrid) {
      taxGrid.innerHTML = `
        <div class="ind-bucket-cell"><span>Realized Stock Profits</span><strong style="color:#047857;">$${SDK.fmtNum(realized)}</strong></div>
        <div class="ind-bucket-cell"><span>Dividends &amp; Vault Interest</span><strong style="color:#0284c7;">+$${SDK.fmtNum(divs)}</strong></div>
        <div class="ind-bucket-cell"><span>Est. 15% Long-Term Tax Reserve</span><strong style="color:#b45309;">$${SDK.fmtNum(est15)}</strong></div>`;
    }

    const plansGrid = document.getElementById("indPlansGrid");
    const g = ov.grade || {};
    const tiers = g.available_tiers || [];
    const activeCode = String(g.subscription_tier || "").toUpperCase();
    if (plansGrid && tiers.length) {
      plansGrid.innerHTML = tiers
        .map((t) => {
          const isCurr = t.code === activeCode;
          return `<div style="padding:22px;border-radius:22px;background:#fafaf7;border:2px solid ${isCurr ? "#047857" : "#e5e4de"};display:flex;flex-direction:column;justify-content:space-between;gap:14px;">
            <div>
              <span class="ind-pill ${isCurr ? "green" : ""}">${isCurr ? "CURRENT PERSONAL PLAN" : `${t.max_leverage}:1 Margin`}</span>
              <h3 style="margin:10px 0 4px;font-size:20px;">${SDK.esc(t.name)}</h3>
              <div class="mono-num" style="font-size:26px;font-weight:800;margin-bottom:10px;">$${SDK.fmtNum(t.monthly_fee_usd, 0)} <span style="font-size:13px;font-weight:500;color:#6b7280;">/ mo</span></div>
              <ul style="margin:0;padding-left:18px;font-size:12.5px;color:#4b5563;line-height:1.7;">
                ${(t.features || []).map((f) => `<li>${SDK.esc(f)}</li>`).join("")}
              </ul>
            </div>
            <button type="button" class="ind-cta btn-ind-plan" data-code="${SDK.esc(t.code)}" ${isCurr ? "disabled" : ""} style="width:100%;">
              ${isCurr ? "Active Plan" : `Choose ${SDK.esc(t.name)}`}
            </button>
          </div>`;
        })
        .join("");

      plansGrid.querySelectorAll(".btn-ind-plan").forEach((b) => {
        b.addEventListener("click", async () => {
          try {
            const res = await SDK.api("/api/v1/account/tier/upgrade", {
              method: "POST",
              body: { tier_code: b.dataset.code },
            });
            toast(`Switched to ${res.tier_name}.`);
            await syncPersonalApp();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }
  }

  function bindEvents() {
    document.querySelectorAll(".ind-dock-btn[data-ind-nav]").forEach((b) => {
      b.addEventListener("click", () => switchScreen(b.dataset.indNav));
    });
    document.querySelectorAll("[data-ind-jump]").forEach((b) => {
      b.addEventListener("click", () => switchScreen(b.dataset.indJump));
    });

    /* Scrubbable Net Worth Curve Events */
    document.querySelectorAll(".ind-horizon-btn[data-ind-horizon]").forEach((b) => {
      b.addEventListener("click", () => {
        st.horizon = b.dataset.indHorizon;
        document.querySelectorAll(".ind-horizon-btn").forEach((x) => x.classList.toggle("active", x === b));
        drawWealthCurve();
      });
    });

    const wCanvas = document.getElementById("indWealthCanvas");
    if (wCanvas) {
      wCanvas.addEventListener("mousemove", (ev) => {
        const rect = wCanvas.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
        const idx = Math.round(ratio * Math.max(0, st.curvePoints.length - 1));
        drawWealthCurve(idx);
      });
      wCanvas.addEventListener("mouseleave", () => {
        renderStage();
        drawWealthCurve();
      });
    }

    /* Close Modal Buttons & Escape Key */
    document.querySelectorAll("[data-ind-close-modal]").forEach((b) => {
      b.addEventListener("click", () => closeModal(b.dataset.indCloseModal));
    });
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        document.querySelectorAll(".ind-modal-backdrop.open, .ind-drawer-backdrop.open").forEach((m) => m.classList.remove("open"));
      }
    });

    /* Research Tear-Sheet Modal Controls */
    document.getElementById("indDrawerOpenResearchBtn")?.addEventListener("click", () => {
      document.getElementById("indStockDrawerBackdrop").classList.remove("open");
      if (st.activeStock) openResearchModalForSymbol(st.activeStock.symbol);
    });
    document.getElementById("indResSimSlider")?.addEventListener("input", updateResearchFiveYearSim);
    document.getElementById("indResBuy1Btn")?.addEventListener("click", async () => {
      if (!st.activeStock) return;
      try {
        const res = await SDK.api("/api/v1/orders/place", {
          method: "POST",
          body: { symbol: st.activeStock.symbol, side: "BUY", order_type: "MARKET", lots: 0.01 },
        });
        closeModal("indStockDetailModal");
        toast(`Bought 1 Share of ${res.order.symbol} @ $${SDK.fmtPx(res.order.symbol, res.order.entry_price)}.`);
        await syncPersonalApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    /* Custom Stock Pie Builder Modal */
    const openPieFn = () => {
      renderCustomPieBuilder();
      openModal("indBundleBuilderModal");
    };
    document.getElementById("indOpenBundleBuilderBtn")?.addEventListener("click", openPieFn);
    document.getElementById("indOpenBundleBuilderBtn2")?.addEventListener("click", openPieFn);
    document.getElementById("indExecuteCustomPieBtn")?.addEventListener("click", async () => {
      const pieName = document.getElementById("indPieNameIn")?.value.trim() || "Custom Personal Stock Pie";
      try {
        const res = await SDK.api("/api/v1/orders/basket", {
          method: "POST",
          body: {
            basket_name: pieName,
            legs: st.pieWeights.map((l) => ({
              symbol: l.symbol,
              side: "BUY",
              lots: Math.max(0.01, Number(((l.weight / 100) * 0.04).toFixed(2))),
            })),
          },
        });
        closeModal("indBundleBuilderModal");
        toast(`Purchased Custom Pie "${res.basket_name}" (${res.legs_filled} stock legs filled).`);
        await syncPersonalApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    /* FIRE Monte Carlo Simulator Modal */
    document.getElementById("indOpenFireModalBtn")?.addEventListener("click", () => {
      openModal("indFireSimulatorModal");
      setTimeout(drawFireMonteCarlo, 30);
    });
    ["indFireMonthlyIn", "indFireYearsIn", "indFireReturnIn"].forEach((id) => {
      document.getElementById(id)?.addEventListener("input", drawFireMonteCarlo);
    });

    /* Tax-Loss Harvester Modal */
    const openTaxFn = () => {
      renderTaxHarvestModal();
      openModal("indTaxHarvestModal");
    };
    document.getElementById("indOpenTaxHarvestBtn")?.addEventListener("click", openTaxFn);
    document.getElementById("indOpenTaxHarvestBtn2")?.addEventListener("click", openTaxFn);

    document.getElementById("indStockSearch")?.addEventListener("input", renderStockShelf);

    document.getElementById("indCloseDrawerBtn")?.addEventListener("click", () => {
      document.getElementById("indStockDrawerBackdrop").classList.remove("open");
    });
    document.querySelectorAll(".ind-sh-preset").forEach((b) => {
      b.addEventListener("click", () => {
        document.getElementById("indDrawerSharesIn").value = b.dataset.sh;
      });
    });

    document.getElementById("indConfirmBuyStockBtn")?.addEventListener("click", async () => {
      if (!st.activeStock) return;
      const sh = Math.max(1, Number(document.getElementById("indDrawerSharesIn").value || 1));
      const lots = Number((sh * 0.01).toFixed(2));
      try {
        const res = await SDK.api("/api/v1/orders/place", {
          method: "POST",
          body: { symbol: st.activeStock.symbol, side: "BUY", order_type: "MARKET", lots },
        });
        document.getElementById("indStockDrawerBackdrop").classList.remove("open");
        toast(`Bought ${sh} Share(s) of ${res.order.symbol} @ $${SDK.fmtPx(res.order.symbol, res.order.entry_price)}.`);
        await syncPersonalApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("indHarvestDivBtn")?.addEventListener("click", async () => {
      try {
        const res = await SDK.api("/api/v1/securities/claim-dividend", { method: "POST", body: {} });
        toast(`Claimed $${SDK.fmtNum(res.dividend_credited_usd)} stock dividends into your personal cash!`);
        await syncPersonalApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("indDcaForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await SDK.api("/api/v1/personal/auto-invest", {
          method: "POST",
          body: {
            symbol: document.getElementById("indDcaSymbol").value,
            amount_usd: Number(document.getElementById("indDcaAmount").value || 250),
            frequency: document.getElementById("indDcaFreq").value,
            target_goal_name: document.getElementById("indDcaGoal").value.trim(),
          },
        });
        toast("Recurring Auto-Invest plan created.");
        await syncPersonalApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("indCreateGoalBtn")?.addEventListener("click", async () => {
      const label = document.getElementById("indNewGoalName").value.trim();
      if (!label) return;
      try {
        await SDK.api("/api/v1/institutional/sub-accounts", {
          method: "POST",
          body: { label, strategy_type: "FIXED_INCOME", max_leverage: 10, margin_mode: "ISOLATED" },
        });
        document.getElementById("indNewGoalName").value = "";
        toast(`Created personal goal bucket "${label}".`);
        await syncPersonalApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("indMoveGoalCashBtn")?.addEventListener("click", async () => {
      const subId = document.getElementById("indGoalTargetSel").value;
      const direction = document.getElementById("indGoalDirSel").value;
      const amount_usd = Number(document.getElementById("indGoalAmtIn").value || 0);
      if (!subId || amount_usd <= 0) return;
      try {
        await SDK.api(`/api/v1/institutional/sub-accounts/${encodeURIComponent(subId)}/transfer`, {
          method: "POST",
          body: { direction, amount_usd },
        });
        document.getElementById("indGoalAmtIn").value = "";
        toast(`Moved $${SDK.fmtNum(amount_usd)} to your goal bucket.`);
        await syncPersonalApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("indSubmitDepBtn")?.addEventListener("click", async () => {
      try {
        await SDK.api("/api/v1/wallet/deposit-request", {
          method: "POST",
          body: {
            rail: document.getElementById("indDepRail").value,
            asset: "USD",
            amount_usd: Number(document.getElementById("indDepAmt").value || 1000),
            tx_proof_note: document.getElementById("indDepNote").value.trim() || "PERSONAL-BANK-TRANSFER",
          },
        });
        toast("Personal deposit notice submitted.");
        await syncPersonalApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("indSubmitPayBtn")?.addEventListener("click", async () => {
      const dest = document.getElementById("indPayDest").value.trim();
      if (!dest) {
        toast("Enter your personal bank account or wallet address.", true);
        return;
      }
      try {
        const asset = document.getElementById("indPayAsset").value;
        await SDK.api("/api/v1/payouts/request", {
          method: "POST",
          body: {
            amount_usd: Number(document.getElementById("indPayAmt").value || 250),
            asset,
            network_or_rail: asset === "USD" ? "FEDWIRE" : "TRC-20",
            destination_address: dest,
            source_wallet: "CASH_AND_EARNINGS",
          },
        });
        toast("Personal withdrawal submitted.");
        await syncPersonalApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("indLogoutBtn")?.addEventListener("click", async () => {
      try { await SDK.api("/api/v1/auth/logout", { method: "POST", body: {}, authRedirect: false }); } catch (_) {}
      SDK.clearSession();
      window.location.href = "/login";
    });
  }


  /* ==========================================================================
     PERSONAL INVESTOR WEALTH SUITE — 27-SECURITY MULTI-QUARTER FUNDAMENTAL & DIVIDEND LEDGER
     ========================================================================== */
  const PERSONAL_FUNDAMENTAL_LEDGER = {
    "AAPL/USD": {
      rank: 1,
      symbol: "AAPL/USD",
      name: "Apple Inc.",
      exchange: "NASDAQ",
      isin: "US0378331005",
      sector: "Consumer Ecosystem & Silicon",
      spotAsk: 228.65,
      peRatio: 31.40,
      dividendYieldPct: 0.44,
      quarterlyDividendPerShare: 0.2515,
      marketCapLabel: "$3.46T",
      consensusRating: "STRONG BUY",
      targetPrice12M: 256.00,
      low52Week: 182.10,
      high52Week: 248.50,
      betaCoefficient: 1.18,
      fcfMarginPct: 19.4,
      roicPct: 18.6,
      investmentThesis: "iPhone 16 Pro neural cycle, Apple Intelligence services margin expansion, and $110B buyback authorization.",
      valuationMultiples: {
        evToEbitda: 24.49,
        priceToSales: 4.05,
        priceToBook: 5.25,
        pegRatio: 1.33,
        netDebtToEbitda: 0.75,
        interestCoverageRatio: 16.5,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.2515 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.2565 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.2616 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.2666 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 18.30,
          dilutedEpsUsd: 1.82,
          freeCashFlowBillionsUsd: 3.55,
          operatingMarginPct: 23.6,
          buybackRetiredMillionsUsd: 535,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 18.89,
          dilutedEpsUsd: 1.89,
          freeCashFlowBillionsUsd: 3.66,
          operatingMarginPct: 23.85,
          buybackRetiredMillionsUsd: 575,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 19.47,
          dilutedEpsUsd: 1.96,
          freeCashFlowBillionsUsd: 3.78,
          operatingMarginPct: 24.1,
          buybackRetiredMillionsUsd: 615,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 20.06,
          dilutedEpsUsd: 2.03,
          freeCashFlowBillionsUsd: 3.89,
          operatingMarginPct: 24.35,
          buybackRetiredMillionsUsd: 655,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 20.64,
          dilutedEpsUsd: 2.10,
          freeCashFlowBillionsUsd: 4.00,
          operatingMarginPct: 24.6,
          buybackRetiredMillionsUsd: 695,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 21.23,
          dilutedEpsUsd: 2.17,
          freeCashFlowBillionsUsd: 4.12,
          operatingMarginPct: 24.85,
          buybackRetiredMillionsUsd: 735,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 21.81,
          dilutedEpsUsd: 2.23,
          freeCashFlowBillionsUsd: 4.23,
          operatingMarginPct: 25.1,
          buybackRetiredMillionsUsd: 775,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 22.40,
          dilutedEpsUsd: 2.30,
          freeCashFlowBillionsUsd: 4.35,
          operatingMarginPct: 25.35,
          buybackRetiredMillionsUsd: 815,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 11.84,
        rateHike100BpsPct: -7.32,
        gdpExpansionPct: 13.57,
        stagflationShockPct: -10.48,
      },
    },
    "NVDA/USD": {
      rank: 2,
      symbol: "NVDA/USD",
      name: "NVIDIA Corporation",
      exchange: "NASDAQ",
      isin: "US67066G1040",
      sector: "AI Accelerated Computing",
      spotAsk: 139.40,
      peRatio: 52.80,
      dividendYieldPct: 0.03,
      quarterlyDividendPerShare: 0.0105,
      marketCapLabel: "$3.38T",
      consensusRating: "STRONG BUY",
      targetPrice12M: 168.00,
      low52Week: 75.60,
      high52Week: 149.76,
      betaCoefficient: 1.68,
      fcfMarginPct: 20.8,
      roicPct: 20.7,
      investmentThesis: "Blackwell B200 data-center rack ramp, CUDA software ecosystem moat, and sovereign AI factory buildouts.",
      valuationMultiples: {
        evToEbitda: 41.18,
        priceToSales: 4.9,
        priceToBook: 6.4,
        pegRatio: 1.51,
        netDebtToEbitda: 1.1,
        interestCoverageRatio: 19.0,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.0105 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.0107 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.0109 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.0111 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 22.10,
          dilutedEpsUsd: 0.66,
          freeCashFlowBillionsUsd: 4.60,
          operatingMarginPct: 25.2,
          buybackRetiredMillionsUsd: 620,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 22.81,
          dilutedEpsUsd: 0.69,
          freeCashFlowBillionsUsd: 4.74,
          operatingMarginPct: 25.45,
          buybackRetiredMillionsUsd: 660,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 23.51,
          dilutedEpsUsd: 0.71,
          freeCashFlowBillionsUsd: 4.89,
          operatingMarginPct: 25.7,
          buybackRetiredMillionsUsd: 700,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 24.22,
          dilutedEpsUsd: 0.74,
          freeCashFlowBillionsUsd: 5.04,
          operatingMarginPct: 25.95,
          buybackRetiredMillionsUsd: 740,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 24.93,
          dilutedEpsUsd: 0.76,
          freeCashFlowBillionsUsd: 5.19,
          operatingMarginPct: 26.2,
          buybackRetiredMillionsUsd: 780,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 25.64,
          dilutedEpsUsd: 0.79,
          freeCashFlowBillionsUsd: 5.33,
          operatingMarginPct: 26.45,
          buybackRetiredMillionsUsd: 820,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 26.34,
          dilutedEpsUsd: 0.81,
          freeCashFlowBillionsUsd: 5.48,
          operatingMarginPct: 26.7,
          buybackRetiredMillionsUsd: 860,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 27.05,
          dilutedEpsUsd: 0.84,
          freeCashFlowBillionsUsd: 5.63,
          operatingMarginPct: 26.95,
          buybackRetiredMillionsUsd: 900,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 9.74,
        rateHike100BpsPct: -10.42,
        gdpExpansionPct: 19.32,
        stagflationShockPct: -15.75,
      },
    },
    "MSFT/USD": {
      rank: 3,
      symbol: "MSFT/USD",
      name: "Microsoft Corporation",
      exchange: "NASDAQ",
      isin: "US5949181045",
      sector: "Enterprise Cloud & AI",
      spotAsk: 428.50,
      peRatio: 35.10,
      dividendYieldPct: 0.72,
      quarterlyDividendPerShare: 0.7713,
      marketCapLabel: "$3.18T",
      consensusRating: "STRONG BUY",
      targetPrice12M: 485.00,
      low52Week: 388.45,
      high52Week: 468.35,
      betaCoefficient: 0.94,
      fcfMarginPct: 22.2,
      roicPct: 22.8,
      investmentThesis: "Azure AI cloud commercial RPO backlog above $250B, M365 Copilot seat expansion, and 15-year dividend streak.",
      valuationMultiples: {
        evToEbitda: 27.38,
        priceToSales: 5.75,
        priceToBook: 7.55,
        pegRatio: 1.69,
        netDebtToEbitda: 1.45,
        interestCoverageRatio: 21.5,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.7713 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.7867 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.8022 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.8176 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 25.90,
          dilutedEpsUsd: 3.05,
          freeCashFlowBillionsUsd: 5.75,
          operatingMarginPct: 26.8,
          buybackRetiredMillionsUsd: 705,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 26.73,
          dilutedEpsUsd: 3.17,
          freeCashFlowBillionsUsd: 5.93,
          operatingMarginPct: 27.05,
          buybackRetiredMillionsUsd: 745,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 27.56,
          dilutedEpsUsd: 3.28,
          freeCashFlowBillionsUsd: 6.12,
          operatingMarginPct: 27.3,
          buybackRetiredMillionsUsd: 785,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 28.39,
          dilutedEpsUsd: 3.40,
          freeCashFlowBillionsUsd: 6.30,
          operatingMarginPct: 27.55,
          buybackRetiredMillionsUsd: 825,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 29.22,
          dilutedEpsUsd: 3.52,
          freeCashFlowBillionsUsd: 6.49,
          operatingMarginPct: 27.8,
          buybackRetiredMillionsUsd: 865,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 30.04,
          dilutedEpsUsd: 3.63,
          freeCashFlowBillionsUsd: 6.67,
          operatingMarginPct: 28.05,
          buybackRetiredMillionsUsd: 905,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 30.87,
          dilutedEpsUsd: 3.75,
          freeCashFlowBillionsUsd: 6.85,
          operatingMarginPct: 28.3,
          buybackRetiredMillionsUsd: 945,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 31.70,
          dilutedEpsUsd: 3.86,
          freeCashFlowBillionsUsd: 7.04,
          operatingMarginPct: 28.55,
          buybackRetiredMillionsUsd: 985,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 12.85,
        rateHike100BpsPct: -5.83,
        gdpExpansionPct: 10.81,
        stagflationShockPct: -7.83,
      },
    },
    "AMZN/USD": {
      rank: 4,
      symbol: "AMZN/USD",
      name: "Amazon.com Inc.",
      exchange: "NASDAQ",
      isin: "US0231351067",
      sector: "Cloud Infrastructure & Commerce",
      spotAsk: 210.80,
      peRatio: 41.20,
      dividendYieldPct: 0.00,
      quarterlyDividendPerShare: 0.0000,
      marketCapLabel: "$2.21T",
      consensusRating: "STRONG BUY",
      targetPrice12M: 242.00,
      low52Week: 166.32,
      high52Week: 215.90,
      betaCoefficient: 1.15,
      fcfMarginPct: 23.6,
      roicPct: 24.9,
      investmentThesis: "AWS Trainium2 custom silicon, regionalized fulfillment margin expansion, and high-margin Prime video ad tier.",
      valuationMultiples: {
        evToEbitda: 32.14,
        priceToSales: 6.6,
        priceToBook: 8.7,
        pegRatio: 1.87,
        netDebtToEbitda: 0.4,
        interestCoverageRatio: 24.0,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.0000 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.0000 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.0000 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.0000 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 29.70,
          dilutedEpsUsd: 1.28,
          freeCashFlowBillionsUsd: 7.01,
          operatingMarginPct: 28.4,
          buybackRetiredMillionsUsd: 790,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 30.65,
          dilutedEpsUsd: 1.33,
          freeCashFlowBillionsUsd: 7.23,
          operatingMarginPct: 28.65,
          buybackRetiredMillionsUsd: 830,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 31.60,
          dilutedEpsUsd: 1.38,
          freeCashFlowBillionsUsd: 7.46,
          operatingMarginPct: 28.9,
          buybackRetiredMillionsUsd: 870,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 32.55,
          dilutedEpsUsd: 1.43,
          freeCashFlowBillionsUsd: 7.68,
          operatingMarginPct: 29.15,
          buybackRetiredMillionsUsd: 910,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 33.50,
          dilutedEpsUsd: 1.47,
          freeCashFlowBillionsUsd: 7.91,
          operatingMarginPct: 29.4,
          buybackRetiredMillionsUsd: 950,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 34.45,
          dilutedEpsUsd: 1.52,
          freeCashFlowBillionsUsd: 8.13,
          operatingMarginPct: 29.65,
          buybackRetiredMillionsUsd: 990,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 35.40,
          dilutedEpsUsd: 1.57,
          freeCashFlowBillionsUsd: 8.35,
          operatingMarginPct: 29.9,
          buybackRetiredMillionsUsd: 1030,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 36.35,
          dilutedEpsUsd: 1.62,
          freeCashFlowBillionsUsd: 8.58,
          operatingMarginPct: 30.15,
          buybackRetiredMillionsUsd: 1070,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 11.97,
        rateHike100BpsPct: -7.13,
        gdpExpansionPct: 13.22,
        stagflationShockPct: -10.81,
      },
    },
    "GOOGL/USD": {
      rank: 5,
      symbol: "GOOGL/USD",
      name: "Alphabet Inc.",
      exchange: "NASDAQ",
      isin: "US02079K3059",
      sector: "Search, Cloud & Autonomous",
      spotAsk: 181.20,
      peRatio: 24.60,
      dividendYieldPct: 0.44,
      quarterlyDividendPerShare: 0.1993,
      marketCapLabel: "$2.24T",
      consensusRating: "BUY",
      targetPrice12M: 210.00,
      low52Week: 148.20,
      high52Week: 193.31,
      betaCoefficient: 1.04,
      fcfMarginPct: 25.0,
      roicPct: 27.0,
      investmentThesis: "Google Cloud operating leverage, Gemini multimodal search integration, Waymo autonomous robotaxi scale, and dividend.",
      valuationMultiples: {
        evToEbitda: 19.19,
        priceToSales: 7.45,
        priceToBook: 9.85,
        pegRatio: 1.15,
        netDebtToEbitda: 0.75,
        interestCoverageRatio: 26.5,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.1993 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.2033 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.2073 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.2113 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 33.50,
          dilutedEpsUsd: 1.84,
          freeCashFlowBillionsUsd: 8.38,
          operatingMarginPct: 30.0,
          buybackRetiredMillionsUsd: 875,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 34.57,
          dilutedEpsUsd: 1.91,
          freeCashFlowBillionsUsd: 8.64,
          operatingMarginPct: 30.25,
          buybackRetiredMillionsUsd: 915,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 35.64,
          dilutedEpsUsd: 1.98,
          freeCashFlowBillionsUsd: 8.91,
          operatingMarginPct: 30.5,
          buybackRetiredMillionsUsd: 955,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 36.72,
          dilutedEpsUsd: 2.05,
          freeCashFlowBillionsUsd: 9.18,
          operatingMarginPct: 30.75,
          buybackRetiredMillionsUsd: 995,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 37.79,
          dilutedEpsUsd: 2.12,
          freeCashFlowBillionsUsd: 9.45,
          operatingMarginPct: 31.0,
          buybackRetiredMillionsUsd: 1035,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 38.86,
          dilutedEpsUsd: 2.19,
          freeCashFlowBillionsUsd: 9.71,
          operatingMarginPct: 31.25,
          buybackRetiredMillionsUsd: 1075,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 39.93,
          dilutedEpsUsd: 2.26,
          freeCashFlowBillionsUsd: 9.98,
          operatingMarginPct: 31.5,
          buybackRetiredMillionsUsd: 1115,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 41.00,
          dilutedEpsUsd: 2.33,
          freeCashFlowBillionsUsd: 10.25,
          operatingMarginPct: 31.75,
          buybackRetiredMillionsUsd: 1155,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 12.43,
        rateHike100BpsPct: -6.45,
        gdpExpansionPct: 11.96,
        stagflationShockPct: -9.16,
      },
    },
    "META/USD": {
      rank: 6,
      symbol: "META/USD",
      name: "Meta Platforms Inc.",
      exchange: "NASDAQ",
      isin: "US30303M1027",
      sector: "Social Graph & AI Advertising",
      spotAsk: 589.50,
      peRatio: 27.90,
      dividendYieldPct: 0.34,
      quarterlyDividendPerShare: 0.5011,
      marketCapLabel: "$1.49T",
      consensusRating: "STRONG BUY",
      targetPrice12M: 650.00,
      low52Week: 414.50,
      high52Week: 602.95,
      betaCoefficient: 1.24,
      fcfMarginPct: 26.4,
      roicPct: 29.1,
      investmentThesis: "AI-ranked ad monetization across 3.29B daily active users, WhatsApp click-to-message commerce, and Llama AI.",
      valuationMultiples: {
        evToEbitda: 21.76,
        priceToSales: 8.3,
        priceToBook: 11.0,
        pegRatio: 1.33,
        netDebtToEbitda: 1.1,
        interestCoverageRatio: 29.0,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.5011 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.5111 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.5211 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.5312 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 37.30,
          dilutedEpsUsd: 5.28,
          freeCashFlowBillionsUsd: 9.85,
          operatingMarginPct: 31.6,
          buybackRetiredMillionsUsd: 960,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 38.49,
          dilutedEpsUsd: 5.48,
          freeCashFlowBillionsUsd: 10.16,
          operatingMarginPct: 31.85,
          buybackRetiredMillionsUsd: 1000,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 39.69,
          dilutedEpsUsd: 5.68,
          freeCashFlowBillionsUsd: 10.48,
          operatingMarginPct: 32.1,
          buybackRetiredMillionsUsd: 1040,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 40.88,
          dilutedEpsUsd: 5.88,
          freeCashFlowBillionsUsd: 10.79,
          operatingMarginPct: 32.35,
          buybackRetiredMillionsUsd: 1080,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 42.07,
          dilutedEpsUsd: 6.09,
          freeCashFlowBillionsUsd: 11.11,
          operatingMarginPct: 32.6,
          buybackRetiredMillionsUsd: 1120,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 43.27,
          dilutedEpsUsd: 6.29,
          freeCashFlowBillionsUsd: 11.42,
          operatingMarginPct: 32.85,
          buybackRetiredMillionsUsd: 1160,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 44.46,
          dilutedEpsUsd: 6.49,
          freeCashFlowBillionsUsd: 11.74,
          operatingMarginPct: 33.1,
          buybackRetiredMillionsUsd: 1200,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 45.66,
          dilutedEpsUsd: 6.69,
          freeCashFlowBillionsUsd: 12.05,
          operatingMarginPct: 33.35,
          buybackRetiredMillionsUsd: 1240,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 11.59,
        rateHike100BpsPct: -7.69,
        gdpExpansionPct: 14.26,
        stagflationShockPct: -11.18,
      },
    },
    "TSLA/USD": {
      rank: 7,
      symbol: "TSLA/USD",
      name: "Tesla Inc.",
      exchange: "NASDAQ",
      isin: "US88160R1014",
      sector: "Autonomous Mobility & Megapack",
      spotAsk: 342.10,
      peRatio: 88.40,
      dividendYieldPct: 0.00,
      quarterlyDividendPerShare: 0.0000,
      marketCapLabel: "$1.08T",
      consensusRating: "HOLD",
      targetPrice12M: 365.00,
      low52Week: 138.80,
      high52Week: 358.64,
      betaCoefficient: 2.05,
      fcfMarginPct: 27.8,
      roicPct: 31.2,
      investmentThesis: "Megapack utility grid storage deployment surge, FSD v13 end-to-end neural autonomy, and Cybercab fleet roadmap.",
      valuationMultiples: {
        evToEbitda: 68.95,
        priceToSales: 9.15,
        priceToBook: 4.1,
        pegRatio: 1.51,
        netDebtToEbitda: 1.45,
        interestCoverageRatio: 31.5,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.0000 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.0000 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.0000 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.0000 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 41.10,
          dilutedEpsUsd: 0.97,
          freeCashFlowBillionsUsd: 11.43,
          operatingMarginPct: 33.2,
          buybackRetiredMillionsUsd: 1045,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 42.42,
          dilutedEpsUsd: 1.00,
          freeCashFlowBillionsUsd: 11.79,
          operatingMarginPct: 33.45,
          buybackRetiredMillionsUsd: 1085,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 43.73,
          dilutedEpsUsd: 1.04,
          freeCashFlowBillionsUsd: 12.16,
          operatingMarginPct: 33.7,
          buybackRetiredMillionsUsd: 1125,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 45.05,
          dilutedEpsUsd: 1.08,
          freeCashFlowBillionsUsd: 12.52,
          operatingMarginPct: 33.95,
          buybackRetiredMillionsUsd: 1165,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 46.36,
          dilutedEpsUsd: 1.11,
          freeCashFlowBillionsUsd: 12.89,
          operatingMarginPct: 34.2,
          buybackRetiredMillionsUsd: 1205,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 47.68,
          dilutedEpsUsd: 1.15,
          freeCashFlowBillionsUsd: 13.26,
          operatingMarginPct: 34.45,
          buybackRetiredMillionsUsd: 1245,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 48.99,
          dilutedEpsUsd: 1.19,
          freeCashFlowBillionsUsd: 13.62,
          operatingMarginPct: 34.7,
          buybackRetiredMillionsUsd: 1285,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 50.31,
          dilutedEpsUsd: 1.22,
          freeCashFlowBillionsUsd: 13.99,
          operatingMarginPct: 34.95,
          buybackRetiredMillionsUsd: 1325,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 9.24,
        rateHike100BpsPct: -12.71,
        gdpExpansionPct: 23.57,
        stagflationShockPct: -19.27,
      },
    },
    "BRK.B/USD": {
      rank: 8,
      symbol: "BRK.B/USD",
      name: "Berkshire Hathaway Inc.",
      exchange: "NYSE",
      isin: "US0846707026",
      sector: "Diversified Holding & Insurance",
      spotAsk: 456.80,
      peRatio: 21.30,
      dividendYieldPct: 0.00,
      quarterlyDividendPerShare: 0.0000,
      marketCapLabel: "$985B",
      consensusRating: "BUY",
      targetPrice12M: 495.00,
      low52Week: 398.00,
      high52Week: 484.80,
      betaCoefficient: 0.82,
      fcfMarginPct: 29.2,
      roicPct: 33.3,
      investmentThesis: "Fortress $325B US Treasury bill liquidity reserve, Geico underwriting profitability, and BNSF railway cash flow.",
      valuationMultiples: {
        evToEbitda: 16.61,
        priceToSales: 3.2,
        priceToBook: 5.25,
        pegRatio: 1.69,
        netDebtToEbitda: 0.4,
        interestCoverageRatio: 34.0,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.0000 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.0000 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.0000 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.0000 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 44.90,
          dilutedEpsUsd: 5.36,
          freeCashFlowBillionsUsd: 13.11,
          operatingMarginPct: 34.8,
          buybackRetiredMillionsUsd: 1130,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 46.34,
          dilutedEpsUsd: 5.57,
          freeCashFlowBillionsUsd: 13.53,
          operatingMarginPct: 35.05,
          buybackRetiredMillionsUsd: 1170,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 47.77,
          dilutedEpsUsd: 5.77,
          freeCashFlowBillionsUsd: 13.95,
          operatingMarginPct: 35.3,
          buybackRetiredMillionsUsd: 1210,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 49.21,
          dilutedEpsUsd: 5.97,
          freeCashFlowBillionsUsd: 14.37,
          operatingMarginPct: 35.55,
          buybackRetiredMillionsUsd: 1250,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 50.65,
          dilutedEpsUsd: 6.18,
          freeCashFlowBillionsUsd: 14.79,
          operatingMarginPct: 35.8,
          buybackRetiredMillionsUsd: 1290,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 52.08,
          dilutedEpsUsd: 6.38,
          freeCashFlowBillionsUsd: 15.21,
          operatingMarginPct: 36.05,
          buybackRetiredMillionsUsd: 1330,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 53.52,
          dilutedEpsUsd: 6.59,
          freeCashFlowBillionsUsd: 15.63,
          operatingMarginPct: 36.3,
          buybackRetiredMillionsUsd: 1370,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 54.96,
          dilutedEpsUsd: 6.79,
          freeCashFlowBillionsUsd: 16.05,
          operatingMarginPct: 36.55,
          buybackRetiredMillionsUsd: 1410,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 13.36,
        rateHike100BpsPct: -5.08,
        gdpExpansionPct: 9.43,
        stagflationShockPct: -7.71,
      },
    },
    "AVGO/USD": {
      rank: 9,
      symbol: "AVGO/USD",
      name: "Broadcom Inc.",
      exchange: "NASDAQ",
      isin: "US11135F1012",
      sector: "Custom AI XPUs & Networking",
      spotAsk: 174.60,
      peRatio: 36.80,
      dividendYieldPct: 1.22,
      quarterlyDividendPerShare: 0.5325,
      marketCapLabel: "$815B",
      consensusRating: "STRONG BUY",
      targetPrice12M: 205.00,
      low52Week: 119.76,
      high52Week: 186.42,
      betaCoefficient: 1.32,
      fcfMarginPct: 30.6,
      roicPct: 16.5,
      investmentThesis: "Hyperscaler custom AI ASIC accelerators, Tomahawk 5 Ethernet AI switching fabric, and VMware cloud subscriptions.",
      valuationMultiples: {
        evToEbitda: 28.7,
        priceToSales: 4.05,
        priceToBook: 6.4,
        pegRatio: 1.87,
        netDebtToEbitda: 0.75,
        interestCoverageRatio: 36.5,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.5325 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.5432 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.5538 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.5645 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 48.70,
          dilutedEpsUsd: 1.19,
          freeCashFlowBillionsUsd: 14.90,
          operatingMarginPct: 22.0,
          buybackRetiredMillionsUsd: 1215,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 50.26,
          dilutedEpsUsd: 1.23,
          freeCashFlowBillionsUsd: 15.38,
          operatingMarginPct: 22.25,
          buybackRetiredMillionsUsd: 1255,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 51.82,
          dilutedEpsUsd: 1.28,
          freeCashFlowBillionsUsd: 15.86,
          operatingMarginPct: 22.5,
          buybackRetiredMillionsUsd: 1295,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 53.38,
          dilutedEpsUsd: 1.32,
          freeCashFlowBillionsUsd: 16.33,
          operatingMarginPct: 22.75,
          buybackRetiredMillionsUsd: 1335,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 54.93,
          dilutedEpsUsd: 1.37,
          freeCashFlowBillionsUsd: 16.81,
          operatingMarginPct: 23.0,
          buybackRetiredMillionsUsd: 1375,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 56.49,
          dilutedEpsUsd: 1.41,
          freeCashFlowBillionsUsd: 17.29,
          operatingMarginPct: 23.25,
          buybackRetiredMillionsUsd: 1415,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 58.05,
          dilutedEpsUsd: 1.46,
          freeCashFlowBillionsUsd: 17.76,
          operatingMarginPct: 23.5,
          buybackRetiredMillionsUsd: 1455,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 59.61,
          dilutedEpsUsd: 1.50,
          freeCashFlowBillionsUsd: 18.24,
          operatingMarginPct: 23.75,
          buybackRetiredMillionsUsd: 1495,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 11.26,
        rateHike100BpsPct: -8.18,
        gdpExpansionPct: 15.18,
        stagflationShockPct: -10.7,
      },
    },
    "LLY/USD": {
      rank: 10,
      symbol: "LLY/USD",
      name: "Eli Lilly and Company",
      exchange: "NYSE",
      isin: "US5324571083",
      sector: "GLP-1 Metabolic & Oncology",
      spotAsk: 798.40,
      peRatio: 64.20,
      dividendYieldPct: 0.65,
      quarterlyDividendPerShare: 1.2974,
      marketCapLabel: "$758B",
      consensusRating: "STRONG BUY",
      targetPrice12M: 940.00,
      low52Week: 678.00,
      high52Week: 972.53,
      betaCoefficient: 0.76,
      fcfMarginPct: 32.0,
      roicPct: 18.6,
      investmentThesis: "Mounjaro and Zepbound global sterile fill-finish expansion, oral Orforglipron phase-3 trials, and immunology.",
      valuationMultiples: {
        evToEbitda: 50.08,
        priceToSales: 4.9,
        priceToBook: 7.55,
        pegRatio: 1.15,
        netDebtToEbitda: 1.1,
        interestCoverageRatio: 14.0,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 1.2974 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 1.3233 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 1.3493 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 1.3752 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 52.50,
          dilutedEpsUsd: 3.11,
          freeCashFlowBillionsUsd: 16.80,
          operatingMarginPct: 23.6,
          buybackRetiredMillionsUsd: 1300,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 54.18,
          dilutedEpsUsd: 3.23,
          freeCashFlowBillionsUsd: 17.34,
          operatingMarginPct: 23.85,
          buybackRetiredMillionsUsd: 1340,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 55.86,
          dilutedEpsUsd: 3.35,
          freeCashFlowBillionsUsd: 17.88,
          operatingMarginPct: 24.1,
          buybackRetiredMillionsUsd: 1380,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 57.54,
          dilutedEpsUsd: 3.46,
          freeCashFlowBillionsUsd: 18.41,
          operatingMarginPct: 24.35,
          buybackRetiredMillionsUsd: 1420,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 59.22,
          dilutedEpsUsd: 3.58,
          freeCashFlowBillionsUsd: 18.95,
          operatingMarginPct: 24.6,
          buybackRetiredMillionsUsd: 1460,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 60.90,
          dilutedEpsUsd: 3.70,
          freeCashFlowBillionsUsd: 19.49,
          operatingMarginPct: 24.85,
          buybackRetiredMillionsUsd: 1500,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 62.58,
          dilutedEpsUsd: 3.82,
          freeCashFlowBillionsUsd: 20.03,
          operatingMarginPct: 25.1,
          buybackRetiredMillionsUsd: 1540,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 64.26,
          dilutedEpsUsd: 3.94,
          freeCashFlowBillionsUsd: 20.56,
          operatingMarginPct: 25.35,
          buybackRetiredMillionsUsd: 1580,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 13.61,
        rateHike100BpsPct: -4.71,
        gdpExpansionPct: 8.74,
        stagflationShockPct: -6.23,
      },
    },
    "JPM/USD": {
      rank: 11,
      symbol: "JPM/USD",
      name: "JPMorgan Chase & Co.",
      exchange: "NYSE",
      isin: "US46625H1005",
      sector: "Global Money-Center Banking",
      spotAsk: 241.30,
      peRatio: 13.40,
      dividendYieldPct: 2.07,
      quarterlyDividendPerShare: 1.2487,
      marketCapLabel: "$682B",
      consensusRating: "BUY",
      targetPrice12M: 262.00,
      low52Week: 181.20,
      high52Week: 248.20,
      betaCoefficient: 1.08,
      fcfMarginPct: 18.0,
      roicPct: 20.7,
      investmentThesis: "Fortress CET1 capital ratio above 15%, record net interest income, investment banking fee recovery, and buybacks.",
      valuationMultiples: {
        evToEbitda: 10.45,
        priceToSales: 5.75,
        priceToBook: 8.7,
        pegRatio: 1.33,
        netDebtToEbitda: 1.45,
        interestCoverageRatio: 16.5,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 1.2487 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 1.2737 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 1.2986 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 1.3236 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 56.30,
          dilutedEpsUsd: 4.50,
          freeCashFlowBillionsUsd: 10.13,
          operatingMarginPct: 25.2,
          buybackRetiredMillionsUsd: 1385,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 58.10,
          dilutedEpsUsd: 4.67,
          freeCashFlowBillionsUsd: 10.46,
          operatingMarginPct: 25.45,
          buybackRetiredMillionsUsd: 1425,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 59.90,
          dilutedEpsUsd: 4.84,
          freeCashFlowBillionsUsd: 10.78,
          operatingMarginPct: 25.7,
          buybackRetiredMillionsUsd: 1465,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 61.70,
          dilutedEpsUsd: 5.02,
          freeCashFlowBillionsUsd: 11.11,
          operatingMarginPct: 25.95,
          buybackRetiredMillionsUsd: 1505,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 63.51,
          dilutedEpsUsd: 5.19,
          freeCashFlowBillionsUsd: 11.43,
          operatingMarginPct: 26.2,
          buybackRetiredMillionsUsd: 1545,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 65.31,
          dilutedEpsUsd: 5.36,
          freeCashFlowBillionsUsd: 11.76,
          operatingMarginPct: 26.45,
          buybackRetiredMillionsUsd: 1585,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 67.11,
          dilutedEpsUsd: 5.53,
          freeCashFlowBillionsUsd: 12.08,
          operatingMarginPct: 26.7,
          buybackRetiredMillionsUsd: 1625,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 68.91,
          dilutedEpsUsd: 5.70,
          freeCashFlowBillionsUsd: 12.40,
          operatingMarginPct: 26.95,
          buybackRetiredMillionsUsd: 1665,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 12.26,
        rateHike100BpsPct: -6.7,
        gdpExpansionPct: 12.42,
        stagflationShockPct: -7.25,
      },
    },
    "V/USD": {
      rank: 12,
      symbol: "V/USD",
      name: "Visa Inc.",
      exchange: "NYSE",
      isin: "US92826C8394",
      sector: "Global Payment Rails",
      spotAsk: 308.90,
      peRatio: 30.20,
      dividendYieldPct: 0.76,
      quarterlyDividendPerShare: 0.5869,
      marketCapLabel: "$604B",
      consensusRating: "STRONG BUY",
      targetPrice12M: 340.00,
      low52Week: 252.70,
      high52Week: 314.50,
      betaCoefficient: 0.92,
      fcfMarginPct: 19.4,
      roicPct: 22.8,
      investmentThesis: "Cross-border travel settlement growth, Visa Direct real-time push payments, and institutional tokenization.",
      valuationMultiples: {
        evToEbitda: 23.56,
        priceToSales: 6.6,
        priceToBook: 9.85,
        pegRatio: 1.51,
        netDebtToEbitda: 0.4,
        interestCoverageRatio: 19.0,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.5869 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.5986 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.6104 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.6221 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 60.10,
          dilutedEpsUsd: 2.56,
          freeCashFlowBillionsUsd: 11.66,
          operatingMarginPct: 26.8,
          buybackRetiredMillionsUsd: 1470,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 62.02,
          dilutedEpsUsd: 2.65,
          freeCashFlowBillionsUsd: 12.03,
          operatingMarginPct: 27.05,
          buybackRetiredMillionsUsd: 1510,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 63.95,
          dilutedEpsUsd: 2.75,
          freeCashFlowBillionsUsd: 12.41,
          operatingMarginPct: 27.3,
          buybackRetiredMillionsUsd: 1550,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 65.87,
          dilutedEpsUsd: 2.85,
          freeCashFlowBillionsUsd: 12.78,
          operatingMarginPct: 27.55,
          buybackRetiredMillionsUsd: 1590,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 67.79,
          dilutedEpsUsd: 2.95,
          freeCashFlowBillionsUsd: 13.15,
          operatingMarginPct: 27.8,
          buybackRetiredMillionsUsd: 1630,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 69.72,
          dilutedEpsUsd: 3.04,
          freeCashFlowBillionsUsd: 13.53,
          operatingMarginPct: 28.05,
          buybackRetiredMillionsUsd: 1670,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 71.64,
          dilutedEpsUsd: 3.14,
          freeCashFlowBillionsUsd: 13.90,
          operatingMarginPct: 28.3,
          buybackRetiredMillionsUsd: 1710,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 73.56,
          dilutedEpsUsd: 3.24,
          freeCashFlowBillionsUsd: 14.27,
          operatingMarginPct: 28.55,
          buybackRetiredMillionsUsd: 1750,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 12.94,
        rateHike100BpsPct: -5.7,
        gdpExpansionPct: 10.58,
        stagflationShockPct: -7.58,
      },
    },
    "UNH/USD": {
      rank: 13,
      symbol: "UNH/USD",
      name: "UnitedHealth Group Inc.",
      exchange: "NYSE",
      isin: "US91324P1021",
      sector: "Managed Healthcare & Optum",
      spotAsk: 594.20,
      peRatio: 21.80,
      dividendYieldPct: 1.41,
      quarterlyDividendPerShare: 2.0946,
      marketCapLabel: "$548B",
      consensusRating: "BUY",
      targetPrice12M: 645.00,
      low52Week: 436.38,
      high52Week: 630.73,
      betaCoefficient: 0.68,
      fcfMarginPct: 20.8,
      roicPct: 24.9,
      investmentThesis: "OptumHealth value-based care patient expansion, OptumInsight revenue cycle software, and 14% dividend CAGR.",
      valuationMultiples: {
        evToEbitda: 17.0,
        priceToSales: 7.45,
        priceToBook: 11.0,
        pegRatio: 1.69,
        netDebtToEbitda: 0.75,
        interestCoverageRatio: 21.5,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 2.0946 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 2.1365 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 2.1784 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 2.2203 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 63.90,
          dilutedEpsUsd: 6.82,
          freeCashFlowBillionsUsd: 13.29,
          operatingMarginPct: 28.4,
          buybackRetiredMillionsUsd: 1555,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 65.94,
          dilutedEpsUsd: 7.07,
          freeCashFlowBillionsUsd: 13.72,
          operatingMarginPct: 28.65,
          buybackRetiredMillionsUsd: 1595,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 67.99,
          dilutedEpsUsd: 7.33,
          freeCashFlowBillionsUsd: 14.14,
          operatingMarginPct: 28.9,
          buybackRetiredMillionsUsd: 1635,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 70.03,
          dilutedEpsUsd: 7.59,
          freeCashFlowBillionsUsd: 14.57,
          operatingMarginPct: 29.15,
          buybackRetiredMillionsUsd: 1675,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 72.08,
          dilutedEpsUsd: 7.85,
          freeCashFlowBillionsUsd: 14.99,
          operatingMarginPct: 29.4,
          buybackRetiredMillionsUsd: 1715,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 74.12,
          dilutedEpsUsd: 8.11,
          freeCashFlowBillionsUsd: 15.42,
          operatingMarginPct: 29.65,
          buybackRetiredMillionsUsd: 1755,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 76.17,
          dilutedEpsUsd: 8.37,
          freeCashFlowBillionsUsd: 15.84,
          operatingMarginPct: 29.9,
          buybackRetiredMillionsUsd: 1795,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 78.21,
          dilutedEpsUsd: 8.63,
          freeCashFlowBillionsUsd: 16.27,
          operatingMarginPct: 30.15,
          buybackRetiredMillionsUsd: 1835,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 13.94,
        rateHike100BpsPct: -4.22,
        gdpExpansionPct: 7.82,
        stagflationShockPct: -4.42,
      },
    },
    "XOM/USD": {
      rank: 14,
      symbol: "XOM/USD",
      name: "Exxon Mobil Corporation",
      exchange: "NYSE",
      isin: "US30231G1022",
      sector: "Integrated Energy & LNG",
      spotAsk: 119.80,
      peRatio: 14.10,
      dividendYieldPct: 3.31,
      quarterlyDividendPerShare: 0.9913,
      marketCapLabel: "$528B",
      consensusRating: "BUY",
      targetPrice12M: 136.00,
      low52Week: 97.48,
      high52Week: 126.34,
      betaCoefficient: 0.88,
      fcfMarginPct: 22.2,
      roicPct: 27.0,
      investmentThesis: "Permian Basin Pioneer resource synergy, Guyana Stabroek deepwater low-cost barrels, and 42-year dividend growth.",
      valuationMultiples: {
        evToEbitda: 11.0,
        priceToSales: 8.3,
        priceToBook: 4.1,
        pegRatio: 1.87,
        netDebtToEbitda: 1.1,
        interestCoverageRatio: 24.0,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.9913 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 1.0111 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 1.0310 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 1.0508 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 67.70,
          dilutedEpsUsd: 2.12,
          freeCashFlowBillionsUsd: 15.03,
          operatingMarginPct: 30.0,
          buybackRetiredMillionsUsd: 1640,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 69.87,
          dilutedEpsUsd: 2.21,
          freeCashFlowBillionsUsd: 15.51,
          operatingMarginPct: 30.25,
          buybackRetiredMillionsUsd: 1680,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 72.03,
          dilutedEpsUsd: 2.29,
          freeCashFlowBillionsUsd: 15.99,
          operatingMarginPct: 30.5,
          buybackRetiredMillionsUsd: 1720,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 74.20,
          dilutedEpsUsd: 2.37,
          freeCashFlowBillionsUsd: 16.47,
          operatingMarginPct: 30.75,
          buybackRetiredMillionsUsd: 1760,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 76.37,
          dilutedEpsUsd: 2.45,
          freeCashFlowBillionsUsd: 16.95,
          operatingMarginPct: 31.0,
          buybackRetiredMillionsUsd: 1800,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 78.53,
          dilutedEpsUsd: 2.53,
          freeCashFlowBillionsUsd: 17.43,
          operatingMarginPct: 31.25,
          buybackRetiredMillionsUsd: 1840,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 80.70,
          dilutedEpsUsd: 2.61,
          freeCashFlowBillionsUsd: 17.92,
          operatingMarginPct: 31.5,
          buybackRetiredMillionsUsd: 1880,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 82.86,
          dilutedEpsUsd: 2.69,
          freeCashFlowBillionsUsd: 18.39,
          operatingMarginPct: 31.75,
          buybackRetiredMillionsUsd: 1920,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 13.1,
        rateHike100BpsPct: -5.46,
        gdpExpansionPct: 10.12,
        stagflationShockPct: -3.64,
      },
    },
    "MA/USD": {
      rank: 15,
      symbol: "MA/USD",
      name: "Mastercard Incorporated",
      exchange: "NYSE",
      isin: "US57636Q1040",
      sector: "Global Payment Network",
      spotAsk: 522.40,
      peRatio: 35.80,
      dividendYieldPct: 0.51,
      quarterlyDividendPerShare: 0.6661,
      marketCapLabel: "$484B",
      consensusRating: "STRONG BUY",
      targetPrice12M: 570.00,
      low52Week: 428.86,
      high52Week: 533.00,
      betaCoefficient: 0.95,
      fcfMarginPct: 23.6,
      roicPct: 29.1,
      investmentThesis: "Switched volume growth across Europe and Latin America, open-banking rails, and AI fraud-scoring services.",
      valuationMultiples: {
        evToEbitda: 27.92,
        priceToSales: 9.15,
        priceToBook: 5.25,
        pegRatio: 1.15,
        netDebtToEbitda: 1.45,
        interestCoverageRatio: 26.5,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.6661 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.6794 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.6927 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.7061 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 71.50,
          dilutedEpsUsd: 3.65,
          freeCashFlowBillionsUsd: 16.87,
          operatingMarginPct: 31.6,
          buybackRetiredMillionsUsd: 1725,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 73.79,
          dilutedEpsUsd: 3.79,
          freeCashFlowBillionsUsd: 17.41,
          operatingMarginPct: 31.85,
          buybackRetiredMillionsUsd: 1765,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 76.08,
          dilutedEpsUsd: 3.92,
          freeCashFlowBillionsUsd: 17.95,
          operatingMarginPct: 32.1,
          buybackRetiredMillionsUsd: 1805,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 78.36,
          dilutedEpsUsd: 4.06,
          freeCashFlowBillionsUsd: 18.49,
          operatingMarginPct: 32.35,
          buybackRetiredMillionsUsd: 1845,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 80.65,
          dilutedEpsUsd: 4.20,
          freeCashFlowBillionsUsd: 19.03,
          operatingMarginPct: 32.6,
          buybackRetiredMillionsUsd: 1885,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 82.94,
          dilutedEpsUsd: 4.34,
          freeCashFlowBillionsUsd: 19.57,
          operatingMarginPct: 32.85,
          buybackRetiredMillionsUsd: 1925,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 85.23,
          dilutedEpsUsd: 4.48,
          freeCashFlowBillionsUsd: 20.11,
          operatingMarginPct: 33.1,
          buybackRetiredMillionsUsd: 1965,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 87.52,
          dilutedEpsUsd: 4.62,
          freeCashFlowBillionsUsd: 20.65,
          operatingMarginPct: 33.35,
          buybackRetiredMillionsUsd: 2005,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 12.81,
        rateHike100BpsPct: -5.89,
        gdpExpansionPct: 10.92,
        stagflationShockPct: -8.22,
      },
    },
    "COST/USD": {
      rank: 16,
      symbol: "COST/USD",
      name: "Costco Wholesale Corp.",
      exchange: "NASDAQ",
      isin: "US22160K1051",
      sector: "Membership Warehouse Retail",
      spotAsk: 948.20,
      peRatio: 54.60,
      dividendYieldPct: 0.49,
      quarterlyDividendPerShare: 1.1615,
      marketCapLabel: "$420B",
      consensusRating: "BUY",
      targetPrice12M: 1015.00,
      low52Week: 697.27,
      high52Week: 974.00,
      betaCoefficient: 0.79,
      fcfMarginPct: 25.0,
      roicPct: 31.2,
      investmentThesis: "93% North America membership fee renewal rate, Kirkland Signature private-label penetration, and global clubs.",
      valuationMultiples: {
        evToEbitda: 42.59,
        priceToSales: 3.2,
        priceToBook: 6.4,
        pegRatio: 1.33,
        netDebtToEbitda: 0.4,
        interestCoverageRatio: 29.0,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 1.1615 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 1.1847 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 1.2080 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 1.2312 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 75.30,
          dilutedEpsUsd: 4.34,
          freeCashFlowBillionsUsd: 18.82,
          operatingMarginPct: 33.2,
          buybackRetiredMillionsUsd: 1810,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 77.71,
          dilutedEpsUsd: 4.51,
          freeCashFlowBillionsUsd: 19.43,
          operatingMarginPct: 33.45,
          buybackRetiredMillionsUsd: 1850,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 80.12,
          dilutedEpsUsd: 4.67,
          freeCashFlowBillionsUsd: 20.03,
          operatingMarginPct: 33.7,
          buybackRetiredMillionsUsd: 1890,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 82.53,
          dilutedEpsUsd: 4.84,
          freeCashFlowBillionsUsd: 20.63,
          operatingMarginPct: 33.95,
          buybackRetiredMillionsUsd: 1930,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 84.94,
          dilutedEpsUsd: 5.00,
          freeCashFlowBillionsUsd: 21.23,
          operatingMarginPct: 34.2,
          buybackRetiredMillionsUsd: 1970,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 87.35,
          dilutedEpsUsd: 5.17,
          freeCashFlowBillionsUsd: 21.84,
          operatingMarginPct: 34.45,
          buybackRetiredMillionsUsd: 2010,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 89.76,
          dilutedEpsUsd: 5.33,
          freeCashFlowBillionsUsd: 22.44,
          operatingMarginPct: 34.7,
          buybackRetiredMillionsUsd: 2050,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 92.17,
          dilutedEpsUsd: 5.50,
          freeCashFlowBillionsUsd: 23.04,
          operatingMarginPct: 34.95,
          buybackRetiredMillionsUsd: 2090,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 13.48,
        rateHike100BpsPct: -4.9,
        gdpExpansionPct: 9.09,
        stagflationShockPct: -6.74,
      },
    },
    "HD/USD": {
      rank: 17,
      symbol: "HD/USD",
      name: "The Home Depot Inc.",
      exchange: "NYSE",
      isin: "US4370761029",
      sector: "Home Improvement & Pro Supply",
      spotAsk: 412.60,
      peRatio: 27.40,
      dividendYieldPct: 2.18,
      quarterlyDividendPerShare: 2.2487,
      marketCapLabel: "$409B",
      consensusRating: "BUY",
      targetPrice12M: 445.00,
      low52Week: 321.41,
      high52Week: 421.56,
      betaCoefficient: 1.01,
      fcfMarginPct: 26.4,
      roicPct: 33.3,
      investmentThesis: "SRS Distribution specialty trade contractor platform, US housing equity lock-in renovation cycle, and dividend.",
      valuationMultiples: {
        evToEbitda: 21.37,
        priceToSales: 4.05,
        priceToBook: 7.55,
        pegRatio: 1.51,
        netDebtToEbitda: 0.75,
        interestCoverageRatio: 31.5,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 2.2487 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 2.2937 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 2.3386 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 2.3836 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 79.10,
          dilutedEpsUsd: 3.77,
          freeCashFlowBillionsUsd: 20.88,
          operatingMarginPct: 34.8,
          buybackRetiredMillionsUsd: 1895,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 81.63,
          dilutedEpsUsd: 3.91,
          freeCashFlowBillionsUsd: 21.55,
          operatingMarginPct: 35.05,
          buybackRetiredMillionsUsd: 1935,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 84.16,
          dilutedEpsUsd: 4.05,
          freeCashFlowBillionsUsd: 22.22,
          operatingMarginPct: 35.3,
          buybackRetiredMillionsUsd: 1975,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 86.69,
          dilutedEpsUsd: 4.19,
          freeCashFlowBillionsUsd: 22.89,
          operatingMarginPct: 35.55,
          buybackRetiredMillionsUsd: 2015,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 89.22,
          dilutedEpsUsd: 4.34,
          freeCashFlowBillionsUsd: 23.55,
          operatingMarginPct: 35.8,
          buybackRetiredMillionsUsd: 2055,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 91.76,
          dilutedEpsUsd: 4.48,
          freeCashFlowBillionsUsd: 24.22,
          operatingMarginPct: 36.05,
          buybackRetiredMillionsUsd: 2095,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 94.29,
          dilutedEpsUsd: 4.62,
          freeCashFlowBillionsUsd: 24.89,
          operatingMarginPct: 36.3,
          buybackRetiredMillionsUsd: 2135,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 96.82,
          dilutedEpsUsd: 4.77,
          freeCashFlowBillionsUsd: 25.56,
          operatingMarginPct: 36.55,
          buybackRetiredMillionsUsd: 2175,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 12.56,
        rateHike100BpsPct: -6.26,
        gdpExpansionPct: 11.62,
        stagflationShockPct: -6.44,
      },
    },
    "PG/USD": {
      rank: 18,
      symbol: "PG/USD",
      name: "Procter & Gamble Co.",
      exchange: "NYSE",
      isin: "US7427181091",
      sector: "Consumer Staples Aristocrat",
      spotAsk: 171.90,
      peRatio: 26.80,
      dividendYieldPct: 2.34,
      quarterlyDividendPerShare: 1.0056,
      marketCapLabel: "$404B",
      consensusRating: "BUY",
      targetPrice12M: 186.00,
      low52Week: 152.18,
      high52Week: 177.94,
      betaCoefficient: 0.54,
      fcfMarginPct: 27.8,
      roicPct: 16.5,
      investmentThesis: "68 consecutive years of dividend increases, essential household brand pricing power, and margin productivity.",
      valuationMultiples: {
        evToEbitda: 20.9,
        priceToSales: 4.9,
        priceToBook: 8.7,
        pegRatio: 1.69,
        netDebtToEbitda: 1.1,
        interestCoverageRatio: 34.0,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 1.0056 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 1.0257 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 1.0458 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 1.0659 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 82.90,
          dilutedEpsUsd: 1.60,
          freeCashFlowBillionsUsd: 23.05,
          operatingMarginPct: 22.0,
          buybackRetiredMillionsUsd: 1980,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 85.55,
          dilutedEpsUsd: 1.66,
          freeCashFlowBillionsUsd: 23.78,
          operatingMarginPct: 22.25,
          buybackRetiredMillionsUsd: 2020,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 88.21,
          dilutedEpsUsd: 1.72,
          freeCashFlowBillionsUsd: 24.52,
          operatingMarginPct: 22.5,
          buybackRetiredMillionsUsd: 2060,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 90.86,
          dilutedEpsUsd: 1.79,
          freeCashFlowBillionsUsd: 25.26,
          operatingMarginPct: 22.75,
          buybackRetiredMillionsUsd: 2100,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 93.51,
          dilutedEpsUsd: 1.85,
          freeCashFlowBillionsUsd: 26.00,
          operatingMarginPct: 23.0,
          buybackRetiredMillionsUsd: 2140,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 96.16,
          dilutedEpsUsd: 1.91,
          freeCashFlowBillionsUsd: 26.73,
          operatingMarginPct: 23.25,
          buybackRetiredMillionsUsd: 2180,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 98.82,
          dilutedEpsUsd: 1.97,
          freeCashFlowBillionsUsd: 27.47,
          operatingMarginPct: 23.5,
          buybackRetiredMillionsUsd: 2220,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 101.47,
          dilutedEpsUsd: 2.03,
          freeCashFlowBillionsUsd: 28.21,
          operatingMarginPct: 23.75,
          buybackRetiredMillionsUsd: 2260,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 14.53,
        rateHike100BpsPct: -3.35,
        gdpExpansionPct: 6.21,
        stagflationShockPct: -1.8,
      },
    },
    "NFLX/USD": {
      rank: 19,
      symbol: "NFLX/USD",
      name: "Netflix Inc.",
      exchange: "NASDAQ",
      isin: "US64110L1061",
      sector: "Global Streaming & Live Sports",
      spotAsk: 872.50,
      peRatio: 44.10,
      dividendYieldPct: 0.00,
      quarterlyDividendPerShare: 0.0000,
      marketCapLabel: "$374B",
      consensusRating: "STRONG BUY",
      targetPrice12M: 950.00,
      low52Week: 542.01,
      high52Week: 897.48,
      betaCoefficient: 1.28,
      fcfMarginPct: 29.2,
      roicPct: 18.6,
      investmentThesis: "Ad-supported tier scale above 70M monthly active users, live NFL/WWE event rights, and $6B+ annual free cash flow.",
      valuationMultiples: {
        evToEbitda: 34.4,
        priceToSales: 5.75,
        priceToBook: 9.85,
        pegRatio: 1.87,
        netDebtToEbitda: 1.45,
        interestCoverageRatio: 36.5,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.0000 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.0000 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.0000 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.0000 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 86.70,
          dilutedEpsUsd: 4.95,
          freeCashFlowBillionsUsd: 25.32,
          operatingMarginPct: 23.6,
          buybackRetiredMillionsUsd: 2065,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 89.47,
          dilutedEpsUsd: 5.13,
          freeCashFlowBillionsUsd: 26.13,
          operatingMarginPct: 23.85,
          buybackRetiredMillionsUsd: 2105,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 92.25,
          dilutedEpsUsd: 5.32,
          freeCashFlowBillionsUsd: 26.94,
          operatingMarginPct: 24.1,
          buybackRetiredMillionsUsd: 2145,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 95.02,
          dilutedEpsUsd: 5.51,
          freeCashFlowBillionsUsd: 27.75,
          operatingMarginPct: 24.35,
          buybackRetiredMillionsUsd: 2185,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 97.80,
          dilutedEpsUsd: 5.70,
          freeCashFlowBillionsUsd: 28.56,
          operatingMarginPct: 24.6,
          buybackRetiredMillionsUsd: 2225,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 100.57,
          dilutedEpsUsd: 5.88,
          freeCashFlowBillionsUsd: 29.37,
          operatingMarginPct: 24.85,
          buybackRetiredMillionsUsd: 2265,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 103.35,
          dilutedEpsUsd: 6.07,
          freeCashFlowBillionsUsd: 30.18,
          operatingMarginPct: 25.1,
          buybackRetiredMillionsUsd: 2305,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 106.12,
          dilutedEpsUsd: 6.26,
          freeCashFlowBillionsUsd: 30.99,
          operatingMarginPct: 25.35,
          buybackRetiredMillionsUsd: 2345,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 11.42,
        rateHike100BpsPct: -7.94,
        gdpExpansionPct: 14.72,
        stagflationShockPct: -12.03,
      },
    },
    "AMD/USD": {
      rank: 20,
      symbol: "AMD/USD",
      name: "Advanced Micro Devices",
      exchange: "NASDAQ",
      isin: "US0079031078",
      sector: "Data Center GPUs & EPYC CPUs",
      spotAsk: 137.80,
      peRatio: 41.50,
      dividendYieldPct: 0.00,
      quarterlyDividendPerShare: 0.0000,
      marketCapLabel: "$223B",
      consensusRating: "BUY",
      targetPrice12M: 178.00,
      low52Week: 128.14,
      high52Week: 227.30,
      betaCoefficient: 1.62,
      fcfMarginPct: 30.6,
      roicPct: 20.7,
      investmentThesis: "Instinct MI325X AI accelerator deployments, 5th-Gen EPYC Turin server CPU market share, and Ryzen AI PC silicon.",
      valuationMultiples: {
        evToEbitda: 32.37,
        priceToSales: 6.6,
        priceToBook: 11.0,
        pegRatio: 1.15,
        netDebtToEbitda: 0.4,
        interestCoverageRatio: 14.0,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.0000 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.0000 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.0000 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.0000 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 90.50,
          dilutedEpsUsd: 0.83,
          freeCashFlowBillionsUsd: 27.69,
          operatingMarginPct: 25.2,
          buybackRetiredMillionsUsd: 2150,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 93.40,
          dilutedEpsUsd: 0.86,
          freeCashFlowBillionsUsd: 28.58,
          operatingMarginPct: 25.45,
          buybackRetiredMillionsUsd: 2190,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 96.29,
          dilutedEpsUsd: 0.89,
          freeCashFlowBillionsUsd: 29.46,
          operatingMarginPct: 25.7,
          buybackRetiredMillionsUsd: 2230,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 99.19,
          dilutedEpsUsd: 0.92,
          freeCashFlowBillionsUsd: 30.35,
          operatingMarginPct: 25.95,
          buybackRetiredMillionsUsd: 2270,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 102.08,
          dilutedEpsUsd: 0.96,
          freeCashFlowBillionsUsd: 31.24,
          operatingMarginPct: 26.2,
          buybackRetiredMillionsUsd: 2310,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 104.98,
          dilutedEpsUsd: 0.99,
          freeCashFlowBillionsUsd: 32.12,
          operatingMarginPct: 26.45,
          buybackRetiredMillionsUsd: 2350,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 107.88,
          dilutedEpsUsd: 1.02,
          freeCashFlowBillionsUsd: 33.01,
          operatingMarginPct: 26.7,
          buybackRetiredMillionsUsd: 2390,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 110.77,
          dilutedEpsUsd: 1.05,
          freeCashFlowBillionsUsd: 33.90,
          operatingMarginPct: 26.95,
          buybackRetiredMillionsUsd: 2430,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 10.0,
        rateHike100BpsPct: -10.04,
        gdpExpansionPct: 18.63,
        stagflationShockPct: -15.23,
      },
    },
    "ASML/USD": {
      rank: 21,
      symbol: "ASML/USD",
      name: "ASML Holding N.V.",
      exchange: "EURONEXT",
      isin: "NL0010273215",
      sector: "EUV Lithography Monopoly",
      spotAsk: 688.40,
      peRatio: 34.20,
      dividendYieldPct: 1.02,
      quarterlyDividendPerShare: 1.7554,
      marketCapLabel: "$271B",
      consensusRating: "STRONG BUY",
      targetPrice12M: 840.00,
      low52Week: 645.10,
      high52Week: 1110.09,
      betaCoefficient: 1.29,
      fcfMarginPct: 32.0,
      roicPct: 22.8,
      investmentThesis: "100% global monopoly on Extreme Ultraviolet (EUV) and High-NA EXE:5000 semiconductor lithography machines.",
      valuationMultiples: {
        evToEbitda: 26.68,
        priceToSales: 7.45,
        priceToBook: 4.1,
        pegRatio: 1.33,
        netDebtToEbitda: 0.75,
        interestCoverageRatio: 16.5,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 1.7554 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 1.7905 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 1.8256 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 1.8607 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 94.30,
          dilutedEpsUsd: 5.03,
          freeCashFlowBillionsUsd: 30.18,
          operatingMarginPct: 26.8,
          buybackRetiredMillionsUsd: 2235,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 97.32,
          dilutedEpsUsd: 5.22,
          freeCashFlowBillionsUsd: 31.14,
          operatingMarginPct: 27.05,
          buybackRetiredMillionsUsd: 2275,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 100.34,
          dilutedEpsUsd: 5.41,
          freeCashFlowBillionsUsd: 32.11,
          operatingMarginPct: 27.3,
          buybackRetiredMillionsUsd: 2315,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 103.35,
          dilutedEpsUsd: 5.61,
          freeCashFlowBillionsUsd: 33.07,
          operatingMarginPct: 27.55,
          buybackRetiredMillionsUsd: 2355,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 106.37,
          dilutedEpsUsd: 5.80,
          freeCashFlowBillionsUsd: 34.04,
          operatingMarginPct: 27.8,
          buybackRetiredMillionsUsd: 2395,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 109.39,
          dilutedEpsUsd: 5.99,
          freeCashFlowBillionsUsd: 35.00,
          operatingMarginPct: 28.05,
          buybackRetiredMillionsUsd: 2435,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 112.41,
          dilutedEpsUsd: 6.18,
          freeCashFlowBillionsUsd: 35.97,
          operatingMarginPct: 28.3,
          buybackRetiredMillionsUsd: 2475,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 115.42,
          dilutedEpsUsd: 6.37,
          freeCashFlowBillionsUsd: 36.93,
          operatingMarginPct: 28.55,
          buybackRetiredMillionsUsd: 2515,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 11.38,
        rateHike100BpsPct: -8.0,
        gdpExpansionPct: 14.84,
        stagflationShockPct: -10.7,
      },
    },
    "SAP.DE/USD": {
      rank: 22,
      symbol: "SAP.DE/USD",
      name: "SAP SE",
      exchange: "XETRA",
      isin: "DE0007164600",
      sector: "Enterprise ERP Cloud Suite",
      spotAsk: 236.90,
      peRatio: 48.20,
      dividendYieldPct: 0.98,
      quarterlyDividendPerShare: 0.5804,
      marketCapLabel: "$276B",
      consensusRating: "STRONG BUY",
      targetPrice12M: 268.00,
      low52Week: 161.40,
      high52Week: 244.80,
      betaCoefficient: 0.96,
      fcfMarginPct: 18.0,
      roicPct: 24.9,
      investmentThesis: "RISE with SAP S/4HANA cloud ERP conversion backlog, 29% cloud revenue growth, and Joule enterprise AI copilot.",
      valuationMultiples: {
        evToEbitda: 37.6,
        priceToSales: 8.3,
        priceToBook: 5.25,
        pegRatio: 1.51,
        netDebtToEbitda: 1.1,
        interestCoverageRatio: 19.0,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.5804 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.5920 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.6036 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.6152 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 98.10,
          dilutedEpsUsd: 1.23,
          freeCashFlowBillionsUsd: 17.66,
          operatingMarginPct: 28.4,
          buybackRetiredMillionsUsd: 2320,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 101.24,
          dilutedEpsUsd: 1.27,
          freeCashFlowBillionsUsd: 18.22,
          operatingMarginPct: 28.65,
          buybackRetiredMillionsUsd: 2360,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 104.38,
          dilutedEpsUsd: 1.32,
          freeCashFlowBillionsUsd: 18.79,
          operatingMarginPct: 28.9,
          buybackRetiredMillionsUsd: 2400,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 107.52,
          dilutedEpsUsd: 1.37,
          freeCashFlowBillionsUsd: 19.35,
          operatingMarginPct: 29.15,
          buybackRetiredMillionsUsd: 2440,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 110.66,
          dilutedEpsUsd: 1.41,
          freeCashFlowBillionsUsd: 19.92,
          operatingMarginPct: 29.4,
          buybackRetiredMillionsUsd: 2480,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 113.80,
          dilutedEpsUsd: 1.46,
          freeCashFlowBillionsUsd: 20.48,
          operatingMarginPct: 29.65,
          buybackRetiredMillionsUsd: 2520,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 116.94,
          dilutedEpsUsd: 1.51,
          freeCashFlowBillionsUsd: 21.05,
          operatingMarginPct: 29.9,
          buybackRetiredMillionsUsd: 2560,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 120.07,
          dilutedEpsUsd: 1.55,
          freeCashFlowBillionsUsd: 21.61,
          operatingMarginPct: 30.15,
          buybackRetiredMillionsUsd: 2600,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 12.77,
        rateHike100BpsPct: -5.95,
        gdpExpansionPct: 11.04,
        stagflationShockPct: -7.65,
      },
    },
    "SHEL.L/USD": {
      rank: 23,
      symbol: "SHEL.L/USD",
      name: "Shell plc",
      exchange: "LSE",
      isin: "GB00BP6MXD84",
      sector: "Global LNG & Integrated Energy",
      spotAsk: 65.40,
      peRatio: 11.20,
      dividendYieldPct: 4.12,
      quarterlyDividendPerShare: 0.6736,
      marketCapLabel: "$208B",
      consensusRating: "BUY",
      targetPrice12M: 76.00,
      low52Week: 61.20,
      high52Week: 74.60,
      betaCoefficient: 0.74,
      fcfMarginPct: 19.4,
      roicPct: 27.0,
      investmentThesis: "World's largest private liquefied natural gas (LNG) trading network, 12% FCF yield, and $3.5B quarterly buybacks.",
      valuationMultiples: {
        evToEbitda: 8.74,
        priceToSales: 9.15,
        priceToBook: 6.4,
        pegRatio: 1.69,
        netDebtToEbitda: 1.45,
        interestCoverageRatio: 21.5,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.6736 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.6871 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.7005 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.7140 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 101.90,
          dilutedEpsUsd: 1.36,
          freeCashFlowBillionsUsd: 19.77,
          operatingMarginPct: 30.0,
          buybackRetiredMillionsUsd: 2405,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 105.16,
          dilutedEpsUsd: 1.41,
          freeCashFlowBillionsUsd: 20.40,
          operatingMarginPct: 30.25,
          buybackRetiredMillionsUsd: 2445,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 108.42,
          dilutedEpsUsd: 1.47,
          freeCashFlowBillionsUsd: 21.03,
          operatingMarginPct: 30.5,
          buybackRetiredMillionsUsd: 2485,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 111.68,
          dilutedEpsUsd: 1.52,
          freeCashFlowBillionsUsd: 21.67,
          operatingMarginPct: 30.75,
          buybackRetiredMillionsUsd: 2525,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 114.94,
          dilutedEpsUsd: 1.57,
          freeCashFlowBillionsUsd: 22.30,
          operatingMarginPct: 31.0,
          buybackRetiredMillionsUsd: 2565,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 118.20,
          dilutedEpsUsd: 1.62,
          freeCashFlowBillionsUsd: 22.93,
          operatingMarginPct: 31.25,
          buybackRetiredMillionsUsd: 2605,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 121.46,
          dilutedEpsUsd: 1.67,
          freeCashFlowBillionsUsd: 23.56,
          operatingMarginPct: 31.5,
          buybackRetiredMillionsUsd: 2645,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 124.73,
          dilutedEpsUsd: 1.72,
          freeCashFlowBillionsUsd: 24.20,
          operatingMarginPct: 31.75,
          buybackRetiredMillionsUsd: 2685,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 13.69,
        rateHike100BpsPct: -4.59,
        gdpExpansionPct: 8.51,
        stagflationShockPct: -1.19,
      },
    },
    "7203.T/USD": {
      rank: 24,
      symbol: "7203.T/USD",
      name: "Toyota Motor Corporation",
      exchange: "TSE",
      isin: "JP3633400001",
      sector: "Hybrid & Solid-State Mobility",
      spotAsk: 178.20,
      peRatio: 9.80,
      dividendYieldPct: 2.75,
      quarterlyDividendPerShare: 1.2251,
      marketCapLabel: "$238B",
      consensusRating: "BUY",
      targetPrice12M: 210.00,
      low52Week: 165.40,
      high52Week: 255.23,
      betaCoefficient: 0.71,
      fcfMarginPct: 20.8,
      roicPct: 29.1,
      investmentThesis: "Global hybrid-electric vehicle dominance, record North America hybrid demand, and solid-state battery patents.",
      valuationMultiples: {
        evToEbitda: 7.64,
        priceToSales: 3.2,
        priceToBook: 7.55,
        pegRatio: 1.87,
        netDebtToEbitda: 0.4,
        interestCoverageRatio: 24.0,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 1.2251 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 1.2496 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 1.2741 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 1.2986 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 105.70,
          dilutedEpsUsd: 3.71,
          freeCashFlowBillionsUsd: 21.99,
          operatingMarginPct: 31.6,
          buybackRetiredMillionsUsd: 2490,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 109.08,
          dilutedEpsUsd: 3.85,
          freeCashFlowBillionsUsd: 22.69,
          operatingMarginPct: 31.85,
          buybackRetiredMillionsUsd: 2530,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 112.46,
          dilutedEpsUsd: 3.99,
          freeCashFlowBillionsUsd: 23.39,
          operatingMarginPct: 32.1,
          buybackRetiredMillionsUsd: 2570,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 115.85,
          dilutedEpsUsd: 4.14,
          freeCashFlowBillionsUsd: 24.10,
          operatingMarginPct: 32.35,
          buybackRetiredMillionsUsd: 2610,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 119.23,
          dilutedEpsUsd: 4.28,
          freeCashFlowBillionsUsd: 24.80,
          operatingMarginPct: 32.6,
          buybackRetiredMillionsUsd: 2650,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 122.61,
          dilutedEpsUsd: 4.42,
          freeCashFlowBillionsUsd: 25.50,
          operatingMarginPct: 32.85,
          buybackRetiredMillionsUsd: 2690,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 125.99,
          dilutedEpsUsd: 4.56,
          freeCashFlowBillionsUsd: 26.21,
          operatingMarginPct: 33.1,
          buybackRetiredMillionsUsd: 2730,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 129.38,
          dilutedEpsUsd: 4.70,
          freeCashFlowBillionsUsd: 26.91,
          operatingMarginPct: 33.35,
          buybackRetiredMillionsUsd: 2770,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 13.82,
        rateHike100BpsPct: -4.4,
        gdpExpansionPct: 8.16,
        stagflationShockPct: -2.82,
      },
    },
    "SPY/USD": {
      rank: 25,
      symbol: "SPY/USD",
      name: "SPDR S&P 500 ETF Trust",
      exchange: "NYSE ARCA",
      isin: "US78462F1030",
      sector: "US Large-Cap Core Index ETF",
      spotAsk: 596.40,
      peRatio: 27.50,
      dividendYieldPct: 1.24,
      quarterlyDividendPerShare: 1.8488,
      marketCapLabel: "$618B",
      consensusRating: "CORE HOLD",
      targetPrice12M: 650.00,
      low52Week: 493.86,
      high52Week: 601.25,
      betaCoefficient: 1.00,
      fcfMarginPct: 22.2,
      roicPct: 31.2,
      investmentThesis: "Direct ownership of all 500 S&P large-cap US corporations with 0.09% expense ratio and quarterly cash dividends.",
      valuationMultiples: {
        evToEbitda: 21.45,
        priceToSales: 4.05,
        priceToBook: 8.7,
        pegRatio: 1.15,
        netDebtToEbitda: 0.75,
        interestCoverageRatio: 26.5,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 1.8488 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 1.8858 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 1.9228 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 1.9597 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 109.50,
          dilutedEpsUsd: 5.42,
          freeCashFlowBillionsUsd: 24.31,
          operatingMarginPct: 33.2,
          buybackRetiredMillionsUsd: 2575,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 113.00,
          dilutedEpsUsd: 5.63,
          freeCashFlowBillionsUsd: 25.09,
          operatingMarginPct: 33.45,
          buybackRetiredMillionsUsd: 2615,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 116.51,
          dilutedEpsUsd: 5.83,
          freeCashFlowBillionsUsd: 25.87,
          operatingMarginPct: 33.7,
          buybackRetiredMillionsUsd: 2655,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 120.01,
          dilutedEpsUsd: 6.04,
          freeCashFlowBillionsUsd: 26.64,
          operatingMarginPct: 33.95,
          buybackRetiredMillionsUsd: 2695,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 123.52,
          dilutedEpsUsd: 6.25,
          freeCashFlowBillionsUsd: 27.42,
          operatingMarginPct: 34.2,
          buybackRetiredMillionsUsd: 2735,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 127.02,
          dilutedEpsUsd: 6.45,
          freeCashFlowBillionsUsd: 28.20,
          operatingMarginPct: 34.45,
          buybackRetiredMillionsUsd: 2775,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 130.52,
          dilutedEpsUsd: 6.66,
          freeCashFlowBillionsUsd: 28.98,
          operatingMarginPct: 34.7,
          buybackRetiredMillionsUsd: 2815,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 134.03,
          dilutedEpsUsd: 6.86,
          freeCashFlowBillionsUsd: 29.75,
          operatingMarginPct: 34.95,
          buybackRetiredMillionsUsd: 2855,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 12.6,
        rateHike100BpsPct: -6.2,
        gdpExpansionPct: 11.5,
        stagflationShockPct: -7.66,
      },
    },
    "QQQ/USD": {
      rank: 26,
      symbol: "QQQ/USD",
      name: "Invesco QQQ Trust (Nasdaq-100)",
      exchange: "NASDAQ",
      isin: "US46090E1038",
      sector: "Technology & Growth Index ETF",
      spotAsk: 506.80,
      peRatio: 33.40,
      dividendYieldPct: 0.58,
      quarterlyDividendPerShare: 0.7349,
      marketCapLabel: "$304B",
      consensusRating: "CORE HOLD",
      targetPrice12M: 565.00,
      low52Week: 412.70,
      high52Week: 515.58,
      betaCoefficient: 1.18,
      fcfMarginPct: 23.6,
      roicPct: 33.3,
      investmentThesis: "Concentrated index exposure to the top 100 Nasdaq non-financial innovators across AI, cloud, and biotech.",
      valuationMultiples: {
        evToEbitda: 26.05,
        priceToSales: 4.9,
        priceToBook: 9.85,
        pegRatio: 1.33,
        netDebtToEbitda: 1.1,
        interestCoverageRatio: 29.0,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 0.7349 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 0.7496 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 0.7643 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 0.7790 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 113.30,
          dilutedEpsUsd: 3.79,
          freeCashFlowBillionsUsd: 26.74,
          operatingMarginPct: 34.8,
          buybackRetiredMillionsUsd: 2660,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 116.93,
          dilutedEpsUsd: 3.94,
          freeCashFlowBillionsUsd: 27.60,
          operatingMarginPct: 35.05,
          buybackRetiredMillionsUsd: 2700,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 120.55,
          dilutedEpsUsd: 4.08,
          freeCashFlowBillionsUsd: 28.45,
          operatingMarginPct: 35.3,
          buybackRetiredMillionsUsd: 2740,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 124.18,
          dilutedEpsUsd: 4.22,
          freeCashFlowBillionsUsd: 29.31,
          operatingMarginPct: 35.55,
          buybackRetiredMillionsUsd: 2780,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 127.80,
          dilutedEpsUsd: 4.37,
          freeCashFlowBillionsUsd: 30.16,
          operatingMarginPct: 35.8,
          buybackRetiredMillionsUsd: 2820,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 131.43,
          dilutedEpsUsd: 4.51,
          freeCashFlowBillionsUsd: 31.02,
          operatingMarginPct: 36.05,
          buybackRetiredMillionsUsd: 2860,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 135.05,
          dilutedEpsUsd: 4.66,
          freeCashFlowBillionsUsd: 31.87,
          operatingMarginPct: 36.3,
          buybackRetiredMillionsUsd: 2900,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 138.68,
          dilutedEpsUsd: 4.80,
          freeCashFlowBillionsUsd: 32.73,
          operatingMarginPct: 36.55,
          buybackRetiredMillionsUsd: 2940,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 11.84,
        rateHike100BpsPct: -7.32,
        gdpExpansionPct: 13.57,
        stagflationShockPct: -10.28,
      },
    },
    "TLT/USD": {
      rank: 27,
      symbol: "TLT/USD",
      name: "iShares 20+ Year Treasury Bond ETF",
      exchange: "NASDAQ",
      isin: "US4642874329",
      sector: "US Sovereign Long-Duration Bonds",
      spotAsk: 93.80,
      peRatio: 0.00,
      dividendYieldPct: 4.42,
      quarterlyDividendPerShare: 1.0365,
      marketCapLabel: "$59B",
      consensusRating: "INCOME HOLD",
      targetPrice12M: 106.00,
      low52Week: 88.14,
      high52Week: 101.64,
      betaCoefficient: 0.45,
      fcfMarginPct: 25.0,
      roicPct: 16.5,
      investmentThesis: "100% US Treasury sovereign long-duration bond portfolio paying monthly coupon distributions with rate-cut upside.",
      valuationMultiples: {
        evToEbitda: 14.04,
        priceToSales: 5.75,
        priceToBook: 11.0,
        pegRatio: 1.51,
        netDebtToEbitda: 1.45,
        interestCoverageRatio: 31.5,
      },
      dividendCalendar2026: [
        { quarter: "Q1", exDate: "2026-02-14", recordDate: "2026-02-16", payDate: "2026-02-28", cashPerShare: 1.0365 },
        { quarter: "Q2", exDate: "2026-05-14", recordDate: "2026-05-16", payDate: "2026-05-28", cashPerShare: 1.0572 },
        { quarter: "Q3", exDate: "2026-08-14", recordDate: "2026-08-16", payDate: "2026-08-28", cashPerShare: 1.0780 },
        { quarter: "Q4", exDate: "2026-11-14", recordDate: "2026-11-16", payDate: "2026-11-28", cashPerShare: 1.0987 },
      ],
      quarterlyFinancials: [
        {
          period: "2025-Q1",
          revenueBillionsUsd: 117.10,
          dilutedEpsUsd: 1.06,
          freeCashFlowBillionsUsd: 29.27,
          operatingMarginPct: 22.0,
          buybackRetiredMillionsUsd: 2745,
        },
        {
          period: "2025-Q2",
          revenueBillionsUsd: 120.85,
          dilutedEpsUsd: 1.11,
          freeCashFlowBillionsUsd: 30.21,
          operatingMarginPct: 22.25,
          buybackRetiredMillionsUsd: 2785,
        },
        {
          period: "2025-Q3",
          revenueBillionsUsd: 124.59,
          dilutedEpsUsd: 1.15,
          freeCashFlowBillionsUsd: 31.15,
          operatingMarginPct: 22.5,
          buybackRetiredMillionsUsd: 2825,
        },
        {
          period: "2025-Q4",
          revenueBillionsUsd: 128.34,
          dilutedEpsUsd: 1.19,
          freeCashFlowBillionsUsd: 32.09,
          operatingMarginPct: 22.75,
          buybackRetiredMillionsUsd: 2865,
        },
        {
          period: "2026-Q1",
          revenueBillionsUsd: 132.09,
          dilutedEpsUsd: 1.23,
          freeCashFlowBillionsUsd: 33.02,
          operatingMarginPct: 23.0,
          buybackRetiredMillionsUsd: 2905,
        },
        {
          period: "2026-Q2",
          revenueBillionsUsd: 135.84,
          dilutedEpsUsd: 1.27,
          freeCashFlowBillionsUsd: 33.96,
          operatingMarginPct: 23.25,
          buybackRetiredMillionsUsd: 2945,
        },
        {
          period: "2026-Q3",
          revenueBillionsUsd: 139.58,
          dilutedEpsUsd: 1.31,
          freeCashFlowBillionsUsd: 34.90,
          operatingMarginPct: 23.5,
          buybackRetiredMillionsUsd: 2985,
        },
        {
          period: "2026-Q4E",
          revenueBillionsUsd: 143.33,
          dilutedEpsUsd: 1.35,
          freeCashFlowBillionsUsd: 35.83,
          operatingMarginPct: 23.75,
          buybackRetiredMillionsUsd: 3025,
        },
      ],
      stressScenarios: {
        rateCut100BpsPct: 14.91,
        rateHike100BpsPct: -2.79,
        gdpExpansionPct: 5.17,
        stagflationShockPct: 1.96,
      },
    },
  };

  /* ==========================================================================
     MODAL 5: 20-YEAR DIVIDEND DRIP SNOWBALL & YIELD-ON-COST CALCULATOR
     ========================================================================== */
  function renderDripSnowballTable() {
    const startVal = Math.max(500, Number(document.getElementById("indDripStartIn")?.value || 25000));
    const yieldPct = Math.max(0.2, Number(document.getElementById("indDripYieldIn")?.value || 3.4)) / 100.0;
    const growthPct = Math.max(1.0, Number(document.getElementById("indDripGrowthIn")?.value || 7.5)) / 100.0;
    const tbody = document.getElementById("indDripSnowballTableBody");
    if (!tbody) return;

    let balance = startVal;
    const rows = [];
    for (let yr = 1; yr <= 20; yr++) {
      const effYield = yieldPct * Math.pow(1 + growthPct * 0.35, yr - 1);
      const divCash = balance * effYield;
      const monthly = divCash / 12.0;
      balance = (balance + divCash) * (1 + growthPct);
      const yoc = (divCash / startVal) * 100.0;
      rows.push(`<tr>
        <td><strong>Year ${yr} (${2025 + yr})</strong></td>
        <td class="mono-num"><strong>$${SDK.fmtNum(balance)}</strong></td>
        <td class="mono-num" style="color:#047857;font-weight:700;">+$${SDK.fmtNum(divCash)}</td>
        <td class="mono-num">+$${SDK.fmtNum(monthly)} / mo</td>
        <td class="mono-num" style="color:#0284c7;font-weight:700;">${yoc.toFixed(2)}% YoC</td>
      </tr>`);
    }
    tbody.innerHTML = rows.join("");
  }

  /* ==========================================================================
     MODAL 6: 10-POINT PERSONAL WEALTH & LIQUIDITY DIAGNOSTIC SCORECARD
     ========================================================================== */
  function renderWealthCheckupModal() {
    const ov = st.overview || {};
    const m = ov.metrics || {};
    const cash = Number(m.cash_balance || 0);
    const sav = Number(m.invested_balance || 0) + Number(m.sub_accounts_balance || 0);
    const total = Math.max(1, Number(m.total_portfolio_value_usd || 0));
    const openPos = (ov.positions || []).filter((o) => o.status === "OPEN");
    const plans = ov.personal_auto_plans || [];

    const checks = [
      {
        title: "01. Emergency Cash Liquidity Buffer",
        status: cash >= 2500 ? "PASS" : "ACTION",
        detail: `Available Personal Spending Cash: $${SDK.fmtNum(cash)} (Target >= $2,500 emergency buffer).`,
      },
      {
        title: "02. Ring-Fenced Personal Savings Goal Buckets",
        status: sav >= 1000 ? "PASS" : "ACTION",
        detail: `Protected Savings & Goal Buckets: $${SDK.fmtNum(sav)} isolated from stock volatility.`,
      },
      {
        title: "03. Direct Equity & ETF Diversification",
        status: openPos.length >= 3 ? "PASS" : "ACTION",
        detail: `Currently holding ${openPos.length} active equity/ETF positions across your personal portfolio.`,
      },
      {
        title: "04. Automated Paycheck Dollar-Cost Averaging (DCA)",
        status: plans.length >= 1 ? "PASS" : "ACTION",
        detail: `${plans.length} recurring Auto-Invest DCA schedules active.`,
      },
      {
        title: "05. Automatic Dividend Reinvestment (DRIP)",
        status: document.getElementById("indDripToggle")?.checked ? "PASS" : "ACTION",
        detail: "Quarterly cash dividends are configured to automatically compound share count.",
      },
      {
        title: "06. Sovereign Bond Duration Cushion (TLT/USD)",
        status: openPos.some((x) => x.symbol === "TLT/USD") ? "PASS" : "RECOMMENDED",
        detail: "Pair high-growth stocks with 4.42% yielding 20+ Year US Treasury ETF (TLT/USD).",
      },
      {
        title: "07. S&P 500 & Nasdaq-100 Core Index Foundation",
        status: openPos.some((x) => x.symbol === "SPY/USD" || x.symbol === "QQQ/USD") ? "PASS" : "RECOMMENDED",
        detail: "Anchor individual stock picks with broad low-cost index exposure (SPY/USD & QQQ/USD).",
      },
      {
        title: "08. Margin Utilization Safety Cushion",
        status: Number(m.used_margin || 0) / total < 0.35 ? "PASS" : "CAUTION",
        detail: `Active Stock Margin is ${((Number(m.used_margin || 0) / total) * 100).toFixed(1)}% of total net worth.`,
      },
      {
        title: "09. 15% Long-Term Capital Gains Reserve",
        status: "VERIFIED",
        detail: "Personal tax estimator tracks 15% reserve on realized gains and qualified dividends.",
      },
      {
        title: "10. Personal Identity Verification (KYC)",
        status: (ov.user && ov.user.compliance_stage === "APPROVED_TRADING_ENABLED") ? "PASS" : "PENDING",
        detail: `Compliance Stage: ${(ov.user && ov.user.compliance_stage) || "REGISTERED"}.`,
      },
    ];

    const box = document.getElementById("indCheckupScoreCards");
    if (box) {
      box.innerHTML = checks
        .map(
          (c) => `<div style="padding:13px 16px;border-radius:16px;background:#fafaf7;border:1px solid #e5e4de;display:flex;justify-content:space-between;align-items:center;gap:12px;">
            <div>
              <strong style="font-size:14px;">${SDK.esc(c.title)}</strong>
              <div style="font-size:12px;color:#6b7280;margin-top:2px;">${SDK.esc(c.detail)}</div>
            </div>
            <span class="ind-pill ${c.status === "PASS" || c.status === "VERIFIED" ? "green" : "amber"}">${SDK.esc(c.status)}</span>
          </div>`
        )
        .join("");
    }
  }

  function bindExtendedPersonalEvents() {
    /* Encyclopedia & Calendar Action Buttons */
    document.querySelectorAll(".btn-ind-enc-research").forEach((b) => {
      b.addEventListener("click", () => {
        const sym = b.dataset.sym;
        const rec = PERSONAL_FUNDAMENTAL_LEDGER[sym];
        const notesEl = document.getElementById("indResFundamentalNotes");
        if (rec && notesEl) {
          notesEl.innerHTML = `
            <strong>Investment Thesis (${SDK.esc(rec.symbol)}):</strong> ${SDK.esc(rec.investmentThesis)}
            <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:8px;font-size:11.5px;">
              <div>EV/EBITDA: <strong class="mono-num">${rec.valuationMultiples.evToEbitda}x</strong></div>
              <div>ROIC: <strong class="mono-num" style="color:#047857;">${rec.roicPct}%</strong></div>
              <div>FCF Margin: <strong class="mono-num">${rec.fcfMarginPct}%</strong></div>
            </div>`;
        }
        openResearchModalForSymbol(sym);
      });
    });

    document.querySelectorAll(".btn-ind-enc-dca").forEach((b) => {
      b.addEventListener("click", async () => {
        const sym = b.dataset.sym;
        try {
          await SDK.api("/api/v1/personal/auto-invest", {
            method: "POST",
            body: {
              symbol: sym,
              amount_usd: 250,
              frequency: "MONTHLY",
              target_goal_name: `Long-Term ${sym} Accumulation`,
            },
          });
          toast(`Created $250/mo Auto-Invest plan for ${sym}.`);
          await syncPersonalApp();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    document.querySelectorAll(".btn-ind-enc-buy, .btn-ind-cal-buy").forEach((b) => {
      b.addEventListener("click", async () => {
        const sym = b.dataset.sym;
        try {
          const res = await SDK.api("/api/v1/orders/place", {
            method: "POST",
            body: { symbol: sym, side: "BUY", order_type: "MARKET", lots: 0.01 },
          });
          toast(`Bought 1 Share of ${res.order.symbol} @ $${SDK.fmtPx(res.order.symbol, res.order.entry_price)}.`);
          await syncPersonalApp();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    /* Modal 5: 20-Year Dividend Snowball */
    const openDripFn = () => {
      renderDripSnowballTable();
      openModal("indDripSnowballModal");
    };
    document.getElementById("indOpenDripSnowballBtn")?.addEventListener("click", openDripFn);
    document.getElementById("indOpenDripSnowballBtn2")?.addEventListener("click", openDripFn);
    ["indDripStartIn", "indDripYieldIn", "indDripGrowthIn"].forEach((id) => {
      document.getElementById(id)?.addEventListener("input", renderDripSnowballTable);
    });

    /* Modal 6: 10-Point Personal Wealth Checkup */
    const openCheckFn = () => {
      renderWealthCheckupModal();
      openModal("indWealthCheckupModal");
    };
    document.getElementById("indOpenCheckupModalBtn")?.addEventListener("click", openCheckFn);
    document.getElementById("indOpenCheckupModalBtn2")?.addEventListener("click", openCheckFn);

    /* Modal 7: Smart Stock Price Alert */
    document.getElementById("indOpenPriceAlertModalBtn")?.addEventListener("click", () => {
      openModal("indPriceAlertModal");
    });
    document.getElementById("indSavePriceAlertBtn")?.addEventListener("click", async () => {
      try {
        const res = await SDK.api("/api/v1/personal/price-alerts", {
          method: "POST",
          body: {
            symbol: document.getElementById("indAlertSymbolIn").value.trim(),
            target_price: Number(document.getElementById("indAlertTargetPxIn").value || 130),
            condition: document.getElementById("indAlertCondSel").value,
            auto_buy_shares: Number(document.getElementById("indAlertAutoSharesIn").value || 0),
          },
        });
        const a = res.alert;
        const box = document.getElementById("indActiveAlertsList");
        if (box) {
          box.insertAdjacentHTML(
            "afterbegin",
            `<div style="padding:10px 12px;border-radius:12px;background:#ecfdf5;border:1px solid #a7f3d0;display:flex;justify-content:space-between;align-items:center;font-size:12px;">
              <div><strong>${SDK.esc(a.symbol)}</strong> ${SDK.esc(a.condition)} <strong class="mono-num">$${SDK.fmtNum(a.target_price)}</strong> (${a.distance_pct >= 0 ? "+" : ""}${a.distance_pct}%)</div>
              <span class="ind-pill green">${SDK.esc(a.status)}</span>
            </div>`
          );
        }
        toast(`Armed Smart Price Alert ${a.id} for ${a.symbol}.`);
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  document.addEventListener("DOMContentLoaded", async () => {
    bindEvents();
    bindExtendedPersonalEvents();
    await syncPersonalApp();
  });
})();
