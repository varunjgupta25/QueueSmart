from typing import Any

from fastapi import APIRouter, Depends

from app.config import VERIFIED_RADIUS_METERS
from app.deps import (
    get_principal,
    get_repo,
    require_manager,
    require_same_org_or_404,
    require_staff,
)
from app.engine import queue_engine
from app.repo import QueueRepository
from app.schemas import (
    CounterResponse,
    CreateServiceRequest,
    OkResponse,
    OrgResponse,
    OrgServiceResponse,
    OrgStatsResponse,
    QrLookupRequest,
    QrLookupResponse,
    ServiceSummaryResponse,
    StaffTokenResponse,
)

router = APIRouter(
    prefix="/api/orgs",
    tags=["orgs"],
    dependencies=[Depends(get_principal)],
)


@router.get("", response_model=list[OrgResponse])
def list_orgs(
    principal: dict[str, Any] = Depends(get_principal),
    repo: QueueRepository = Depends(get_repo),
) -> list[OrgResponse]:
    if principal.get("is_demo") and principal.get("org_id"):
        queue_engine.ensure_demo_sandbox(repo, org_id=principal["org_id"])

    orgs = repo.list_orgs()
    role = principal.get("role")
    scoped_org = principal.get("org_id")
    if role in ("staff", "manager") and scoped_org:
        orgs = [org for org in orgs if org.get("id") == scoped_org]
    elif role == "user":
        orgs = [
            org
            for org in orgs
            if str(org.get("status") or "active").strip().lower() == "active"
        ]

    return [
        OrgResponse(
            id=org["id"],
            name=org["name"],
            type=str(org.get("type") or "bank"),
            city=str(org.get("city") or ""),
            lat=float(org["lat"]),
            lng=float(org["lng"]),
            radius_m=int(VERIFIED_RADIUS_METERS),
            status="suspended"
            if str(org.get("status") or "active").strip().lower() == "suspended"
            else "active",
        )
        for org in sorted(orgs, key=lambda item: str(item.get("id", "")))
    ]


@router.post("/qr/lookup", response_model=QrLookupResponse)
def lookup_org_by_qr(
    body: QrLookupRequest,
    repo: QueueRepository = Depends(get_repo),
) -> QrLookupResponse:
    info = queue_engine.lookup_branch_by_qr(
        repo=repo,
        qr_token=body.qr_token,
        lat=body.lat,
        lng=body.lng,
        accuracy_m=body.accuracy_m,
    )
    return QrLookupResponse(**info)


@router.get("/{org_id}/check-in-info", response_model=QrLookupResponse)
def get_org_check_in_info(
    org_id: str,
    repo: QueueRepository = Depends(get_repo),
) -> QrLookupResponse:
    info = queue_engine.get_org_check_in_info(repo, org_id)
    return QrLookupResponse(**info)


@router.get("/{org_id}/services", response_model=list[ServiceSummaryResponse])
def list_org_services(
    org_id: str,
    repo: QueueRepository = Depends(get_repo),
) -> list[ServiceSummaryResponse]:
    summaries = queue_engine.get_org_services(repo, org_id)
    return [ServiceSummaryResponse(**item) for item in summaries]


@router.get("/{org_id}/services/catalog", response_model=list[OrgServiceResponse])
def list_org_service_catalog(
    org_id: str,
    repo: QueueRepository = Depends(get_repo),
) -> list[OrgServiceResponse]:
    catalog = queue_engine.list_org_service_catalog(repo, org_id)
    return [OrgServiceResponse(**item) for item in catalog]


@router.post("/{org_id}/services", response_model=OrgServiceResponse, status_code=201)
def create_org_service(
    org_id: str,
    body: CreateServiceRequest,
    manager_user: dict[str, Any] = Depends(require_manager),
    repo: QueueRepository = Depends(get_repo),
) -> OrgServiceResponse:
    require_same_org_or_404(org_id, manager_user)
    created = queue_engine.create_org_service(
        repo=repo,
        org_id=org_id,
        name=body.name,
        prefix=body.prefix,
        code=body.code,
        avg_service_seconds=body.avg_service_seconds,
    )
    return OrgServiceResponse(**created)


@router.delete("/{org_id}/services/{service_id}", response_model=OkResponse)
def delete_org_service(
    org_id: str,
    service_id: str,
    manager_user: dict[str, Any] = Depends(require_manager),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    require_same_org_or_404(org_id, manager_user)
    queue_engine.delete_org_service(repo=repo, org_id=org_id, service_id=service_id)
    return OkResponse(ok=True)


@router.get(
    "/{org_id}/counters",
    response_model=list[CounterResponse],
    response_model_exclude_none=True,
)
def list_org_counters(
    org_id: str,
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> list[CounterResponse]:
    require_same_org_or_404(org_id, staff_user)
    counters = queue_engine.get_org_counters(repo, org_id)
    return [CounterResponse(**item) for item in counters]


@router.get(
    "/{org_id}/queue",
    response_model=list[StaffTokenResponse],
    response_model_exclude_none=True,
)
def list_org_queue(
    org_id: str,
    service: str | None = None,
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> list[StaffTokenResponse]:
    require_same_org_or_404(org_id, staff_user)
    tokens = queue_engine.get_org_queue(repo, org_id, service=service)
    return [StaffTokenResponse(**item) for item in tokens]


@router.get("/{org_id}/stats", response_model=OrgStatsResponse)
def get_org_stats(
    org_id: str,
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> OrgStatsResponse:
    require_same_org_or_404(org_id, staff_user)
    stats = queue_engine.get_org_stats(repo, org_id)
    return OrgStatsResponse(**stats)
