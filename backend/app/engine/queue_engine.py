from collections import deque
from collections.abc import Callable
from datetime import datetime, timezone
import math
import re
import threading
import time
from typing import Any

from app.config import (
    CONSENT_VERSION,
    COUNTER_QR_RATE_LIMIT_SECONDS,
    DEFAULT_SERVICE_SECONDS,
    ETA_WINDOW,
    GRACE_SECONDS,
    JOIN_COOLDOWN_SECONDS,
    JOIN_FAILURE_THRESHOLD,
    JOIN_FAILURE_WINDOW_SECONDS,
    JOIN_RATE_LIMIT_MAX_ATTEMPTS,
    JOIN_RATE_LIMIT_WINDOW_SECONDS,
    MAX_COUNTERS_PER_ORG,
    MAX_REJECT_ACCURACY_METERS,
    QR_ROTATION_SECONDS,
    UNVERIFIED_RADIUS_METERS,
    VERIFIED_RADIUS_METERS,
    get_settings,
)
from app.errors import ApiError
from app.events import notify
from app.realtime.manager import mask_email_for_label, sanitize_token_for_staff
from app.repo import (
    ACTIVE_TOKEN_STATUSES,
    QueueRepository,
    is_counter_busy,
    is_counter_paused,
    parse_iso_utc,
    to_iso_utc,
    utc_now,
)
from app.security import create_entrance_qr_token, verify_entrance_qr_token
from app.services.staff_auth import get_cached_org, invalidate_principal_cache
from app.services.wait_time import compute_avg_service_seconds, estimate_wait

_MAX_CALL_NEXT_RETRIES = 10
_EARTH_RADIUS_METERS = 6_371_000.0
_SERVICE_LABELS = {
    "cash": "Cash Deposit & Withdrawal",
    "loan": "Loan Enquiry",
    "kyc": "KYC Verification",
    "account": "Account Opening",
}
_QR_OR_RANGE_FAILURE_CODES = frozenset(
    {"QR_INVALID", "QR_EXPIRED", "QR_PAUSED", "ORG_SUSPENDED", "OUT_OF_RANGE"}
)


class _InProcessRateLimiter:
    """In-process rate limiter & cooldown store (assumes a single backend server process)."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._clock: Callable[[], float] = time.monotonic
        self._join_attempts: dict[str, deque[float]] = {}
        self._join_failures: dict[str, deque[float]] = {}
        self._join_cooldown_until: dict[str, float] = {}
        self._counter_qr_last: dict[tuple[str, str], float] = {}

    def set_clock(self, clock: Callable[[], float] | None) -> None:
        with self._lock:
            self._clock = clock or time.monotonic

    def reset(self) -> None:
        with self._lock:
            self._join_attempts.clear()
            self._join_failures.clear()
            self._join_cooldown_until.clear()
            self._counter_qr_last.clear()

    def check_and_record_join_attempt(self, user_email: str) -> None:
        key = user_email.strip().lower()
        now_m = self._clock()
        with self._lock:
            cooldown_until = self._join_cooldown_until.get(key)
            if cooldown_until is not None:
                if now_m < cooldown_until:
                    retry_after = max(1, math.ceil(cooldown_until - now_m))
                    raise ApiError(
                        status_code=429,
                        code="TOO_MANY_ATTEMPTS",
                        message=(
                            f"Too many failed check-in attempts. Please wait "
                            f"{max(1, math.ceil(retry_after / 60))} minute(s) before trying again."
                        ),
                        headers={"Retry-After": str(retry_after)},
                    )
                self._join_cooldown_until.pop(key, None)

            attempts = self._join_attempts.setdefault(key, deque())
            cutoff = now_m - JOIN_RATE_LIMIT_WINDOW_SECONDS
            while attempts and attempts[0] <= cutoff:
                attempts.popleft()
            if len(attempts) >= JOIN_RATE_LIMIT_MAX_ATTEMPTS:
                retry_after = max(1, math.ceil((attempts[0] + JOIN_RATE_LIMIT_WINDOW_SECONDS) - now_m))
                raise ApiError(
                    status_code=429,
                    code="TOO_MANY_ATTEMPTS",
                    message="Too many queue join attempts. Please wait a moment and try again.",
                    headers={"Retry-After": str(retry_after)},
                )
            attempts.append(now_m)

    def record_join_failure(self, user_email: str) -> None:
        key = user_email.strip().lower()
        now_m = self._clock()
        with self._lock:
            failures = self._join_failures.setdefault(key, deque())
            cutoff = now_m - JOIN_FAILURE_WINDOW_SECONDS
            while failures and failures[0] <= cutoff:
                failures.popleft()
            failures.append(now_m)
            if len(failures) >= JOIN_FAILURE_THRESHOLD:
                self._join_cooldown_until[key] = now_m + JOIN_COOLDOWN_SECONDS
                failures.clear()

    def check_counter_qr_rate_limit(self, user_email: str, counter_id: str) -> None:
        key = (user_email.strip().lower(), str(counter_id))
        now_m = self._clock()
        with self._lock:
            last = self._counter_qr_last.get(key)
            if last is not None:
                elapsed = now_m - last
                if elapsed < COUNTER_QR_RATE_LIMIT_SECONDS:
                    retry_after = max(1, math.ceil(COUNTER_QR_RATE_LIMIT_SECONDS - elapsed))
                    raise ApiError(
                        status_code=429,
                        code="TOO_MANY_REQUESTS",
                        message="Counter QR refresh rate limit exceeded. Wait a few seconds.",
                        headers={"Retry-After": str(retry_after)},
                    )
            self._counter_qr_last[key] = now_m


_rate_limiter = _InProcessRateLimiter()


def reset_rate_limiters() -> None:
    _rate_limiter.reset()


def set_rate_limiter_clock(clock: Callable[[], float] | None) -> None:
    _rate_limiter.set_clock(clock)


def _validate_coordinates(lat: float, lng: float) -> None:
    if (
        not math.isfinite(lat)
        or not math.isfinite(lng)
        or lat < -90.0
        or lat > 90.0
        or lng < -180.0
        or lng > 180.0
    ):
        raise ApiError(400, "INVALID_COORDINATES", "Invalid latitude or longitude.")


def _evaluate_presence_band(
    lat: float | None,
    lng: float | None,
    accuracy_m: float | None,
    branch_lat: float,
    branch_lng: float,
) -> str:
    """Evaluate GPS presence band; returns 'verified'|'unverified' or raises OUT_OF_RANGE."""
    if accuracy_m is not None:
        if not math.isfinite(accuracy_m) or accuracy_m < 0:
            raise ApiError(400, "INVALID_COORDINATES", "Invalid GPS accuracy.")

    if lat is None or lng is None:
        return "unverified"

    _validate_coordinates(lat, lng)
    distance_m = _haversine_meters(float(lat), float(lng), branch_lat, branch_lng)
    acc = float(accuracy_m) if accuracy_m is not None else 0.0
    effective_distance = max(0.0, distance_m - acc)

    if effective_distance <= VERIFIED_RADIUS_METERS:
        return "verified"
    if effective_distance <= UNVERIFIED_RADIUS_METERS:
        return "unverified"

    if accuracy_m is None or acc <= MAX_REJECT_ACCURACY_METERS:
        raise ApiError(
            403,
            "OUT_OF_RANGE",
            (
                f"You appear to be outside the {int(UNVERIFIED_RADIUS_METERS)}m branch "
                f"perimeter (currently {distance_m:.0f}m away)."
            ),
        )
    return "unverified"


def _haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Return great-circle distance in meters between two WGS84 coordinates."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lambda = math.radians(lng2 - lng1)
    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2.0) ** 2
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return _EARTH_RADIUS_METERS * c


def should_alert(position: int, eta_minutes: int) -> bool:
    """Return True when the user's turn is soon (eta <= 10 min or position <= 3)."""
    return eta_minutes <= 10 or position <= 3


