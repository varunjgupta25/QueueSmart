from datetime import timezone
from typing import Any

from fastapi import APIRouter, Depends

from app.deps import get_repo, require_admin
from app.errors import ApiError
from app.repo import QueueRepository, parse_iso_utc, to_iso_utc, utc_now
from app.schemas import (
    StaffAllowlistCreateRequest,
    StaffAllowlistPatchRequest,
    StaffAllowlistResponse,
)

router = APIRouter(prefix="/api/admin", tags=["admin"])


def _normalize_expires_at(raw_expires: str | None) -> str | None:
    if raw_expires is None or not raw_expires.strip():
        return None
    parsed = parse_iso_utc(raw_expires)
    if parsed is None:
        raise ApiError(
            status_code=400,
            code="INVALID_EXPIRY",
            message="expires_at must be a valid ISO-8601 UTC timestamp.",
        )
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return to_iso_utc(parsed)


def _format_allowlist(doc: dict[str, Any]) -> StaffAllowlistResponse:
    return StaffAllowlistResponse(
        email=str(doc.get("email") or "").strip().lower(),
        role="admin" if doc.get("role") == "admin" else "staff",
        org_id=str(doc.get("org_id") or "").strip(),
        active=doc.get("active", True) is not False,
        is_demo=bool(doc.get("is_demo", False)),
        added_by=str(doc.get("added_by") or "system"),
        created_at=str(doc.get("created_at") or to_iso_utc(utc_now())),
        expires_at=doc.get("expires_at"),
    )


@router.get("/staff", response_model=list[StaffAllowlistResponse])
def list_allowlisted_staff(
    _admin_user: dict[str, Any] = Depends(require_admin),
    repo: QueueRepository = Depends(get_repo),
) -> list[StaffAllowlistResponse]:
    rows = repo.list_staff_allowlist()
    return [_format_allowlist(row) for row in rows]


@router.post("/staff", response_model=StaffAllowlistResponse, status_code=201)
def add_allowlisted_staff(
    body: StaffAllowlistCreateRequest,
    admin_user: dict[str, Any] = Depends(require_admin),
    repo: QueueRepository = Depends(get_repo),
) -> StaffAllowlistResponse:
    cleaned_email = str(body.email).strip().lower()
    cleaned_org_id = body.org_id.strip()
    if not cleaned_org_id:
        raise ApiError(400, "INVALID_ORG", "org_id must be non-empty.")

    normalized_expires = _normalize_expires_at(body.expires_at)
    existing = repo.get_staff_allowlist_entry(cleaned_email)
    now_iso = to_iso_utc(utc_now())

    entry = {
        "email": cleaned_email,
        "role": body.role,
        "org_id": cleaned_org_id,
        "active": bool(body.active),
        "is_demo": False,
        "added_by": str(admin_user["email"]).strip().lower(),
        "created_at": str((existing or {}).get("created_at") or now_iso),
        "expires_at": normalized_expires,
    }
    saved = repo.upsert_staff_allowlist_entry(entry)
    repo.upsert_user(
        {
            "email": cleaned_email,
            "role": "staff" if saved.get("active", True) is not False else "user",
        }
    )
    return _format_allowlist(saved)


@router.patch("/staff/{email}", response_model=StaffAllowlistResponse)
def update_allowlisted_staff(
    email: str,
    body: StaffAllowlistPatchRequest,
    admin_user: dict[str, Any] = Depends(require_admin),
    repo: QueueRepository = Depends(get_repo),
) -> StaffAllowlistResponse:
    cleaned_email = email.strip().lower()
    existing = repo.get_staff_allowlist_entry(cleaned_email)
    if existing is None:
        raise ApiError(
            status_code=404,
            code="STAFF_NOT_FOUND",
            message=f"Allowlist entry '{cleaned_email}' not found.",
        )

    updates: dict[str, Any] = {}
    if body.active is not None:
        if (
            body.active is False
            and cleaned_email == str(admin_user["email"]).strip().lower()
        ):
            raise ApiError(
                status_code=409,
                code="CANNOT_REVOKE_SELF",
                message="You cannot revoke your own admin allowlist access.",
            )
        updates["active"] = bool(body.active)
    if body.role is not None:
        updates["role"] = body.role
    if body.org_id is not None:
        clean_org = body.org_id.strip()
        if not clean_org:
            raise ApiError(400, "INVALID_ORG", "org_id must be non-empty.")
        updates["org_id"] = clean_org
    if "expires_at" in body.model_fields_set:
        updates["expires_at"] = _normalize_expires_at(body.expires_at)

    updated = repo.patch_staff_allowlist_entry(cleaned_email, updates)
    assert updated is not None
    is_active = updated.get("active", True) is not False
    if body.active is not None:
        repo.upsert_user(
            {
                "email": cleaned_email,
                "role": "staff" if is_active else "user",
            }
        )
    return _format_allowlist(updated)
