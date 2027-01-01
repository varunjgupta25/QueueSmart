import math
import time
from typing import Any, Callable

from app.config import get_settings
from app.errors import ApiError
from app.mailer import send_otp
from app.repo import QueueRepository, to_iso_utc, utc_now
from app.security import generate_otp, hash_otp, verify_otp_hash
from app.services.staff_auth import resolve_staff_login


def _normalize_email(email: str) -> str:
    cleaned = email.strip().lower()
    if not cleaned or any(ch in cleaned for ch in ("\r", "\n", "\x00")):
        raise ApiError(400, "INVALID_EMAIL", "Please provide a valid email address.")
    return cleaned


class OtpService:
    """Repository-backed OTP issuance, HMAC-SHA256 verification, and 3-strike 1h lockout."""

    def __init__(
        self,
        repo: QueueRepository,
        clock: Callable[[], float] = time.time,
        sender: Callable[[str, str], None] | None = None,
    ) -> None:
        self._repo = repo
        self._clock = clock
        self._sender = sender

    def _clear_expired_lockout(self, record: dict[str, Any], now: float) -> bool:
        locked_until = record.get("locked_until")
        if locked_until is not None and now >= float(locked_until):
            record["locked_until"] = None
            record["attempts"] = 0
            record["otp_hash"] = None
            record["expires_at"] = 0.0
            return True
        return False

    def _ensure_not_locked(self, email: str, record: dict[str, Any], now: float) -> None:
        if self._clear_expired_lockout(record, now):
            self._repo.save_otp(email, record)
        locked_until = record.get("locked_until")
        if locked_until is not None:
            remaining = max(1, math.ceil(float(locked_until) - now))
            minutes = max(1, math.ceil(remaining / 60))
            raise ApiError(
                status_code=429,
                code="OTP_LOCKED",
                message=f"Too many wrong OTP attempts. Login locked for {minutes} minute(s).",
                headers={"Retry-After": str(remaining)},
            )

    def request_otp(self, email: str) -> None:
        """Generate 6-digit OTP, store HMAC-SHA256 hash in `otps`, and email via SMTP."""
        normalized = _normalize_email(email)
        settings = get_settings()
        now = self._clock()

        existing = self._repo.get_otp(normalized) or {
            "otp_hash": None,
            "expires_at": 0.0,
            "attempts": 0,
            "locked_until": None,
            "request_timestamps": [],
            "created_at": to_iso_utc(utc_now()),
        }
        self._ensure_not_locked(normalized, existing, now)

        window_start = now - settings.otp_request_window_seconds
        timestamps = [
            float(ts)
            for ts in existing.get("request_timestamps", [])
            if float(ts) > window_start
        ]
        if len(timestamps) >= settings.otp_max_requests_per_window:
            oldest = timestamps[0]
            retry_after = max(
                1, math.ceil((oldest + settings.otp_request_window_seconds) - now)
            )
            raise ApiError(
                status_code=429,
                code="OTP_RATE_LIMITED",
                message="Too many OTP requests. Please wait before requesting another code.",
                headers={"Retry-After": str(retry_after)},
            )

        previous_state = dict(existing)
        otp = generate_otp()
        updated = {
            "otp_hash": hash_otp(normalized, otp),
            "expires_at": now + settings.otp_ttl_seconds,
            "attempts": int(existing.get("attempts", 0)),
            "locked_until": existing.get("locked_until"),
            "request_timestamps": [*timestamps, now],
            "created_at": to_iso_utc(utc_now()),
        }
        self._repo.save_otp(normalized, updated)

        deliver = self._sender or send_otp
        try:
            deliver(normalized, otp)
        except Exception as exc:
            # Roll back unsent OTP and timestamp if SMTP delivery fails.
            if previous_state.get("otp_hash") or previous_state.get("attempts"):
                self._repo.save_otp(normalized, previous_state)
            else:
                self._repo.delete_otp(normalized)
            raise ApiError(
                status_code=503,
                code="OTP_DELIVERY_FAILED",
                message="Unable to send OTP email right now. Please try again shortly.",
            ) from exc

    def verify_otp(
        self, email: str, otp: str, *, strict_staff: bool = False
    ) -> dict[str, Any]:
        """Verify OTP against HMAC-SHA256 hash; enforce strict staff_allowlist when strict_staff=True."""
        normalized = _normalize_email(email)
        cleaned_otp = otp.strip()
        settings = get_settings()
        now = self._clock()

        record = self._repo.get_otp(normalized)
        if record is None:
            raise ApiError(
                status_code=400,
                code="OTP_EXPIRED",
                message="OTP is missing or expired. Please request a new code.",
            )

        self._ensure_not_locked(normalized, record, now)

        if not cleaned_otp.isdigit() or len(cleaned_otp) != 6:
            raise ApiError(400, "INVALID_OTP", "OTP must be a 6-digit code.")

        otp_hash = record.get("otp_hash")
        expires_at = float(record.get("expires_at", 0.0))
        if not otp_hash or now >= expires_at:
            raise ApiError(
                status_code=400,
                code="OTP_EXPIRED",
                message="OTP is missing or expired. Please request a new code.",
            )

        if verify_otp_hash(normalized, cleaned_otp, str(otp_hash)):
            self._repo.delete_otp(normalized)
            access = resolve_staff_login(
                self._repo,
                normalized,
                strict_portal=strict_staff,
            )
            if access["role"] == "super_admin":
                return {
                    "email": normalized,
                    "role": "super_admin",
                    "org_id": None,
                    "is_demo": False,
                    "strikes": 0,
                }
            user = self._repo.get_or_create_user(normalized, default_role="user")
            persisted_role = "staff" if access["role"] in ("staff", "manager", "admin") else "user"
            if user.get("role") != persisted_role:
                user = self._repo.upsert_user({**user, "role": persisted_role})
            return {
                **user,
                "role": access["role"],
                "org_id": access.get("org_id"),
                "is_demo": bool(access.get("is_demo", False)),
            }

        attempts = int(record.get("attempts", 0)) + 1
        record["attempts"] = attempts
        if attempts >= settings.otp_max_attempts:
            record["locked_until"] = now + settings.otp_lockout_seconds
            record["otp_hash"] = None
            record["expires_at"] = 0.0
            self._repo.save_otp(normalized, record)
            raise ApiError(
                status_code=429,
                code="OTP_LOCKED",
                message=(
                    f"Too many wrong OTP attempts ({attempts}/{settings.otp_max_attempts}). "
                    "You cannot log in for the next 1 hour."
                ),
                headers={"Retry-After": str(settings.otp_lockout_seconds)},
            )

        self._repo.save_otp(normalized, record)
        remaining = settings.otp_max_attempts - attempts
        raise ApiError(
            status_code=400,
            code="INVALID_OTP",
            message=f"Invalid OTP. {remaining} attempt(s) remaining before 1-hour lockout.",
        )