def compute_eta_minutes(
    people_ahead: int,
    recent_durations: list[float],
    active_counters: int,
    fallback_seconds: float = DEFAULT_SERVICE_SECONDS,
) -> int:
    """Compute ceiling ETA in minutes using rolling-average service duration and active counters."""
    return estimate_wait(
        ahead_count=people_ahead,
        durations=recent_durations,
        active_counters=active_counters,
        fallback_seconds=fallback_seconds,
    )["estimated_wait_minutes"]


def _is_counter_active(counter: dict[str, Any]) -> bool:
    return not is_counter_paused(counter)


def _counter_display_status(counter: dict[str, Any]) -> str:
    if is_counter_paused(counter):
        raw = str(counter.get("status") or "").strip().lower()
        return "closed" if raw == "closed" or counter.get("active") is False and raw != "paused" else "paused"
    if is_counter_busy(counter):
        return "busy"
    return "idle"


def _counter_admin_status(counter: dict[str, Any]) -> str:
    return "paused" if is_counter_paused(counter) else "active"


def _active_counter_count(counters: list[dict[str, Any]], service: str) -> int:
    count = sum(
        1 for c in counters if c.get("service") == service and _is_counter_active(c)
    )
    return max(1, count)


def build_token_response(
    token: dict[str, Any],
    org_tokens: list[dict[str, Any]],
    counters: list[dict[str, Any]],
    service_stats: dict[str, Any] | None,
    include_wait_metrics: bool = False,
    fallback_seconds: float = DEFAULT_SERVICE_SECONDS,
) -> dict[str, Any]:
    """Build the customer-facing Token object with live position and rolling-average wait."""
    status = token["status"]
    service = token["service"]
    number = int(token["number"])
    recent = list((service_stats or {}).get("recent_durations") or [])
    active_counters = _active_counter_count(counters, service)

    if status in ("called", "serving"):
        position = 0
        wait = {
            "estimated_wait_seconds": 0,
            "estimated_wait_minutes": 0,
            "avg_service_seconds": compute_avg_service_seconds(
                recent, fallback_seconds=fallback_seconds
            ),
        }
    else:
        waiting_ahead = sum(
            1
            for other in org_tokens
            if other.get("service") == service
            and other.get("status") == "waiting"
            and int(other.get("number", 0)) < number
        )
        position = waiting_ahead + 1
        people_ahead = sum(
            1
            for other in org_tokens
            if other.get("service") == service
            and other.get("status") in ACTIVE_TOKEN_STATUSES
            and int(other.get("number", 0)) < number
        )
        wait = estimate_wait(
            ahead_count=people_ahead,
            durations=recent,
            active_counters=active_counters,
            fallback_seconds=fallback_seconds,
        )

    presence = str(token.get("presence") or "unverified")
    if presence not in ("verified", "unverified"):
        presence = "unverified"

    payload: dict[str, Any] = {
        "id": token["id"],
        "user_email": token["user_email"],
        "org_id": token["org_id"],
        "service": service,
        "number": number,
        "status": status,
        "position": position,
        "eta_minutes": wait["estimated_wait_minutes"],
        "counter": token.get("counter"),
        "presence": presence,
        "joined_at": to_iso_utc(token["joined_at"]),
    }
    if include_wait_metrics:
        payload["estimated_wait_seconds"] = wait["estimated_wait_seconds"]
        payload["estimated_wait_minutes"] = wait["estimated_wait_minutes"]
        payload["avg_service_seconds"] = wait["avg_service_seconds"]
    return payload


def build_staff_token_response(
    token: dict[str, Any],
    org_tokens: list[dict[str, Any]],
    counters: list[dict[str, Any]],
    service_stats: dict[str, Any] | None,
    include_wait_metrics: bool = False,
    fallback_seconds: float = DEFAULT_SERVICE_SECONDS,
) -> dict[str, Any]:
    """Build staff-facing Token object containing `customer_label` and never `user_email`."""
    base = build_token_response(
        token,
        org_tokens,
        counters,
        service_stats,
        include_wait_metrics=include_wait_metrics,
        fallback_seconds=fallback_seconds,
    )
    enriched = {
        **base,
        "customer_label": token.get("customer_label")
        or mask_email_for_label(str(token.get("user_email") or "")),
    }
    return sanitize_token_for_staff(enriched)


def _broadcast_service_state(
    repo: QueueRepository,
    org_id: str,
    service: str,
    current_time: datetime,
) -> list[dict[str, Any]]:
    """Evaluate alerts and broadcast queue_update using only today's active tokens."""
    active_tokens = sorted(
        repo.list_today_active_tokens(org_id, service, current_time),
        key=lambda t: int(t.get("number", 0)),
    )
    counters = repo.list_counters_for_org(org_id)
    _, service_map = _resolve_active_services(repo, org_id, counters)
    fallback_sec = _service_fallback_seconds(service_map, service)
    stats = repo.get_service_stats(org_id, service)

    token_responses: list[dict[str, Any]] = []
    broadcast_tokens: list[dict[str, Any]] = []
    for tok in active_tokens:
        resp = build_token_response(
            tok,
            active_tokens,
            counters,
            stats,
            fallback_seconds=fallback_sec,
        )
        token_responses.append(resp)
        broadcast_tokens.append(
            {
                **resp,
                "customer_label": tok.get("customer_label")
                or mask_email_for_label(str(tok.get("user_email") or "")),
            }
        )

        if (
            tok.get("status") == "waiting"
            and not tok.get("alerted", False)
            and should_alert(resp["position"], resp["eta_minutes"])
        ):
            doc_id = tok.get("_doc_id")
            if doc_id and repo.mark_token_alerted_atomic(doc_id):
                notify(
                    {
                        "event": "your_turn_soon",
                        "token_id": resp["id"],
                        "eta_minutes": resp["eta_minutes"],
                        "org_id": org_id,
                        "service": service,
                        "user_email": resp["user_email"],
                    }
                )

    notify(
        {
            "event": "queue_update",
            "org_id": org_id,
            "service": service,
            "tokens": broadcast_tokens,
        }
    )
    return token_responses


def expire_overdue_calls(
    repo: QueueRepository,
    now: Callable[[], datetime] = utc_now,
) -> list[dict[str, Any]]:
    """Auto-skip overdue 'called' tokens and heal orphaned busy counters."""
    current_time = now()
    expired_tokens: list[dict[str, Any]] = []
    affected_services: set[tuple[str, str]] = set()

    for token in repo.list_called_tokens():
        called_at = parse_iso_utc(token.get("called_at"))
        if called_at is None:
            continue
        if (current_time - called_at).total_seconds() <= GRACE_SECONDS:
            continue
        doc_id = token.get("_doc_id")
        if not doc_id:
            continue
        updated = repo.expire_called_token_atomic(doc_id, current_time, GRACE_SECONDS)
        if updated is not None:
            expired_tokens.append(updated)
            affected_services.add((updated["org_id"], updated["service"]))
            notify(
                {
                    "event": "skipped",
                    "token_id": updated["id"],
                    "org_id": updated["org_id"],
                    "service": updated["service"],
                    "user_email": updated["user_email"],
                }
            )

    for counter in repo.list_busy_counters():
        repo.heal_orphaned_counter_atomic(counter["id"])

    for org_id, service in affected_services:
        _broadcast_service_state(repo, org_id, service, current_time)

    return expired_tokens


