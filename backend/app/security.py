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
    *,
    org_id: str | None = None,
    is_demo: bool = False,
) -> str:
    """Issue an HS256 JWT containing sub, email, role, org_id, is_demo, and UTC exp claims."""
    settings = get_settings()
    signing_key = secret if secret is not None else require_jwt_secret()
    if not signing_key.strip():
        raise RuntimeError("JWT_SECRET must be set and non-empty.")

    normalized_email = email.strip().lower()
    issued_at = now or datetime.now(timezone.utc)
    ttl_minutes = (
        expires_minutes if expires_minutes is not None else settings.jwt_expire_minutes
    )
    payload: dict[str, Any] = {
        "sub": normalized_email,
        "email": normalized_email,
        "role": role,
        "org_id": org_id,
        "is_demo": bool(is_demo),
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
    if not isinstance(email, str) or not email.strip() or role not in ("user", "staff", "admin"):
        raise ApiError(
            status_code=401,
            code="UNAUTHORIZED",
            message="Invalid authentication token claims.",
        )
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


def create_qr_token(
    org_id: str,
    expires_at_ts: int,
    secret: str | None = None,
    *,
    lat: float | None = None,
    lng: float | None = None,
    radius_m: float | None = None,
    nonce: str | None = None,
    parent_nonce: str | None = None,
    issued_at_ts: int | None = None,
    kind: str = "entrance",
) -> str:
    """Mint an HMAC-SHA256 signed `QS1:` QR payload bound to branch coordinates, radius, and nonce."""
    settings = get_settings()
    signing_key = _get_qr_signing_secret(secret).encode("utf-8")
    exp_ts = int(expires_at_ts)
    iat_ts = int(issued_at_ts if issued_at_ts is not None else exp_ts - int(settings.qr_ttl_seconds))
    raw_payload: dict[str, Any] = {
        "org_id": str(org_id),
        "nonce": nonce or secrets.token_hex(8),
        "kind": kind,
        "iat": iat_ts,
        "exp": exp_ts,
    }
    if parent_nonce:
        raw_payload["parent_nonce"] = str(parent_nonce)
    if lat is not None:
        raw_payload["lat"] = float(lat)
    if lng is not None:
        raw_payload["lng"] = float(lng)
    if radius_m is not None:
        raw_payload["radius_m"] = float(radius_m)

    canonical = json.dumps(raw_payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    b64_payload = _b64url_encode(canonical)
    sig = hmac.new(signing_key, f"QS1:{b64_payload}".encode("utf-8"), hashlib.sha256).hexdigest()[:32]
    return f"QS1:{b64_payload}.{sig}"


def verify_qr_token(
    org_id: str | None,
    qr_token: str,
    now_ts: int,
    secret: str | None = None,
    grace_seconds: int | None = None,
) -> dict[str, Any]:
    """Validate `QS1:` QR signature (constant-time), branch binding, and expiry + grace window."""
    cleaned = (qr_token or "").strip()
    if not cleaned.startswith("QS1:"):
        raise ApiError(
            403,
            "INVALID_QR",
            "Scan this QR inside QueueSmart. Invalid entrance QR code.",
        )

    body = cleaned[4:]
    parts = body.split(".")
    if len(parts) != 2 or not parts[0] or not parts[1]:
        raise ApiError(403, "INVALID_QR", "Invalid entrance QR code.")

    b64_payload, provided_sig = parts
    signing_key = _get_qr_signing_secret(secret).encode("utf-8")
    expected_sig = hmac.new(
        signing_key, f"QS1:{b64_payload}".encode("utf-8"), hashlib.sha256
    ).hexdigest()[:32]

    if not hmac.compare_digest(expected_sig, provided_sig):
        raise ApiError(403, "INVALID_QR", "Invalid entrance QR code.")

    try:
        payload = json.loads(_b64url_decode(b64_payload).decode("utf-8"))
    except Exception as exc:
        raise ApiError(403, "INVALID_QR", "Invalid entrance QR code.") from exc

    if not isinstance(payload, dict) or not payload.get("org_id") or "exp" not in payload:
        raise ApiError(403, "INVALID_QR", "Invalid entrance QR code.")

    if org_id is not None and str(payload["org_id"]) != str(org_id):
        raise ApiError(403, "INVALID_QR", "Invalid entrance QR code.")

    settings = get_settings()
    effective_grace = int(
        grace_seconds if grace_seconds is not None else settings.qr_grace_seconds
    )
    exp_ts = int(payload["exp"])
    if now_ts >= exp_ts + max(0, effective_grace):
        raise ApiError(403, "EXPIRED_QR", "Entrance QR code has expired. Please scan again.")

    return {
        **payload,
        "in_grace": now_ts >= exp_ts,
    }
