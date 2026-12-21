from collections.abc import Callable
from datetime import datetime
import math
from typing import Any

from app.config import DEFAULT_SERVICE_SECONDS, ETA_WINDOW, GRACE_SECONDS
from app.errors import ApiError
from app.events import notify
from app.repo import ACTIVE_TOKEN_STATUSES, QueueRepository, parse_iso_utc, to_iso_utc, utc_now

_MAX_CALL_NEXT_RETRIES = 10


def should_alert(position: int, eta_minutes: int) -> bool:
    """Return True when the user's turn is soon (eta <= 10 min or position <= 3)."""
    return eta_minutes <= 10 or position <= 3


def compute_eta_minutes(
    people_ahead: int,
    recent_durations: list[float],
    active_counters: int,
) -> int:
    """Compute ceiling ETA in minutes using rolling-average service duration and active counters."""
    if people_ahead <= 0:
        return 0
    avg_service_seconds = (
        sum(recent_durations) / len(recent_durations)
        if recent_durations
        else float(DEFAULT_SERVICE_SECONDS)
    )
    counters = max(1, active_counters)
    return int(math.ceil(people_ahead * avg_service_seconds / 60.0 / counters))


def _active_counter_count(counters: list[dict[str, Any]], service: str) -> int:
    count = sum(
        1
        for c in counters
        if c.get("service") == service and c.get("status") != "closed"
    )
    return max(1, count)


def build_token_response(
    token: dict[str, Any],
    org_tokens: list[dict[str, Any]],
    counters: list[dict[str, Any]],
    service_stats: dict[str, Any] | None,
) -> dict[str, Any]:
    """Build the exact 10-field API contract Token object with real position and ETA."""
    status = token["status"]
    service = token["service"]
    number = int(token["number"])

    if status in ("called", "serving"):
        position = 0
        eta_minutes = 0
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
        recent = list((service_stats or {}).get("recent_durations") or [])
        active_counters = _active_counter_count(counters, service)
        eta_minutes = compute_eta_minutes(people_ahead, recent, active_counters)

    return {
        "id": token["id"],
        "user_email": token["user_email"],
        "org_id": token["org_id"],
        "service": service,
        "number": number,
        "status": status,
        "position": position,
        "eta_minutes": eta_minutes,
        "counter": token.get("counter"),
        "joined_at": to_iso_utc(token["joined_at"]),
    }


def expire_overdue_calls(
    repo: QueueRepository,
    now: Callable[[], datetime] = utc_now,
) -> list[dict[str, Any]]:
    """Auto-skip every 'called' token older than GRACE_SECONDS. Idempotent and transaction-safe."""
    current_time = now()
    expired_tokens: list[dict[str, Any]] = []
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
            notify({"event": "skipped", "token_id": updated["id"]})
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

    expire_overdue_calls(repo, now)

    counters = repo.list_counters_for_org(org_id)
    services: list[str] = []
    for counter in counters:
        service_name = counter.get("service")
        if service_name and service_name not in services:
            services.append(service_name)

    tokens = repo.list_tokens_for_org(org_id)
    summaries: list[dict[str, Any]] = []
    for service_name in services:
        waiting = sum(
            1
            for token in tokens
            if token.get("service") == service_name and token.get("status") == "waiting"
        )
        # A new joiner sits behind all currently active tokens (waiting | called | serving).
        people_ahead = sum(
            1
            for token in tokens
            if token.get("service") == service_name
            and token.get("status") in ACTIVE_TOKEN_STATUSES
        )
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
            "id": counter["id"],
            "service": counter["service"],
            "status": counter["status"],
        }
        for counter in sorted(counters, key=lambda item: str(item.get("id", "")))
    ]


def join_queue(
    repo: QueueRepository,
    user_email: str,
    org_id: str,
    service: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Join a service queue and return the contract Token with real ETA."""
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

    token_doc = repo.create_token_atomic(
        user_email=user_email,
        org_id=org_id,
        service=service,
        now=now(),
    )
    org_tokens = repo.list_tokens_for_org(org_id)
    stats = repo.get_service_stats(org_id, service)
    return build_token_response(token_doc, org_tokens, counters, stats)


def get_user_token(
    repo: QueueRepository,
    user_email: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any] | None:
    """Return the user's active Token with live position and real ETA, or None."""
    expire_overdue_calls(repo, now)
    token_doc = repo.get_active_token_doc_for_user(user_email)
    if token_doc is None:
        return None
    org_id = token_doc["org_id"]
    org_tokens = repo.list_tokens_for_org(org_id)
    counters = repo.list_counters_for_org(org_id)
    stats = repo.get_service_stats(org_id, token_doc["service"])
    return build_token_response(token_doc, org_tokens, counters, stats)


def leave_queue(
    repo: QueueRepository,
    user_email: str,
) -> None:
    """Remove the user's active token from the queue."""
    removed = repo.delete_active_token_for_user(user_email)
    if not removed:
        raise ApiError(404, "NO_ACTIVE_TOKEN", "No active queue token found.")


def call_next(
    repo: QueueRepository,
    counter_id: str,
    now: Callable[[], datetime] = utc_now,
) -> dict[str, Any]:
    """Call the lowest-number waiting token for the counter's org + service."""
    expire_overdue_calls(repo, now)

    counter = repo.get_counter(counter_id)
    if counter is None:
        raise ApiError(404, "COUNTER_NOT_FOUND", f"Counter '{counter_id}' not found.")
    if counter.get("status") == "closed":
        raise ApiError(409, "COUNTER_CLOSED", f"Counter '{counter_id}' is closed.")
    if counter.get("status") == "busy" or counter.get("current_token_id") is not None:
        raise ApiError(409, "COUNTER_BUSY", f"Counter '{counter_id}' is busy.")

    org_id = counter["org_id"]
    service = counter["service"]
    current_time = now()

    for _ in range(_MAX_CALL_NEXT_RETRIES):
        org_tokens = repo.list_tokens_for_org(org_id)
        waiting = [
            t
            for t in org_tokens
            if t.get("service") == service and t.get("status") == "waiting"
        ]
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
                }
            )
            return build_token_response(updated_token, org_tokens, [counter], None)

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
    updated_token = repo.skip_token_atomic(counter_id, now())
    notify({"event": "skipped", "token_id": updated_token["id"]})


def complete_counter(
    repo: QueueRepository,
    counter_id: str,
    now: Callable[[], datetime] = utc_now,
) -> None:
    """Complete the active token at a counter, record service duration, and return counter to idle."""
    updated_token = repo.complete_token_atomic(counter_id, now(), ETA_WINDOW)
    notify({"event": "completed", "token_id": updated_token["id"]})
