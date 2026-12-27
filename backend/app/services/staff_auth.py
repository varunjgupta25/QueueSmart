import os
import re
from typing import Any

from app.config import get_settings
from app.repo import QueueRepository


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


def resolve_effective_role(
    repo: QueueRepository,
    email: str,
    stored_user: dict[str, Any] | None = None,
    jwt_role: str = "user",
) -> str:
    """Resolve current user role from persisted org staff records and env allowlist."""
    normalized = email.strip().lower()
    if normalized in get_env_staff_emails():
        return "staff"

    membership = repo.get_staff_membership_state(normalized)
    if membership["active"]:
        return "staff"
    if membership["inactive"]:
        return "user"

    user_doc = stored_user if stored_user is not None else repo.get_user(normalized)
    if user_doc is not None:
        return str(user_doc.get("role", jwt_role))
    return jwt_role
