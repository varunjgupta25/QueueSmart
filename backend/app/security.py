import base64
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import os
import secrets
from typing import Any

import jwt
from jwt import PyJWTError

from app.config import (
    QR_GRACE_SECONDS,
    QR_ROTATION_SECONDS,
    STAFF_JWT_EXPIRE_MINUTES,
    SUPER_ADMIN_JWT_EXPIRE_MINUTES,
    get_settings,
    require_jwt_secret,
)
from app.errors import ApiError

VALID_ROLES = frozenset({"user", "staff", "manager", "super_admin", "admin"})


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


def default_jwt_expire_minutes(role: str) -> int:
    normalized = role.strip().lower()
    if normalized == "super_admin":
        return SUPER_ADMIN_JWT_EXPIRE_MINUTES
    if normalized in ("staff", "manager", "admin"):
        return STAFF_JWT_EXPIRE_MINUTES
    return int(get_settings().jwt_expire_minutes)


def create_access_token(
    email: str,
    role: str,
    secret: str | None = None,
    expires_minutes: int | None = None,
    now: datetime | None = None,
    *,
    org_id: str | None = None,
    is_demo: bool = False,
) -> str:
    """Issue an HS256 JWT containing sub, email, role, org_id, is_demo, iat, and exp."""
    settings = get_settings()
    signing_key = secret if secret is not None else require_jwt_secret()
    if not signing_key.strip():
        raise RuntimeError("JWT_SECRET must be set and non-empty.")

    normalized_email = email.strip().lower()
    normalized_role = "manager" if role.strip().lower() == "admin" else role.strip().lower()
    if normalized_role not in ("user", "staff", "manager", "super_admin"):
        raise ValueError(f"Unsupported role '{role}'.")

    issued_at = now or datetime.now(timezone.utc)
    if issued_at.tzinfo is None:
        issued_at = issued_at.replace(tzinfo=timezone.utc)
    else:
        issued_at = issued_at.astimezone(timezone.utc)

    ttl_minutes = (
        expires_minutes
        if expires_minutes is not None
        else default_jwt_expire_minutes(normalized_role)
    )
    payload: dict[str, Any] = {
        "sub": normalized_email,
        "email": normalized_email,
        "role": normalized_role,
        "is_demo": bool(is_demo),
        "iat": issued_at,
        "exp": issued_at + timedelta(minutes=ttl_minutes),
    }
    if normalized_role in ("staff", "manager") and org_id:
        payload["org_id"] = str(org_id)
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
            options={"require": ["sub", "role", "exp"]},
        )
    except PyJWTError as exc:
        raise ApiError(
            status_code=401,
            code="UNAUTHORIZED",
            message="Invalid or expired authentication token.",
        ) from exc

    email = payload.get("email") or payload.get("sub")
    role = str(payload.get("role") or "").strip().lower()
    if not isinstance(email, str) or not email.strip() or role not in VALID_ROLES:
        raise ApiError(
            status_code=401,
            code="UNAUTHORIZED",
            message="Invalid authentication token claims.",
        )
    payload["email"] = email.strip().lower()
    payload["sub"] = payload["email"]
    return payload


def _get_qr_signing_secret(secret: str | None = None) -> str:
    if secret is not None and secret.strip():
        return secret.strip()
    env_secret = os.getenv("QR_SIGNING_SECRET", "").strip()
    if env_secret:
        return env_secret
    settings_secret = (get_settings().qr_signing_secret or "").strip()
    if settings_secret:
        return settings_secret
    return require_jwt_secret()


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64url_decode(encoded: str) -> bytes:
    padding = "=" * ((4 - (len(encoded) % 4)) % 4)
    return base64.urlsafe_b64decode((encoded + padding).encode("ascii"))


def create_entrance_qr_token(
    org_id: str,
    qr_version: int,
    src: str,
    iat_ts: int,
    *,
    secret: str | None = None,
    nonce: str | None = None,
) -> str:
    """Create stateless rotating QR: base64url(payload).base64url(HMAC_SHA256(secret, payload))."""
    signing_key = _get_qr_signing_secret(secret).encode("utf-8")
    raw_payload: dict[str, Any] = {
        "v": 1,
        "org": str(org_id),
        "ver": int(qr_version),
        "iat": int(iat_ts),
        "src": str(src),
        "n": nonce or secrets.token_hex(8),
    }
    canonical = json.dumps(raw_payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    b64_payload = _b64url_encode(canonical)
    sig_digest = hmac.new(signing_key, canonical, hashlib.sha256).digest()
    b64_sig = _b64url_encode(sig_digest)
    return f"{b64_payload}.{b64_sig}"


def verify_entrance_qr_token(
    qr_token: str,
    now_ts: int,
    *,
    org_id: str | None = None,
    secret: str | None = None,
    rotation_seconds: int | None = None,
    grace_seconds: int | None = None,
) -> dict[str, Any]:
    """Verify HMAC signature, payload schema, and server-time validity window (30s + 10s grace)."""
    cleaned = (qr_token or "").strip()
    if not cleaned or cleaned.startswith("QS1:"):
        raise ApiError(403, "QR_INVALID", "Invalid entrance QR code.")

    parts = cleaned.split(".")
    if len(parts) != 2 or not parts[0] or not parts[1]:
        raise ApiError(403, "QR_INVALID", "Invalid entrance QR code.")

    b64_payload, provided_sig = parts
    try:
        payload_bytes = _b64url_decode(b64_payload)
    except Exception as exc:
        raise ApiError(403, "QR_INVALID", "Invalid entrance QR code.") from exc

    signing_key = _get_qr_signing_secret(secret).encode("utf-8")
    expected_sig = _b64url_encode(
        hmac.new(signing_key, payload_bytes, hashlib.sha256).digest()
    )
    if not hmac.compare_digest(expected_sig, provided_sig):
        raise ApiError(403, "QR_INVALID", "Invalid entrance QR code.")

    try:
        payload = json.loads(payload_bytes.decode("utf-8"))
    except Exception as exc:
        raise ApiError(403, "QR_INVALID", "Invalid entrance QR code.") from exc

    if (
        not isinstance(payload, dict)
        or payload.get("v") != 1
        or not isinstance(payload.get("org"), str)
        or not payload["org"].strip()
        or not isinstance(payload.get("ver"), int)
        or not isinstance(payload.get("iat"), int)
        or not isinstance(payload.get("src"), str)
        or not payload["src"].strip()
        or not isinstance(payload.get("n"), str)
        or not payload["n"].strip()
    ):
        raise ApiError(403, "QR_INVALID", "Invalid entrance QR code.")

    if org_id is not None and payload["org"] != str(org_id):
        raise ApiError(403, "QR_INVALID", "Invalid entrance QR code.")

    rot = int(rotation_seconds if rotation_seconds is not None else QR_ROTATION_SECONDS)
    grace = int(grace_seconds if grace_seconds is not None else QR_GRACE_SECONDS)
    iat = int(payload["iat"])
    age = int(now_ts) - iat
    if age < -5:
        raise ApiError(403, "QR_INVALID", "Invalid entrance QR code.")
    if age > rot + max(0, grace):
        raise ApiError(
            403,
            "QR_EXPIRED",
            "Entrance QR code has expired. Please scan the live display again.",
        )

    return {
        **payload,
        "org_id": payload["org"],
        "in_grace": age > rot,
    }
