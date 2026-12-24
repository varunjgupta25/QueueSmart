from collections.abc import Callable
from datetime import datetime, timezone
import math
from typing import Any

from app.config import (
    DEFAULT_SERVICE_SECONDS,
    ETA_WINDOW,
    GRACE_SECONDS,
    QR_ROTATION_SECONDS,
)
from app.errors import ApiError
from app.events import notify
from app.repo import ACTIVE_TOKEN_STATUSES, QueueRepository, parse_iso_utc, to_iso_utc, utc_now
from app.security import create_qr_token, verify_qr_token
from app.services.wait_time import compute_avg_service_seconds, estimate_wait

_MAX_CALL_NEXT_RETRIES = 10
_EARTH_RADIUS_METERS = 6_371_000.0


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
) -> int:
    """Compute ceiling ETA in minutes using rolling-average service duration and active counters."""
    return estimate_wait(
        ahead_count=people_ahead,
        durations=recent_durations,
        active_counters=active_counters,
    )["estimated_wait_minutes"]


def _normalize_counter_status(counter: dict[str, Any]) -> str:
    """Normalize counter status to contract values (handles legacy Phase 1 'open' docs)."""
    raw_status = str(counter.get("status") or "").strip().lower()
    if raw_status in ("idle", "busy", "closed"):
        return raw_status
    if counter.get("current_token_id"):
        return "busy"
    return "idle"


def _active_counter_count(counters: list[dict[str, Any]], service: str) -> int:
    count = sum(
        1
        for c in counters
        if c.get("service") == service and _normalize_counter_status(c) != "closed"
    )
    return max(1, count)


def build_token_response(
    token: dict[str, Any],
    org_tokens: list[dict[str, Any]],
    counters: list[dict[str, Any]],
    service_stats: dict[str, Any] | None,
    include_wait_metrics: bool = False,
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
            "avg_service_seconds": compute_avg_service_seconds(recent),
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
    stats = repo.get_service_stats(org_id, service)

    token_responses: list[dict[str, Any]] = []
    for tok in active_tokens:
        resp = build_token_response(tok, active_tokens, counters, stats)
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
    services: list[str] = []
    for counter in counters:
        service_name = counter.get("service")
        if service_name and service_name not in services:
            services.append(service_name)

    summaries: list[dict[str, Any]] = []
    for service_name in services:
        active_tokens = repo.list_today_active_tokens(org_id, service_name, current_time)
        waiting = sum(1 for token in active_tokens if token.get("status") == "waiting")
        # A new joiner sits behind all currently active tokens (waiting | called | serving).
        people_ahead = len(active_tokens)
        stats = repo.get_service_stats(org_id, service_name)
        recent = list((stats or {}).get("recent_durations") or [])
        active_counters = _active_counter_count(counters, service_name)
        eta_minutes = compute_eta_minutes(people_ahead, recent, active_counters)
        summaries.append(
            {
                "service": service_name,
                "waiting": waiting,
                "eta_minutes": eta_minutes,
            }
        )
    return summaries


def get_org_counters(
    repo: QueueRepository,
    org_id: str,
) -> list[dict[str, Any]]:
    """Return counters for an org in contract shape: [{id, service, status}]."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

    counters = repo.list_counters_for_org(org_id)
    return [
        {
            "id": str(counter.get("id") or ""),
            "service": str(counter.get("service") or ""),
            "status": _normalize_counter_status(counter),
        }
        for counter in sorted(counters, key=lambda item: str(item.get("id", "")))
    ]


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
        for tok in active_tokens:
            result.append(
                build_token_response(
                    tok,
                    active_tokens,
                    counters,
                    stats,
                    include_wait_metrics=True,
                )
            )
    return result


def get_org_qr(
    repo: QueueRepository,
    org_id: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Generate a rotating 60-second signed QR check-in payload for the org."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

    current_time = now()
    expires_at_ts = int(current_time.timestamp()) + QR_ROTATION_SECONDS
    qr_token = create_qr_token(org_id=org_id, expires_at_ts=expires_at_ts)
    return {
        "qr_token": qr_token,
        "expires_in": QR_ROTATION_SECONDS,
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

    service_names: list[str] = []
    for counter in sorted(counters, key=lambda item: str(item.get("id", ""))):
        svc = str(counter.get("service") or "")
        if svc and svc not in service_names:
            service_names.append(svc)

    service_metrics: dict[str, dict[str, int]] = {}
    per_service: list[dict[str, Any]] = []
    for svc in service_names:
        svc_stats = repo.get_service_stats(org_id, svc)
        recent = list((svc_stats or {}).get("recent_durations") or [])
        active_cnt = sum(
            1
            for c in counters
            if c.get("service") == svc and _normalize_counter_status(c) != "closed"
        )
        waiting_cnt = waiting_by_service.get(svc, 0)
        wait_info = estimate_wait(
            ahead_count=waiting_cnt,
            durations=recent,
            active_counters=max(1, active_cnt),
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
        if durations:
            avg_service_seconds = int(round(sum(durations) / len(durations)))
        else:
            avg_service_seconds = svc_wait["avg_service_seconds"]

        per_counter.append(
            {
                "counter_id": counter_id,
                "service": service,
                "status": _normalize_counter_status(counter),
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
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Validate QR token & geofence, join a service queue, and return the contract Token."""
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

    counters = repo.list_counters_for_org(org_id)
    offered_services = {c.get("service") for c in counters if c.get("service")}
    if service not in offered_services:
        raise ApiError(
            404,
            "SERVICE_NOT_FOUND",
            f"Service '{service}' is not offered by '{org_id}'.",
        )

    _validate_coordinates(lat, lng)
    current_time = now()
    verify_qr_token(org_id=org_id, qr_token=qr_token, now_ts=int(current_time.timestamp()))

    distance_m = _haversine_meters(lat, lng, float(org["lat"]), float(org["lng"]))
    if distance_m > float(org["radius_m"]):
        raise ApiError(
            403,
            "OUT_OF_RANGE",
            f"You must be within {org['radius_m']}m of the branch (currently {distance_m:.0f}m away).",
        )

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
    return build_token_response(token_doc, [token_doc], counters, stats)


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
    return build_token_response(
        token_doc,
        active_tokens,
        counters,
        stats,
        include_wait_metrics=True,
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
