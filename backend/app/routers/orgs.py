from typing import Any

from fastapi import APIRouter, Depends

from app.deps import get_current_user, get_repo
from app.errors import ApiError
from app.repo import QueueRepository
from app.schemas import OrgResponse, ServiceSummaryResponse

router = APIRouter(prefix="/api/orgs", tags=["orgs"])


@router.get("", response_model=list[OrgResponse])
def list_orgs(
    _current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> list[OrgResponse]:
    orgs = repo.list_orgs()
    return [
        OrgResponse(
            id=org["id"],
            name=org["name"],
            type=org["type"],
            lat=float(org["lat"]),
            lng=float(org["lng"]),
            radius_m=org["radius_m"],
        )
        for org in sorted(orgs, key=lambda item: str(item.get("id", "")))
    ]


@router.get("/{org_id}/services", response_model=list[ServiceSummaryResponse])
def list_org_services(
    org_id: str,
    _current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> list[ServiceSummaryResponse]:
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

    counters = repo.list_counters_for_org(org_id)
    services: list[str] = []
    for counter in counters:
        service_name = counter.get("service")
        if service_name and service_name not in services:
            services.append(service_name)

    tokens = repo.list_tokens_for_org(org_id)
    summaries: list[ServiceSummaryResponse] = []
    for service_name in services:
        waiting = sum(
            1
            for token in tokens
            if token.get("service") == service_name and token.get("status") == "waiting"
        )
        # Placeholder: replaced by the rolling-average ETA in Phase 2
        eta_minutes = waiting * 3
        summaries.append(
            ServiceSummaryResponse(
                service=service_name,
                waiting=waiting,
                eta_minutes=eta_minutes,
            )
        )
    return summaries
