import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
import uvicorn

from app.core.config import BASE_DIR, settings
from app.core.security import SecurityHeadersMiddleware
from app.routes_api import router as api_router
from app.worker import background_worker_loop


@asynccontextmanager
async def lifespan(_app: FastAPI):
    worker_task = asyncio.create_task(background_worker_loop())
    try:
        yield
    finally:
        worker_task.cancel()
        try:
            await worker_task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title=settings.APP_NAME,
    version=settings.APP_VERSION,
    docs_url=None,
    redoc_url=None,
    lifespan=lifespan,
)

app.add_middleware(SecurityHeadersMiddleware)
app.include_router(api_router)

# Public static assets (never exposes ./storage or ./data)
for static_dir in ("css", "js", "img", "lib"):
    dir_path = BASE_DIR / static_dir
    if dir_path.exists():
        app.mount(f"/{static_dir}", StaticFiles(directory=str(dir_path)), name=static_dir)

PAGE_ROUTES = {
    "/": "index.html",
    "/index.html": "index.html",
    "/markets": "markets.html",
    "/markets.html": "markets.html",
    "/platforms": "platforms.html",
    "/platforms.html": "platforms.html",
    "/accounts": "accounts.html",
    "/accounts.html": "accounts.html",
    "/tools": "tools.html",
    "/tools.html": "tools.html",
    "/research": "research.html",
    "/research.html": "research.html",
    "/about": "about.html",
    "/about.html": "about.html",
    "/legal": "legal.html",
    "/legal.html": "legal.html",
    "/contact": "contact.html",
    "/contact.html": "contact.html",
    "/login": "login.html",
    "/login.html": "login.html",
    "/register": "register.html",
    "/register.html": "register.html",
    "/forgot-password": "forgot-password.html",
    "/forgot-password.html": "forgot-password.html",
    "/instrument": "instrument.html",
    "/instrument.html": "instrument.html",
    "/onboarding": "onboarding.html",
    "/onboarding.html": "onboarding.html",
    "/tiers": "tiers.html",
    "/tiers.html": "tiers.html",
    "/dashboard": "dashboard.html",
    "/dashboard.html": "dashboard.html",
    "/portal/individual": "portal-individual.html",
    "/portal/joint": "portal-joint.html",
    "/portal/corporate": "portal-corporate.html",
    "/portal/institutional": "portal-institutional.html",
    "/admin": "admin.html",
    "/admin.html": "admin.html",
    # Legacy alias mappings to upgraded institutional pages
    "/blog": "research.html",
    "/blog.html": "research.html",
    "/service": "accounts.html",
    "/service.html": "accounts.html",
    "/team": "about.html",
    "/team.html": "about.html",
    "/feature": "platforms.html",
    "/feature.html": "platforms.html",
    "/testimonial": "about.html",
    "/testimonial.html": "about.html",
    "/faq": "legal.html",
    "/FAQs.html": "legal.html",
    "/404": "404.html",
    "/404.html": "404.html",
}


@app.get("/{full_path:path}")
async def serve_spa_or_page(full_path: str):
    """Serves mapped institutional HTML pages safely with 404 fallback."""
    clean = "/" + (full_path or "").strip("/")
    if clean.startswith("/instrument/"):
        clean = "/instrument"
    if clean in PAGE_ROUTES:
        target = (BASE_DIR / PAGE_ROUTES[clean]).resolve()
        if target.exists() and target.is_file():
            return FileResponse(str(target), media_type="text/html; charset=utf-8")
    if full_path.startswith("api/") or full_path.startswith("ws/"):
        raise HTTPException(status_code=404, detail="API endpoint not found.")
    fallback = BASE_DIR / "404.html"
    if fallback.exists():
        return FileResponse(str(fallback), status_code=404, media_type="text/html; charset=utf-8")
    raise HTTPException(status_code=404, detail="Page not found.")


if __name__ == "__main__":
    import os

    uvicorn.run(
        "main:app",
        host=os.getenv("HOST", "0.0.0.0"),
        port=int(os.getenv("PORT", "8000")),
        reload=False,
        log_level="info",
        proxy_headers=True,
        forwarded_allow_ips="*",
    )
