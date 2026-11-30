from fastapi import APIRouter

from app.routers import (
    account_wealth,
    admin,
    auth,
    public,
    security_onboarding,
    trading,
    ws,
)

router = APIRouter()
router.include_router(public.router, tags=["Public & Diagnostics"])
router.include_router(auth.router, tags=["Authentication"])
router.include_router(security_onboarding.router, tags=["Security MFA & 5-Step Onboarding"])
router.include_router(trading.router, tags=["Trading & Liquidity"])
router.include_router(account_wealth.router, tags=["Account, Custody, Wealth & Statements"])
router.include_router(admin.router, tags=["Institutional RBAC Admin"])
router.include_router(ws.router, tags=["WebSocket Feeds"])
