from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_settings
from app.routers import auth, health, websocket
from app.services.otp_service import OtpError

settings = get_settings()

app = FastAPI(title="QueueSmart Backend")

allowed_origins = list(dict.fromkeys([
    settings.client_url,
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]))

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(OtpError)
async def handle_otp_error(_request: Request, exc: OtpError) -> JSONResponse:
    headers = {"Retry-After": str(exc.retry_after)} if exc.retry_after is not None else None
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": exc.message, "code": exc.code},
        headers=headers,
    )


app.include_router(auth.router)
app.include_router(health.router)
app.include_router(websocket.router)
