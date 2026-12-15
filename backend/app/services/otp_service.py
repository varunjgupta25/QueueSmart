from dataclasses import dataclass, field
import hashlib
import hmac
import math
import secrets
import threading
import time
from typing import Callable

from app.config import get_settings
from app.mailer import send_otp


class OtpError(Exception):
    """Domain error mapped to `{ "error": ..., "code": ... }` API responses."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        retry_after: int | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.retry_after = retry_after


@dataclass
class OtpRecord:
    """Tracks active OTP hash, expiry, failed attempts, and 1-hour lockout state."""

    otp_hash: str | None = None
    expires_at: float = 0.0
    failed_attempts: int = 0
    locked_until: float | None = None
    request_timestamps: list[float] = field(default_factory=list)


def normalize_email(email: str) -> str:
    """Normalize and validate an email address for consistent rate-limit keying."""
    cleaned = email.strip().lower()
    local, sep, domain = cleaned.partition("@")
    if (
        not cleaned
        or not sep
        or not local
        or not domain
        or "." not in domain
        or any(ch.isspace() for ch in cleaned)
        or any(ch in cleaned for ch in ("\r", "\n", "\x00"))
    ):
        raise OtpError(400, "INVALID_EMAIL", "Please provide a valid email address.")
    return cleaned


def _hash_otp(email: str, otp: str) -> str:
    """Hash OTP bound to normalized email so plaintext codes are never stored."""
    return hashlib.sha256(f"{email}:{otp}".encode("utf-8")).hexdigest()


class OtpService:
    """Manages 6-digit OTP issuance, verification, and 3-strike / 1-hour lockout."""

    def __init__(
        self,
        clock: Callable[[], float] = time.time,
        sender: Callable[[str, str], None] | None = None,
    ) -> None:
        self._clock = clock
        self._sender = sender
        self._lock = threading.Lock()
        self._records: dict[str, OtpRecord] = {}

    def _clear_expired_lockout(self, record: OtpRecord, now: float) -> None:
        if record.locked_until is not None and now >= record.locked_until:
            record.locked_until = None
            record.failed_attempts = 0
            record.otp_hash = None
            record.expires_at = 0.0

    def _ensure_not_locked(self, record: OtpRecord, now: float) -> None:
        self._clear_expired_lockout(record, now)
        if record.locked_until is not None:
            remaining = max(1, math.ceil(record.locked_until - now))
            minutes = max(1, math.ceil(remaining / 60))
            raise OtpError(
                status_code=429,
                code="OTP_LOCKED",
                message=f"Too many wrong OTP attempts. Login locked for {minutes} minute(s).",
                retry_after=remaining,
            )

    def request_otp(self, email: str) -> None:
        """Generate a 6-digit OTP (valid 5 min) and deliver it via SMTP."""
        normalized = normalize_email(email)
        settings = get_settings()
        now = self._clock()

        with self._lock:
            record = self._records.setdefault(normalized, OtpRecord())
            self._ensure_not_locked(record, now)

            window_start = now - settings.otp_request_window_seconds
            record.request_timestamps = [
                ts for ts in record.request_timestamps if ts > window_start
            ]
            if len(record.request_timestamps) >= settings.otp_max_requests_per_window:
                oldest = record.request_timestamps[0]
                retry_after = max(
                    1, math.ceil((oldest + settings.otp_request_window_seconds) - now)
                )
                raise OtpError(
                    status_code=429,
                    code="OTP_RATE_LIMITED",
                    message="Too many OTP requests. Please wait before requesting another code.",
                    retry_after=retry_after,
                )

            otp = f"{secrets.randbelow(1_000_000):06d}"
            previous_hash = record.otp_hash
            previous_expiry = record.expires_at

            record.otp_hash = _hash_otp(normalized, otp)
            record.expires_at = now + settings.otp_ttl_seconds
            record.request_timestamps.append(now)

        deliver = self._sender or send_otp
        try:
            deliver(normalized, otp)
        except Exception as exc:
            # Roll back the unsent OTP and timestamp if SMTP delivery fails.
            with self._lock:
                current = self._records.get(normalized)
                if current is not None:
                    current.otp_hash = previous_hash
                    current.expires_at = previous_expiry
                    if current.request_timestamps and current.request_timestamps[-1] == now:
                        current.request_timestamps.pop()
            raise OtpError(
                status_code=503,
                code="OTP_DELIVERY_FAILED",
                message="Unable to send OTP email right now. Please try again shortly.",
            ) from exc

    def verify_otp(self, email: str, otp: str) -> str:
        """Verify OTP; lock out for 1 hour after 3 consecutive wrong attempts."""
        normalized = normalize_email(email)
        cleaned_otp = otp.strip()

        settings = get_settings()
        now = self._clock()

        with self._lock:
            record = self._records.setdefault(normalized, OtpRecord())
            self._ensure_not_locked(record, now)

            if not cleaned_otp.isdigit() or len(cleaned_otp) != 6:
                raise OtpError(400, "INVALID_OTP_FORMAT", "OTP must be a 6-digit code.")

            if not record.otp_hash or now >= record.expires_at:
                raise OtpError(
                    status_code=401,
                    code="OTP_EXPIRED",
                    message="OTP is missing or expired. Please request a new code.",
                )

            expected_hash = record.otp_hash
            candidate_hash = _hash_otp(normalized, cleaned_otp)
            if hmac.compare_digest(expected_hash, candidate_hash):
                record.otp_hash = None
                record.expires_at = 0.0
                record.failed_attempts = 0
                record.locked_until = None
                return normalized

            record.failed_attempts += 1
            if record.failed_attempts >= settings.otp_max_attempts:
                record.locked_until = now + settings.otp_lockout_seconds
                record.otp_hash = None
                record.expires_at = 0.0
                raise OtpError(
                    status_code=429,
                    code="OTP_LOCKED",
                    message=(
                        "Too many wrong OTP attempts (3/3). "
                        "You cannot log in for the next 1 hour."
                    ),
                    retry_after=settings.otp_lockout_seconds,
                )

            remaining = settings.otp_max_attempts - record.failed_attempts
            raise OtpError(
                status_code=401,
                code="INVALID_OTP",
                message=f"Invalid OTP. {remaining} attempt(s) remaining before 1-hour lockout.",
            )

    def reset(self) -> None:
        """Clear all stored OTP and lockout state (used in tests)."""
        with self._lock:
            self._records.clear()


otp_service = OtpService()
