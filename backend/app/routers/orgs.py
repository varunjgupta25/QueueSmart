from typing import Any

from fastapi import APIRouter, Depends

from app.deps import ensure_not_demo, get_current_user, get_repo, require_org_access, require_staff
from app.engine import queue_engine
from app.repo import QueueRepository
from app.schemas import (
    AddStaffRequest,
    CounterResponse,
    CreateCounterRequest,
    CreateServiceRequest,
    OkResponse,
    OrgQrResponse,
    OrgResponse,
    OrgServiceResponse,
    OrgStatsResponse,
    QrLookupRequest,
    QrLookupResponse,
    ServiceSummaryResponse,
    StaffMemberResponse,
    TokenWaitResponse,
)
from app.config import get_settings

router = APIRouter(prefix="/api/orgs", tags=["orgs"])


@router.get("", response_model=list[OrgResponse])
def list_orgs(
    current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> list[OrgResponse]:
    configured_radius = float(get_settings().qr_geofence_radius_meters)
    normalized_radius = (
        int(configured_radius) if configured_radius.is_integer() else configured_radius
    )
    if current_user.get("is_demo") and current_user.get("org_id"):
        queue_engine.ensure_demo_sandbox(repo, org_id=current_user["org_id"])

    orgs = repo.list_orgs()
    scoped_org = current_user.get("org_id")
    if current_user.get("role") == "staff" and scoped_org:
        orgs = [org for org in orgs if org.get("id") == scoped_org]

    return [
        OrgResponse(
            id=org["id"],
            name=org["name"],
            type=org["type"],
            lat=float(org["lat"]),
            lng=float(org["lng"]),
            radius_m=normalized_radius,
        )
        for org in sorted(orgs, key=lambda item: str(item.get("id", "")))
    ]


@router.post("/qr/lookup", response_model=QrLookupResponse)
def lookup_org_by_qr(
    body: QrLookupRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> QrLookupResponse:
    info = queue_engine.lookup_branch_by_qr(
        repo=repo,
        qr_token=body.qr_token,
        lat=body.lat,
        lng=body.lng,
        accuracy=body.accuracy,
        user_email=current_user["email"],
    )
    return QrLookupResponse(**info)


@router.get("/{org_id}/check-in-info", response_model=QrLookupResponse)
def get_org_check_in_info(
    org_id: str,
    _current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> QrLookupResponse:
    info = queue_engine.get_org_check_in_info(repo, org_id)
    return QrLookupResponse(**info)


@router.get("/{org_id}/services", response_model=list[ServiceSummaryResponse])
def list_org_services(
    org_id: str,
    _current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> list[ServiceSummaryResponse]:
    summaries = queue_engine.get_org_services(repo, org_id)
    return [ServiceSummaryResponse(**item) for item in summaries]


@router.get("/{org_id}/services/catalog", response_model=list[OrgServiceResponse])
def list_org_service_catalog(
    org_id: str,
    _current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> list[OrgServiceResponse]:
    catalog = queue_engine.list_org_service_catalog(repo, org_id)
    return [OrgServiceResponse(**item) for item in catalog]


@router.post(
    "/{org_id}/services",
    response_model=OrgServiceResponse,
    status_code=201,
)
def create_org_service(
    org_id: str,
    body: CreateServiceRequest,
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> OrgServiceResponse:
    require_org_access(org_id, staff_user)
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
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    require_org_access(org_id, staff_user)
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
    require_org_access(org_id, staff_user)
    counters = queue_engine.get_org_counters(repo, org_id)
    return [CounterResponse(**item) for item in counters]


@router.post(
    "/{org_id}/counters",
    response_model=CounterResponse,
    response_model_exclude_none=True,
    status_code=201,
)
def create_org_counter(
    org_id: str,
    body: CreateCounterRequest,
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> CounterResponse:
    require_org_access(org_id, staff_user)
    created = queue_engine.create_counter(
        repo=repo,
        org_id=org_id,
        service=body.service,
        counter_id=body.counter_id,
        label=body.label,
    )
    return CounterResponse(**created)


@router.delete("/{org_id}/counters/{counter_id}", response_model=OkResponse)
def drop_org_counter(
    org_id: str,
    counter_id: str,
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    require_org_access(org_id, staff_user)
    queue_engine.drop_counter(repo=repo, org_id=org_id, counter_id=counter_id)
    return OkResponse(ok=True)


@router.get("/{org_id}/staff", response_model=list[StaffMemberResponse])
def list_org_staff_members(
    org_id: str,
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> list[StaffMemberResponse]:
    require_org_access(org_id, staff_user)
    members = queue_engine.list_org_staff(
        repo=repo, org_id=org_id, caller_email=staff_user["email"]
    )
    return [StaffMemberResponse(**item) for item in members]


@router.post("/{org_id}/staff", response_model=StaffMemberResponse, status_code=201)
def add_org_staff_member(
    org_id: str,
    body: AddStaffRequest,
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> StaffMemberResponse:
    require_org_access(org_id, staff_user)
    ensure_not_demo(staff_user, "Demo sandbox accounts cannot add or modify staff.")
    created = queue_engine.add_org_staff(
        repo=repo,
        org_id=org_id,
        email=str(body.email),
        role=body.role,
        caller_email=staff_user["email"],
    )
    return StaffMemberResponse(**created)


@router.delete("/{org_id}/staff/{email_or_id}", response_model=OkResponse)
def remove_org_staff_member(
    org_id: str,
    email_or_id: str,
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    require_org_access(org_id, staff_user)
    ensure_not_demo(staff_user, "Demo sandbox accounts cannot remove staff members.")
    queue_engine.remove_org_staff(
        repo=repo,
        org_id=org_id,
        email_or_id=email_or_id,
        caller_email=staff_user["email"],
    )
    return OkResponse(ok=True)


@router.get("/{org_id}/queue", response_model=list[TokenWaitResponse])
def list_org_queue(
    org_id: str,
    service: str | None = None,
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> list[TokenWaitResponse]:
    require_org_access(org_id, staff_user)
    tokens = queue_engine.get_org_queue(repo, org_id, service=service)
    return [TokenWaitResponse(**item) for item in tokens]


@router.get("/{org_id}/qr", response_model=OrgQrResponse)
def get_org_qr(
    org_id: str,
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> OrgQrResponse:
    require_org_access(org_id, staff_user)
    qr_payload = queue_engine.get_org_qr(repo, org_id)
    return OrgQrResponse(**qr_payload)


@router.get("/{org_id}/stats", response_model=OrgStatsResponse)
def get_org_stats(
    org_id: str,
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> OrgStatsResponse:
    require_org_access(org_id, staff_user)
    stats = queue_engine.get_org_stats(repo, org_id)
    return OrgStatsResponse(**stats)
