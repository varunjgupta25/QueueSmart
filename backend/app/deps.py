from typing import Any

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.errors import ApiError
from app.firebase import get_firestore_client
from app.repo import FirestoreRepository, QueueRepository
from app.security import decode_access_token
from app.services.staff_auth import resolve_effective_access

_bearer_scheme = HTTPBearer(auto_error=False)


def get_repo() -> QueueRepository:
    """Provide Firestore-backed repository (override in tests with FakeRepository)."""
    return FirestoreRepository(get_firestore_client())


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    repo: QueueRepository = Depends(get_repo),
) -> dict[str, Any]:
    """Authenticate `Authorization: Bearer <jwt>` and return live user + RBAC claims."""
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise ApiError(
            status_code=401,
            code="UNAUTHORIZED",
            message="Missing or invalid Authorization header.",
        )

    payload = decode_access_token(credentials.credentials)
    email = payload["email"]
    stored = repo.get_user(email)
    access = resolve_effective_access(
        repo,
        email,
        stored_user=stored,
        jwt_role=str(payload["role"]),
        jwt_org_id=payload.get("org_id"),
        jwt_is_demo=bool(payload.get("is_demo", False)),
    )
    strikes = int(stored.get("strikes", 0)) if stored is not None else 0
    return {
        "email": stored["email"] if stored is not None else email,
        "role": access["role"],
        "strikes": strikes,
        "org_id": access.get("org_id"),
        "is_demo": bool(access.get("is_demo", False)),
    }


def require_staff(
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Reject non-staff/non-admin users with 403 FORBIDDEN."""
    if current_user.get("role") not in ("staff", "admin"):
        raise ApiError(
            status_code=403,
            code="FORBIDDEN",
            message="Staff role required.",
        )
    return current_user


def require_admin(
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Reject demo or non-admin users with 403 FORBIDDEN."""
    if current_user.get("is_demo"):
        raise ApiError(
            status_code=403,
            code="FORBIDDEN",
            message="Demo sandbox accounts cannot perform admin actions.",
        )
    if current_user.get("role") != "admin":
        raise ApiError(
            status_code=403,
            code="FORBIDDEN",
            message="Admin role required.",
        )
    return current_user


def require_org_access(org_id: str, staff_user: dict[str, Any]) -> None:
    """Enforce org_id isolation for scoped staff accounts (`role != admin`)."""
    role = staff_user.get("role")
    if role == "admin" and not staff_user.get("is_demo"):
        return
    scoped_org = staff_user.get("org_id")
    if scoped_org and str(scoped_org) != str(org_id):
        raise ApiError(
            status_code=403,
            code="FORBIDDEN",
            message=f"Staff access is restricted to branch '{scoped_org}'.",
        )


def ensure_not_demo(
    staff_user: dict[str, Any],
    message: str = "Demo sandbox accounts cannot perform this action.",
) -> None:
    """Block destructive or privilege-changing actions for demo sessions."""
    if staff_user.get("is_demo"):
        raise ApiError(status_code=403, code="FORBIDDEN", message=message)
