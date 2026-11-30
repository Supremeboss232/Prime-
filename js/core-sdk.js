/*
 * Unified Client & White-Label SDK — Shared Across Public, Auth, Portal & Admin
 */
(function () {
  "use strict";

  function esc(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtNum(v, dec = 2) {
    return Number(v || 0).toLocaleString("en-US", {
      minimumFractionDigits: dec,
      maximumFractionDigits: dec,
    });
  }

  const EQUITY_SET = new Set([
    "AAPL/USD",
    "NVDA/USD",
    "MSFT/USD",
    "SPY/USD",
    "AMZN/USD",
    "GOOGL/USD",
    "META/USD",
    "TSLA/USD",
    "AVGO/USD",
    "AMD/USD",
    "TSM/USD",
    "ASML/USD",
    "NFLX/USD",
    "CRM/USD",
    "ORCL/USD",
    "PLTR/USD",
    "JPM/USD",
    "GS/USD",
    "BRK-B/USD",
    "V/USD",
    "LLY/USD",
    "UNH/USD",
    "XOM/USD",
    "QQQ/USD",
    "DIA/USD",
    "TLT/USD",
    "GLD/USD",
  ]);

  const INDEX_SET = new Set(["US500", "NAS100", "US30", "GER40", "UK100"]);
  const COMMODITY_SET = new Set(["XAU/USD", "XAG/USD", "WTI/USD", "BRENT/USD"]);

  function fmtPx(sym, p) {
    const n = Number(p || 0);
    if (!n) return "0.00";
    const s = String(sym || "").toUpperCase();
    if (s.includes("JPY")) return n.toFixed(3);
    if (
      s.startsWith("BTC") ||
      s.startsWith("ETH") ||
      s === "SOL/USD" ||
      INDEX_SET.has(s) ||
      COMMODITY_SET.has(s) ||
      EQUITY_SET.has(s)
    ) {
      return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    return n.toFixed(5);
  }

  function getCsrf() {
    const names = ["stocker_csrf", "stocker_csrf_token"];
    for (const name of names) {
      const re = new RegExp("(?:^|;\\s*)" + name + "=([^;]+)");
      const m = document.cookie.match(re);
      if (m && m[1]) return decodeURIComponent(m[1]);
    }
    return "";
  }

  function getToken() {
    return localStorage.getItem("stocker_token") || sessionStorage.getItem("stocker_token") || "";
  }

  function getCachedUser() {
    const raw = localStorage.getItem("stocker_user") || sessionStorage.getItem("stocker_user") || "";
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  function setSession(token, user) {
    const t = token || "";
    const uStr = JSON.stringify(user || {});
    sessionStorage.setItem("stocker_token", t);
    sessionStorage.setItem("stocker_user", uStr);
    localStorage.setItem("stocker_token", t);
    localStorage.setItem("stocker_user", uStr);
  }

  function clearSession() {
    sessionStorage.removeItem("stocker_token");
    sessionStorage.removeItem("stocker_user");
    localStorage.removeItem("stocker_token");
    localStorage.removeItem("stocker_user");
  }

  function getUserHomeRoute(userObj) {
    const u = userObj || getCachedUser() || {};
    const role = String(u.role || "").toUpperCase();
    if (u.is_admin || ["ADMIN", "SUPER_ADMIN", "COMPLIANCE_OFFICER", "TREASURY_OPS", "RISK_DESK"].includes(role)) {
      return "/admin";
    }
    const trk = String(u.entity_type || "INDIVIDUAL").toLowerCase();
    if (["individual", "joint", "corporate", "institutional"].includes(trk)) {
      return `/portal/${trk}`;
    }
    return "/portal/individual";
  }

  function toast(elId, msg, isError = false) {
    const el = document.getElementById(elId);
    if (!el) return;
    el.textContent = msg;
    el.style.background = isError ? "#fef2f2" : "#ecfdf5";
    el.style.borderColor = isError ? "#ef4444" : "#10b981";
    el.style.color = isError ? "#991b1b" : "#065f46";
    el.style.display = "block";
    clearTimeout(el._timer);
    el._timer = setTimeout(() => {
      el.style.display = "none";
    }, 4500);
  }

  async function api(url, opts = {}) {
    const tok = getToken();
    const hdrs = Object.assign({}, opts.headers || {});
    if (tok && !hdrs["Authorization"]) hdrs["Authorization"] = "Bearer " + tok;
    const csrf = getCsrf();
    if (csrf && !hdrs["X-CSRF-Token"]) hdrs["X-CSRF-Token"] = csrf;
    if (opts.body && typeof opts.body === "object" && !(opts.body instanceof FormData) && !(opts.body instanceof Blob)) {
      opts = Object.assign({}, opts, { body: JSON.stringify(opts.body) });
    }
    if (opts.body && typeof opts.body === "string" && !hdrs["Content-Type"]) {
      hdrs["Content-Type"] = "application/json";
    }
    const fetchOpts = Object.assign({ credentials: "include" }, opts, { headers: hdrs });
    const res = await fetch(url, fetchOpts);
    if (res.status === 401 && opts.authRedirect !== false) {
      clearSession();
      window.location.href = "/login";
      throw new Error("Session expired.");
    }
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const j = await res.json();
        msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail || j);
      } catch (_) {}
      throw new Error(msg);
    }
    return res.json();
  }

  function applyBrand(company) {
    if (!company) return;
    if (company.theme_accent && /^#[0-9A-Fa-f]{6}$/.test(company.theme_accent.trim())) {
      document.documentElement.style.setProperty("--accent-primary", company.theme_accent.trim());
    }
    let rawBrand = company.company_name || "Prime";
    const brandName = rawBrand.replace(/stocker/gi, "").trim() || "Prime";
    if (document.title && document.title.includes("|")) {
      const prefix = document.title.split("|")[0].replace(/stocker/gi, "").trim() || "Prime";
      document.title = `${prefix} | ${brandName}`;
    } else if (document.title && /stocker/i.test(document.title)) {
      document.title = document.title.replace(/stocker\s*prime(\s*global)?/gi, "Prime").replace(/stocker/gi, "Prime");
    }
    const addr = company.office_address || company.hq_address || "";
    const disc = company.regulatory_disclosure || company.regulatory_license || "";
    const wireBank = company.wire_bank_name || company.bank_wire_instructions || "";
    const wireSwift = company.wire_routing_swift || "";
    const map = {
      "data-company-name": brandName,
      "data-company-legal": (company.legal_entity_name || "Prime Markets LLC").replace(/stocker\s*/gi, ""),
      "data-company-domain": company.company_domain || "prime.global",
      "data-company-badge": (company.logo_badge_text || "PR").replace(/^S[PT]$/i, "PR"),
      "data-company-monogram": (company.logo_badge_text || "PR").replace(/^S[PT]$/i, "PR"),
      "data-company-email": company.support_email || "operations@stockerprime.com",
      "data-company-phone": company.support_phone || "",
      "data-company-address": addr,
      "data-company-disclosure": disc,
      "data-company-wire-bank": wireBank,
      "data-company-wire-swift": wireSwift,
      "data-company-wire-acct": company.wire_account_number || "",
      "data-company-btc": company.btc_deposit_address || "",
      "data-company-eth": company.eth_deposit_address || "",
      "data-company-usdt": company.usdt_trc20_address || "",
    };
    Object.entries(map).forEach(([attr, val]) => {
      document.querySelectorAll(`[${attr}]`).forEach((el) => {
        if (val) el.textContent = val;
      });
    });
  }

  function matchesAssetClass(item, filter) {
    const f = String(filter || "ALL").toUpperCase();
    if (f === "ALL") return true;
    const cat = String(item.category || "").toUpperCase();
    const sym = String(item.symbol || "").toUpperCase();
    const isCryptoSym =
      sym.startsWith("BTC/") ||
      sym.startsWith("ETH/") ||
      sym.startsWith("SOL/") ||
      sym.startsWith("XRP/") ||
      sym.startsWith("BNB/");
    if (f === "FOREX") return cat.includes("FX");
    if (f === "EQUITIES" || f === "SECURITIES") return cat.includes("EQUIT") || cat.includes("SECURIT") || EQUITY_SET.has(sym);
    if (f === "METALS") return cat.includes("METAL") || COMMODITY_SET.has(sym);
    if (f === "CRYPTO") return isCryptoSym || (cat.includes("CRYPTO") && !INDEX_SET.has(sym));
    if (f === "INDICES") return INDEX_SET.has(sym) || sym.includes("SPX") || (cat.includes("INDICES") && !isCryptoSym);
    return true;
  }

  function matchesNewsTag(article, filter) {
    const f = String(filter || "ALL").toUpperCase();
    if (f === "ALL") return true;
    const tag = String(article.tag || "").toUpperCase();
    const pair = String(article.related_pair || "").toUpperCase();
    if (f === "MACRO") return tag.includes("MACRO") || tag.includes("CENTRAL") || tag.includes("POLICY");
    if (f === "FX") return tag.includes("FX") || pair.includes("EUR") || pair.includes("GBP") || pair.includes("JPY");
    if (f === "CRYPTO") return tag.includes("DIGITAL") || tag.includes("CRYPTO") || pair.includes("BTC") || pair.includes("ETH") || pair.includes("SOL");
    if (f === "METALS") return tag.includes("METAL") || tag.includes("GOLD") || pair.includes("XAU");
    return tag.includes(f);
  }

  function buildSparklineSvg(symbol, changePct) {
    const up = Number(changePct || 0) >= 0;
    const stroke = up ? "#00d084" : "#ef4444";
    let h = 0;
    for (let i = 0; i < symbol.length; i++) h = (h * 31 + symbol.charCodeAt(i)) % 997;
    const pts = [];
    for (let i = 0; i < 8; i++) {
      const wave = Math.sin(h + i * 1.15) * 3.5;
      const trend = up ? (7 - i) * 1.2 + 7 : i * 1.2 + 7;
      const y = Math.max(2, Math.min(20, trend + wave));
      pts.push(`${i * 9 + 2},${y.toFixed(1)}`);
    }
    return `<svg width="68" height="22" viewBox="0 0 68 22" fill="none" aria-hidden="true"><polyline points="${pts.join(" ")}" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  async function logout(redirect = false) {
    try {
      await api("/api/v1/auth/logout", { method: "POST", authRedirect: false });
    } catch (_) {}
    clearSession();
    if (redirect) window.location.href = "/login";
  }

  function setUser(userObj) {
    setSession(getToken(), userObj);
  }

  function apiFetch(url, opts = {}) {
    return api(url, Object.assign({ authRedirect: false }, opts));
  }

  window.StockerSDK = {
    esc,
    fmtNum,
    fmtPx,
    getCsrf,
    getToken,
    getCachedUser,
    getUserHomeRoute,
    setSession,
    setUser,
    clearSession,
    logout,
    toast,
    api,
    apiFetch,
    applyBrand,
    matchesAssetClass,
    matchesNewsTag,
    buildSparklineSvg,
  };
  window.PrimeSDK = window.StockerSDK;
})();
