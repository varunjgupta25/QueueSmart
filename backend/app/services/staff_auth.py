from collections.abc import Callable
from datetime import datetime
import os
import re
import threading
import time
from typing import Any

from app.config import PRINCIPAL_CACHE_TTL_SECONDS, get_settings
from app.errors import ApiError
from app.repo import QueueRepository, parse_iso_utc, to_iso_utc, utc_now

HOME_PATHS: dict[str, str] = {
    "super_admin": "/super-admin",
    "manager": "/manager",
    "staff": "/counter",
    "user": "/user",
}


def home_path_for_role(role: str) -> str:
    return HOME_PATHS.get(role, "/user")


def get_super_admin_emails() -> set[str]:
    """Read SUPER_ADMIN_EMAILS dynamically from env/settings (never stored in DB)."""
    settings = get_settings()
    raw_values = [
        os.getenv("SUPER_ADMIN_EMAILS", ""),
        getattr(settings, "super_admin_emails", "") or "",
    ]
    emails: set[str] = set()
    for raw in raw_values:
        for part in re.split(r"[,;\s]+", raw):
            cleaned = part.strip().lower()
            if cleaned:
                emails.add(cleaned)
    return emails


def is_super_admin_email(email: str) -> bool:
    return email.strip().lower() in get_super_admin_emails()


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


def normalize_allowlist_entry(entry: dict[str, Any] | None) -> dict[str, Any] | None:
    """Normalize new and legacy (`admin`, `active: bool`) allowlist shapes."""
    if entry is None:
        return None
    raw_role = str(entry.get("role") or "staff").strip().lower()
    if raw_role == "admin":
        normalized_role = "manager"
    elif raw_role in ("manager", "staff"):
        normalized_role = raw_role
    else:
        # `super_admin` or unknown role is NEVER valid in staff_allowlist.
        normalized_role = raw_role

    raw_status = entry.get("status")
    if isinstance(raw_status, str) and raw_status.strip().lower() in ("active", "revoked"):
        normalized_status = raw_status.strip().lower()
    else:
        normalized_status = "active" if entry.get("active", True) is not False else "revoked"

    created_at = str(entry.get("created_at") or to_iso_utc(utc_now()))
    updated_at = str(entry.get("updated_at") or created_at)
    return {
        **entry,
        "email": str(entry.get("email") or "").strip().lower(),
        "role": normalized_role,
        "org_id": str(entry.get("org_id") or "").strip(),
        "status": normalized_status,
        "created_by": str(entry.get("created_by") or entry.get("added_by") or "system").strip().lower(),
        "created_at": created_at,
        "updated_at": updated_at,
        "expires_at": entry.get("expires_at"),
    }


def evaluate_allowlist_entry(
    entry: dict[str, Any] | None,
    now: datetime | None = None,
) -> tuple[bool, str, str]:
    """Validate normalized allowlist record: existence, status=='active', role, and expiry."""
    normalized = normalize_allowlist_entry(entry)
    if normalized is None:
        return (
            False,
            "STAFF_NOT_ALLOWLISTED",
            "Access denied: this email is not on the staff allowlist.",
        )
    if normalized["role"] not in ("manager", "staff"):
        return (
            False,
            "STAFF_NOT_ALLOWLISTED",
            "Access denied: invalid role configured on staff allowlist.",
        )
    if normalized["status"] != "active":
        return (
            False,
            "STAFF_ACCESS_REVOKED",
            "Staff access for this email has been revoked.",
        )
    raw_exp = normalized.get("expires_at")
    if raw_exp:
        exp_dt = parse_iso_utc(raw_exp)
        current = now or utc_now()
        if exp_dt is None or exp_dt <= current:
            return (
                False,
                "STAFF_ACCESS_EXPIRED",
                "Temporary staff access for this email has expired.",
            )
    return (True, "OK", "")


def _is_org_suspended(org: dict[str, Any] | None) -> bool:
    if org is None:
        return False
    return str(org.get("status") or "active").strip().lower() == "suspended"


