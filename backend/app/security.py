from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import secrets
from typing import Any

import jwt
from jwt import PyJWTError

from app.config import get_settings, require_jwt_secret
from app.errors import ApiError


def generate_otp() -> str:
    """Generate a cryptographically random 6-digit OTP string."""
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_otp(email: str, otp: str, secret: str | None = None) -> str:
    """Compute HMAC-SHA256 hash of `email:otp` keyed with JWT_SECRET."""
    key = (secret if secret is not None else require_jwt_secret()).encode("utf-8")
    message = f"{email.strip().lower()}:{otp.strip()}".encode("utf-8")
    return hmac.new(key, message, hashlib.sha256).hexdigest()


def verify_otp_hash(
    email: str, otp: str, expected_hash: str, secret: str | None = None
) -> bool:
    """Constant-time comparison between candidate OTP and stored HMAC-SHA256 hash."""
    candidate = hash_otp(email=email, otp=otp, secret=secret)
    return hmac.compare_digest(expected_hash, candidate)


def create_access_token(
    email: str,
    role: str,
    secret: str | None = None,
    expires_minutes: int | None = None,
    now: datetime | None = None,
) -> str:
    """Issue an HS256 JWT containing email, role, and UTC exp claims."""
    settings = get_settings()
    signing_key = secret if secret is not None else require_jwt_secret()
    if not signing_key.strip():
        raise RuntimeError("JWT_SECRET must be set and non-empty.")

    issued_at = now or datetime.now(timezone.utc)
    ttl_minutes = (
        expires_minutes if expires_minutes is not None else settings.jwt_expire_minutes
    )
    payload = {
        "email": email.strip().lower(),
        "role": role,
        "exp": issued_at + timedelta(minutes=ttl_minutes),
    }
    return jwt.encode(payload, signing_key, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str, secret: str | None = None) -> dict[str, Any]:
    """Decode and validate an HS256 JWT, raising 401 UNAUTHORIZED on failure."""
    settings = get_settings()
    signing_key = secret if secret is not None else require_jwt_secret()
    try:
        payload = jwt.decode(
            token,
            signing_key,
            algorithms=[settings.jwt_algorithm],
            options={"require": ["email", "role", "exp"]},
        )
    except PyJWTError as exc:
        raise ApiError(
            status_code=401,
            code="UNAUTHORIZED",
            message="Invalid or expired authentication token.",
        ) from exc

    email = payload.get("email")
    role = payload.get("role")
    if not isinstance(email, str) or not email.strip() or role not in ("user", "staff"):
        raise ApiError(
            status_code=401,
            code="UNAUTHORIZED",
            message="Invalid authentication token claims.",
        )
    return payload


def create_qr_token(org_id: str, expires_at_ts: int, secret: str | None = None) -> str:
    """Mint an HMAC-SHA256 signed entrance QR token bound to `org_id` and `expires_at_ts`."""
    signing_key = (secret if secret is not None else require_jwt_secret()).encode("utf-8")
    message = f"qr:{org_id}:{int(expires_at_ts)}".encode("utf-8")
    sig = hmac.new(signing_key, message, hashlib.sha256).hexdigest()[:24]
    return f"QS.{int(expires_at_ts)}.{sig}"


def verify_qr_token(
    org_id: str,
    qr_token: str,
    now_ts: int,
    secret: str | None = None,
) -> None:
    """Validate entrance QR token signature (constant-time) and expiration."""
    cleaned = (qr_token or "").strip()
    parts = cleaned.split(".")
    if len(parts) != 3 or parts[0] != "QS" or not parts[1].isdigit() or not parts[2]:
        raise ApiError(403, "INVALID_QR", "Invalid entrance QR code.")

    expires_at_ts = int(parts[1])
    provided_sig = parts[2]
    expected_sig = create_qr_token(org_id, expires_at_ts, secret=secret).split(".")[2]

    if not hmac.compare_digest(expected_sig, provided_sig):
        raise ApiError(403, "INVALID_QR", "Invalid entrance QR code.")

    if now_ts >= expires_at_ts:
        raise ApiError(403, "EXPIRED_QR", "Entrance QR code has expired. Please scan again.")
