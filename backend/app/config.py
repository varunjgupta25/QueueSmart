from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
ENV_FILE = BACKEND_DIR / ".env"

load_dotenv(ENV_FILE)


GRACE_SECONDS = 120
ETA_WINDOW = 20
DEFAULT_SERVICE_SECONDS = 180
SWEEP_INTERVAL_SECONDS = 5
QR_ROTATION_SECONDS = 30
QR_GRACE_SECONDS = 10

# GPS presence band policy & rate limits (in-process; assumes single server process)
VERIFIED_RADIUS_METERS = 25.0
UNVERIFIED_RADIUS_METERS = 300.0
MAX_REJECT_ACCURACY_METERS = 100.0
PRINCIPAL_CACHE_TTL_SECONDS = 30
JOIN_RATE_LIMIT_MAX_ATTEMPTS = 5
JOIN_RATE_LIMIT_WINDOW_SECONDS = 60
JOIN_FAILURE_THRESHOLD = 3
JOIN_FAILURE_WINDOW_SECONDS = 600
JOIN_COOLDOWN_SECONDS = 300
COUNTER_QR_RATE_LIMIT_SECONDS = 5

MAX_COUNTERS_PER_ORG = 30
MAX_STAFF_PER_ORG = 50

STAFF_JWT_EXPIRE_MINUTES = 480
SUPER_ADMIN_JWT_EXPIRE_MINUTES = 60
CONSENT_VERSION = "2026-12-27"


class Settings(BaseSettings):
    client_url: str = "http://localhost:5173"
    allowed_origins: str = ""
    firebase_project_id: str | None = None
    firebase_key_path: str | None = None
    firebase_credentials_json: str | None = None
    jwt_secret: str | None = None
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 1440
    qr_geofence_radius_meters: float = VERIFIED_RADIUS_METERS
    qr_ttl_seconds: int = QR_ROTATION_SECONDS
    qr_grace_seconds: int = QR_GRACE_SECONDS
    qr_max_accuracy_meters: float = MAX_REJECT_ACCURACY_METERS
    qr_signing_secret: str | None = None
    brevo_api_key: str | None = None
    smtp_host: str = "smtp.gmail.com"
    smtp_port: int = 587
    smtp_user: str | None = None
    smtp_pass: str | None = None
    mail_from: str | None = None
    smtp_timeout_seconds: int = 15
    otp_ttl_seconds: int = 300
    otp_max_attempts: int = 3
    otp_lockout_seconds: int = 3600
    otp_request_window_seconds: int = 900
    otp_max_requests_per_window: int = 5
    super_admin_emails: str = ""
    staff_emails: str = ""
    staff_email: str = ""
    enable_demo_staff: bool = False
    demo_staff_email: str | None = None
    demo_staff_org_id: str = "demo-branch"

    model_config = SettingsConfigDict(
        env_file=ENV_FILE,
        env_file_encoding="utf-8",
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()


def require_jwt_secret() -> str:
    """Return configured JWT_SECRET or refuse startup/auth if missing or empty."""
    secret = (get_settings().jwt_secret or "").strip()
    if not secret:
        raise RuntimeError(
            "JWT_SECRET must be set and non-empty in environment or backend/.env."
        )
    return secret