class _InProcessTTLCache:
    """30s TTL in-process cache for principals and orgs (assumes single backend process)."""

    def __init__(self, ttl_seconds: float = PRINCIPAL_CACHE_TTL_SECONDS) -> None:
        self._ttl = ttl_seconds
        self._lock = threading.RLock()
        self._principals: dict[tuple[int, str], tuple[float, dict[str, Any]]] = {}
        self._orgs: dict[tuple[int, str], tuple[float, dict[str, Any] | None]] = {}
        self._clock: Callable[[], float] = time.monotonic

    def set_clock(self, clock: Callable[[], float]) -> None:
        with self._lock:
            self._clock = clock

    def reset_clock(self) -> None:
        with self._lock:
            self._clock = time.monotonic

    def now(self) -> float:
        return self._clock()

    def get_principal(self, repo: QueueRepository, email: str) -> dict[str, Any] | None:
        key = (id(repo), email.strip().lower())
        with self._lock:
            item = self._principals.get(key)
            if item is None:
                return None
            expires_at, data = item
            if self._clock() >= expires_at:
                self._principals.pop(key, None)
                return None
            return dict(data)

    def set_principal(
        self, repo: QueueRepository, email: str, data: dict[str, Any]
    ) -> None:
        key = (id(repo), email.strip().lower())
        with self._lock:
            self._principals[key] = (self._clock() + self._ttl, dict(data))

    def get_org(self, repo: QueueRepository, org_id: str) -> tuple[bool, dict[str, Any] | None]:
        key = (id(repo), str(org_id))
        with self._lock:
            item = self._orgs.get(key)
            if item is None:
                return (False, None)
            expires_at, data = item
            if self._clock() >= expires_at:
                self._orgs.pop(key, None)
                return (False, None)
            return (True, dict(data) if data is not None else None)

    def set_org(
        self, repo: QueueRepository, org_id: str, data: dict[str, Any] | None
    ) -> None:
        key = (id(repo), str(org_id))
        with self._lock:
            self._orgs[key] = (
                self._clock() + self._ttl,
                dict(data) if data is not None else None,
            )

    def invalidate(
        self, email: str | None = None, org_id: str | None = None
    ) -> None:
        with self._lock:
            if email is not None:
                target_email = email.strip().lower()
                for key in [k for k in self._principals if k[1] == target_email]:
                    self._principals.pop(key, None)
            if org_id is not None:
                target_org = str(org_id)
                for key in [k for k in self._orgs if k[1] == target_org]:
                    self._orgs.pop(key, None)
                for key, (_, pdata) in list(self._principals.items()):
                    if pdata.get("org_id") == target_org:
                        self._principals.pop(key, None)
            if email is None and org_id is None:
                self._principals.clear()
                self._orgs.clear()


_cache = _InProcessTTLCache()


def invalidate_principal_cache(
    email: str | None = None, org_id: str | None = None
) -> None:
    _cache.invalidate(email=email, org_id=org_id)


def set_cache_clock(clock: Callable[[], float] | None) -> None:
    if clock is None:
        _cache.reset_clock()
    else:
        _cache.set_clock(clock)


def get_cached_org(repo: QueueRepository, org_id: str) -> dict[str, Any] | None:
    """Return org document using a 30s TTL cache (at most 1 read per 30s)."""
    hit, org = _cache.get_org(repo, org_id)
    if hit:
        return org
    org = repo.get_org(org_id)
    _cache.set_org(repo, org_id, org)
    return org


