import asyncio
from contextlib import asynccontextmanager, suppress
import logging
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import SWEEP_INTERVAL_SECONDS, get_settings, require_jwt_secret
from app.deps import get_repo
from app.engine.queue_engine import expire_overdue_calls
from app.errors import ApiError, register_exception_handlers
from app.events import set_event_loop
from app.routers import auth, counters, health, manager, me, orgs, queue, super_admin, websocket

logger = logging.getLogger(__name__)


async def _overdue_sweep_loop(app_instance: FastAPI) -> None:
    # Assumes a single server process; in multi-worker deployments use an external scheduler.
    while True:
        await asyncio.sleep(SWEEP_INTERVAL_SECONDS)
        try:
            repo_provider = app_instance.dependency_overrides.get(get_repo, get_repo)
            repo = repo_provider()
            await asyncio.to_thread(expire_overdue_calls, repo)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Overdue call sweep failed: %s", type(exc).__name__)


@asynccontextmanager
async def lifespan(app_instance: FastAPI):
    # Fail fast on startup if JWT_SECRET is missing or empty.
    require_jwt_secret()
    websocket.install_access_log_filter()
    set_event_loop(asyncio.get_running_loop())
    sweep_task = asyncio.create_task(_overdue_sweep_loop(app_instance))
    try:
        yield
    finally:
        sweep_task.cancel()
        with suppress(asyncio.CancelledError):
            await sweep_task
        set_event_loop(None)


settings = get_settings()


def _build_allowed_origins(*origin_lists: str) -> list[str]:
    origins: list[str] = []
    for raw_list in origin_lists:
        for raw in (raw_list or "").split(","):
            origin = raw.strip().rstrip("/")
            if not origin:
                continue
            if origin not in origins:
                origins.append(origin)
            if "://localhost:" in origin or origin.endswith("://localhost"):
                alt = origin.replace("://localhost", "://127.0.0.1", 1)
                if alt not in origins:
                    origins.append(alt)
            elif "://127.0.0.1:" in origin or origin.endswith("://127.0.0.1"):
                alt = origin.replace("://127.0.0.1", "://localhost", 1)
                if alt not in origins:
                    origins.append(alt)
    return origins


_LAN_ORIGIN_REGEX = (
    r"^https?://(?:"
    r"192\.168\.\d{1,3}\.\d{1,3}|"
    r"10\.\d{1,3}\.\d{1,3}\.\d{1,3}|"
    r"172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}"
    r"):5173$"
)

app = FastAPI(title="QueueSmart Backend", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_build_allowed_origins(settings.client_url, settings.allowed_origins),
    allow_origin_regex=_LAN_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    # Frame protection via CSP frame-ancestors 'none'; full CSP omitted because Vite/Tailwind & Google Fonts/html5-qrcode rely on inline styles & remote font stylesheets.
    response.headers.setdefault("Content-Security-Policy", "frame-ancestors 'none'")
    return response


register_exception_handlers(app)

app.include_router(super_admin.router)
app.include_router(manager.router)
app.include_router(me.router)
app.include_router(auth.router)
app.include_router(orgs.router)
app.include_router(queue.router)
app.include_router(counters.router)
app.include_router(health.router)
app.include_router(websocket.router)


def mount_frontend_dist(app_instance: FastAPI, dist_dir: Path) -> bool:
    """Serve built Vite SPA assets and React Router fallback when `frontend_dist` exists."""
    resolved_dist = dist_dir.resolve()
    index_file = resolved_dist / "index.html"
    if not resolved_dist.is_dir() or not index_file.is_file():
        return False

    assets_dir = resolved_dist / "assets"
    if assets_dir.is_dir():
        app_instance.mount(
            "/assets",
            StaticFiles(directory=str(assets_dir)),
            name="frontend-assets",
        )

    @app_instance.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str):
        cleaned = full_path.lstrip("/")
        if cleaned == "api" or cleaned.startswith("api/") or cleaned == "ws" or cleaned.startswith("ws/"):
            raise ApiError(404, "NOT_FOUND", "Endpoint not found.")

        if cleaned:
            candidate = (resolved_dist / cleaned).resolve()
            if candidate.is_relative_to(resolved_dist) and candidate.is_file():
                if cleaned.endswith(".webmanifest"):
                    return FileResponse(
                        candidate,
                        media_type="application/manifest+json",
                        headers={"Cache-Control": "no-cache"},
                    )
                if cleaned in ("sw.js", "registerSW.js") or cleaned.startswith("workbox-"):
                    return FileResponse(
                        candidate,
                        media_type="application/javascript",
                        headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
                    )
                return FileResponse(candidate)

        return FileResponse(index_file)

    return True


FRONTEND_DIST_DIR = Path(__file__).resolve().parent.parent.parent / "frontend_dist"
mount_frontend_dist(app, FRONTEND_DIST_DIR)
