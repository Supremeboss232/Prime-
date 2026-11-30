import asyncio
from contextlib import asynccontextmanager
import os
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
import uvicorn

from app.core.config import BASE_DIR, settings
from app.core.security import SecurityHeadersMiddleware
from app.routes_api import router as api_router
from app.worker import background_worker_loop


async def _pipe_stream(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    try:
        while not reader.at_eof():
            chunk = await reader.read(65536)
            if not chunk:
                break
            writer.write(chunk)
            await writer.drain()
    except Exception:
        pass
    finally:
        try:
            writer.close()
        except Exception:
            pass


async def _start_dual_port_relay(primary_port: int, alt_port: int):
    """Bridges alt_port (e.g. Fly.io 8080) to primary_port (8000) so cloud proxies never 503 on port mismatch."""

    async def _handle_client(client_reader: asyncio.StreamReader, client_writer: asyncio.StreamWriter) -> None:
        try:
            backend_reader, backend_writer = await asyncio.open_connection("127.0.0.1", primary_port)
        except Exception:
            try:
                client_writer.close()
            except Exception:
                pass
            return
        await asyncio.gather(
            _pipe_stream(client_reader, backend_writer),
            _pipe_stream(backend_reader, client_writer),
            return_exceptions=True,
        )

    try:
        return await asyncio.start_server(_handle_client, host="0.0.0.0", port=alt_port)
    except OSError:
        return None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    worker_task = asyncio.create_task(background_worker_loop())
    primary_port = int(os.getenv("PORT", "8000"))
    alt_port = 8080 if primary_port == 8000 else 8000
    relay_server = await _start_dual_port_relay(primary_port, alt_port)
    try:
        yield
    finally:
        if relay_server is not None:
            relay_server.close()
            try:
                await relay_server.wait_closed()
            except Exception:
                pass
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
    "/app": "app.html",
    "/app.html": "app.html",
    "/mobile": "app.html",
    "/mobile.html": "app.html",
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


@app.get("/manifest.json")
async def serve_pwa_manifest():
    target = (BASE_DIR / "manifest.json").resolve()
    if target.exists():
        return FileResponse(str(target), media_type="application/manifest+json")
    raise HTTPException(status_code=404, detail="Manifest not found.")


@app.get("/sw.js")
async def serve_service_worker():
    target = (BASE_DIR / "sw.js").resolve()
    if target.exists():
        return FileResponse(str(target), media_type="application/javascript")
    raise HTTPException(status_code=404, detail="Service worker not found.")


@app.get("/{full_path:path}")
async def serve_spa_or_page(full_path: str, request: Request):
    """Serves mapped institutional HTML pages safely with automatic Android/iOS Mobile App routing."""
    clean = "/" + (full_path or "").strip("/")
    if clean.startswith("/instrument/"):
        clean = "/instrument"

    # Route Android & iOS Phone browsers directly to the dedicated Mobile App unless ?desktop=1 is set
    ua = (request.headers.get("user-agent") or "").lower()
    is_phone_ua = ("iphone" in ua or "ipod" in ua or ("android" in ua and "mobile" in ua)) and "ipad" not in ua
    if is_phone_ua and clean in ("/", "/index.html") and request.query_params.get("desktop") != "1":
        app_target = (BASE_DIR / "app.html").resolve()
        if app_target.exists():
            return FileResponse(str(app_target), media_type="text/html; charset=utf-8")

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
