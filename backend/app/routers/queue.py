from typing import Any

from fastapi import APIRouter, Depends

from app.deps import get_current_user, get_repo
from app.errors import ApiError
from app.repo import QueueRepository, utc_now
from app.schemas import JoinQueueRequest, OkResponse, TokenResponse

router = APIRouter(prefix="/api/queue", tags=["queue"])


@router.post("/join", response_model=TokenResponse)
def join_queue(
    body: JoinQueueRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> TokenResponse:
    org = repo.get_org(body.org_id)
    if org is None:
        raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{body.org_id}' not found.")

    counters = repo.list_counters_for_org(body.org_id)
    offered_services = {c.get("service") for c in counters if c.get("service")}
    if body.service not in offered_services:
        raise ApiError(
            404,
            "SERVICE_NOT_FOUND",
            f"Service '{body.service}' is not offered by '{body.org_id}'.",
        )

    # Phase 4 will validate lat/lng geofencing and qr_token; Phase 1 accepts them as-is.
    token = repo.create_token_atomic(
        user_email=current_user["email"],
        org_id=body.org_id,
        service=body.service,
        now=utc_now(),
    )
    return TokenResponse(**token)


@router.get("/me", response_model=TokenResponse | None)
def get_my_token(
    current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> TokenResponse | None:
    token = repo.get_active_token_for_user(current_user["email"])
    if token is None:
        return None
    return TokenResponse(**token)


@router.post("/leave", response_model=OkResponse)
def leave_queue(
    current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    removed = repo.delete_active_token_for_user(current_user["email"])
    if not removed:
        raise ApiError(404, "NO_ACTIVE_TOKEN", "No active queue token found.")
    return OkResponse(ok=True)
