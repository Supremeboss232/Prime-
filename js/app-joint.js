/* ============================================================================
   Stocker Family Office - Standalone Joint & Dual-Signatory App (/js/app-joint.js)
   Powers ONLY /portal/joint (portal-joint.html).
   Includes:
   - Multi-Generational Family Estate & Survivorship Flow Canvas (#jntEstateSankeyCanvas)
   - Configurable Dual-Holder Governance Quorum Rules Strip (#jntQuorumRules)
   - Modal 1: Cryptographic 2-of-2 Co-Signature Ceremony & Certificate (#jntSignatureCeremonyModal)
   - Modal 2: Partner 2 Counter-Proposal & Amendment Modal (#jntCounterProposalModal)
   - Modal 3: Beneficiary Succession Deed & Estate Stress-Test (#jntSuccessionModal)
   - Modal 4: Trust Milestone & Vesting Tranche Schedule (#jntTrustScheduleModal)
============================================================================ */
(function () {
  "use strict";

  const SDK = window.StockerSDK;
  if (!SDK) return;

  const st = {
    overview: null,
    screener: null,
    activeCeremonyReq: null,
    activeAmendReq: null,
    milestones: [
      { id: "ms-1", title: "Tranche I • University Tuition & Boarding Release", unlockDate: "2027-09-01", amountUsd: 45000, status: "LOCKED_VESTING" },
      { id: "ms-2", title: "Tranche II • Postgraduate / Medical School Endowment", unlockDate: "2030-09-01", amountUsd: 65000, status: "LOCKED_VESTING" },
      { id: "ms-3", title: "Tranche III • First Family Home Down-Payment Match", unlockDate: "2033-06-01", amountUsd: 100000, status: "LOCKED_VESTING" },
    ],
  };

  function toast(msg, isError) {
    SDK.toast("jntToast", msg, isError);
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

  function switchPillar(pKey) {
    document.querySelectorAll(".jnt-pillar-btn[data-jnt-pillar]").forEach((b) => {
      b.classList.toggle("active", b.dataset.jntPillar === pKey);
    });
    document.querySelectorAll(".jnt-pillar-view").forEach((v) => {
      v.classList.toggle("active", v.id === "jnt-pillar-" + pKey);
    });
  }

  async function syncJointApp() {
    try {
      const [ov, scr] = await Promise.all([
        SDK.api("/api/v1/account/overview"),
        SDK.api("/api/v1/securities/screener", { authRedirect: false }).catch(() => ({ securities: [], model_baskets: [] })),
      ]);
      st.overview = ov;
      st.screener = scr;
      if (ov.company) SDK.applyBrand(ov.company);

      renderEstateBridgeAndCosign();
      drawEstateSankeyCanvas();
      renderTrustsAndVaults();
      renderFamilyEquities();
      renderBankingAndPlans();
    } catch (err) {
      if (err.status !== 401) toast(err.message, true);
    }
  }

  function renderEstateBridgeAndCosign() {
    const ov = st.overview || {};
    const u = ov.user || {};
    const m = ov.metrics || {};
    const g = ov.grade || {};
    const onb = (ov.onboarding && ov.onboarding.application) || {};

    const totalAum = Number(m.total_portfolio_value_usd || 0);
    const halfShare = totalAum / 2.0;
    const coName = onb.co_applicant_name || u.co_applicant_name || "Registered Co-Applicant";
    const coEmail = onb.co_applicant_email || u.co_applicant_email || "Dual-Signatory Co-Owner";

    setTxt("jntWing1Name", u.full_name || "Primary Joint Holder");
    setTxt("jntWing1Email", u.email || "--");
    setTxt("jntWing2Name", coName);
    setTxt("jntWing2Email", coEmail);

    setTxt("jntCard1Name", u.full_name || "Primary Joint Holder");
    setTxt("jntCard1Acct", `Joint Account #${u.account_number || "--"}`);
    setTxt("jntCard1Value", "$" + SDK.fmtNum(halfShare));

    setTxt("jntCard2Name", coName);
    setTxt("jntCard2Email", coEmail);
    setTxt("jntCard2Value", "$" + SDK.fmtNum(halfShare));

    setTxt("jntTotalEstateVal", "$" + SDK.fmtNum(totalAum));
    setTxt("jntSharedCash", "$" + SDK.fmtNum(m.cash_balance || 0));
    setTxt("jntSharedTrusts", "$" + SDK.fmtNum(Number(m.invested_balance || 0) + Number(m.sub_accounts_balance || 0)));
    setTxt("jntSharedYield", "+$" + SDK.fmtNum(m.earnings_balance || 0));
    setTxt("jntPlanBadge", `${(g.tier_details && g.tier_details.name) || u.account_tier || "Joint Standard"} • 100% Survivorship Protected`);

    const kycLink = document.getElementById("jntKycLink");
    if (kycLink) {
      const ok = u.compliance_stage === "APPROVED_TRADING_ENABLED";
      kycLink.textContent = ok ? "DUAL KYC VERIFIED" : "COMPLETE DUAL KYC";
      kycLink.className = "ent-badge " + (ok ? "ent-badge-green" : "ent-badge-amber");
    }

    const qBox = document.getElementById("jntCosignQueue");
    const reqs = ov.joint_cosign_requests || [];
    if (qBox) {
      qBox.innerHTML = reqs.length
        ? reqs
            .map((r) => {
              const signed = r.co_signer_status === "DUAL_SIGNED_APPROVED";
              return `<div style="padding:14px 16px;border-radius:14px;background:#07171a;border:1px solid rgba(229,193,88,0.28);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
                <div>
                  <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;">
                    <span class="ent-badge ${signed ? "ent-badge-green" : "ent-badge-amber"}">${SDK.esc(r.co_signer_status)}</span>
                    <strong class="mono-num" style="color:#e5c158;">$${SDK.fmtNum(r.amount_usd)}</strong>
                  </div>
                  <strong style="font-size:14.5px;display:block;">${SDK.esc(r.title)}</strong>
                  <div style="font-size:11.5px;color:#9ca3af;">Holder 1: ${SDK.esc(r.initiated_by_name)} &bull; Holder 2: ${SDK.esc(r.co_signer_name)}</div>
                </div>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
                  ${
                    !signed
                      ? `<button type="button" class="jnt-outline-btn btn-jnt-amend" data-id="${SDK.esc(r.id)}">Amend / Counter</button>
                         <button type="button" class="jnt-gold-btn btn-jnt-ceremony" data-id="${SDK.esc(r.id)}">2-of-2 Signing Ceremony</button>`
                      : `<button type="button" class="jnt-outline-btn btn-jnt-ceremony" data-id="${SDK.esc(r.id)}">View 2-of-2 Certificate</button>`
                  }
                </div>
              </div>`;
            })
            .join("")
        : `<div style="padding:16px;color:#9ca3af;font-size:12.5px;">No pending dual-holder co-signature mandates.</div>`;

      qBox.querySelectorAll(".btn-jnt-ceremony").forEach((b) => {
        b.addEventListener("click", () => {
          const r = reqs.find((x) => x.id === b.dataset.id);
          if (r) openSignatureCeremonyModal(r);
        });
      });

      qBox.querySelectorAll(".btn-jnt-amend").forEach((b) => {
        b.addEventListener("click", () => {
          const r = reqs.find((x) => x.id === b.dataset.id);
          if (r) openCounterProposalModal(r);
        });
      });
    }
  }

  /* =========================================================================
     FEATURE 1: MULTI-GENERATIONAL FAMILY ESTATE & SURVIVORSHIP FLOW CANVAS
     ========================================================================= */
  function drawEstateSankeyCanvas() {
    const canvas = document.getElementById("jntEstateSankeyCanvas");
    if (!canvas) return;
    const rect = canvas.parentElement.getBoundingClientRect();
    canvas.width = Math.max(460, rect.width - 16);
    canvas.height = Math.max(125, rect.height - 16);
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const ov = st.overview || {};
    const m = ov.metrics || {};
    const total = Math.max(0, Number(m.total_portfolio_value_usd || 0));
    const half = total / 2;

    const w = canvas.width;
    const h = canvas.height;
    const midX = w * 0.48;
    const midY = h * 0.5;

    const drawFlow = (x1, y1, x2, y2, stroke, width) => {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.bezierCurveTo((x1 + x2) / 2, y1, (x1 + x2) / 2, y2, x2, y2);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.stroke();
    };

    drawFlow(130, h * 0.26, midX - 65, midY, "rgba(229, 193, 88, 0.55)", 12);
    drawFlow(130, h * 0.74, midX - 65, midY, "rgba(45, 212, 191, 0.55)", 12);

    drawFlow(midX + 65, midY, w - 155, h * 0.22, "rgba(229, 193, 88, 0.45)", 9);
    drawFlow(midX + 65, midY, w - 155, h * 0.5, "rgba(45, 212, 191, 0.45)", 9);
    drawFlow(midX + 65, midY, w - 155, h * 0.78, "rgba(125, 211, 252, 0.45)", 7);

    const drawNode = (x, y, title, sub, borderCol) => {
      ctx.fillStyle = "#0c2227";
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(x, y - 18, 138, 36, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 11px Inter, sans-serif";
      ctx.fillText(title, x + 8, y - 3);
      ctx.fillStyle = "#e5c158";
      ctx.font = "10.5px 'JetBrains Mono', monospace";
      ctx.fillText(sub, x + 8, y + 11);
    };

    drawNode(10, h * 0.26, "Holder 1 (50%)", "$" + SDK.fmtNum(half, 0) + " (50%)", "#e5c158");
    drawNode(10, h * 0.74, "Holder 2 (50%)", "$" + SDK.fmtNum(half, 0) + " (50%)", "#2dd4bf");
    drawNode(midX - 68, midY, "JTWROS Core", "$" + SDK.fmtNum(total, 0) + " (100%)", "#e5c158");
    drawNode(w - 150, h * 0.22, "Education 529", "$" + SDK.fmtNum(total * 0.35, 0) + " (35%)", "#e5c158");
    drawNode(w - 150, h * 0.5, "Dividend Equities", "$" + SDK.fmtNum(total * 0.45, 0) + " (45%)", "#2dd4bf");
    drawNode(w - 150, h * 0.78, "Dynasty Reserve", "$" + SDK.fmtNum(total * 0.2, 0) + " (20%)", "#7dd3fc");
  }

  /* =========================================================================
     FEATURE 2: CRYPTOGRAPHIC 2-OF-2 CEREMONY MODAL
     ========================================================================= */
  function openSignatureCeremonyModal(req) {
    st.activeCeremonyReq = req;
    const signed = req.co_signer_status === "DUAL_SIGNED_APPROVED";
    setTxt("jntCeremonyTitle", req.title);
    setTxt("jntCeremonyRef", req.id.toUpperCase());
    setTxt("jntCeremonyAmt", "$" + SDK.fmtNum(req.amount_usd));
    setTxt("jntCeremonyHolder1", req.initiated_by_name || "Primary Joint Holder");
    setTxt("jntCeremonyHolder2", req.co_signer_name || "Registered Co-Applicant");

    const status2 = document.getElementById("jntCeremonyStatus2");
    const btn = document.getElementById("jntConfirmCeremonySealBtn");
    if (status2) {
      status2.textContent = signed ? "2-OF-2 SEALED & APPROVED" : "AWAITING COUNTER-SEAL";
      status2.className = "ent-badge " + (signed ? "ent-badge-green" : "ent-badge-amber");
    }
    if (btn) {
      btn.textContent = signed ? "2-of-2 Certificate Verified" : "Affix Partner 2 Seal & Execute 2-of-2";
      btn.disabled = signed;
    }
    openModal("jntSignatureCeremonyModal");
  }

  /* =========================================================================
     FEATURE 3: PARTNER 2 COUNTER-PROPOSAL MODAL
     ========================================================================= */
  function openCounterProposalModal(req) {
    st.activeAmendReq = req;
    const tIn = document.getElementById("jntAmendTitleIn");
    const aIn = document.getElementById("jntAmendAmtIn");
    if (tIn) tIn.value = req.title;
    if (aIn) aIn.value = req.amount_usd;
    openModal("jntCounterProposalModal");
  }

  /* =========================================================================
     FEATURE 4: BENEFICIARY SUCCESSION DEED & ESTATE STRESS-TEST MODAL
     ========================================================================= */
  function renderSuccessionStressModal() {
    const ov = st.overview || {};
    const total = Math.max(25000, Number((ov.metrics && ov.metrics.total_portfolio_value_usd) || 100000));
    const childPct = Math.max(0, Math.min(100, Number(document.getElementById("jntHeirChildPct")?.value || 75)));
    const charPct = Math.max(0, 100 - childPct);
    const charIn = document.getElementById("jntHeirCharityPct");
    if (charIn) charIn.value = charPct;

    const childAmt = total * (childPct / 100);
    const charAmt = total * (charPct / 100);

    const box = document.getElementById("jntSuccessionStressBox");
    if (box) {
      box.innerHTML = `
        <div style="display:flex;justify-content:space-between;"><span>Scenario A (Single Spouse Survivorship):</span><strong class="mono-num" style="color:#2dd4bf;">$${SDK.fmtNum(total)} (100% Tax-Deferred JTWROS)</strong></div>
        <div style="display:flex;justify-content:space-between;"><span>Scenario B (Children Dynasty Trust • ${childPct}%):</span><strong class="mono-num" style="color:#e5c158;">$${SDK.fmtNum(childAmt)}</strong></div>
        <div style="display:flex;justify-content:space-between;"><span>Scenario C (Philanthropic Foundation • ${charPct}%):</span><strong class="mono-num">$${SDK.fmtNum(charAmt)} (100% Estate Tax Exempt)</strong></div>`;
    }
  }

  /* =========================================================================
     FEATURE 5: TRUST MILESTONE & VESTING SCHEDULE MODAL
     ========================================================================= */
  function renderTrustMilestonesModal() {
    const box = document.getElementById("jntTrustMilestonesList");
    if (!box) return;
    box.innerHTML = st.milestones
      .map(
        (m, idx) => `<div style="padding:14px 16px;border-radius:14px;background:#07171a;border:1px solid var(--jnt-border);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
          <div>
            <span class="ent-badge ${m.status === "UNLOCKED" ? "ent-badge-green" : "ent-badge-amber"}">${SDK.esc(m.status)}</span>
            <strong style="display:block;margin-top:4px;font-size:14.5px;">${SDK.esc(m.title)}</strong>
            <div style="font-size:12px;color:var(--jnt-sub);">Vesting Date: <span class="mono-num">${SDK.esc(m.unlockDate)}</span> &bull; Target Tranche: <strong class="mono-num" style="color:var(--jnt-gold);">$${SDK.fmtNum(m.amountUsd)}</strong></div>
          </div>
          <button type="button" class="jnt-gold-btn btn-jnt-toggle-ms" data-idx="${idx}" style="padding:8px 14px;font-size:12px;">
            ${m.status === "UNLOCKED" ? "Lock Tranche" : "Dual-Authorize Early Release"}
          </button>
        </div>`
      )
      .join("");

    box.querySelectorAll(".btn-jnt-toggle-ms").forEach((b) => {
      b.addEventListener("click", () => {
        const idx = Number(b.dataset.idx);
        st.milestones[idx].status = st.milestones[idx].status === "UNLOCKED" ? "LOCKED_VESTING" : "UNLOCKED";
        renderTrustMilestonesModal();
        toast(`Updated milestone "${st.milestones[idx].title}" to ${st.milestones[idx].status}.`);
      });
    });
  }

  function renderTrustsAndVaults() {
    const ov = st.overview || {};
    const subs = ov.sub_accounts || [];
    const sel = document.getElementById("jntTrustTargetSel");
    if (sel) {
      sel.innerHTML = `<option value="">Select Family Trust...</option>` + subs.map((s) => `<option value="${SDK.esc(s.id)}">${SDK.esc(s.label)} ($${SDK.fmtNum(s.allocated_cash_usd)})</option>`).join("");
    }
    const tList = document.getElementById("jntTrustsList");
    if (tList) {
      tList.innerHTML = subs.length
        ? subs
            .map(
              (s) => `<div style="padding:14px 16px;border-radius:14px;background:#07171a;border:1px solid rgba(255,255,255,0.1);display:flex;justify-content:space-between;align-items:center;">
                <div>
                  <strong>${SDK.esc(s.label)}</strong> <span class="mono-num" style="font-size:11px;color:#9ca3af;">(${SDK.esc(s.account_code)})</span>
                  <div style="font-size:11.5px;color:#9ca3af;">50/50 Dual-Owner Family Trust Sleeve</div>
                </div>
                <strong class="mono-num" style="font-size:16px;color:#e5c158;">$${SDK.fmtNum(s.allocated_cash_usd)}</strong>
              </div>`
            )
            .join("")
        : `<div style="color:#9ca3af;font-size:12.5px;">No family trusts or education sub-wallets created yet.</div>`;
    }

    const vList = document.getElementById("jntVaultsList");
    const plans = ov.investment_plans || [];
    if (vList) {
      vList.innerHTML = plans
        .map(
          (p) => `<div style="padding:14px 16px;border-radius:14px;background:#07171a;border:1px solid rgba(255,255,255,0.1);display:flex;justify-content:space-between;align-items:center;">
            <div>
              <strong>${SDK.esc(p.name)}</strong> (${Number(p.daily_roi_pct).toFixed(2)}%/day &bull; ${p.duration_days}d)
              <div style="font-size:11.5px;color:#9ca3af;">Min $${SDK.fmtNum(p.min_amount, 0)}</div>
            </div>
            <button type="button" class="jnt-gold-btn btn-jnt-vault" data-id="${SDK.esc(p.id)}" data-min="${p.min_amount}">Allocate $${SDK.fmtNum(p.min_amount, 0)}</button>
          </div>`
        )
        .join("");

      vList.querySelectorAll(".btn-jnt-vault").forEach((b) => {
        b.addEventListener("click", async () => {
          try {
            await SDK.api("/api/v1/investments/subscribe", {
              method: "POST",
              body: { plan_id: b.dataset.id, amount_usd: Number(b.dataset.min || 500) },
            });
            toast("Allocated household capital into Family Fixed-Income Vault.");
            await syncJointApp();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }
  }

  function renderFamilyEquities() {
    const ov = st.overview || {};
    const openPos = (ov.positions || []).filter((o) => o.status === "OPEN");
    const hBox = document.getElementById("jntHoldingsBox");
    if (hBox) {
      hBox.innerHTML = openPos.length
        ? openPos
            .map((o) => {
              const pnl = Number(o.unrealized_pnl ?? 0);
              return `<div style="padding:13px 16px;border-radius:12px;background:#07171a;border:1px solid rgba(255,255,255,0.1);display:flex;justify-content:space-between;align-items:center;">
                <div>
                  <strong>${SDK.esc(o.symbol)}</strong> &bull; ${Math.max(1, Math.round(Number(o.lots) * 100))} Shares
                  <div style="font-size:11.5px;color:#9ca3af;">50% Holder 1 / 50% Holder 2</div>
                </div>
                <div style="display:flex;gap:10px;align-items:center;">
                  <span class="ent-badge ${pnl >= 0 ? "ent-badge-green" : "ent-badge-red"} mono-num">${pnl >= 0 ? "+" : "-"}$${SDK.fmtNum(Math.abs(pnl))}</span>
                  <button type="button" class="preset-btn btn-jnt-close" data-id="${SDK.esc(o.id)}" style="color:#fda4af;">Sell</button>
                </div>
              </div>`;
            })
            .join("")
        : `<div style="color:#9ca3af;font-size:12.5px;">No joint household stock holdings yet.</div>`;

      hBox.querySelectorAll(".btn-jnt-close").forEach((b) => {
        b.addEventListener("click", async () => {
          try {
            await SDK.api(`/api/v1/orders/${b.dataset.id}/close`, { method: "POST", body: {} });
            toast("Joint position liquidated to shared household cash.");
            await syncJointApp();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }

    const scr = st.screener || {};
    const baskets = scr.model_baskets || [];
    const bGrid = document.getElementById("jntBundlesGrid");
    if (bGrid) {
      bGrid.innerHTML = baskets
        .map(
          (b) => `<div class="jnt-box" style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
            <div>
              <span class="ent-badge ent-badge-blue">${SDK.esc(b.risk_profile)}</span>
              <h4 style="margin:6px 0 2px;">${SDK.esc(b.title)}</h4>
              <div style="font-size:12px;color:#9ca3af;">${SDK.esc(b.subtitle)}</div>
            </div>
            <button type="button" class="jnt-gold-btn btn-jnt-bundle" data-code="${SDK.esc(b.code)}">Acquire Portfolio</button>
          </div>`
        )
        .join("");

      bGrid.querySelectorAll(".btn-jnt-bundle").forEach((btn) => {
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
            toast(`Acquired "${res.basket_name}" into Joint Family Portfolio.`);
            await syncJointApp();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }

    const sGrid = document.getElementById("jntStocksGrid");
    const secs = scr.securities || [];
    if (sGrid) {
      sGrid.innerHTML = secs
        .map(
          (s) => `<div class="jnt-box" style="display:flex;flex-direction:column;justify-content:space-between;gap:12px;">
            <div>
              <div style="display:flex;justify-content:space-between;">
                <strong>${SDK.esc(s.symbol)}</strong>
                <span class="mono-num" style="color:#2dd4bf;">Div ${Number(s.dividend_yield_pct || 0).toFixed(2)}%</span>
              </div>
              <div style="font-size:12px;color:#9ca3af;">${SDK.esc(s.name)}</div>
              <div class="mono-num" style="font-size:22px;font-weight:800;color:#e5c158;margin-top:8px;">$${SDK.fmtPx(s.symbol, s.ask)}</div>
            </div>
            <button type="button" class="jnt-gold-btn btn-jnt-buy-stock" data-sym="${SDK.esc(s.symbol)}">Buy 1 Joint Share</button>
          </div>`
        )
        .join("");

      sGrid.querySelectorAll(".btn-jnt-buy-stock").forEach((b) => {
        b.addEventListener("click", async () => {
          try {
            const res = await SDK.api("/api/v1/orders/place", {
              method: "POST",
              body: { symbol: b.dataset.sym, side: "BUY", order_type: "MARKET", lots: 0.01 },
            });
            toast(`Acquired 1 Joint Share of ${res.order.symbol} @ $${SDK.fmtPx(res.order.symbol, res.order.entry_price)}.`);
            await syncJointApp();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }
  }

  function renderBankingAndPlans() {
    const ov = st.overview || {};
    const g = ov.grade || {};
    const tiers = g.available_tiers || [];
    const activeCode = String(g.subscription_tier || "").toUpperCase();
    const pGrid = document.getElementById("jntPlansGrid");
    if (pGrid && tiers.length) {
      pGrid.innerHTML = tiers
        .map((t) => {
          const isCurr = t.code === activeCode;
          return `<div style="padding:16px;border-radius:14px;background:#07171a;border:1px solid ${isCurr ? "#e5c158" : "rgba(255,255,255,0.12)"};display:flex;justify-content:space-between;align-items:center;gap:12px;">
            <div>
              <strong>${SDK.esc(t.name)} ($${SDK.fmtNum(t.monthly_fee_usd, 0)}/mo)</strong> &bull; ${t.max_leverage}:1 Joint Margin
              <div style="font-size:11.5px;color:#9ca3af;">${SDK.esc((t.features && t.features[0]) || "")}</div>
            </div>
            <button type="button" class="jnt-gold-btn btn-jnt-plan" data-code="${SDK.esc(t.code)}" ${isCurr ? "disabled" : ""}>${isCurr ? "Active" : "Select"}</button>
          </div>`;
        })
        .join("");

      pGrid.querySelectorAll(".btn-jnt-plan").forEach((b) => {
        b.addEventListener("click", async () => {
          try {
            const res = await SDK.api("/api/v1/account/tier/upgrade", {
              method: "POST",
              body: { tier_code: b.dataset.code },
            });
            toast(`Activated ${res.tier_name}.`);
            await syncJointApp();
          } catch (err) {
            toast(err.message, true);
          }
        });
      });
    }
  }

  function bindEvents() {
    document.querySelectorAll(".jnt-pillar-btn[data-jnt-pillar]").forEach((b) => {
      b.addEventListener("click", () => switchPillar(b.dataset.jntPillar));
    });

    document.querySelectorAll("[data-jnt-close-modal]").forEach((b) => {
      b.addEventListener("click", () => closeModal(b.dataset.jntCloseModal));
    });
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") {
        document.querySelectorAll(".jnt-modal-backdrop.open").forEach((m) => m.classList.remove("open"));
      }
    });

    document.getElementById("jntQuorumThresholdSel")?.addEventListener("change", (ev) => {
      const val = Number(ev.target.value);
      setTxt(
        "jntQuorumRuleLbl",
        val === 0 ? "All Household Actions Require Mandatory 2-of-2 Co-Signature" : `Mandatory 2-of-2 Co-Signature above $${SDK.fmtNum(val, 0)} USD`
      );
      toast("Updated Dual-Holder Governance Quorum threshold.");
    });

    /* Ceremony Modal Seal Execution */
    document.getElementById("jntConfirmCeremonySealBtn")?.addEventListener("click", async () => {
      if (!st.activeCeremonyReq) return;
      try {
        await SDK.api(`/api/v1/joint/cosign-requests/${st.activeCeremonyReq.id}/approve`, { method: "POST", body: {} });
        closeModal("jntSignatureCeremonyModal");
        toast("Partner 2 Cryptographic Seal Affixed — 2-of-2 Family Office Resolution Approved.");
        await syncJointApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    /* Partner 2 Counter-Proposal Submission */
    document.getElementById("jntSubmitAmendmentBtn")?.addEventListener("click", async () => {
      if (!st.activeAmendReq) return;
      try {
        await SDK.api(`/api/v1/joint/cosign-requests/${st.activeAmendReq.id}/amend`, {
          method: "POST",
          body: {
            title: document.getElementById("jntAmendTitleIn").value.trim(),
            amount_usd: Number(document.getElementById("jntAmendAmtIn").value || 0),
            note: document.getElementById("jntAmendNoteIn").value.trim(),
          },
        });
        closeModal("jntCounterProposalModal");
        toast("Partner 2 counter-proposal recorded on the Joint Family Office Ledger.");
        await syncJointApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    /* Succession Deed & Stress-Test Modal */
    const openSuccFn = () => {
      renderSuccessionStressModal();
      openModal("jntSuccessionModal");
    };
    document.getElementById("jntOpenSuccessionModalBtn")?.addEventListener("click", openSuccFn);
    document.getElementById("jntOpenSuccessionModalBtn2")?.addEventListener("click", openSuccFn);
    document.getElementById("jntHeirChildPct")?.addEventListener("input", renderSuccessionStressModal);
    document.getElementById("jntSaveSuccessionDeedBtn")?.addEventListener("click", async () => {
      const childPct = Number(document.getElementById("jntHeirChildPct")?.value || 75);
      try {
        await SDK.api("/api/v1/joint/cosign-requests", {
          method: "POST",
          body: {
            request_type: "ESTATE_SURVIVORSHIP_DEED",
            title: `JTWROS Succession Waterfall Deed (${childPct}% Children Trust / ${100 - childPct}% Foundation)`,
            amount_usd: 0,
          },
        });
        closeModal("jntSuccessionModal");
        toast("Succession Waterfall Deed committed to 2-of-2 Co-Signature Queue.");
        await syncJointApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    /* Trust Milestone Vesting Schedule Modal */
    const openMsFn = () => {
      renderTrustMilestonesModal();
      openModal("jntTrustScheduleModal");
    };
    document.getElementById("jntOpenTrustScheduleModalBtn")?.addEventListener("click", openMsFn);
    document.getElementById("jntOpenTrustScheduleModalBtn2")?.addEventListener("click", openMsFn);

    document.getElementById("jCosignForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await SDK.api("/api/v1/joint/cosign-requests", {
          method: "POST",
          body: {
            request_type: document.getElementById("jntCosignType").value,
            title: document.getElementById("jntCosignTitle").value.trim(),
            amount_usd: Number(document.getElementById("jntCosignAmt").value || 0),
          },
        });
        document.getElementById("jntCosignTitle").value = "";
        toast("Holder 1 signature recorded — routed to Holder 2 for 2-of-2 Signing Ceremony.");
        await syncJointApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("jntCreateTrustBtn")?.addEventListener("click", async () => {
      const label = document.getElementById("jntTrustNameIn").value.trim();
      if (!label) return;
      try {
        await SDK.api("/api/v1/institutional/sub-accounts", {
          method: "POST",
          body: { label, strategy_type: document.getElementById("jntTrustTypeIn").value, max_leverage: 15, margin_mode: "ISOLATED" },
        });
        document.getElementById("jntTrustNameIn").value = "";
        toast(`Created Family Trust "${label}".`);
        await syncJointApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("jntMoveTrustBtn")?.addEventListener("click", async () => {
      const subId = document.getElementById("jntTrustTargetSel").value;
      const direction = document.getElementById("jntTrustDirSel").value;
      const amount_usd = Number(document.getElementById("jntTrustAmtIn").value || 0);
      if (!subId || amount_usd <= 0) return;
      try {
        await SDK.api(`/api/v1/institutional/sub-accounts/${encodeURIComponent(subId)}/transfer`, {
          method: "POST",
          body: { direction, amount_usd },
        });
        document.getElementById("jntTrustAmtIn").value = "";
        toast(`Transferred $${SDK.fmtNum(amount_usd)}.`);
        await syncJointApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("jntClaimDivBtn")?.addEventListener("click", async () => {
      try {
        const res = await SDK.api("/api/v1/securities/claim-dividend", { method: "POST", body: {} });
        toast(`Harvested $${SDK.fmtNum(res.dividend_credited_usd)} joint household dividends.`);
        await syncJointApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("jntSubmitDepBtn")?.addEventListener("click", async () => {
      try {
        await SDK.api("/api/v1/wallet/deposit-request", {
          method: "POST",
          body: {
            rail: document.getElementById("jntDepRail").value,
            asset: "USD",
            amount_usd: Number(document.getElementById("jntDepAmt").value || 5000),
            tx_proof_note: document.getElementById("jntDepNote").value.trim() || "JOINT-BANK-WIRE",
          },
        });
        toast("Joint deposit proof submitted.");
        await syncJointApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("jntSubmitPayBtn")?.addEventListener("click", async () => {
      const dest = document.getElementById("jntPayDest").value.trim();
      if (!dest) return;
      try {
        const asset = document.getElementById("jntPayAsset").value;
        await SDK.api("/api/v1/payouts/request", {
          method: "POST",
          body: {
            amount_usd: Number(document.getElementById("jntPayAmt").value || 1000),
            asset,
            network_or_rail: asset === "USD" ? "FEDWIRE" : "TRC-20",
            destination_address: dest,
            source_wallet: "CASH_AND_EARNINGS",
          },
        });
        toast("Joint disbursement queued.");
        await syncJointApp();
      } catch (err) {
        toast(err.message, true);
      }
    });

    document.getElementById("jntLogoutBtn")?.addEventListener("click", async () => {
      try { await SDK.api("/api/v1/auth/logout", { method: "POST", body: {}, authRedirect: false }); } catch (_) {}
      SDK.clearSession();
      window.location.href = "/login";
    });
  }


  /* ==========================================================================
     JOINT FAMILY OFFICE 50/50 SURVIVORSHIP SUITE — 27-SECURITY MULTI-QUARTER FUNDAMENTAL & DIVIDEND LEDGER
     ========================================================================== */
  const JOINT_FAMILY_EQUITY_LEDGER = {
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
     EXTENDED JOINT FAMILY OFFICE CHARTER, TRANCHE & 50/50 EQUITY CONTROLLERS
     ========================================================================== */
  function bindExtendedJointFamilyEvents() {
    document.querySelectorAll(".btn-jnt-charter-propose, .btn-jnt-stage-tranche").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const title = btn.dataset.title || "Joint Family Office Resolution";
        const amt = Number(btn.dataset.amt || 10000);
        try {
          await SDK.api("/api/v1/joint/cosign-requests", {
            method: "POST",
            body: {
              request_type: "EDUCATION_529_ALLOCATION",
              title,
              amount_usd: amt,
            },
          });
          switchPillar("estate");
          toast(`Staged "${title}" ($${SDK.fmtNum(amt)}) in 2-of-2 Co-Signature Queue.`);
          await syncJointApp();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    document.querySelectorAll(".btn-jnt-propose-stock").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const sym = btn.dataset.sym || "AAPL/USD";
        const px = Number(btn.dataset.px || 250);
        const blockAmt = Math.round(px * 20);
        try {
          await SDK.api("/api/v1/joint/cosign-requests", {
            method: "POST",
            body: {
              request_type: "JOINT_DISBURSEMENT",
              title: `Acquire 20 Joint Household Shares of ${sym} (50/50 JTWROS Attribution)`,
              amount_usd: blockAmt,
            },
          });
          switchPillar("estate");
          toast(`Holder 1 signed 20-share ${sym} proposal — routed to Holder 2 for 2-of-2 Ceremony.`);
          await syncJointApp();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });

    /* Modal 5: Joint Family Real-Asset & Bullion Registry */
    document.getElementById("jntOpenRealAssetModalBtn")?.addEventListener("click", () => {
      openModal("jntRealAssetModal");
    });
    document.getElementById("jntRegisterRealAssetBtn")?.addEventListener("click", async () => {
      try {
        const res = await SDK.api("/api/v1/joint/estate-assets", {
          method: "POST",
          body: {
            asset_name: document.getElementById("jntRealAssetNameIn").value.trim(),
            category: document.getElementById("jntRealAssetCatSel").value,
            valuation_usd: Number(document.getElementById("jntRealAssetValIn").value || 500000),
            custody_location: "Swiss Family Office Custody Deed",
          },
        });
        const a = res.estate_asset;
        const box = document.getElementById("jntRegisteredAssetsList");
        if (box) {
          box.insertAdjacentHTML(
            "afterbegin",
            `<div style="padding:12px 14px;border-radius:12px;background:#07171a;border:1px solid var(--jnt-border);display:flex;justify-content:space-between;align-items:center;font-size:12.5px;">
              <div>
                <span class="ent-badge ent-badge-green">${SDK.esc(a.category)}</span>
                <strong style="display:block;margin-top:4px;">${SDK.esc(a.asset_name)}</strong>
                <div style="font-size:11.5px;color:#9ca3af;">Holder 1 (50%): $${SDK.fmtNum(a.holder_1_share_usd)} &bull; Holder 2 (50%): $${SDK.fmtNum(a.holder_2_share_usd)}</div>
              </div>
              <strong class="mono-num" style="color:var(--jnt-gold);font-size:15px;">$${SDK.fmtNum(a.valuation_usd)}</strong>
            </div>`
          );
        }
        toast(`Registered "${a.asset_name}" ($${SDK.fmtNum(a.valuation_usd)}) under 50/50 JTWROS Survivorship Deed.`);
      } catch (err) {
        toast(err.message, true);
      }
    });
  }

  document.addEventListener("DOMContentLoaded", async () => {
    bindEvents();
    bindExtendedJointFamilyEvents();
    await syncJointApp();
  });
})();
