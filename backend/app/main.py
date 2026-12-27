import asyncio
from contextlib import asynccontextmanager, suppress
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import SWEEP_INTERVAL_SECONDS, get_settings, require_jwt_secret
from app.deps import get_repo
from app.engine.queue_engine import expire_overdue_calls
from app.errors import register_exception_handlers
from app.events import set_event_loop
from app.routers import auth, counters, health, orgs, queue, websocket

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

register_exception_handlers(app)

app.include_router(auth.router)
app.include_router(orgs.router)
app.include_router(queue.router)
app.include_router(counters.router)
app.include_router(health.router)
app.include_router(websocket.router)
