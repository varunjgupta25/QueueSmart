from datetime import datetime, timedelta, timezone
import logging
import secrets

from fastapi import APIRouter
from fastapi.responses import JSONResponse
import jwt
from pydantic import BaseModel

from app.config import get_settings
from app.services.otp_service import otp_service

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/auth", tags=["auth"])

# Ephemeral per-process fallback used only when JWT_SECRET is not configured locally.
_EPHEMERAL_DEV_SECRET = secrets.token_urlsafe(32)


class RequestOtpBody(BaseModel):
    email: str


class VerifyOtpBody(BaseModel):
    email: str
    otp: str


def _get_jwt_secret() -> str:
    settings = get_settings()
    if settings.jwt_secret and settings.jwt_secret.strip():
        return settings.jwt_secret.strip()
    logger.warning("JWT_SECRET is empty; using ephemeral per-process development secret.")
    return _EPHEMERAL_DEV_SECRET


def _issue_access_token(email: str, role: str = "user") -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": email,
        "email": email,
        "role": role,
        "iat": now,
        "exp": now + timedelta(minutes=settings.jwt_expire_minutes),
    }
    return jwt.encode(payload, _get_jwt_secret(), algorithm=settings.jwt_algorithm)


@router.post("/request-otp")
def request_otp(body: RequestOtpBody) -> JSONResponse:
    otp_service.request_otp(body.email)
    return JSONResponse(status_code=200, content={"ok": True})


@router.post("/verify-otp")
def verify_otp(body: VerifyOtpBody) -> JSONResponse:
    verified_email = otp_service.verify_otp(body.email, body.otp)
    token = _issue_access_token(verified_email, role="user")
    return JSONResponse(
        status_code=200,
        content={
            "token": token,
            "user": {
                "email": verified_email,
                "role": "user",
                "strikes": 0,
            },
        },
    )
