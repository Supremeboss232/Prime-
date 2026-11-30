/* ============================================================================
   Stocker Prime Global - Strict 4-Track Account Dispatcher (/dashboard)
   Routes each authenticated user directly to their dedicated standalone app:
     - INDIVIDUAL    -> /portal/individual
     - JOINT         -> /portal/joint
     - CORPORATE     -> /portal/corporate
     - INSTITUTIONAL -> /portal/institutional
============================================================================ */
(function () {
  "use strict";
  const SDK = window.StockerSDK;
  if (!SDK) return;

  async function dispatchByTrack() {
    try {
      const me = await SDK.api("/api/v1/auth/me");
      const u = me.user || me || {};
      const track = String(u.entity_type || "INDIVIDUAL").toUpperCase();
      const map = {
        INDIVIDUAL: "/portal/individual",
        JOINT: "/portal/joint",
        CORPORATE: "/portal/corporate",
        INSTITUTIONAL: "/portal/institutional",
      };
      window.location.replace(map[track] || "/portal/individual");
    } catch (_) {
      window.location.replace("/login");
    }
  }

  document.addEventListener("DOMContentLoaded", dispatchByTrack);
})();
