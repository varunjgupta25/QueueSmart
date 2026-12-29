from collections.abc import Callable
from datetime import datetime, timezone
import math
import re
from typing import Any

from app.config import (
    DEFAULT_SERVICE_SECONDS,
    ETA_WINDOW,
    GRACE_SECONDS,
    QR_ROTATION_SECONDS,
    get_settings,
)
from app.errors import ApiError
from app.events import notify
from app.repo import ACTIVE_TOKEN_STATUSES, QueueRepository, parse_iso_utc, to_iso_utc, utc_now
from app.security import create_qr_token, verify_qr_token
from app.services.staff_auth import get_env_staff_emails
from app.services.wait_time import compute_avg_service_seconds, estimate_wait

_MAX_CALL_NEXT_RETRIES = 10
_EARTH_RADIUS_METERS = 6_371_000.0
_SERVICE_LABELS = {
    "cash": "Cash Deposit & Withdrawal",
    "loan": "Loan Enquiry",
    "kyc": "KYC Verification",
    "account": "Account Opening",
}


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


def _validate_accuracy(accuracy: float | None) -> None:
    if accuracy is None:
        return
    if not math.isfinite(accuracy) or accuracy < 0:
        raise ApiError(400, "INVALID_COORDINATES", "Invalid GPS accuracy.")
    max_accuracy = float(get_settings().qr_max_accuracy_meters)
    if accuracy > max_accuracy:
        raise ApiError(
            403,
            "LOW_GPS_ACCURACY",
            (
                f"GPS accuracy (±{accuracy:.0f}m) is too low for branch check-in "
                f"(max ±{max_accuracy:.0f}m). Move to an open area or enable precise location."
            ),
        )


def _format_radius_m(radius_m: float) -> int | float:
    return int(radius_m) if float(radius_m).is_integer() else radius_m


def _resolve_qr_geofence(
    org: dict[str, Any], qr_payload: dict[str, Any]
) -> tuple[float, float, float]:
    configured_radius = float(get_settings().qr_geofence_radius_meters)
    branch_lat = float(qr_payload["lat"]) if "lat" in qr_payload else float(org["lat"])
    branch_lng = float(qr_payload["lng"]) if "lng" in qr_payload else float(org["lng"])
    branch_radius = (
        float(qr_payload["radius_m"])
        if "radius_m" in qr_payload
        else configured_radius
    )
    return branch_lat, branch_lng, branch_radius


def _safe_nonce_doc_id(raw_key: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_.:-]", "_", raw_key)


def _consume_qr_nonces(
    repo: QueueRepository,
    qr_payload: dict[str, Any],
    user_email: str,
    current_time: datetime,
) -> None:
    nonce = str(qr_payload.get("nonce") or "").strip()
    if not nonce:
        return
    clean_email = user_email.strip().lower()
    exp_ts = int(qr_payload.get("exp") or int(current_time.timestamp()) + 60)
    grace = int(get_settings().qr_grace_seconds)
    ttl_end = exp_ts + max(0, grace)
    kind = str(qr_payload.get("kind") or "entrance")

    if kind == "checkin":
        if not repo.consume_qr_nonce_atomic(
            _safe_nonce_doc_id(f"checkin:{nonce}"), ttl_end, current_time
        ):
            raise ApiError(
                403,
                "INVALID_QR",
                "This check-in QR session has already been used. Please scan the live entrance display.",
            )
        parent_nonce = str(qr_payload.get("parent_nonce") or "").strip()
        if parent_nonce:
            if not repo.consume_qr_nonce_atomic(
                _safe_nonce_doc_id(f"entrance:{parent_nonce}:{clean_email}"),
                ttl_end,
                current_time,
            ):
                raise ApiError(
                    403,
                    "INVALID_QR",
                    "This entrance QR code was already used. Please scan the live entrance display.",
                )
    else:
        if not repo.consume_qr_nonce_atomic(
            _safe_nonce_doc_id(f"entrance:{nonce}:{clean_email}"),
            ttl_end,
            current_time,
        ):
            raise ApiError(
                403,
                "INVALID_QR",
                "This entrance QR code was already used. Please scan the live entrance display.",
            )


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