def _format_default_service_name(service_id: str) -> str:
    return _SERVICE_LABELS.get(service_id, service_id.replace("-", " ").title())


def _resolve_active_services(
    repo: QueueRepository,
    org_id: str,
    counters: list[dict[str, Any]] | None = None,
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    all_counters = counters if counters is not None else repo.list_counters_for_org(org_id)
    active_counters_list = [c for c in all_counters if _is_counter_active(c)]

    persisted_all = repo.list_org_services(org_id, include_inactive=True)
    persisted_by_id = {
        str(doc.get("id") or "").strip().lower(): doc
        for doc in persisted_all
        if doc.get("id")
    }

    ordered: list[dict[str, Any]] = []
    by_id: dict[str, dict[str, Any]] = {}

    for counter in active_counters_list:
        svc_id = str(counter.get("service") or "").strip().lower()
        if not svc_id or svc_id in by_id:
            continue
        persisted = persisted_by_id.get(svc_id)
        entry = {
            "id": svc_id,
            "org_id": org_id,
            "name": str((persisted or {}).get("name") or _format_default_service_name(svc_id)),
            "prefix": (persisted or {}).get("prefix"),
            "avg_service_seconds": int(
                (persisted or {}).get("avg_service_seconds") or DEFAULT_SERVICE_SECONDS
            ),
            "active": True,
            "created_at": (persisted or {}).get("created_at"),
        }
        ordered.append(entry)
        by_id[svc_id] = entry

    remaining_persisted = sorted(
        (
            doc
            for doc in persisted_all
            if doc.get("active", True) is not False
            and str(doc.get("id") or "").strip().lower() not in by_id
        ),
        key=lambda d: (str(d.get("created_at") or ""), str(d.get("id") or "")),
    )
    for doc in remaining_persisted:
        svc_id = str(doc["id"]).strip().lower()
        entry = {
            "id": svc_id,
            "org_id": org_id,
            "name": str(doc.get("name") or _format_default_service_name(svc_id)),
            "prefix": doc.get("prefix"),
            "avg_service_seconds": int(doc.get("avg_service_seconds") or DEFAULT_SERVICE_SECONDS),
            "active": True,
            "created_at": doc.get("created_at"),
        }
        ordered.append(entry)
        by_id[svc_id] = entry

    return ordered, by_id


def _service_fallback_seconds(
    service_map: dict[str, dict[str, Any]], service_id: str
) -> int:
    cfg = service_map.get(service_id)
    if cfg and cfg.get("avg_service_seconds"):
        return int(cfg["avg_service_seconds"])
    return int(DEFAULT_SERVICE_SECONDS)


def _ensure_org_active(org: dict[str, Any] | None, org_id: str) -> dict[str, Any]:
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")
    if str(org.get("status") or "active").strip().lower() == "suspended":
        raise ApiError(403, "ORG_SUSPENDED", "This organization is suspended.")
    return org


def get_org_services(
    repo: QueueRepository,
    org_id: str,
    now: Callable[[], datetime] = utc_now,
) -> list[dict[str, Any]]:
    _ensure_org_active(repo.get_org(org_id), org_id)

    current_time = now()
    expire_overdue_calls(repo, lambda: current_time)

    counters = repo.list_counters_for_org(org_id)
    ordered_services, service_map = _resolve_active_services(repo, org_id, counters)

    summaries: list[dict[str, Any]] = []
    for svc_cfg in ordered_services:
        service_name = svc_cfg["id"]
        active_tokens = repo.list_today_active_tokens(org_id, service_name, current_time)
        waiting = sum(1 for token in active_tokens if token.get("status") == "waiting")
        people_ahead = len(active_tokens)
        stats = repo.get_service_stats(org_id, service_name)
        recent = list((stats or {}).get("recent_durations") or [])
        active_counters = _active_counter_count(counters, service_name)
        eta_minutes = compute_eta_minutes(
            people_ahead,
            recent,
            active_counters,
            fallback_seconds=_service_fallback_seconds(service_map, service_name),
        )
        summaries.append(
            {
                "service": service_name,
                "waiting": waiting,
                "eta_minutes": eta_minutes,
            }
        )
    return summaries


def list_org_service_catalog(
    repo: QueueRepository,
    org_id: str,
    now: Callable[[], datetime] = utc_now,
) -> list[dict[str, Any]]:
    _ensure_org_active(repo.get_org(org_id), org_id)

    current_time = now()
    counters = repo.list_counters_for_org(org_id)
    active_counters_list = [c for c in counters if _is_counter_active(c)]
    ordered_services, _ = _resolve_active_services(repo, org_id, counters)

    catalog: list[dict[str, Any]] = []
    for svc_cfg in ordered_services:
        svc_id = svc_cfg["id"]
        active_tokens = repo.list_today_active_tokens(org_id, svc_id, current_time)
        waiting = sum(1 for tok in active_tokens if tok.get("status") == "waiting")
        counter_count = sum(1 for c in active_counters_list if c.get("service") == svc_id)
        catalog.append(
            {
                **svc_cfg,
                "active_counters": counter_count,
                "waiting": waiting,
            }
        )
    return catalog


def create_org_service(
    repo: QueueRepository,
    org_id: str,
    name: str,
    prefix: str | None = None,
    code: str | None = None,
    avg_service_seconds: int | None = None,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    _ensure_org_active(repo.get_org(org_id), org_id)

    clean_name = name.strip() if isinstance(name, str) else ""
    if not clean_name or not re.search(r"[a-zA-Z0-9]", clean_name):
        raise ApiError(
            400,
            "INVALID_SERVICE",
            "Service name must contain letters or numbers and cannot be blank.",
        )

    service_id = _slugify(clean_name)

    raw_prefix = (
        prefix
        if isinstance(prefix, str) and prefix.strip()
        else (code if isinstance(code, str) and code.strip() else None)
    )
    clean_prefix: str | None = None
    if raw_prefix is not None:
        candidate = raw_prefix.strip().upper()
        if not re.fullmatch(r"[A-Z0-9_-]{1,12}", candidate):
            raise ApiError(
                400,
                "INVALID_SERVICE",
                "Token prefix must be 1-12 letters, numbers, hyphens, or underscores.",
            )
        clean_prefix = candidate

    resolved_avg = (
        int(DEFAULT_SERVICE_SECONDS)
        if avg_service_seconds is None
        else int(avg_service_seconds)
    )
    if resolved_avg < 15 or resolved_avg > 3600:
        raise ApiError(
            400,
            "INVALID_SERVICE",
            "Average service time must be between 15 and 3600 seconds.",
        )

    current_time = now()
    counters = repo.list_counters_for_org(org_id)
    ordered_active, _ = _resolve_active_services(repo, org_id, counters)

    for existing in ordered_active:
        existing_id = str(existing["id"]).strip().lower()
        existing_name = str(existing["name"]).strip().lower()
        existing_prefix = str(existing.get("prefix") or "").strip().upper()
        if existing_id == service_id or existing_name == clean_name.lower():
            raise ApiError(
                409,
                "SERVICE_EXISTS",
                f"Service '{clean_name}' already exists for this branch.",
            )
        if clean_prefix and (
            existing_prefix == clean_prefix or existing_id == clean_prefix.lower()
        ):
            raise ApiError(
                409,
                "SERVICE_EXISTS",
                f"Token prefix '{clean_prefix}' is already used by another service.",
            )

    doc = {
        "id": service_id,
        "org_id": org_id,
        "name": clean_name,
        "prefix": clean_prefix,
        "avg_service_seconds": resolved_avg,
        "active": True,
        "created_at": to_iso_utc(current_time),
    }
    saved = repo.upsert_org_service(org_id, doc)
    active_tokens = repo.list_today_active_tokens(org_id, service_id, current_time)
    waiting = sum(1 for tok in active_tokens if tok.get("status") == "waiting")
    active_cnt = sum(
        1 for c in counters if _is_counter_active(c) and c.get("service") == service_id
    )
    notify({"event": "queue_update", "org_id": org_id, "service": service_id, "tokens": []})
    return {**saved, "active_counters": active_cnt, "waiting": waiting}


def delete_org_service(
    repo: QueueRepository,
    org_id: str,
    service_id: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    _ensure_org_active(repo.get_org(org_id), org_id)

    raw_key = service_id.strip().lower()
    slug_key = _slugify(service_id) if service_id.strip() else ""
    current_time = now()
    counters = repo.list_counters_for_org(org_id)
    _, service_map = _resolve_active_services(repo, org_id, counters)

    target_id = (
        raw_key
        if raw_key in service_map
        else (slug_key if slug_key in service_map else None)
    )
    if not target_id:
        raise ApiError(
            404,
            "SERVICE_NOT_FOUND",
            f"Service '{service_id}' was not found or is already removed.",
        )

    active_counters = [
        c for c in counters if _is_counter_active(c) and c.get("service") == target_id
    ]
    if active_counters:
        raise ApiError(
            409,
            "SERVICE_IN_USE",
            f"Remove active counters for '{service_map[target_id]['name']}' before removing the service.",
        )

    active_tokens = repo.list_today_active_tokens(org_id, target_id, current_time)
    if active_tokens:
        raise ApiError(
            409,
            "SERVICE_IN_USE",
            f"Complete or skip waiting/active tokens for '{service_map[target_id]['name']}' before removing it.",
        )

    svc_cfg = service_map[target_id]
    repo.upsert_org_service(
        org_id,
        {
            "id": target_id,
            "org_id": org_id,
            "name": svc_cfg["name"],
            "prefix": svc_cfg.get("prefix"),
            "avg_service_seconds": svc_cfg["avg_service_seconds"],
            "active": False,
            "created_at": svc_cfg.get("created_at") or to_iso_utc(current_time),
            "deactivated_at": to_iso_utc(current_time),
        },
    )
    notify({"event": "queue_update", "org_id": org_id, "service": target_id, "tokens": []})
    return {"ok": True}


def get_org_counters(
    repo: QueueRepository,
    org_id: str,
    include_paused: bool = True,
) -> list[dict[str, Any]]:
    _ensure_org_active(repo.get_org(org_id), org_id)

    counters = repo.list_counters_for_org(org_id)
    filtered = counters if include_paused else [c for c in counters if _is_counter_active(c)]
    result: list[dict[str, Any]] = []
    for counter in sorted(filtered, key=lambda item: str(item.get("id", ""))):
        name = str(counter.get("name") or counter.get("label") or counter.get("id") or "")
        result.append(
            {
                "id": str(counter.get("id") or ""),
                "service": str(counter.get("service") or ""),
                "status": _counter_display_status(counter),
                "admin_status": _counter_admin_status(counter),
                "name": name,
                "label": name,
            }
        )
    return result


def list_manager_counters(repo: QueueRepository, org_id: str) -> list[dict[str, Any]]:
    _ensure_org_active(repo.get_org(org_id), org_id)
    counters = repo.list_counters_for_org(org_id)
    result: list[dict[str, Any]] = []
    for counter in sorted(counters, key=lambda item: str(item.get("id", ""))):
        result.append(
            {
                "id": str(counter.get("id") or ""),
                "org_id": str(counter.get("org_id") or org_id),
                "name": str(counter.get("name") or counter.get("label") or counter.get("id") or ""),
                "service": str(counter.get("service") or ""),
                "status": _counter_admin_status(counter),
                "busy": is_counter_busy(counter),
                "current_token_id": counter.get("current_token_id"),
                "created_at": counter.get("created_at"),
                "updated_at": counter.get("updated_at"),
            }
        )
    return result


def _slugify(value: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", value.strip().lower()).strip("-")
    return cleaned or "item"


def create_counter(
    repo: QueueRepository,
    org_id: str,
    service: str,
    counter_id: str | None = None,
    label: str | None = None,
    status: str = "active",
    actor_email: str | None = None,
    actor_role: str = "manager",
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    _ensure_org_active(repo.get_org(org_id), org_id)

    cleaned_service = _slugify(service) if service else ""
    if not cleaned_service or not service.strip():
        raise ApiError(400, "INVALID_SERVICE", "Service must be non-empty.")

    cleaned_label = label.strip() if isinstance(label, str) and label.strip() else None
    existing = repo.list_counters_for_org(org_id)
    if len(existing) >= MAX_COUNTERS_PER_ORG:
        raise ApiError(
            409,
            "COUNTER_LIMIT_REACHED",
            f"Organizations are capped at {MAX_COUNTERS_PER_ORG} counters.",
        )

    if counter_id and counter_id.strip():
        resolved_id = _slugify(counter_id)
    else:
        org_slug = _slugify(org_id.removeprefix("org-"))
        prefix = f"counter-{org_slug}-{cleaned_service}-"
        existing_ids = {str(c.get("id") or "") for c in existing}
        seq = 1
        while f"{prefix}{seq}" in existing_ids:
            seq += 1
        resolved_id = f"{prefix}{seq}"

    current_time = now()
    persisted_services = {
        str(doc.get("id") or "").strip().lower(): doc
        for doc in repo.list_org_services(org_id, include_inactive=True)
        if doc.get("id")
    }
    existing_svc = persisted_services.get(cleaned_service)
    if existing_svc is None or existing_svc.get("active", True) is False:
        repo.upsert_org_service(
            org_id,
            {
                "id": cleaned_service,
                "org_id": org_id,
                "name": str(
                    (existing_svc or {}).get("name")
                    or _format_default_service_name(cleaned_service)
                ),
                "prefix": (existing_svc or {}).get("prefix"),
                "avg_service_seconds": int(
                    (existing_svc or {}).get("avg_service_seconds")
                    or DEFAULT_SERVICE_SECONDS
                ),
                "active": True,
                "created_at": str(
                    (existing_svc or {}).get("created_at") or to_iso_utc(current_time)
                ),
            },
        )

    created = repo.create_counter_atomic(
        org_id=org_id,
        counter_id=resolved_id,
        service=cleaned_service,
        label=cleaned_label,
        now=current_time,
        status=status,
    )
    if actor_email:
        repo.append_audit_log(
            {
                "actor": actor_email,
                "role": actor_role,
                "org_id": org_id,
                "action": "counter.create",
                "target": str(created["id"]),
                "at": current_time,
            }
        )
    _broadcast_service_state(repo, org_id, cleaned_service, current_time)
    return {
        "id": str(created["id"]),
        "org_id": org_id,
        "name": str(created.get("name") or created.get("label") or created["id"]),
        "label": str(created.get("name") or created.get("label") or created["id"]),
        "service": str(created["service"]),
        "status": _counter_admin_status(created),
        "busy": is_counter_busy(created),
        "current_token_id": created.get("current_token_id"),
        "created_at": created.get("created_at"),
        "updated_at": created.get("updated_at"),
    }


def update_counter(
    repo: QueueRepository,
    org_id: str,
    counter_id: str,
    *,
    name: str | None = None,
    service: str | None = None,
    status: str | None = None,
    actor_email: str | None = None,
    actor_role: str = "manager",
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    _ensure_org_active(repo.get_org(org_id), org_id)

    updates: dict[str, Any] = {}
    if name is not None:
        cleaned_name = name.strip()
        if not cleaned_name:
            raise ApiError(400, "INVALID_COUNTER", "Counter name cannot be blank.")
        updates["name"] = cleaned_name
    if service is not None:
        cleaned_svc = _slugify(service)
        if not service.strip():
            raise ApiError(400, "INVALID_SERVICE", "Service must be non-empty.")
        updates["service"] = cleaned_svc
    if status is not None:
        if status not in ("active", "paused"):
            raise ApiError(400, "INVALID_STATUS", "Counter status must be active or paused.")
        updates["status"] = status

    current_time = now()
    updated = repo.update_counter_atomic(org_id, counter_id, updates, current_time)
    if actor_email:
        repo.append_audit_log(
            {
                "actor": actor_email,
                "role": actor_role,
                "org_id": org_id,
                "action": "counter.update",
                "target": counter_id,
                "at": current_time,
            }
        )
    _broadcast_service_state(repo, org_id, str(updated["service"]), current_time)
    return {
        "id": str(updated["id"]),
        "org_id": org_id,
        "name": str(updated.get("name") or updated.get("label") or updated["id"]),
        "service": str(updated["service"]),
        "status": _counter_admin_status(updated),
        "busy": is_counter_busy(updated),
        "current_token_id": updated.get("current_token_id"),
        "created_at": updated.get("created_at"),
        "updated_at": updated.get("updated_at"),
    }


def drop_counter(
    repo: QueueRepository,
    org_id: str,
    counter_id: str,
    actor_email: str | None = None,
    actor_role: str = "manager",
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    _ensure_org_active(repo.get_org(org_id), org_id)

    current_time = now()
    deleted = repo.delete_counter_atomic(org_id, counter_id, current_time)
    if actor_email:
        repo.append_audit_log(
            {
                "actor": actor_email,
                "role": actor_role,
                "org_id": org_id,
                "action": "counter.delete",
                "target": counter_id,
                "at": current_time,
            }
        )
    _broadcast_service_state(repo, org_id, str(deleted["service"]), current_time)
    return {"ok": True}


def get_org_check_in_info(
    repo: QueueRepository,
    org_id: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    org = _ensure_org_active(get_cached_org(repo, org_id), org_id)

    current_time = now()
    expire_overdue_calls(repo, lambda: current_time)

    counters = [c for c in repo.list_counters_for_org(org_id) if _is_counter_active(c)]
    _, service_map = _resolve_active_services(repo, org_id, counters)
    counters_by_service: dict[str, list[dict[str, Any]]] = {}
    for counter in sorted(counters, key=lambda item: str(item.get("id", ""))):
        svc = str(counter.get("service") or "")
        if not svc:
            continue
        c_name = str(counter.get("name") or counter.get("label") or counter.get("id") or "")
        counters_by_service.setdefault(svc, []).append(
            {
                "id": str(counter.get("id") or ""),
                "label": c_name,
                "status": _counter_display_status(counter),
            }
        )

    services: list[dict[str, Any]] = []
    for svc, svc_counters in counters_by_service.items():
        active_tokens = repo.list_today_active_tokens(org_id, svc, current_time)
        waiting = sum(1 for tok in active_tokens if tok.get("status") == "waiting")
        people_ahead = len(active_tokens)
        stats = repo.get_service_stats(org_id, svc)
        recent = list((stats or {}).get("recent_durations") or [])
        svc_cfg = service_map.get(svc)
        wait_info = estimate_wait(
            ahead_count=people_ahead,
            durations=recent,
            active_counters=max(1, len(svc_counters)),
            fallback_seconds=_service_fallback_seconds(service_map, svc),
        )
        services.append(
            {
                "service": svc,
                "label": str((svc_cfg or {}).get("name") or _format_default_service_name(svc)),
                "prefix": (svc_cfg or {}).get("prefix"),
                "waiting": waiting,
                "counters": svc_counters,
                "estimated_wait_seconds": wait_info["estimated_wait_seconds"],
                "estimated_wait_minutes": wait_info["estimated_wait_minutes"],
                "avg_service_seconds": wait_info["avg_service_seconds"],
            }
        )

    return {
        "org_id": str(org["id"]),
        "name": str(org["name"]),
        "type": str(org.get("type") or "bank"),
        "city": str(org.get("city") or ""),
        "lat": float(org["lat"]),
        "lng": float(org["lng"]),
        "radius_m": int(VERIFIED_RADIUS_METERS),
        "qr_enabled": bool(org.get("qr_enabled", True)),
        "services": services,
    }


def _verify_qr_and_org(
    repo: QueueRepository,
    qr_token: str,
    current_time: datetime,
    *,
    expected_org_id: str | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    now_ts = int(current_time.timestamp())
    qr_payload = verify_entrance_qr_token(qr_token, now_ts, org_id=expected_org_id)
    org_id = str(qr_payload["org"])
    org = get_cached_org(repo, org_id)
    if org is None:
        raise ApiError(403, "QR_INVALID", "Invalid entrance QR code.")
    if str(org.get("status") or "active").strip().lower() == "suspended":
        raise ApiError(403, "ORG_SUSPENDED", "This branch is currently suspended.")
    if org.get("qr_enabled", True) is False:
        raise ApiError(
            403,
            "QR_PAUSED",
            "Entrance QR check-in is temporarily paused by the branch manager.",
        )
    if int(qr_payload["ver"]) != int(org.get("qr_version") or 1):
        raise ApiError(
            403,
            "QR_INVALID",
            "This QR code was regenerated by the branch manager. Please scan the live code.",
        )
    return qr_payload, org


def lookup_branch_by_qr(
    repo: QueueRepository,
    qr_token: str,
    lat: float | None = None,
    lng: float | None = None,
    accuracy_m: float | None = None,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Verify rotating entrance QR and GPS band (zero repo writes)."""
    current_time = now()
    _, org = _verify_qr_and_org(repo, qr_token, current_time)
    presence = _evaluate_presence_band(
        lat, lng, accuracy_m, float(org["lat"]), float(org["lng"])
    )
    info = get_org_check_in_info(repo, str(org["id"]), now=lambda: current_time)
    info["presence"] = presence
    return info


def get_manager_qr(
    repo: QueueRepository,
    org_id: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Generate stateless rotating QR for manager screen (0 writes, <= 1 cached read)."""
    org = _ensure_org_active(get_cached_org(repo, org_id), org_id)
    current_time = now()
    qr_version = int(org.get("qr_version") or 1)
    enabled = bool(org.get("qr_enabled", True))
    qr_token = create_entrance_qr_token(
        org_id=org_id,
        qr_version=qr_version,
        src="manager",
        iat_ts=int(current_time.timestamp()),
    )
    return {
        "qr_token": qr_token,
        "expires_in": QR_ROTATION_SECONDS,
        "rotates_every": QR_ROTATION_SECONDS,
        "enabled": enabled,
    }


def get_counter_qr(
    repo: QueueRepository,
    counter_id: str,
    caller_org_id: str,
    caller_email: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Generate read-only counter QR (0 writes, org-scoped, rate-limited 1 req / 5s per user)."""
    counter = repo.get_counter(counter_id)
    if counter is None or str(counter.get("org_id") or "") != str(caller_org_id):
        raise ApiError(404, "NOT_FOUND", "Resource not found.")

    org = _ensure_org_active(get_cached_org(repo, caller_org_id), caller_org_id)
    _rate_limiter.check_counter_qr_rate_limit(caller_email, counter_id)

    current_time = now()
    qr_version = int(org.get("qr_version") or 1)
    enabled = bool(org.get("qr_enabled", True))
    qr_token = create_entrance_qr_token(
        org_id=caller_org_id,
        qr_version=qr_version,
        src=f"counter:{counter_id}",
        iat_ts=int(current_time.timestamp()),
    )
    return {
        "qr_token": qr_token,
        "expires_in": QR_ROTATION_SECONDS,
        "rotates_every": QR_ROTATION_SECONDS,
        "enabled": enabled,
    }


def pause_org_qr(
    repo: QueueRepository,
    org_id: str,
    actor_email: str,
    actor_role: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    _ensure_org_active(repo.get_org(org_id), org_id)
    current_time = now()
    repo.patch_org(org_id, {"qr_enabled": False, "updated_at": to_iso_utc(current_time)})
    invalidate_principal_cache(org_id=org_id)
    repo.append_audit_log(
        {
            "actor": actor_email,
            "role": actor_role,
            "org_id": org_id,
            "action": "qr.pause",
            "target": org_id,
            "at": current_time,
        }
    )
    return {"ok": True}


def resume_org_qr(
    repo: QueueRepository,
    org_id: str,
    actor_email: str,
    actor_role: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    _ensure_org_active(repo.get_org(org_id), org_id)
    current_time = now()
    repo.patch_org(org_id, {"qr_enabled": True, "updated_at": to_iso_utc(current_time)})
    invalidate_principal_cache(org_id=org_id)
    repo.append_audit_log(
        {
            "actor": actor_email,
            "role": actor_role,
            "org_id": org_id,
            "action": "qr.resume",
            "target": org_id,
            "at": current_time,
        }
    )
    return {"ok": True}


def regenerate_org_qr(
    repo: QueueRepository,
    org_id: str,
    actor_email: str,
    actor_role: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    _ensure_org_active(repo.get_org(org_id), org_id)
    current_time = now()
    updated = repo.increment_org_qr_version(org_id, current_time)
    invalidate_principal_cache(org_id=org_id)
    repo.append_audit_log(
        {
            "actor": actor_email,
            "role": actor_role,
            "org_id": org_id,
            "action": "qr.regenerate",
            "target": f"{org_id}:v{updated.get('qr_version')}",
            "at": current_time,
        }
    )
    return get_manager_qr(repo, org_id, now=lambda: current_time)


def get_org_queue(
    repo: QueueRepository,
    org_id: str,
    service: str | None = None,
    now: Callable[[], datetime] = utc_now,
) -> list[dict[str, Any]]:
    """Return today's active queue tokens formatted for staff (customer_label, never user_email)."""
    _ensure_org_active(repo.get_org(org_id), org_id)

    current_time = now()
    expire_overdue_calls(repo, lambda: current_time)

    counters = repo.list_counters_for_org(org_id)
    _, service_map = _resolve_active_services(repo, org_id, counters)
    services = (
        [service]
        if service
        else sorted({str(c.get("service")) for c in counters if c.get("service")})
    )

    result: list[dict[str, Any]] = []
    for svc in services:
        active_tokens = sorted(
            repo.list_today_active_tokens(org_id, svc, current_time),
            key=lambda t: int(t.get("number", 0)),
        )
        stats = repo.get_service_stats(org_id, svc)
        fallback_sec = _service_fallback_seconds(service_map, svc)
        for tok in active_tokens:
            result.append(
                build_staff_token_response(
                    tok,
                    active_tokens,
                    counters,
                    stats,
                    include_wait_metrics=True,
                    fallback_seconds=fallback_sec,
                )
            )
    return result


def get_org_stats(
    repo: QueueRepository,
    org_id: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Compute live org metrics reading ONLY today's tokens via equality query (no full history)."""
    _ensure_org_active(repo.get_org(org_id), org_id)

    current_time = now()
    expire_overdue_calls(repo, lambda: current_time)

    counters = repo.list_counters_for_org(org_id)
    today_tokens = repo.list_today_tokens_for_org(org_id, current_time)
    done_today = [tok for tok in today_tokens if tok.get("status") == "done"]

    wait_seconds: list[float] = []
    for tok in done_today:
        joined_at = parse_iso_utc(tok.get("joined_at"))
        called_at = parse_iso_utc(tok.get("called_at"))
        if joined_at is not None and called_at is not None:
            wait_seconds.append(max(0.0, (called_at - joined_at).total_seconds()))

    if wait_seconds:
        avg_wait_minutes: int | float = round(
            sum(wait_seconds) / len(wait_seconds) / 60.0, 1
        )
    else:
        waiting_etas: list[int] = []
        active_today = [
            tok for tok in today_tokens if tok.get("status") in ACTIVE_TOKEN_STATUSES
        ]
        stats_cache: dict[str, dict[str, Any] | None] = {}
        for tok in active_today:
            if tok.get("status") == "waiting":
                svc = tok.get("service")
                if not svc:
                    continue
                if svc not in stats_cache:
                    stats_cache[svc] = repo.get_service_stats(org_id, svc)
                svc_active = [t for t in active_today if t.get("service") == svc]
                resp = build_token_response(tok, svc_active, counters, stats_cache[svc])
                waiting_etas.append(resp["eta_minutes"])
        avg_wait_minutes = (
            round(sum(waiting_etas) / len(waiting_etas), 1) if waiting_etas else 0
        )

    waiting_by_service: dict[str, int] = {}
    for tok in today_tokens:
        if tok.get("status") == "waiting":
            svc = tok.get("service")
            if svc:
                waiting_by_service[svc] = waiting_by_service.get(svc, 0) + 1

    active_counters_list = [c for c in counters if _is_counter_active(c)]
    ordered_active, service_map = _resolve_active_services(repo, org_id, counters)

    service_names: list[str] = []
    for counter in sorted(active_counters_list, key=lambda item: str(item.get("id", ""))):
        svc = str(counter.get("service") or "")
        if svc and svc not in service_names:
            service_names.append(svc)
    for svc_cfg in ordered_active:
        svc = svc_cfg["id"]
        if svc not in service_names:
            service_names.append(svc)
    for svc in sorted(waiting_by_service.keys()):
        if waiting_by_service[svc] > 0 and svc not in service_names:
            service_names.append(svc)

    service_metrics: dict[str, dict[str, int]] = {}
    per_service: list[dict[str, Any]] = []
    for svc in service_names:
        svc_stats = repo.get_service_stats(org_id, svc)
        recent = list((svc_stats or {}).get("recent_durations") or [])
        active_cnt = sum(1 for c in active_counters_list if c.get("service") == svc)
        waiting_cnt = waiting_by_service.get(svc, 0)
        wait_info = estimate_wait(
            ahead_count=waiting_cnt,
            durations=recent,
            active_counters=max(1, active_cnt),
            fallback_seconds=_service_fallback_seconds(service_map, svc),
        )
        service_metrics[svc] = wait_info
        per_service.append(
            {
                "service": svc,
                "waiting": waiting_cnt,
                "active_counters": active_cnt,
                "avg_service_seconds": wait_info["avg_service_seconds"],
                "estimated_wait_seconds": wait_info["estimated_wait_seconds"],
                "estimated_wait_minutes": wait_info["estimated_wait_minutes"],
            }
        )

    per_counter: list[dict[str, Any]] = []
    for counter in sorted(counters, key=lambda item: str(item.get("id", ""))):
        counter_id = str(counter.get("id") or "")
        service = str(counter.get("service") or "")
        counter_done = [
            tok for tok in done_today if str(tok.get("counter") or "") == counter_id
        ]
        durations: list[float] = []
        for tok in counter_done:
            called_at = parse_iso_utc(tok.get("called_at"))
            completed_at = parse_iso_utc(tok.get("completed_at"))
            if called_at is not None and completed_at is not None:
                durations.append(max(0.0, (completed_at - called_at).total_seconds()))

        svc_wait = service_metrics.get(service, estimate_wait(0, None, 1))
        avg_service_seconds = (
            int(round(sum(durations) / len(durations)))
            if durations
            else svc_wait["avg_service_seconds"]
        )
        name = str(counter.get("name") or counter.get("label") or counter_id)
        per_counter.append(
            {
                "counter_id": counter_id,
                "name": name,
                "label": name,
                "service": service,
                "status": _counter_display_status(counter),
                "admin_status": _counter_admin_status(counter),
                "waiting": waiting_by_service.get(service, 0),
                "served_today": len(counter_done),
                "avg_service_seconds": avg_service_seconds,
                "estimated_wait_seconds": svc_wait["estimated_wait_seconds"],
                "estimated_wait_minutes": svc_wait["estimated_wait_minutes"],
            }
        )

    total_waiting = sum(item["waiting"] for item in per_service)
    if total_waiting > 0:
        org_est_wait_seconds = int(
            round(
                sum(item["estimated_wait_seconds"] * item["waiting"] for item in per_service)
                / total_waiting
            )
        )
    else:
        org_est_wait_seconds = 0
    org_est_wait_minutes = (
        int(math.ceil(org_est_wait_seconds / 60.0)) if org_est_wait_seconds > 0 else 0
    )
    org_avg_service_seconds = (
        int(
            round(
                sum(item["avg_service_seconds"] for item in per_service) / len(per_service)
            )
        )
        if per_service
        else int(DEFAULT_SERVICE_SECONDS)
    )

    return {
        "served_today": len(done_today),
        "avg_wait_minutes": avg_wait_minutes,
        "currently_waiting": total_waiting,
        "active_counters": len(active_counters_list),
        "estimated_wait_seconds": org_est_wait_seconds,
        "estimated_wait_minutes": org_est_wait_minutes,
        "avg_service_seconds": org_avg_service_seconds,
        "per_counter": per_counter,
        "per_service": per_service,
    }


def join_queue(
    repo: QueueRepository,
    user_email: str,
    org_id: str,
    service: str,
    qr_token: str,
    lat: float | None = None,
    lng: float | None = None,
    accuracy_m: float | None = None,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Enforce rate limit, rotating QR, GPS presence band, then create queue token."""
    _rate_limiter.check_and_record_join_attempt(user_email)

    current_time = now()
    try:
        qr_payload, org = _verify_qr_and_org(
            repo, qr_token, current_time, expected_org_id=org_id
        )
        presence = _evaluate_presence_band(
            lat, lng, accuracy_m, float(org["lat"]), float(org["lng"])
        )
    except ApiError as exc:
        if exc.code in _QR_OR_RANGE_FAILURE_CODES:
            _rate_limiter.record_join_failure(user_email)
        raise

    counters = repo.list_counters_for_org(org_id)
    offered_services = {
        c.get("service") for c in counters if c.get("service") and _is_counter_active(c)
    }
    if service not in offered_services:
        raise ApiError(
            404,
            "SERVICE_NOT_FOUND",
            f"Service '{service}' is not offered by '{org_id}'.",
        )

    if repo.get_active_token_doc_for_user(user_email) is not None:
        raise ApiError(
            409,
            "ALREADY_IN_QUEUE",
            "User already has an active queue token.",
        )

    user_doc = repo.get_user(user_email)
    raw_display = str((user_doc or {}).get("display_name") or "").strip()
    customer_label = raw_display if raw_display else mask_email_for_label(user_email)

    token_doc = repo.create_token_atomic(
        user_email=user_email,
        org_id=org_id,
        service=service,
        now=current_time,
        presence=presence,
        qr_src=str(qr_payload["src"]),
        customer_label=customer_label,
    )
    token_responses = _broadcast_service_state(repo, org_id, service, current_time)
    for resp in token_responses:
        if resp["id"] == token_doc["id"]:
            return resp
    stats = repo.get_service_stats(org_id, service)
    _, service_map = _resolve_active_services(repo, org_id, counters)
    return build_token_response(
        token_doc,
        [token_doc],
        counters,
        stats,
        fallback_seconds=_service_fallback_seconds(service_map, service),
    )


def get_user_token(
    repo: QueueRepository,
    user_email: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any] | None:
    current_time = now()
    expire_overdue_calls(repo, lambda: current_time)
    token_doc = repo.get_active_token_doc_for_user(user_email)
    if token_doc is None:
        return None
    org_id = token_doc["org_id"]
    service = token_doc["service"]
    active_tokens = repo.list_today_active_tokens(org_id, service, current_time)
    counters = repo.list_counters_for_org(org_id)
    stats = repo.get_service_stats(org_id, service)
    _, service_map = _resolve_active_services(repo, org_id, counters)
    return build_token_response(
        token_doc,
        active_tokens,
        counters,
        stats,
        include_wait_metrics=True,
        fallback_seconds=_service_fallback_seconds(service_map, service),
    )


def leave_queue(
    repo: QueueRepository,
    user_email: str,
    now: Callable[[], datetime] = utc_now,
) -> None:
    removed = repo.delete_active_token_for_user(user_email)
    if removed is None:
        raise ApiError(404, "NO_ACTIVE_TOKEN", "No active queue token found.")
    _broadcast_service_state(repo, removed["org_id"], removed["service"], now())


def _get_counter_in_org(
    repo: QueueRepository, counter_id: str, caller_org_id: str
) -> dict[str, Any]:
    counter = repo.get_counter(counter_id)
    if counter is None:
        raise ApiError(404, "COUNTER_NOT_FOUND", f"Counter '{counter_id}' not found.")
    if str(counter.get("org_id") or "") != str(caller_org_id):
        raise ApiError(404, "NOT_FOUND", "Resource not found.")
    return counter


def call_next(
    repo: QueueRepository,
    counter_id: str,
    caller_org_id: str | None = None,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    current_time = now()
    expire_overdue_calls(repo, lambda: current_time)

    counter = (
        _get_counter_in_org(repo, counter_id, caller_org_id)
        if caller_org_id is not None
        else repo.get_counter(counter_id)
    )
    if counter is None:
        raise ApiError(404, "COUNTER_NOT_FOUND", f"Counter '{counter_id}' not found.")
    if is_counter_paused(counter):
        raise ApiError(409, "COUNTER_PAUSED", f"Counter '{counter_id}' is paused.")
    if is_counter_busy(counter):
        raise ApiError(409, "COUNTER_BUSY", f"Counter '{counter_id}' is busy.")

    org_id = counter["org_id"]
    service = counter["service"]

    for _ in range(_MAX_CALL_NEXT_RETRIES):
        active_tokens = repo.list_today_active_tokens(org_id, service, current_time)
        waiting = [t for t in active_tokens if t.get("status") == "waiting"]
        if not waiting:
            raise ApiError(404, "QUEUE_EMPTY", f"No waiting tokens for service '{service}'.")
        waiting.sort(key=lambda t: int(t.get("number", 0)))
        candidate = waiting[0]
        doc_id = candidate.get("_doc_id")
        if not doc_id:
            raise ApiError(404, "QUEUE_EMPTY", f"No waiting tokens for service '{service}'.")

        claimed, updated_token = repo.call_token_atomic(counter_id, doc_id, current_time)
        if claimed and updated_token is not None:
            notify(
                {
                    "event": "called",
                    "token_id": updated_token["id"],
                    "counter": counter_id,
                    "org_id": org_id,
                    "service": service,
                    "user_email": updated_token["user_email"],
                }
            )
            _broadcast_service_state(repo, org_id, service, current_time)
            return build_staff_token_response(updated_token, active_tokens, [counter], None)

    raise ApiError(
        409,
        "CONFLICT",
        "Unable to claim next waiting token due to concurrent updates.",
    )


def recall_counter(
    repo: QueueRepository,
    counter_id: str,
    caller_org_id: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Re-emit the called notification without resetting the 120s grace timer."""
    counter = _get_counter_in_org(repo, counter_id, caller_org_id)
    token_doc_id = counter.get("current_token_id")
    if not token_doc_id:
        raise ApiError(409, "NO_TOKEN_AT_COUNTER", f"No token at counter '{counter_id}'.")

    today_tokens = repo.list_today_tokens_for_org(caller_org_id, now())
    active = next(
        (t for t in today_tokens if t.get("id") == token_doc_id or t.get("_doc_id") == token_doc_id),
        None,
    )
    if active is None or active.get("status") not in ("called", "serving"):
        raise ApiError(409, "NO_TOKEN_AT_COUNTER", f"No called token at counter '{counter_id}'.")

    notify(
        {
            "event": "called",
            "token_id": active["id"],
            "counter": counter_id,
            "org_id": caller_org_id,
            "service": active["service"],
            "user_email": active["user_email"],
        }
    )
    return {"ok": True}


def skip_counter(
    repo: QueueRepository,
    counter_id: str,
    caller_org_id: str | None = None,
    now: Callable[[], datetime] = utc_now,
) -> None:
    if caller_org_id is not None:
        _get_counter_in_org(repo, counter_id, caller_org_id)
    current_time = now()
    updated_token = repo.skip_token_atomic(counter_id, current_time)
    notify(
        {
            "event": "skipped",
            "token_id": updated_token["id"],
            "org_id": updated_token["org_id"],
            "service": updated_token["service"],
            "user_email": updated_token["user_email"],
        }
    )
    _broadcast_service_state(
        repo, updated_token["org_id"], updated_token["service"], current_time
    )


def complete_counter(
    repo: QueueRepository,
    counter_id: str,
    caller_org_id: str | None = None,
    now: Callable[[], datetime] = utc_now,
) -> None:
    if caller_org_id is not None:
        _get_counter_in_org(repo, counter_id, caller_org_id)
    current_time = now()
    updated_token = repo.complete_token_atomic(counter_id, current_time, ETA_WINDOW)
    _broadcast_service_state(
        repo, updated_token["org_id"], updated_token["service"], current_time
    )


def update_customer_profile(
    repo: QueueRepository,
    user_email: str,
    display_name: str,
    consent: bool = True,
    consent_version: str | None = None,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    if not consent:
        raise ApiError(400, "CONSENT_REQUIRED", "Consent is required to save profile.")
    stripped = re.sub(r"[\x00-\x1f\x7f]+", " ", display_name).strip()
    cleaned = re.sub(r"\s+", " ", stripped)
    if len(cleaned) < 2 or len(cleaned) > 60:
        raise ApiError(
            400,
            "INVALID_DISPLAY_NAME",
            "Display name must be between 2 and 60 characters.",
        )
    current_time = now()
    consent_at = to_iso_utc(current_time) or ""
    version = (consent_version or CONSENT_VERSION).strip() or CONSENT_VERSION
    updated = repo.update_user_profile(user_email, cleaned, consent_at, version)
    invalidate_principal_cache(email=user_email)
    return {
        "email": updated["email"],
        "display_name": updated.get("display_name"),
        "consent_at": updated.get("consent_at"),
        "consent_version": updated.get("consent_version"),
    }


def ensure_demo_sandbox(
    repo: QueueRepository,
    org_id: str | None = None,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Idempotently ensure the isolated evaluator demo branch exists."""
    target_org_id = (
        org_id or get_settings().demo_staff_org_id or "demo-branch"
    ).strip() or "demo-branch"
    current_time = now()
    now_iso = to_iso_utc(current_time)

    org = repo.get_org(target_org_id)
    if org is None:
        org = repo.upsert_org(
            {
                "id": target_org_id,
                "name": "Demo Sandbox Branch",
                "type": "demo",
                "city": "Mumbai",
                "lat": 19.0760,
                "lng": 72.8777,
                "radius_m": int(VERIFIED_RADIUS_METERS),
                "status": "active",
                "qr_enabled": True,
                "qr_version": 1,
            }
        )

    existing_counters = repo.list_counters_for_org(target_org_id)
    if not existing_counters:
        demo_services = [
            {
                "id": "general-consultation",
                "org_id": target_org_id,
                "name": "General Consultation",
                "prefix": "GC",
                "avg_service_seconds": DEFAULT_SERVICE_SECONDS,
                "active": True,
                "created_at": now_iso,
            },
            {
                "id": "document-pickup",
                "org_id": target_org_id,
                "name": "Document Pickup",
                "prefix": "DOC",
                "avg_service_seconds": DEFAULT_SERVICE_SECONDS,
                "active": True,
                "created_at": now_iso,
            },
        ]
        for svc in demo_services:
            repo.upsert_org_service(target_org_id, svc)

        demo_slug = _slugify(target_org_id)
        for counter in (
            {
                "id": f"counter-{demo_slug}-consult-1",
                "org_id": target_org_id,
                "service": "general-consultation",
                "name": "Desk 1",
                "label": "Desk 1",
                "status": "active",
                "active": True,
                "busy": False,
                "current_token_id": None,
            },
            {
                "id": f"counter-{demo_slug}-pickup-1",
                "org_id": target_org_id,
                "service": "document-pickup",
                "name": "Desk 2",
                "label": "Desk 2",
                "status": "active",
                "active": True,
                "busy": False,
                "current_token_id": None,
            },
        ):
            repo.upsert_counter(counter)

    existing_tokens = repo.list_today_tokens_for_org(target_org_id, current_time)
    if not existing_tokens:
        repo.create_token_atomic(
            user_email="evaluator-visitor@demo.queuesmart",
            org_id=target_org_id,
            service="general-consultation",
            now=current_time,
            presence="verified",
            qr_src="manager",
            customer_label="Demo Visitor",
        )

    return org
