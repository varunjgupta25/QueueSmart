from typing import Any

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.errors import ApiError
from app.firebase import get_firestore_client
from app.repo import FirestoreRepository, QueueRepository
from app.security import decode_access_token
from app.services.staff_auth import resolve_effective_role

_bearer_scheme = HTTPBearer(auto_error=False)


def get_repo() -> QueueRepository:
    """Provide Firestore-backed repository (override in tests with FakeRepository)."""
    return FirestoreRepository(get_firestore_client())


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    repo: QueueRepository = Depends(get_repo),
) -> dict[str, Any]:
    """Authenticate `Authorization: Bearer <jwt>` and return `{email, role, strikes}`."""
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise ApiError(
            status_code=401,
            code="UNAUTHORIZED",
            message="Missing or invalid Authorization header.",
        )

    payload = decode_access_token(credentials.credentials)
    email = payload["email"]
    stored = repo.get_user(email)
    effective_role = resolve_effective_role(
        repo,
        email,
        stored_user=stored,
        jwt_role=str(payload["role"]),
    )
    if stored is not None:
        return {
            "email": stored["email"],
            "role": effective_role,
            "strikes": int(stored.get("strikes", 0)),
        }
    return {
        "email": email,
        "role": effective_role,
        "strikes": 0,
    }


def require_staff(
    current_user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Reject non-staff users with 403 FORBIDDEN."""
    if current_user.get("role") != "staff":
        raise ApiError(
            status_code=403,
            code="FORBIDDEN",
            message="Staff role required.",
        )
    return current_user