def _normalize_counter_status(counter: dict[str, Any]) -> str:
    """Normalize counter status to contract values (handles legacy Phase 1 'open' docs)."""
    raw_status = str(counter.get("status") or "").strip().lower()
    if raw_status in ("idle", "busy", "closed"):
        return raw_status
    if counter.get("current_token_id"):
        return "busy"
    return "idle"


def _is_counter_active(counter: dict[str, Any]) -> bool:
    return counter.get("active", True) is not False and _normalize_counter_status(counter) != "closed"


def _active_counter_count(counters: list[dict[str, Any]], service: str) -> int:
    count = sum(
        1
        for c in counters
        if c.get("service") == service and _is_counter_active(c)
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
    """Build the API contract Token object with live position and rolling-average wait."""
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

    payload = {
        "id": token["id"],
        "user_email": token["user_email"],
        "org_id": token["org_id"],
        "service": service,
        "number": number,
        "status": status,
        "position": position,
        "eta_minutes": wait["estimated_wait_minutes"],
        "counter": token.get("counter"),
        "joined_at": to_iso_utc(token["joined_at"]),
    }
    if include_wait_metrics:
        payload["estimated_wait_seconds"] = wait["estimated_wait_seconds"]
        payload["estimated_wait_minutes"] = wait["estimated_wait_minutes"]
        payload["avg_service_seconds"] = wait["avg_service_seconds"]
    return payload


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
    for tok in active_tokens:
        resp = build_token_response(
            tok,
            active_tokens,
            counters,
            stats,
            fallback_seconds=fallback_sec,
        )
        token_responses.append(resp)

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
            "tokens": token_responses,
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

    # Self-heal any busy counter whose current_token_id is missing or no longer active.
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
    """Combine persisted org services and active counter services without duplicates."""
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

    # Preserve active counter discovery order first (e.g., seeded cash/loan/kyc).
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

    # Append any persisted active custom services that do not yet have counters.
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


def get_org_services(
    repo: QueueRepository,
    org_id: str,
    now: Callable[[], datetime] = utc_now,
) -> list[dict[str, Any]]:
    """Return service summaries with waiting counts and new-joiner rolling-average ETA."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

    current_time = now()
    expire_overdue_calls(repo, lambda: current_time)

    counters = repo.list_counters_for_org(org_id)
    ordered_services, service_map = _resolve_active_services(repo, org_id, counters)

    summaries: list[dict[str, Any]] = []
    for svc_cfg in ordered_services:
        service_name = svc_cfg["id"]
        active_tokens = repo.list_today_active_tokens(org_id, service_name, current_time)
        waiting = sum(1 for token in active_tokens if token.get("status") == "waiting")
        # A new joiner sits behind all currently active tokens (waiting | called | serving).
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
    """Return full service metadata for all active services in `org_id`."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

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
    """Create a custom queue service for `org_id` and prevent duplicate names/codes."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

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
    notify(
        {
            "event": "queue_update",
            "org_id": org_id,
            "service": service_id,
            "tokens": [],
        }
    )
    return {
        **saved,
        "active_counters": active_cnt,
        "waiting": waiting,
    }


def delete_org_service(
    repo: QueueRepository,
    org_id: str,
    service_id: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Soft-disable an active service unless active counters or active tokens still reference it."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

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
            f"Drop active counters for '{service_map[target_id]['name']}' before removing the service.",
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
    notify(
        {
            "event": "queue_update",
            "org_id": org_id,
            "service": target_id,
            "tokens": [],
        }
    )
    return {"ok": True}


def get_org_counters(
    repo: QueueRepository,
    org_id: str,
    include_closed: bool = False,
) -> list[dict[str, Any]]:
    """Return active counters for an org in contract shape: [{id, service, status, label?}]."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

    counters = repo.list_counters_for_org(org_id)
    filtered = counters if include_closed else [c for c in counters if _is_counter_active(c)]
    result: list[dict[str, Any]] = []
    for counter in sorted(filtered, key=lambda item: str(item.get("id", ""))):
        item: dict[str, Any] = {
            "id": str(counter.get("id") or ""),
            "service": str(counter.get("service") or ""),
            "status": _normalize_counter_status(counter),
        }
        if counter.get("label"):
            item["label"] = str(counter["label"])
        result.append(item)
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
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Create a new active counter for `org_id` + `service` and broadcast queue state."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

    cleaned_service = _slugify(service) if service else ""
    if not cleaned_service or not service.strip():
        raise ApiError(400, "INVALID_SERVICE", "Service must be non-empty.")

    cleaned_label = label.strip() if isinstance(label, str) and label.strip() else None
    existing = repo.list_counters_for_org(org_id)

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
    )
    _broadcast_service_state(repo, org_id, cleaned_service, current_time)
    result: dict[str, Any] = {
        "id": str(created["id"]),
        "service": str(created["service"]),
        "status": _normalize_counter_status(created),
    }
    if created.get("label"):
        result["label"] = str(created["label"])
    return result


