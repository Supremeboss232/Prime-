/*
 * Authentication & 5-Step Institutional Onboarding Controller
 * Externalized for Strict CSP Compliance (Zero Inline Scripts)
 */
(function () {
  "use strict";

  const { esc, getCsrf, getToken, setSession, api } = window.StockerSDK;

  function showBox(el, msg, kind) {
    if (!el) return;
    el.textContent = msg;
    el.className = (el.dataset.baseClass || "auth-alert") + " " + (kind === "ok" ? "ok" : "err");
  }

  /* 1. LOGIN PAGE */
  function initLogin() {
    const form = document.getElementById("loginForm");
    if (!form) return;

    /* Auto-redirect if user already has an active verified session (unless ?switch=1) */
    const params = new URLSearchParams(window.location.search);
    if (params.get("switch") !== "1" && (getToken() || document.cookie.includes("stocker_"))) {
      api("/api/v1/auth/me", { authRedirect: false })
        .then((me) => {
          if (me && me.user) {
            setSession(getToken(), me.user);
            window.location.replace(window.StockerSDK.getUserHomeRoute(me.user));
          }
        })
        .catch(() => {});
    }
    const alertBox = document.getElementById("loginAlert");
    alertBox.dataset.baseClass = "auth-alert";
    const mfaBox = document.getElementById("mfaChallengeSection");
    const totpGroup = document.getElementById("totpGroup");
    const recoveryGroup = document.getElementById("recoveryGroup");
    const totpInput = document.getElementById("totpCodeInput");
    const recInput = document.getElementById("recoveryCodeInput");
    const toggleRec = document.getElementById("toggleRecoveryBtn");
    const submitBtn = document.getElementById("loginSubmitBtn");
    let usingRecovery = false;

    if (toggleRec) {
      toggleRec.addEventListener("click", () => {
        usingRecovery = !usingRecovery;
        totpGroup.style.display = usingRecovery ? "none" : "block";
        recoveryGroup.style.display = usingRecovery ? "block" : "none";
        toggleRec.textContent = usingRecovery ? "Use 6-Digit Authenticator" : "Use Recovery Code";
        (usingRecovery ? recInput : totpInput).focus();
      });
    }

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      alertBox.className = "auth-alert";
      submitBtn.disabled = true;
      try {
        const payload = {
          email: document.getElementById("loginEmail").value.trim(),
          password: document.getElementById("loginPassword").value,
        };
        if (mfaBox && mfaBox.style.display !== "none") {
          if (usingRecovery && recInput.value.trim()) payload.recovery_code = recInput.value.trim();
          else if (totpInput.value.trim()) payload.totp_code = totpInput.value.trim();
        }
        const data = await api("/api/v1/auth/login", {
          method: "POST",
          authRedirect: false,
          body: JSON.stringify(payload),
        });
        if (data.requires_2fa) {
          mfaBox.style.display = "block";
          showBox(alertBox, data.message || "Enter your 6-digit authenticator verification code.", "ok");
          totpInput.focus();
          submitBtn.textContent = "Verify 2FA & Sign In";
          return;
        }
        setSession(data.access_token || "", data.user || {});
        showBox(alertBox, "Authenticated. Redirecting to your account portal...", "ok");
        if (data.user && data.user.is_admin) {
          window.location.href = "/admin";
        } else {
          const trk = String((data.user && data.user.entity_type) || "INDIVIDUAL").toLowerCase();
          const portalPath = ["individual", "joint", "corporate", "institutional"].includes(trk)
            ? `/portal/${trk}`
            : "/portal/individual";
          window.location.href = portalPath;
        }
      } catch (err) {
        showBox(alertBox, err.message, "err");
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  /* 2. REGISTER PAGE (4-TRACK ACCOUNT SELECTOR) */
  function initRegister() {
    const form = document.getElementById("registerForm");
    if (!form) return;
    const params = new URLSearchParams(window.location.search);
    const refCode = params.get("ref");
    if (refCode) {
      const refInput = document.getElementById("regRef");
      if (refInput) refInput.value = refCode;
    }

    const alertBox = document.getElementById("regAlert");
    alertBox.dataset.baseClass = "auth-alert";
    const submitBtn = document.getElementById("regSubmitBtn");
    const entityIn = document.getElementById("regEntity");
    const tierSel = document.getElementById("regTier");
    const jointBox = document.getElementById("regJointFields");
    const corpBox = document.getElementById("regCorpFields");
    const subTitle = document.getElementById("regTrackSubtitle");
    const nameLbl = document.getElementById("regNameLabel");

    const trackConfigs = {
      INDIVIDUAL: {
        sub: "Track 1: Personal Individual Investor • Fast-Track 4-Step Personal KYC",
        nameLabel: "Your Full Legal Name",
        btnText: "Open Individual Account & Continue to Personal KYC \u2192",
        tiers: [
          { val: "Personal Basic", txt: "Personal Basic ($0/mo \u2022 10:1 Margin & Direct Equities)" },
          { val: "Personal Plus", txt: "Personal Plus ($29/mo \u2022 20:1 \u2022 Waived at $5k AUM)" },
          { val: "Personal Pro Trader", txt: "Personal Pro Trader ($99/mo \u2022 30:1 \u2022 Waived at $20k AUM)" },
        ],
      },
      JOINT: {
        sub: "Track 2: Joint / Family Account • Dual-Signatory Shared Ownership KYC",
        nameLabel: "Primary Account Holder Legal Name",
        btnText: "Open Joint Family Account & Continue to Dual KYC \u2192",
        tiers: [
          { val: "Joint Standard", txt: "Joint Standard ($0/mo \u2022 15:1 Margin & Family Vaults)" },
          { val: "Family Wealth Plus", txt: "Family Wealth Plus ($79/mo \u2022 25:1 \u2022 Waived at $15k AUM)" },
        ],
      },
      CORPORATE: {
        sub: "Track 3: Corporate Treasury • Operating Company / LLC KYB & Department Sub-Accounts",
        nameLabel: "Authorized Corporate Signatory Name",
        btnText: "Open Corporate Treasury Account & Continue to KYB \u2192",
        tiers: [
          { val: "Corporate Standard", txt: "Corporate Standard ($0/mo \u2022 20:1 Base Corporate Treasury)" },
          { val: "Commercial Treasury Desk", txt: "Commercial Treasury Desk ($149/mo \u2022 30:1 \u2022 Waived at $25k)" },
          { val: "Corporate Global Hedging", txt: "Corporate Global Hedging ($399/mo \u2022 40:1 \u2022 Waived at $75k)" },
        ],
      },
      INSTITUTIONAL: {
        sub: "Track 4: Institutional Prime • Hedge Fund / Asset Manager LEI, Raw ECN & FIX/HMAC API",
        nameLabel: "Managing Partner / Authorized Signatory Name",
        btnText: "Open Institutional Prime Account & Continue to KYB Dossier \u2192",
        tiers: [
          { val: "Prime Institutional", txt: "Prime Institutional ($499/mo \u2022 50:1 Raw 0.0 Pips \u2022 Waived at $100k)" },
          { val: "Sovereign / Family Office", txt: "Sovereign / Family Office ($1,499/mo \u2022 Dedicated Pool \u2022 Waived at $500k)" },
        ],
      },
    };

    const applyTrack = (track) => {
      const cfg = trackConfigs[track] || trackConfigs.INDIVIDUAL;
      if (entityIn) entityIn.value = track;
      if (subTitle) subTitle.textContent = cfg.sub;
      if (nameLbl) nameLbl.textContent = cfg.nameLabel;
      if (submitBtn) submitBtn.textContent = cfg.btnText;
      if (jointBox) jointBox.style.display = track === "JOINT" ? "grid" : "none";
      if (corpBox) corpBox.style.display = (track === "CORPORATE" || track === "INSTITUTIONAL") ? "grid" : "none";
      if (tierSel) {
        tierSel.innerHTML = cfg.tiers.map((t) => `<option value="${esc(t.val)}">${esc(t.txt)}</option>`).join("");
      }
      document.querySelectorAll("#regTrackCards .track-card-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.track === track);
      });
      const partnerBtn = document.getElementById("btnOpenRegPartnerModal");
      if (partnerBtn) {
        if (track === "JOINT") {
          partnerBtn.style.display = "inline-flex";
          partnerBtn.textContent = "+ Add Second Owner / Partner Details";
        } else if (track === "CORPORATE" || track === "INSTITUTIONAL") {
          partnerBtn.style.display = "inline-flex";
          partnerBtn.textContent = "+ Add Company / Fund Details";
        } else {
          partnerBtn.style.display = "none";
        }
      }
      const sumBadge = document.getElementById("regSummaryBadgeText");
      if (sumBadge && tierSel) {
        const ctry = document.getElementById("regCountry")?.value || "US";
        sumBadge.textContent = `${tierSel.value} • ${ctry}`;
      }
    };

    document.getElementById("regTier")?.addEventListener("change", () => {
      const sumBadge = document.getElementById("regSummaryBadgeText");
      if (sumBadge) {
        const ctry = document.getElementById("regCountry")?.value || "US";
        sumBadge.textContent = `${document.getElementById("regTier").value} • ${ctry}`;
      }
    });
    document.getElementById("regCountry")?.addEventListener("input", () => {
      const sumBadge = document.getElementById("regSummaryBadgeText");
      if (sumBadge && tierSel) {
        sumBadge.textContent = `${tierSel.value} • ${document.getElementById("regCountry").value || "US"}`;
      }
    });

    document.querySelectorAll("#regTrackCards .track-card-btn").forEach((btn) => {
      btn.addEventListener("click", () => applyTrack(btn.dataset.track));
    });
    const urlTrack = (params.get("track") || "").toUpperCase();
    if (trackConfigs[urlTrack]) applyTrack(urlTrack);

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      alertBox.className = "auth-alert";
      submitBtn.disabled = true;
      try {
        const payload = {
          full_name: form.full_name.value.trim(),
          entity_type: form.entity_type.value,
          email: form.email.value.trim(),
          phone: form.phone.value.trim(),
          country: form.country.value.trim(),
          account_tier: form.account_tier.value,
          company_name: form.company_name ? form.company_name.value.trim() : "",
          registration_number: form.registration_number ? form.registration_number.value.trim() : "",
          co_applicant_name: form.co_applicant_name ? form.co_applicant_name.value.trim() : "",
          co_applicant_email: form.co_applicant_email ? form.co_applicant_email.value.trim() : "",
          password: form.password.value,
          referral_code: form.referral_code.value.trim(),
        };
        const data = await api("/api/v1/auth/register", {
          method: "POST",
          authRedirect: false,
          body: JSON.stringify(payload),
        });
        setSession(data.access_token || "", data.user || {});
        showBox(alertBox, `Provisioned ${payload.entity_type} account. Redirecting to tailored KYC/KYB verification...`, "ok");
        setTimeout(() => {
          window.location.href = "/onboarding";
        }, 450);
      } catch (err) {
        showBox(alertBox, err.message, "err");
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  /* 3. FORGOT PASSWORD PAGE */
  function initForgotPassword() {
    const reqForm = document.getElementById("resetReqForm");
    const confForm = document.getElementById("resetConfirmForm");
    if (!reqForm) return;
    const alertBox = document.getElementById("fpAlert");
    alertBox.dataset.baseClass = "lov-alert";

    reqForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const data = await api("/api/v1/auth/password-reset/request", {
          method: "POST",
          authRedirect: false,
          body: JSON.stringify({ email: document.getElementById("fpEmail").value.trim() }),
        });
        showBox(alertBox, data.message, "ok");
        const confModal = document.getElementById("fpConfirmTokenModal");
        if (confModal) confModal.classList.add("open");
        if (confForm) confForm.style.display = "grid";
      } catch (err) {
        showBox(alertBox, err.message, "err");
      }
    });

    if (confForm) {
      confForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          const data = await api("/api/v1/auth/password-reset/confirm", {
            method: "POST",
            authRedirect: false,
            body: JSON.stringify({
              email: document.getElementById("fpEmail").value.trim(),
              reset_token: document.getElementById("fpToken").value.trim(),
              new_password: document.getElementById("fpNewPass").value,
            }),
          });
          showBox(alertBox, data.message, "ok");
          setTimeout(() => {
            window.location.href = "/login";
          }, 900);
        } catch (err) {
          showBox(alertBox, err.message, "err");
        }
      });
    }
  }

  /* 4. 5-STEP INSTITUTIONAL ONBOARDING */
  function initOnboarding() {
    const dropzone = document.getElementById("kycDropzone");
    if (!dropzone) return;
    const alertBox = document.getElementById("onbAlert");
    alertBox.dataset.baseClass = "onb-alert";

    function goStep(stepNum) {
      document.querySelectorAll(".onb-panel").forEach((p) => p.classList.remove("active"));
      document.querySelectorAll(".onb-step-pill").forEach((b) => b.classList.remove("active"));
      const panel = document.querySelector(`.onb-panel[data-panel="${stepNum}"]`);
      const pill = document.querySelector(`.onb-step-pill[data-step="${stepNum}"]`);
      if (panel) panel.classList.add("active");
      if (pill) pill.classList.add("active");
    }

    document.querySelectorAll(".onb-step-pill, [data-go-step]").forEach((btn) => {
      btn.addEventListener("click", () => goStep(btn.dataset.step || btn.dataset.goStep));
    });

    const entitySel = document.getElementById("onbEntityType");
    const corpFields = document.getElementById("corporateFields");
    const jointFields = document.getElementById("jointFields");
    const applyOnbTrackUI = (track) => {
      const t = (track || "INDIVIDUAL").toUpperCase();
      if (corpFields) corpFields.style.display = (t === "CORPORATE" || t === "INSTITUTIONAL") ? "grid" : "none";
      if (jointFields) jointFields.style.display = t === "JOINT" ? "grid" : "none";
      const entModalBtn = document.getElementById("btnOpenOnbEntityModal");
      if (entModalBtn) {
        if (t === "JOINT") {
          entModalBtn.style.display = "inline-flex";
          entModalBtn.textContent = "+ Edit Second Owner / Partner Info";
        } else if (t === "CORPORATE" || t === "INSTITUTIONAL") {
          entModalBtn.style.display = "inline-flex";
          entModalBtn.textContent = "+ Edit Company / Fund Info";
        } else {
          entModalBtn.style.display = "none";
        }
      }
      const titles = {
        INDIVIDUAL: ["1. Personal Account Verification", "Verify Your Personal Identity", "Complete the 5 quick steps below to unlock deposits, stocks, and withdrawals."],
        JOINT: ["2. Joint Family Account Verification", "Verify Both Shared Account Owners", "Confirm both owners' details and upload Photo ID + Address proof."],
        CORPORATE: ["3. Corporate Business Verification", "Verify Your Company & Manager ID", "Confirm your company registration details and upload your verification files."],
        INSTITUTIONAL: ["4. Institutional Fund Verification", "Verify Your Fund & Authorized Manager", "Confirm your fund details and upload your verification documents."],
      };
      const meta = titles[t] || titles.INDIVIDUAL;
      const ey = document.getElementById("onbTrackEyebrow");
      const ti = document.getElementById("onbTrackTitle");
      const su = document.getElementById("onbTrackSubtitle");
      if (ey) ey.textContent = meta[0];
      if (ti) ti.textContent = meta[1];
      if (su) su.textContent = meta[2];
    };
    entitySel.addEventListener("change", () => {
      applyOnbTrackUI(entitySel.value);
      const t = (entitySel.value || "INDIVIDUAL").toUpperCase();
      if (t !== "INDIVIDUAL") {
        document.getElementById("onbEntityDetailsModal")?.classList.add("open");
      }
    });

    function renderDocs(docs) {
      const box = document.getElementById("uploadedDocsList");
      if (!docs || !docs.length) {
        box.innerHTML = `<span style="color:#64748b;">No documents uploaded yet. Upload GOV_ID_FRONT + PROOF_OF_ADDRESS.</span>`;
        return;
      }
      box.innerHTML = docs
        .map((d) => {
          const kb = Math.max(1, Math.round((d.file_size_bytes || 0) / 1024));
          const canDel = d.status !== "VERIFIED";
          return `<div style="background:var(--obsidian-950);border:1px solid var(--obsidian-border);border-radius:8px;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <div>
              <strong style="color:#f8fafc;">${esc(d.doc_type)}</strong>
              <div style="font-size:11.5px;color:#94a3b8;">${esc(d.original_filename)} (${kb} KB) • SHA ${esc((d.sha256_checksum || "").slice(0, 10))}</div>
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="ent-badge ent-badge-green">${esc(d.status)}</span>
              ${canDel ? `<button type="button" class="preset-btn del-kyc-doc" data-id="${esc(d.id)}" style="color:#fca5a5;">Remove</button>` : ""}
            </div>
          </div>`;
        })
        .join("");

      box.querySelectorAll(".del-kyc-doc").forEach((b) =>
        b.addEventListener("click", async () => {
          try {
            await api(`/api/v1/onboarding/kyc/${b.dataset.id}`, { method: "DELETE" });
            showBox(alertBox, "Document removed from vault.", "ok");
            loadStatus();
          } catch (err) {
            showBox(alertBox, err.message, "err");
          }
        })
      );
    }

    async function loadStatus() {
      try {
        const data = await api("/api/v1/onboarding/status");
        const badge = document.getElementById("stageBadge");
        badge.textContent = data.compliance_stage || "REGISTERED";
        badge.className = "ent-badge " + (data.compliance_stage === "APPROVED_TRADING_ENABLED" ? "ent-badge-green" : "ent-badge-amber");

        const app = data.application || {};
        const trackType = (app.entity_type || data.entity_type || "INDIVIDUAL").toUpperCase();
        entitySel.value = trackType;
        applyOnbTrackUI(trackType);
        if (app.legal_name) document.getElementById("onbLegalName").value = app.legal_name;
        if (app.company_name) document.getElementById("onbCompanyName").value = app.company_name;
        if (app.registration_number) document.getElementById("onbRegNum").value = app.registration_number;
        if (app.ubo_details) document.getElementById("onbUbo").value = app.ubo_details;
        if (app.co_applicant_name && document.getElementById("onbCoName")) document.getElementById("onbCoName").value = app.co_applicant_name;
        if (app.co_applicant_email && document.getElementById("onbCoEmail")) document.getElementById("onbCoEmail").value = app.co_applicant_email;
        if (app.date_of_birth) document.getElementById("onbDob").value = app.date_of_birth;
        if (app.nationality) document.getElementById("onbNationality").value = app.nationality;
        if (app.residential_address) document.getElementById("onbAddress").value = app.residential_address;
        if (app.tax_id_masked) document.getElementById("maskedTaxHint").textContent = `(Saved: ${app.tax_id_masked})`;
        if (app.pep_declared) document.getElementById("onbPep").checked = true;
        if (app.digital_signature) document.getElementById("onbSignature").value = app.digital_signature;

        if (data.suitability_score > 0) {
          document.getElementById("suitScoreDisplay").style.display = "block";
          document.getElementById("suitScoreVal").textContent = `${data.suitability_score} / 100 (${app.suitability_status || "SCORED"})`;
        }
        const docs = data.documents || [];
        renderDocs(docs);

        /* Update Right-Hand Dossier Completeness Meter & Checklist */
        const hasProfile = Boolean(app.legal_name && app.tax_id_masked);
        const hasSuit = Number(data.suitability_score || app.suitability_score || 0) > 0;
        const hasGovId = docs.some((d) => d.doc_type === "GOV_ID_FRONT");
        const hasPoa = docs.some((d) => d.doc_type === "PROOF_OF_ADDRESS");
        const hasSig = Boolean(app.digital_signature) || (data.compliance_stage === "PENDING_COMPLIANCE_REVIEW" || data.compliance_stage === "APPROVED_TRADING_ENABLED");

        const setChk = (rowId, badgeId, ok, okText, waitText) => {
          const r = document.getElementById(rowId);
          const b = document.getElementById(badgeId);
          if (r) r.classList.toggle("pass", ok);
          if (b) {
            b.textContent = ok ? okText : waitText;
            b.className = "ent-badge " + (ok ? "ent-badge-green" : "ent-badge-amber");
          }
        };
        setChk("chkProfile", "chkProfileBadge", hasProfile, "READY", "PENDING");
        setChk("chkSuit", "chkSuitBadge", hasSuit, "SCORED", "PENDING");
        setChk("chkGovId", "chkGovIdBadge", hasGovId, "UPLOADED", "MISSING");
        setChk("chkPoa", "chkPoaBadge", hasPoa, "UPLOADED", "MISSING");
        setChk("chkSig", "chkSigBadge", hasSig, "SIGNED", "PENDING");

        const pct = [hasProfile, hasSuit, hasGovId, hasPoa, hasSig].filter(Boolean).length * 20;
        const pctLbl = document.getElementById("dossierPctLabel");
        const pctBar = document.getElementById("dossierPctBar");
        if (pctLbl) pctLbl.textContent = `${pct}%`;
        if (pctBar) pctBar.style.width = `${pct}%`;

        /* Auto-advance document category selector if GOV_ID_FRONT is already uploaded */
        const docSel = document.getElementById("kycDocType");
        if (docSel && hasGovId && !hasPoa) docSel.value = "PROOF_OF_ADDRESS";

        if (data.compliance_stage === "PENDING_COMPLIANCE_REVIEW") {
          showBox(alertBox, "Your dossier has been submitted and is awaiting Compliance Officer approval.", "ok");
        } else if (data.compliance_stage === "APPROVED_TRADING_ENABLED") {
          showBox(alertBox, "Your account is fully KYC verified and approved for Live Capital Execution!", "ok");
        } else if (data.compliance_stage === "REJECTED") {
          showBox(alertBox, "Compliance Note: " + (app.reviewer_note || "Please review documents and re-submit."), "err");
        }
      } catch (err) {
        showBox(alertBox, "Unable to sync onboarding dossier: " + err.message, "err");
      }
    }

    document.getElementById("saveProfileBtn").addEventListener("click", async () => {
      try {
        const data = await api("/api/v1/onboarding/profile", {
          method: "POST",
          body: JSON.stringify({
            entity_type: entitySel.value,
            legal_name: document.getElementById("onbLegalName").value.trim(),
            company_name: document.getElementById("onbCompanyName").value.trim(),
            registration_number: document.getElementById("onbRegNum").value.trim(),
            ubo_details: document.getElementById("onbUbo").value.trim(),
            co_applicant_name: document.getElementById("onbCoName") ? document.getElementById("onbCoName").value.trim() : "",
            co_applicant_email: document.getElementById("onbCoEmail") ? document.getElementById("onbCoEmail").value.trim() : "",
            date_of_birth: document.getElementById("onbDob").value.trim(),
            nationality: document.getElementById("onbNationality").value.trim(),
            residential_address: document.getElementById("onbAddress").value.trim(),
            tax_id: document.getElementById("onbTaxId").value.trim(),
            pep_declared: document.getElementById("onbPep").checked,
          }),
        });
        if (data.tax_id_masked) document.getElementById("maskedTaxHint").textContent = `(Saved: ${data.tax_id_masked})`;
        document.getElementById("stageBadge").textContent = data.compliance_stage;
        showBox(alertBox, "Steps 1-2 saved securely (Tax ID Fernet-encrypted).", "ok");
        await loadStatus();
        goStep(3);
      } catch (err) {
        showBox(alertBox, err.message, "err");
      }
    });

    document.getElementById("saveSuitabilityBtn").addEventListener("click", async () => {
      try {
        const data = await api("/api/v1/onboarding/suitability", {
          method: "POST",
          body: JSON.stringify({
            annual_income_tier: document.getElementById("onbIncome").value,
            liquid_net_worth_tier: document.getElementById("onbNetWorth").value,
            source_of_funds: document.getElementById("onbSource").value,
            trading_experience_years: document.getElementById("onbExp").value,
            quiz_margin_answer: document.getElementById("quizMargin").value,
            quiz_leverage_answer: document.getElementById("quizLev").value,
          }),
        });
        document.getElementById("suitScoreDisplay").style.display = "block";
        document.getElementById("suitScoreVal").textContent = `${data.suitability_score} / 100 (${data.suitability_status})`;
        document.getElementById("stageBadge").textContent = data.compliance_stage;
        showBox(alertBox, `Suitability scored at ${data.suitability_score}/100 (${data.suitability_status}).`, "ok");
        await loadStatus();
        goStep(4);
      } catch (err) {
        showBox(alertBox, err.message, "err");
      }
    });

    const fileInput = document.getElementById("kycFileInput");
    async function handleUploadFile(file) {
      if (!file) return;
      const fd = new FormData();
      fd.append("doc_type", document.getElementById("kycDocType").value);
      fd.append("file", file);
      const hdrs = {};
      if (getToken()) hdrs["Authorization"] = "Bearer " + getToken();
      if (getCsrf()) hdrs["X-CSRF-Token"] = getCsrf();
      try {
        const res = await fetch("/api/v1/onboarding/kyc-upload", {
          method: "POST",
          credentials: "include",
          headers: hdrs,
          body: fd,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "File upload failed.");
        showBox(alertBox, `Uploaded ${data.document.doc_type} (${data.document.original_filename}) securely.`, "ok");
        loadStatus();
      } catch (err) {
        showBox(alertBox, err.message, "err");
      }
    }

    dropzone.addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("drag");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("drag"));
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("drag");
      if (e.dataTransfer.files && e.dataTransfer.files[0]) handleUploadFile(e.dataTransfer.files[0]);
    });
    fileInput.addEventListener("change", () => {
      if (fileInput.files && fileInput.files[0]) handleUploadFile(fileInput.files[0]);
    });

    document.getElementById("submitOnboardingBtn").addEventListener("click", async () => {
      try {
        const data = await api("/api/v1/onboarding/submit", {
          method: "POST",
          body: JSON.stringify({
            risk_acknowledged: document.getElementById("onbRiskAck").checked,
            digital_signature: document.getElementById("onbSignature").value.trim(),
          }),
        });
        document.getElementById("stageBadge").textContent = data.compliance_stage;
        showBox(alertBox, "Application submitted! Compliance Officer team will review and activate your Live capabilities.", "ok");
        await loadStatus();
      } catch (err) {
        showBox(alertBox, err.message, "err");
      }
    });

    loadStatus();
  }

  /* 5. LOVABLE OVERLAPPING MODAL ENGINE (Login, Register & Onboarding) */
  function initLovableModals() {
    document.querySelectorAll("[data-lov-open]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.dataset.lovOpen;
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
        if (openModals.length) {
          openModals[openModals.length - 1].classList.remove("open");
        }
      }
    });

    /* 1-Tap Quick-Fill Login Account Buttons inside #loginQuickFillModal */
    document.querySelectorAll(".btn-quick-fill-login").forEach((btn) => {
      btn.addEventListener("click", () => {
        const em = document.getElementById("loginEmail");
        const pw = document.getElementById("loginPassword");
        if (em) em.value = btn.dataset.email || "";
        if (pw) pw.value = btn.dataset.pass || "";
        document.getElementById("loginQuickFillModal")?.classList.remove("open");
        const alertBox = document.getElementById("loginAlert");
        if (alertBox) {
          alertBox.dataset.baseClass = "auth-alert";
          showBox(alertBox, `Filled ${btn.dataset.email}. Click "Sign In to My Account" below!`, "ok");
        }
      });
    });

    /* Instant Password Recovery inside #loginForgotModal */
    const modalResetForm = document.getElementById("loginModalResetForm");
    if (modalResetForm) {
      modalResetForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fpAlert = document.getElementById("loginModalFpAlert");
        if (fpAlert) fpAlert.dataset.baseClass = "auth-alert";
        try {
          const emailVal = document.getElementById("loginModalFpEmail")?.value.trim();
          const data = await api("/api/v1/auth/password-reset/request", {
            method: "POST",
            authRedirect: false,
            body: JSON.stringify({ email: emailVal }),
          });
          showBox(fpAlert, data.message || "Recovery instructions queued.", "ok");
        } catch (err) {
          showBox(fpAlert, err.message, "err");
        }
      });
    }

    /* "I Agree & Return" inside #onbAgreementModal checks #onbRiskAck automatically */
    document.getElementById("btnAgreeAndCloseModal")?.addEventListener("click", () => {
      const chk = document.getElementById("onbRiskAck");
      if (chk) chk.checked = true;
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    initLovableModals();
    initLogin();
    initRegister();
    initForgotPassword();
    initOnboarding();
  });
})();
