from typing import Any, Callable

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.errors import ApiError
from app.firebase import get_firestore_client
from app.repo import FirestoreRepository, QueueRepository
from app.security import decode_access_token
from app.services.staff_auth import resolve_principal

_bearer_scheme = HTTPBearer(auto_error=False)


def get_repo() -> QueueRepository:
    """Provide Firestore-backed repository (override in tests with FakeRepository)."""
    return FirestoreRepository(get_firestore_client())


def get_principal(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    repo: QueueRepository = Depends(get_repo),
) -> dict[str, Any]:
    """Authenticate Bearer JWT and resolve live principal from DB (never trust JWT claims)."""
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise ApiError(
            status_code=401,
            code="UNAUTHORIZED",
            message="Missing or invalid Authorization header.",
        )

    payload = decode_access_token(credentials.credentials)
    return resolve_principal(
        repo,
        payload["email"],
        jwt_role=str(payload.get("role") or "user"),
        jwt_is_demo=bool(payload.get("is_demo", False)),
    )


# Backwards-compatible dependency alias
get_current_user = get_principal


def require_role(*roles: str) -> Callable[..., dict[str, Any]]:
    """Router/endpoint guard rejecting unauthorized roles and demo sessions on elevated routes."""
    allowed = frozenset(roles)

    def _dependency(
        principal: dict[str, Any] = Depends(get_principal),
    ) -> dict[str, Any]:
        if principal.get("is_demo") and ("manager" in allowed or "super_admin" in allowed) and "staff" not in allowed:
            raise ApiError(
                status_code=403,
                code="FORBIDDEN",
                message="Demo sandbox accounts cannot access manager or super-admin routes.",
            )
        if principal.get("role") not in allowed:
            raise ApiError(
                status_code=403,
                code="FORBIDDEN",
                message="Insufficient role permissions.",
            )
        return principal

    return _dependency


require_staff = require_role("staff", "manager")
require_manager = require_role("manager")
require_super_admin = require_role("super_admin")


def require_same_org_or_404(obj_org_id: str | None, principal: dict[str, Any]) -> None:
    """Enforce org isolation: any object whose org_id differs from caller's returns 404."""
    if principal.get("role") == "super_admin":
        return
    caller_org = principal.get("org_id")
    if not caller_org or not obj_org_id or str(obj_org_id) != str(caller_org):
        raise ApiError(
            status_code=404,
            code="NOT_FOUND",
            message="Resource not found.",
        )


def ensure_not_demo(
    principal: dict[str, Any],
    message: str = "Demo sandbox accounts cannot perform this action.",
) -> None:
    """Block privileged actions for demo sessions."""
    if principal.get("is_demo"):
        raise ApiError(status_code=403, code="FORBIDDEN", message=message)