def drop_counter(
    repo: QueueRepository,
    org_id: str,
    counter_id: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Soft-drop (close/deactivate) an idle counter and recalculate live ETAs."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

    current_time = now()
    dropped = repo.deactivate_counter_atomic(org_id, counter_id, current_time)
    _broadcast_service_state(repo, org_id, str(dropped["service"]), current_time)
    return {"ok": True}


def _bootstrap_org_staff(
    repo: QueueRepository,
    org_id: str,
    caller_email: str | None,
    current_time: datetime,
) -> list[dict[str, Any]]:
    """Seed org staff once from env allowlist, caller, and staff users without reviving removed rows."""
    existing = repo.list_org_staff(org_id, include_inactive=True)
    recorded_emails = {
        str(item.get("email") or "").strip().lower() for item in existing if item.get("email")
    }
    has_active_manager = any(
        item.get("active", True) is not False and item.get("role") == "manager"
        for item in existing
    )

    candidates: list[tuple[str, str]] = []
    for env_email in sorted(get_env_staff_emails()):
        candidates.append((env_email, "manager"))

    if caller_email:
        clean_caller = caller_email.strip().lower()
        if clean_caller and clean_caller not in {c[0] for c in candidates}:
            candidates.append((clean_caller, "manager" if not has_active_manager else "staff"))

    for staff_user in repo.list_staff_users():
        u_email = str(staff_user.get("email") or "").strip().lower()
        if u_email and u_email not in {c[0] for c in candidates}:
            candidates.append((u_email, "manager" if not has_active_manager else "staff"))

    added_any = False
    for email, role in candidates:
        if email in recorded_emails:
            continue
        assigned_role = role if role == "manager" or not has_active_manager else "staff"
        if assigned_role == "manager":
            has_active_manager = True
        repo.upsert_org_staff_member(
            org_id,
            {
                "id": email,
                "email": email,
                "org_id": org_id,
                "role": assigned_role,
                "active": True,
                "added_at": to_iso_utc(current_time),
            },
        )
        recorded_emails.add(email)
        added_any = True

    if added_any:
        existing = repo.list_org_staff(org_id, include_inactive=True)
    return existing


def _format_staff_member(doc: dict[str, Any], org_id: str) -> dict[str, Any]:
    email = str(doc.get("email") or doc.get("id") or "").strip().lower()
    role = "manager" if doc.get("role") == "manager" else "staff"
    return {
        "id": str(doc.get("id") or email).strip().lower(),
        "email": email,
        "org_id": str(doc.get("org_id") or org_id),
        "role": role,
        "active": doc.get("active", True) is not False,
        "added_at": to_iso_utc(doc.get("added_at") or utc_now()) or "",
    }


def list_org_staff(
    repo: QueueRepository,
    org_id: str,
    caller_email: str | None = None,
    now: Callable[[], datetime] = utc_now,
) -> list[dict[str, Any]]:
    """List active staff and manager emails for `org_id`."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

    current_time = now()
    all_rows = _bootstrap_org_staff(repo, org_id, caller_email, current_time)
    active_rows = [row for row in all_rows if row.get("active", True) is not False]
    formatted = [_format_staff_member(row, org_id) for row in active_rows]
    formatted.sort(key=lambda item: (0 if item["role"] == "manager" else 1, item["email"]))
    return formatted


def add_org_staff(
    repo: QueueRepository,
    org_id: str,
    email: str,
    role: str = "staff",
    caller_email: str | None = None,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Add or reactivate a staff/manager email for `org_id`."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

    cleaned_email = email.strip().lower()
    if not cleaned_email or any(ch in cleaned_email for ch in ("\r", "\n", "\x00")):
        raise ApiError(400, "INVALID_EMAIL", "Please provide a valid email address.")

    clean_role = "manager" if role == "manager" else "staff"
    current_time = now()
    _bootstrap_org_staff(repo, org_id, caller_email, current_time)
    created = repo.add_org_staff_atomic(org_id, cleaned_email, clean_role, current_time)
    return _format_staff_member(created, org_id)


def remove_org_staff(
    repo: QueueRepository,
    org_id: str,
    email_or_id: str,
    caller_email: str | None = None,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Deactivate a staff member unless they are the last remaining manager."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

    current_time = now()
    _bootstrap_org_staff(repo, org_id, caller_email, current_time)
    repo.deactivate_org_staff_atomic(org_id, email_or_id, current_time)
    return {"ok": True}


def get_org_check_in_info(
    repo: QueueRepository,
    org_id: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Return branch metadata + active services with counter list, waiting count, and ETA."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

    current_time = now()
    expire_overdue_calls(repo, lambda: current_time)

    counters = [c for c in repo.list_counters_for_org(org_id) if _is_counter_active(c)]
    _, service_map = _resolve_active_services(repo, org_id, counters)
    counters_by_service: dict[str, list[dict[str, Any]]] = {}
    for counter in sorted(counters, key=lambda item: str(item.get("id", ""))):
        svc = str(counter.get("service") or "")
        if not svc:
            continue
        c_item: dict[str, Any] = {
            "id": str(counter.get("id") or ""),
            "status": _normalize_counter_status(counter),
        }
        if counter.get("label"):
            c_item["label"] = str(counter["label"])
        counters_by_service.setdefault(svc, []).append(c_item)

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

    configured_radius = float(get_settings().qr_geofence_radius_meters)
    return {
        "org_id": str(org["id"]),
        "name": str(org["name"]),
        "type": str(org["type"]),
        "lat": float(org["lat"]),
        "lng": float(org["lng"]),
        "radius_m": _format_radius_m(configured_radius),
        "services": services,
    }


def lookup_branch_by_qr(
    repo: QueueRepository,
    qr_token: str,
    lat: float | None = None,
    lng: float | None = None,
    accuracy: float | None = None,
    user_email: str | None = None,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Verify a signed `QS1:` QR payload, branch-pinned geofence, and replay state."""
    current_time = now()
    now_ts = int(current_time.timestamp())
    qr_payload = verify_qr_token(org_id=None, qr_token=qr_token, now_ts=now_ts)

    org_id = str(qr_payload["org_id"])
    matched_org = repo.get_org(org_id)
    if matched_org is None:
        raise ApiError(403, "INVALID_QR", "Invalid entrance QR code.")

    nonce = str(qr_payload.get("nonce") or "").strip()
    if nonce and user_email:
        clean_email = user_email.strip().lower()
        kind = str(qr_payload.get("kind") or "entrance")
        key = (
            _safe_nonce_doc_id(f"checkin:{nonce}")
            if kind == "checkin"
            else _safe_nonce_doc_id(f"entrance:{nonce}:{clean_email}")
        )
        if repo.is_qr_nonce_consumed(key, current_time):
            raise ApiError(
                403,
                "INVALID_QR",
                "This entrance QR code was already used. Please scan the live entrance display.",
            )

    branch_lat, branch_lng, branch_radius = _resolve_qr_geofence(matched_org, qr_payload)

    _validate_accuracy(accuracy)
    if lat is not None and lng is not None:
        _validate_coordinates(lat, lng)
        distance_m = _haversine_meters(lat, lng, branch_lat, branch_lng)
        if distance_m > branch_radius:
            display_radius = _format_radius_m(branch_radius)
            raise ApiError(
                403,
                "OUT_OF_RANGE",
                f"You must be within {display_radius}m of the branch (currently {distance_m:.0f}m away).",
            )

    info = get_org_check_in_info(repo, org_id, now=lambda: current_time)
    info["lat"] = branch_lat
    info["lng"] = branch_lng
    info["radius_m"] = _format_radius_m(branch_radius)
    info["verified_qr_token"] = create_qr_token(
        org_id=org_id,
        expires_at_ts=now_ts + 300,
        issued_at_ts=now_ts,
        lat=branch_lat,
        lng=branch_lng,
        radius_m=branch_radius,
        parent_nonce=nonce or None,
        kind="checkin",
    )
    return info


def get_org_queue(
    repo: QueueRepository,
    org_id: str,
    service: str | None = None,
    now: Callable[[], datetime] = utc_now,
) -> list[dict[str, Any]]:
    """Return today's active queue tokens for an org (optionally filtered by service)."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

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
                build_token_response(
                    tok,
                    active_tokens,
                    counters,
                    stats,
                    include_wait_metrics=True,
                    fallback_seconds=fallback_sec,
                )
            )
    return result


def get_org_qr(
    repo: QueueRepository,
    org_id: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Generate a rotating signed `QS1:` QR check-in payload pinned to the branch coordinates."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

    settings = get_settings()
    ttl_seconds = int(settings.qr_ttl_seconds)
    branch_radius = float(settings.qr_geofence_radius_meters)

    current_time = now()
    now_ts = int(current_time.timestamp())
    expires_at_ts = now_ts + ttl_seconds
    qr_token = create_qr_token(
        org_id=org_id,
        expires_at_ts=expires_at_ts,
        issued_at_ts=now_ts,
        lat=float(org["lat"]),
        lng=float(org["lng"]),
        radius_m=branch_radius,
        kind="entrance",
    )
    return {
        "qr_token": qr_token,
        "expires_in": ttl_seconds,
    }


def _is_today_token(token: dict[str, Any], current_time: datetime) -> bool:
    today_str = current_time.astimezone(timezone.utc).strftime("%Y%m%d")
    iso_prefix = current_time.astimezone(timezone.utc).strftime("%Y-%m-%d")
    doc_date = token.get("date")
    if doc_date is not None:
        return doc_date == today_str
    return str(token.get("joined_at") or "").startswith(iso_prefix)


def get_org_stats(
    repo: QueueRepository,
    org_id: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Compute live org metrics and per-counter breakdown for the staff dashboard."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

    current_time = now()
    expire_overdue_calls(repo, lambda: current_time)

    counters = repo.list_counters_for_org(org_id)
    tokens = repo.list_tokens_for_org(org_id)
    today_tokens = [tok for tok in tokens if _is_today_token(tok, current_time)]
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
        active_cnt = sum(
            1 for c in active_counters_list if c.get("service") == svc
        )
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
    for counter in sorted(active_counters_list, key=lambda item: str(item.get("id", ""))):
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
        if durations:
            avg_service_seconds = int(round(sum(durations) / len(durations)))
        else:
            avg_service_seconds = svc_wait["avg_service_seconds"]

        row: dict[str, Any] = {
            "counter_id": counter_id,
            "service": service,
            "status": _normalize_counter_status(counter),
            "waiting": waiting_by_service.get(service, 0),
            "served_today": len(counter_done),
            "avg_service_seconds": avg_service_seconds,
            "estimated_wait_seconds": svc_wait["estimated_wait_seconds"],
            "estimated_wait_minutes": svc_wait["estimated_wait_minutes"],
        }
        if counter.get("label"):
            row["label"] = str(counter["label"])
        per_counter.append(row)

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
    lat: float,
    lng: float,
    qr_token: str,
    accuracy: float | None = None,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Validate `QS1:` QR, replay nonce, GPS accuracy, and branch-pinned geofence, then join."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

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

    _validate_coordinates(lat, lng)
    _validate_accuracy(accuracy)
    current_time = now()
    qr_payload = verify_qr_token(
        org_id=org_id,
        qr_token=qr_token,
        now_ts=int(current_time.timestamp()),
    )

    branch_lat, branch_lng, branch_radius = _resolve_qr_geofence(org, qr_payload)
    distance_m = _haversine_meters(lat, lng, branch_lat, branch_lng)
    if distance_m > branch_radius:
        display_radius = _format_radius_m(branch_radius)
        raise ApiError(
            403,
            "OUT_OF_RANGE",
            f"You must be within {display_radius}m of the branch (currently {distance_m:.0f}m away).",
        )

    if repo.get_active_token_doc_for_user(user_email) is not None:
        raise ApiError(
            409,
            "ALREADY_IN_QUEUE",
            "User already has an active queue token.",
        )

    _consume_qr_nonces(repo, qr_payload, user_email, current_time)

    token_doc = repo.create_token_atomic(
        user_email=user_email,
        org_id=org_id,
        service=service,
        now=current_time,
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
    """Return the user's active Token with live position and real ETA, or None."""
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
    """Remove the user's active token, free any counter it occupied, and broadcast."""
    removed = repo.delete_active_token_for_user(user_email)
    if removed is None:
        raise ApiError(404, "NO_ACTIVE_TOKEN", "No active queue token found.")
    _broadcast_service_state(repo, removed["org_id"], removed["service"], now())


def call_next(
    repo: QueueRepository,
    counter_id: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Call the lowest-number waiting token for the counter's org + service."""
    current_time = now()
    expire_overdue_calls(repo, lambda: current_time)

    counter = repo.get_counter(counter_id)
    if counter is None:
        raise ApiError(404, "COUNTER_NOT_FOUND", f"Counter '{counter_id}' not found.")
    if counter.get("status") == "closed":
        raise ApiError(409, "COUNTER_CLOSED", f"Counter '{counter_id}' is closed.")
    if counter.get("status") == "busy" or counter.get("current_token_id") is not None:
        raise ApiError(409, "COUNTER_BUSY", f"Counter '{counter_id}' is busy.")

    org_id = counter["org_id"]
    service = counter["service"]

    for _ in range(_MAX_CALL_NEXT_RETRIES):
        active_tokens = repo.list_today_active_tokens(org_id, service, current_time)
        waiting = [t for t in active_tokens if t.get("status") == "waiting"]
        if not waiting:
            raise ApiError(
                404,
                "QUEUE_EMPTY",
                f"No waiting tokens for service '{service}'.",
            )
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
            return build_token_response(updated_token, active_tokens, [counter], None)

    raise ApiError(
        409,
        "CONFLICT",
        "Unable to claim next waiting token due to concurrent updates.",
    )


def skip_counter(
    repo: QueueRepository,
    counter_id: str,
    now: Callable[[], datetime] = utc_now,
) -> None:
    """Skip the currently called token at a counter and return the counter to idle."""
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
    now: Callable[[], datetime] = utc_now,
) -> None:
    """Complete the active token at a counter, record service duration, and return counter to idle."""
    current_time = now()
    updated_token = repo.complete_token_atomic(counter_id, current_time, ETA_WINDOW)
    _broadcast_service_state(
        repo, updated_token["org_id"], updated_token["service"], current_time
    )


def ensure_demo_sandbox(
    repo: QueueRepository,
    org_id: str | None = None,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Idempotently ensure the isolated evaluator demo branch, services, counters, and sample token exist."""
    target_org_id = (org_id or get_settings().demo_staff_org_id or "demo-branch").strip() or "demo-branch"
    current_time = now()
    now_iso = to_iso_utc(current_time)

    org = repo.get_org(target_org_id)
    if org is None:
        org = repo.upsert_org(
            {
                "id": target_org_id,
                "name": "Demo Sandbox Branch",
                "type": "demo",
                "lat": 19.0760,
                "lng": 72.8777,
                "radius_m": int(get_settings().qr_geofence_radius_meters),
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
                "label": "Desk 1",
                "status": "idle",
                "active": True,
                "current_token_id": None,
            },
            {
                "id": f"counter-{demo_slug}-pickup-1",
                "org_id": target_org_id,
                "service": "document-pickup",
                "label": "Desk 2",
                "status": "idle",
                "active": True,
                "current_token_id": None,
            },
        ):
            repo.upsert_counter(counter)

    existing_tokens = repo.list_tokens_for_org(target_org_id)
    if not existing_tokens:
        repo.create_token_atomic(
            user_email="evaluator-visitor@demo.queuesmart",
            org_id=target_org_id,
            service="general-consultation",
            now=current_time,
        )

    return org
