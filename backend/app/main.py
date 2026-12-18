from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings, require_jwt_secret
from app.errors import register_exception_handlers
from app.routers import auth, health, orgs, queue, websocket


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Fail fast on startup if JWT_SECRET is missing or empty.
    require_jwt_secret()
    yield


settings = get_settings()

app = FastAPI(title="QueueSmart Backend", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.client_url],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

register_exception_handlers(app)

app.include_router(auth.router)
app.include_router(orgs.router)
app.include_router(queue.router)
app.include_router(health.router)
app.include_router(websocket.router)
