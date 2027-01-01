from typing import Any

from fastapi import APIRouter, Depends, Response

from app.config import MAX_STAFF_PER_ORG
from app.deps import get_repo, require_role
from app.engine import queue_engine
from app.errors import ApiError
from app.repo import QueueRepository, to_iso_utc, utc_now
from app.schemas import (
    AllowlistRecordResponse,
    CreateServiceRequest,
    ManagerAddStaffRequest,
    ManagerCounterResponse,
    ManagerCreateCounterRequest,
    ManagerPatchCounterRequest,
    OkResponse,
    OrgServiceResponse,
    OrgStatsResponse,
    RotatingQrResponse,
)
from app.services.staff_auth import (
    invalidate_principal_cache,
    is_super_admin_email,
    normalize_allowlist_entry,
)

router = APIRouter(
    prefix="/api/manager",
    tags=["manager"],
    dependencies=[Depends(require_role("manager"))],
)


def _caller_org_id(principal: dict[str, Any]) -> str:
    org_id = str(principal.get("org_id") or "").strip()
    if not org_id:
        raise ApiError(403, "FORBIDDEN", "Manager is not assigned to a branch.")
    return org_id


def _format_allowlist(entry: dict[str, Any]) -> AllowlistRecordResponse:
    norm = normalize_allowlist_entry(entry)
    assert norm is not None
    role = "manager" if norm["role"] == "manager" else "staff"
    return AllowlistRecordResponse(
        email=norm["email"],
        role=role,
        org_id=norm["org_id"],
        status=norm["status"],
        created_by=norm["created_by"],
        created_at=norm["created_at"],
        updated_at=norm["updated_at"],
        expires_at=norm.get("expires_at"),
    )


@router.get("/overview", response_model=OrgStatsResponse)
def get_manager_overview(
    principal: dict[str, Any] = Depends(require_role("manager")),
    repo: QueueRepository = Depends(get_repo),
) -> OrgStatsResponse:
    org_id = _caller_org_id(principal)
    stats = queue_engine.get_org_stats(repo, org_id)
    return OrgStatsResponse(**stats)


@router.get("/counters", response_model=list[ManagerCounterResponse])
def list_manager_counters(
    principal: dict[str, Any] = Depends(require_role("manager")),
    repo: QueueRepository = Depends(get_repo),
) -> list[ManagerCounterResponse]:
    org_id = _caller_org_id(principal)
    rows = queue_engine.list_manager_counters(repo, org_id)
    return [ManagerCounterResponse(**row) for row in rows]


@router.post("/counters", response_model=ManagerCounterResponse, status_code=201)
def create_manager_counter(
    body: ManagerCreateCounterRequest,
    principal: dict[str, Any] = Depends(require_role("manager")),
    repo: QueueRepository = Depends(get_repo),
) -> ManagerCounterResponse:
    org_id = _caller_org_id(principal)
    created = queue_engine.create_counter(
        repo=repo,
        org_id=org_id,
        service=body.service,
        counter_id=body.counter_id,
        label=body.name,
        status=body.status,
        actor_email=principal["email"],
        actor_role="manager",
    )
    return ManagerCounterResponse(**created)


@router.patch("/counters/{counter_id}", response_model=ManagerCounterResponse)
def patch_manager_counter(
    counter_id: str,
    body: ManagerPatchCounterRequest,
    principal: dict[str, Any] = Depends(require_role("manager")),
    repo: QueueRepository = Depends(get_repo),
) -> ManagerCounterResponse:
    org_id = _caller_org_id(principal)
    updated = queue_engine.update_counter(
        repo=repo,
        org_id=org_id,
        counter_id=counter_id,
        name=body.name,
        service=body.service,
        status=body.status,
        actor_email=principal["email"],
        actor_role="manager",
    )
    return ManagerCounterResponse(**updated)


