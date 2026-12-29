from datetime import datetime, timezone
import os
import re
from typing import Any

from app.config import get_settings
from app.errors import ApiError
from app.repo import QueueRepository, parse_iso_utc, utc_now


def get_env_staff_emails() -> set[str]:
    """Read STAFF_EMAILS / STAFF_EMAIL dynamically from env/settings without stale caching."""
    settings = get_settings()
    raw_values = [
        os.getenv("STAFF_EMAILS", ""),
        os.getenv("STAFF_EMAIL", ""),
        getattr(settings, "staff_emails", "") or "",
        getattr(settings, "staff_email", "") or "",
    ]
    emails: set[str] = set()
    for raw in raw_values:
        for part in re.split(r"[,;\s]+", raw):
            cleaned = part.strip().lower()
            if cleaned:
                emails.add(cleaned)
    return emails


def is_demo_staff_candidate(email: str) -> bool:
    """Return True only when ENABLE_DEMO_STAFF=true and `email` matches DEMO_STAFF_EMAIL."""
    settings = get_settings()
    if not settings.enable_demo_staff:
        return False
    demo_email = (settings.demo_staff_email or "").strip().lower()
    if not demo_email:
        return False
    return email.strip().lower() == demo_email


def get_demo_org_id() -> str:
    return (get_settings().demo_staff_org_id or "").strip() or "demo-branch"


def evaluate_allowlist_entry(
    entry: dict[str, Any] | None,
    now: datetime | None = None,
) -> tuple[bool, str, str]:
    """Validate existence, active flag, and optional expires_at for a staff_allowlist doc."""
    if entry is None:
        return (
            False,
            "STAFF_NOT_ALLOWLISTED",
            "Access denied: this email is not on the admin-approved staff allowlist.",
        )
    if entry.get("active", True) is False:
        return (
            False,
            "STAFF_ACCESS_INACTIVE",
            "Staff access for this email has been disabled by an admin.",
        )
    raw_exp = entry.get("expires_at")
    if raw_exp:
        exp_dt = parse_iso_utc(raw_exp)
        current = now or utc_now()
        if exp_dt is None or exp_dt <= current:
            return (
                False,
                "STAFF_ACCESS_EXPIRED",
                "Temporary staff access for this email has expired.",
            )
    role = str(entry.get("role") or "staff").strip().lower()
    if role not in ("staff", "admin"):
        return (
            False,
            "STAFF_NOT_ALLOWLISTED",
            "Access denied: invalid role configured on staff allowlist.",
        )
    return (True, "OK", "")


def resolve_staff_login(
    repo: QueueRepository,
    email: str,
    *,
    strict_portal: bool,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Resolve role, org_id, and is_demo during login/OTP verification."""
    normalized = email.strip().lower()
    current = now or utc_now()

    if is_demo_staff_candidate(normalized):
        return {
            "role": "staff",
            "org_id": get_demo_org_id(),
            "is_demo": True,
        }

    entry = repo.get_staff_allowlist_entry(normalized)
    if entry is not None:
        allowed, code, message = evaluate_allowlist_entry(entry, current)
        if allowed:
            return {
                "role": str(entry.get("role") or "staff").strip().lower(),
                "org_id": str(entry.get("org_id") or "").strip() or None,
                "is_demo": bool(entry.get("is_demo", False)),
            }
        if strict_portal:
            raise ApiError(status_code=403, code=code, message=message)
        return {"role": "user", "org_id": None, "is_demo": False}

    if strict_portal:
        raise ApiError(
            status_code=403,
            code="STAFF_NOT_ALLOWLISTED",
            message="Access denied: this email is not on the admin-approved staff allowlist.",
        )
    return {"role": "user", "org_id": None, "is_demo": False}


def resolve_effective_access(
    repo: QueueRepository,
    email: str,
    *,
    stored_user: dict[str, Any] | None = None,
    jwt_role: str = "user",
    jwt_org_id: str | None = None,
    jwt_is_demo: bool = False,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Resolve live RBAC access `{role, org_id, is_demo}` for authenticated requests."""
    normalized = email.strip().lower()
    current = now or utc_now()

    if is_demo_staff_candidate(normalized):
        return {
            "role": "staff",
            "org_id": get_demo_org_id(),
            "is_demo": True,
        }

    # If demo mode was turned off or email changed, reject leftover demo JWTs immediately.
    if jwt_is_demo:
        return {"role": "user", "org_id": None, "is_demo": False}

    entry = repo.get_staff_allowlist_entry(normalized)
    if entry is not None:
        allowed, _, _ = evaluate_allowlist_entry(entry, current)
        if allowed:
            return {
                "role": str(entry.get("role") or "staff").strip().lower(),
                "org_id": str(entry.get("org_id") or "").strip() or jwt_org_id,
                "is_demo": bool(entry.get("is_demo", False)),
            }
        return {"role": "user", "org_id": None, "is_demo": False}

    if normalized in get_env_staff_emails():
        return {"role": "staff", "org_id": jwt_org_id, "is_demo": False}

    membership = repo.get_staff_membership_state(normalized)
    if membership["active"]:
        return {"role": "staff", "org_id": jwt_org_id, "is_demo": False}
    if membership["inactive"]:
        return {"role": "user", "org_id": None, "is_demo": False}

    user_doc = stored_user if stored_user is not None else repo.get_user(normalized)
    resolved_role = str(user_doc.get("role", jwt_role)) if user_doc is not None else jwt_role
    return {
        "role": resolved_role,
        "org_id": jwt_org_id if resolved_role in ("staff", "admin") else None,
        "is_demo": False,
    }


def resolve_effective_role(
    repo: QueueRepository,
    email: str,
    stored_user: dict[str, Any] | None = None,
    jwt_role: str = "user",
) -> str:
    """Resolve current user role string (compatibility wrapper)."""
    return str(
        resolve_effective_access(
            repo,
            email,
            stored_user=stored_user,
            jwt_role=jwt_role,
        )["role"]
    )
