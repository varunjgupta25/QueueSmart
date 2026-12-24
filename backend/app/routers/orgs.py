from typing import Any

from fastapi import APIRouter, Depends

from app.deps import get_current_user, get_repo, require_staff
from app.engine import queue_engine
from app.repo import QueueRepository
from app.schemas import (
    CounterResponse,
    OrgQrResponse,
    OrgResponse,
    OrgStatsResponse,
    ServiceSummaryResponse,
    TokenWaitResponse,
)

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
    summaries = queue_engine.get_org_services(repo, org_id)
    return [ServiceSummaryResponse(**item) for item in summaries]


@router.get("/{org_id}/counters", response_model=list[CounterResponse])
def list_org_counters(
    org_id: str,
    _staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> list[CounterResponse]:
    counters = queue_engine.get_org_counters(repo, org_id)
    return [CounterResponse(**item) for item in counters]


@router.get("/{org_id}/queue", response_model=list[TokenWaitResponse])
def list_org_queue(
    org_id: str,
    service: str | None = None,
    _staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> list[TokenWaitResponse]:
    tokens = queue_engine.get_org_queue(repo, org_id, service=service)
    return [TokenWaitResponse(**item) for item in tokens]


@router.get("/{org_id}/qr", response_model=OrgQrResponse)
def get_org_qr(
    org_id: str,
    _staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> OrgQrResponse:
    qr_payload = queue_engine.get_org_qr(repo, org_id)
    return OrgQrResponse(**qr_payload)


@router.get("/{org_id}/stats", response_model=OrgStatsResponse)
def get_org_stats(
    org_id: str,
    _staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> OrgStatsResponse:
    stats = queue_engine.get_org_stats(repo, org_id)
    return OrgStatsResponse(**stats)