@router.delete("/counters/{counter_id}", response_model=OkResponse)
def delete_manager_counter(
    counter_id: str,
    principal: dict[str, Any] = Depends(require_role("manager")),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    org_id = _caller_org_id(principal)
    queue_engine.drop_counter(
        repo=repo,
        org_id=org_id,
        counter_id=counter_id,
        actor_email=principal["email"],
        actor_role="manager",
    )
    return OkResponse(ok=True)


@router.get("/services", response_model=list[OrgServiceResponse])
def list_manager_services(
    principal: dict[str, Any] = Depends(require_role("manager")),
    repo: QueueRepository = Depends(get_repo),
) -> list[OrgServiceResponse]:
    org_id = _caller_org_id(principal)
    return [
        OrgServiceResponse(**item)
        for item in queue_engine.list_org_service_catalog(repo, org_id)
    ]


@router.post("/services", response_model=OrgServiceResponse, status_code=201)
def create_manager_service(
    body: CreateServiceRequest,
    principal: dict[str, Any] = Depends(require_role("manager")),
    repo: QueueRepository = Depends(get_repo),
) -> OrgServiceResponse:
    org_id = _caller_org_id(principal)
    created = queue_engine.create_org_service(
        repo=repo,
        org_id=org_id,
        name=body.name,
        prefix=body.prefix,
        code=body.code,
        avg_service_seconds=body.avg_service_seconds,
    )
    repo.append_audit_log(
        {
            "actor": principal["email"],
            "role": "manager",
            "org_id": org_id,
            "action": "service.create",
            "target": created["id"],
            "at": to_iso_utc(utc_now()),
        }
    )
    return OrgServiceResponse(**created)


@router.delete("/services/{service_id}", response_model=OkResponse)
def delete_manager_service(
    service_id: str,
    principal: dict[str, Any] = Depends(require_role("manager")),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    org_id = _caller_org_id(principal)
    queue_engine.delete_org_service(repo=repo, org_id=org_id, service_id=service_id)
    repo.append_audit_log(
        {
            "actor": principal["email"],
            "role": "manager",
            "org_id": org_id,
            "action": "service.delete",
            "target": service_id,
            "at": to_iso_utc(utc_now()),
        }
    )
    return OkResponse(ok=True)


@router.get("/staff", response_model=list[AllowlistRecordResponse])
def list_manager_staff(
    principal: dict[str, Any] = Depends(require_role("manager")),
    repo: QueueRepository = Depends(get_repo),
) -> list[AllowlistRecordResponse]:
    org_id = _caller_org_id(principal)
    rows = []
    for raw in repo.list_staff_allowlist():
        norm = normalize_allowlist_entry(raw)
        if norm is not None and norm["org_id"] == org_id and norm["status"] == "active":
            rows.append(_format_allowlist(raw))
    rows.sort(key=lambda r: (0 if r.role == "manager" else 1, r.email))
    return rows


@router.post("/staff", response_model=AllowlistRecordResponse, status_code=201)
def add_manager_staff(
    body: ManagerAddStaffRequest,
    principal: dict[str, Any] = Depends(require_role("manager")),
    repo: QueueRepository = Depends(get_repo),
) -> AllowlistRecordResponse:
    org_id = _caller_org_id(principal)
    cleaned_email = str(body.email).strip().lower()
    if is_super_admin_email(cleaned_email):
        raise ApiError(
            403,
            "FORBIDDEN",
            "Cannot add a super_admin email to branch staff.",
        )

    org_staff_count = sum(
        1
        for raw in repo.list_staff_allowlist()
        if (norm := normalize_allowlist_entry(raw)) is not None
        and norm["org_id"] == org_id
        and norm["status"] == "active"
    )
    if org_staff_count >= MAX_STAFF_PER_ORG:
        raise ApiError(
            409,
            "STAFF_LIMIT_REACHED",
            f"Organizations are capped at {MAX_STAFF_PER_ORG} active staff members.",
        )

    now_iso = to_iso_utc(utc_now())
    entry = {
        "email": cleaned_email,
        "role": "staff",
        "org_id": org_id,
        "status": "active",
        "created_by": principal["email"],
        "created_at": now_iso,
        "updated_at": now_iso,
        "expires_at": None,
    }
    created = repo.create_staff_allowlist_entry_atomic(entry)
    invalidate_principal_cache(email=cleaned_email)
    repo.append_audit_log(
        {
            "actor": principal["email"],
            "role": "manager",
            "org_id": org_id,
            "action": "staff.add",
            "target": cleaned_email,
            "at": now_iso,
        }
    )
    return _format_allowlist(created)


@router.delete("/staff/{email}", response_model=OkResponse)
def delete_manager_staff(
    email: str,
    principal: dict[str, Any] = Depends(require_role("manager")),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    org_id = _caller_org_id(principal)
    cleaned_email = email.strip().lower()

    if cleaned_email == str(principal["email"]).strip().lower():
        raise ApiError(409, "CANNOT_REMOVE_SELF", "Managers cannot remove themselves.")

    raw = repo.get_staff_allowlist_entry(cleaned_email)
    norm = normalize_allowlist_entry(raw)
    if norm is None or norm["org_id"] != org_id:
        raise ApiError(404, "NOT_FOUND", "Resource not found.")

    if norm["role"] == "manager":
        active_managers = [
            r
            for r in repo.list_staff_allowlist()
            if (n := normalize_allowlist_entry(r)) is not None
            and n["org_id"] == org_id
            and n["role"] == "manager"
            and n["status"] == "active"
        ]
        if len(active_managers) <= 1:
            raise ApiError(
                409,
                "LAST_MANAGER",
                "Cannot remove the last remaining manager.",
            )
        raise ApiError(
            403,
            "FORBIDDEN",
            "Managers can only remove staff accounts, not other managers.",
        )

    now_iso = to_iso_utc(utc_now())
    repo.patch_staff_allowlist_entry(
        cleaned_email,
        {"status": "revoked", "updated_at": now_iso},
    )
    invalidate_principal_cache(email=cleaned_email)
    repo.append_audit_log(
        {
            "actor": principal["email"],
            "role": "manager",
            "org_id": org_id,
            "action": "staff.revoke",
            "target": cleaned_email,
            "at": now_iso,
        }
    )
    return OkResponse(ok=True)


@router.get("/qr", response_model=RotatingQrResponse)
def get_manager_qr(
    response: Response,
    principal: dict[str, Any] = Depends(require_role("manager")),
    repo: QueueRepository = Depends(get_repo),
) -> RotatingQrResponse:
    org_id = _caller_org_id(principal)
    payload = queue_engine.get_manager_qr(repo, org_id)
    response.headers["Cache-Control"] = "no-store"
    return RotatingQrResponse(**payload)


@router.post("/qr/pause", response_model=OkResponse)
def pause_qr(
    principal: dict[str, Any] = Depends(require_role("manager")),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    org_id = _caller_org_id(principal)
    queue_engine.pause_org_qr(repo, org_id, principal["email"], "manager")
    return OkResponse(ok=True)


@router.post("/qr/resume", response_model=OkResponse)
def resume_qr(
    principal: dict[str, Any] = Depends(require_role("manager")),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    org_id = _caller_org_id(principal)
    queue_engine.resume_org_qr(repo, org_id, principal["email"], "manager")
    return OkResponse(ok=True)


@router.post("/qr/regenerate", response_model=RotatingQrResponse)
def regenerate_qr(
    response: Response,
    principal: dict[str, Any] = Depends(require_role("manager")),
    repo: QueueRepository = Depends(get_repo),
) -> RotatingQrResponse:
    org_id = _caller_org_id(principal)
    payload = queue_engine.regenerate_org_qr(repo, org_id, principal["email"], "manager")
    response.headers["Cache-Control"] = "no-store"
    return RotatingQrResponse(**payload)