def resolve_staff_login(
    repo: QueueRepository,
    email: str,
    *,
    strict_portal: bool,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Resolve role and org_id during OTP login/verification using DB & SUPER_ADMIN_EMAILS."""
    normalized = email.strip().lower()
    current = now or utc_now()

    if is_super_admin_email(normalized):
        return {
            "role": "super_admin",
            "org_id": None,
            "is_demo": False,
        }

    if is_demo_staff_candidate(normalized):
        demo_org = repo.get_org(get_demo_org_id())
        if _is_org_suspended(demo_org):
            raise ApiError(403, "ORG_SUSPENDED", "This organization is suspended.")
        return {
            "role": "staff",
            "org_id": get_demo_org_id(),
            "is_demo": True,
        }

    raw_entry = repo.get_staff_allowlist_entry(normalized)
    if raw_entry is not None:
        entry = normalize_allowlist_entry(raw_entry)
        assert entry is not None
        allowed, code, message = evaluate_allowlist_entry(entry, current)
        if allowed:
            org = repo.get_org(entry["org_id"])
            if org is None:
                if strict_portal:
                    raise ApiError(403, "ORG_SUSPENDED", "Assigned branch is unavailable.")
                return {"role": "user", "org_id": None, "is_demo": False}
            if _is_org_suspended(org):
                raise ApiError(403, "ORG_SUSPENDED", "This organization is suspended.")
            return {
                "role": entry["role"],
                "org_id": entry["org_id"],
                "is_demo": False,
            }
        if strict_portal:
            raise ApiError(status_code=403, code=code, message=message)
        return {"role": "user", "org_id": None, "is_demo": False}

    if strict_portal:
        raise ApiError(
            status_code=403,
            code="STAFF_NOT_ALLOWLISTED",
            message="Access denied: this email is not on the staff allowlist.",
        )
    return {"role": "user", "org_id": None, "is_demo": False}


def resolve_principal(
    repo: QueueRepository,
    email: str,
    *,
    jwt_role: str = "user",
    jwt_is_demo: bool = False,
    now: datetime | None = None,
) -> dict[str, Any]:
    """Load caller's live allowlist & org from DB (30s TTL cache); never trust JWT role/org claims."""
    normalized = email.strip().lower()
    current = now or utc_now()

    if is_super_admin_email(normalized):
        if jwt_is_demo:
            raise ApiError(403, "FORBIDDEN", "Invalid demo session.")
        return {
            "email": normalized,
            "role": "super_admin",
            "org_id": None,
            "is_demo": False,
            "strikes": 0,
            "home_path": HOME_PATHS["super_admin"],
        }

    if jwt_is_demo:
        if not is_demo_staff_candidate(normalized):
            raise ApiError(403, "DEMO_MODE_DISABLED", "Demo evaluator session is no longer active.")
        demo_org_id = get_demo_org_id()
        demo_org = get_cached_org(repo, demo_org_id)
        if _is_org_suspended(demo_org):
            raise ApiError(403, "ORG_SUSPENDED", "This organization is suspended.")
        return {
            "email": normalized,
            "role": "staff",
            "org_id": demo_org_id,
            "is_demo": True,
            "strikes": 0,
            "home_path": HOME_PATHS["staff"],
        }

    cached = _cache.get_principal(repo, normalized)
    if cached is None:
        raw_entry = repo.get_staff_allowlist_entry(normalized)
        user_doc = repo.get_user(normalized)
        if raw_entry is not None:
            entry = normalize_allowlist_entry(raw_entry)
            assert entry is not None
            org = get_cached_org(repo, entry["org_id"]) if entry["org_id"] else None
            cached = {
                "kind": "allowlist",
                "entry": entry,
                "org_exists": org is not None,
                "org_suspended": _is_org_suspended(org),
                "strikes": int((user_doc or {}).get("strikes", 0)),
                "display_name": (user_doc or {}).get("display_name"),
                "consent_at": (user_doc or {}).get("consent_at"),
                "consent_version": (user_doc or {}).get("consent_version"),
            }
        else:
            cached = {
                "kind": "user",
                "strikes": int((user_doc or {}).get("strikes", 0)),
                "display_name": (user_doc or {}).get("display_name"),
                "consent_at": (user_doc or {}).get("consent_at"),
                "consent_version": (user_doc or {}).get("consent_version"),
            }
        _cache.set_principal(repo, normalized, cached)

    if cached["kind"] == "allowlist":
        entry = cached["entry"]
        allowed, code, message = evaluate_allowlist_entry(entry, current)
        if not allowed:
            raise ApiError(status_code=403, code=code, message=message)
        if not cached["org_exists"] or cached["org_suspended"]:
            raise ApiError(403, "ORG_SUSPENDED", "This organization is suspended.")
        role = entry["role"]
        return {
            "email": normalized,
            "role": role,
            "org_id": entry["org_id"],
            "is_demo": False,
            "strikes": cached["strikes"],
            "display_name": cached.get("display_name"),
            "consent_at": cached.get("consent_at"),
            "consent_version": cached.get("consent_version"),
            "home_path": home_path_for_role(role),
        }

    # No allowlist entry: NEVER trust JWT claims for staff/manager/super_admin.
    if jwt_role in ("staff", "manager", "admin", "super_admin"):
        raise ApiError(
            status_code=403,
            code="STAFF_NOT_ALLOWLISTED",
            message="Staff access requires an active allowlist record.",
        )

    return {
        "email": normalized,
        "role": "user",
        "org_id": None,
        "is_demo": False,
        "strikes": cached["strikes"],
        "display_name": cached.get("display_name"),
        "consent_at": cached.get("consent_at"),
        "consent_version": cached.get("consent_version"),
        "home_path": HOME_PATHS["user"],
    }
