import re
from typing import Any

from fastapi import APIRouter, Depends

from app.config import VERIFIED_RADIUS_METERS
from app.deps import get_repo, require_role
from app.errors import ApiError
from app.repo import QueueRepository, to_iso_utc, utc_now
from app.schemas import (
    AllowlistRecordResponse,
    OkResponse,
    SuperAdminAssignManagerRequest,
    SuperAdminCreateOrgRequest,
    SuperAdminOrgResponse,
    SuperAdminPatchOrgRequest,
)
from app.services.staff_auth import (
    invalidate_principal_cache,
    is_super_admin_email,
    normalize_allowlist_entry,
)

router = APIRouter(
    prefix="/api/super-admin",
    tags=["super-admin"],
    dependencies=[Depends(require_role("super_admin"))],
)


def _format_org(org: dict[str, Any]) -> SuperAdminOrgResponse:
    status = str(org.get("status") or "active").strip().lower()
    if status not in ("active", "suspended"):
        status = "active"
    return SuperAdminOrgResponse(
        id=str(org["id"]),
        name=str(org.get("name") or ""),
        type=str(org.get("type") or "bank"),
        city=str(org.get("city") or ""),
        lat=float(org["lat"]),
        lng=float(org["lng"]),
        radius_m=int(VERIFIED_RADIUS_METERS),
        status=status,
        qr_enabled=bool(org.get("qr_enabled", True)),
        qr_version=int(org.get("qr_version") or 1),
    )


def _format_manager(entry: dict[str, Any]) -> AllowlistRecordResponse:
    norm = normalize_allowlist_entry(entry)
    assert norm is not None
    return AllowlistRecordResponse(
        email=norm["email"],
        role="manager",
        org_id=norm["org_id"],
        status=norm["status"],
        created_by=norm["created_by"],
        created_at=norm["created_at"],
        updated_at=norm["updated_at"],
        expires_at=norm.get("expires_at"),
    )


@router.get("/orgs", response_model=list[SuperAdminOrgResponse])
def list_all_orgs(
    repo: QueueRepository = Depends(get_repo),
) -> list[SuperAdminOrgResponse]:
    orgs = sorted(repo.list_orgs(), key=lambda o: str(o.get("id") or ""))
    return [_format_org(o) for o in orgs]


@router.post("/orgs", response_model=SuperAdminOrgResponse, status_code=201)
def create_org(
    body: SuperAdminCreateOrgRequest,
    principal: dict[str, Any] = Depends(require_role("super_admin")),
    repo: QueueRepository = Depends(get_repo),
) -> SuperAdminOrgResponse:
    slug = re.sub(r"[^a-z0-9-]+", "-", body.org_id.strip().lower()).strip("-")
    if not slug:
        raise ApiError(400, "INVALID_ORG", "org_id must contain letters or digits.")
    now_iso = to_iso_utc(utc_now())
    created = repo.create_org_atomic(
        {
            "id": slug,
            "name": body.name.strip(),
            "city": body.city.strip(),
            "type": body.type.strip() or "bank",
            "lat": float(body.lat),
            "lng": float(body.lng),
            "radius_m": int(VERIFIED_RADIUS_METERS),
            "status": body.status,
            "qr_enabled": True,
            "qr_version": 1,
            "created_at": now_iso,
            "updated_at": now_iso,
        }
    )
    repo.append_audit_log(
        {
            "actor": principal["email"],
            "role": "super_admin",
            "org_id": slug,
            "action": "org.create",
            "target": slug,
            "at": now_iso,
        }
    )
    return _format_org(created)


@router.patch("/orgs/{org_id}", response_model=SuperAdminOrgResponse)
def patch_org(
    org_id: str,
    body: SuperAdminPatchOrgRequest,
    principal: dict[str, Any] = Depends(require_role("super_admin")),
    repo: QueueRepository = Depends(get_repo),
) -> SuperAdminOrgResponse:
    existing = repo.get_org(org_id)
    if existing is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")
    now_iso = to_iso_utc(utc_now())
    updates: dict[str, Any] = {"updated_at": now_iso}
    if body.name is not None:
        updates["name"] = body.name.strip()
    if body.city is not None:
        updates["city"] = body.city.strip()
    if body.type is not None:
        updates["type"] = body.type.strip() or "bank"
    if body.lat is not None:
        updates["lat"] = float(body.lat)
    if body.lng is not None:
        updates["lng"] = float(body.lng)
    if body.status is not None:
        updates["status"] = body.status

    updated = repo.patch_org(org_id, updates)
    assert updated is not None
    invalidate_principal_cache(org_id=org_id)
    action = "org.suspend" if body.status == "suspended" else "org.update"
    repo.append_audit_log(
        {
            "actor": principal["email"],
            "role": "super_admin",
            "org_id": org_id,
            "action": action,
            "target": org_id,
            "at": now_iso,
        }
    )
    return _format_org(updated)


@router.get("/managers", response_model=list[AllowlistRecordResponse])
def list_managers(
    repo: QueueRepository = Depends(get_repo),
) -> list[AllowlistRecordResponse]:
    rows = repo.list_staff_allowlist()
    managers = []
    for row in rows:
        norm = normalize_allowlist_entry(row)
        if norm is not None and norm["role"] == "manager":
            managers.append(_format_manager(row))
    return managers


@router.post("/managers", response_model=AllowlistRecordResponse, status_code=201)
def assign_manager(
    body: SuperAdminAssignManagerRequest,
    principal: dict[str, Any] = Depends(require_role("super_admin")),
    repo: QueueRepository = Depends(get_repo),
) -> AllowlistRecordResponse:
    cleaned_email = str(body.email).strip().lower()
    if is_super_admin_email(cleaned_email):
        raise ApiError(
            409,
            "INVALID_ROLE",
            "super_admin emails cannot be added to staff_allowlist.",
        )

    org_id = body.org_id.strip()
    org = repo.get_org(org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")

    now_iso = to_iso_utc(utc_now())
    entry = {
        "email": cleaned_email,
        "role": "manager",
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
            "role": "super_admin",
            "org_id": org_id,
            "action": "manager.assign",
            "target": cleaned_email,
            "at": now_iso,
        }
    )
    return _format_manager(created)


@router.delete("/managers/{email}", response_model=OkResponse)
def remove_manager(
    email: str,
    principal: dict[str, Any] = Depends(require_role("super_admin")),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    cleaned_email = email.strip().lower()
    raw = repo.get_staff_allowlist_entry(cleaned_email)
    norm = normalize_allowlist_entry(raw)
    if norm is None or norm["role"] != "manager":
        raise ApiError(404, "MANAGER_NOT_FOUND", f"Manager '{cleaned_email}' not found.")

    now_iso = to_iso_utc(utc_now())
    repo.patch_staff_allowlist_entry(
        cleaned_email,
        {"status": "revoked", "updated_at": now_iso},
    )
    invalidate_principal_cache(email=cleaned_email)
    repo.append_audit_log(
        {
            "actor": principal["email"],
            "role": "super_admin",
            "org_id": norm["org_id"],
            "action": "manager.revoke",
            "target": cleaned_email,
            "at": now_iso,
        }
    )
    return OkResponse(ok=True)
