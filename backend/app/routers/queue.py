from typing import Any

from fastapi import APIRouter, Depends

from app.deps import get_current_user, get_repo
from app.engine import queue_engine
from app.repo import QueueRepository
from app.schemas import JoinQueueRequest, OkResponse, TokenResponse

router = APIRouter(prefix="/api/queue", tags=["queue"])


@router.post("/join", response_model=TokenResponse)
def join_queue(
    body: JoinQueueRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> TokenResponse:
    # Phase 4 will validate lat/lng geofencing and qr_token; until then they are accepted as-is.
    token = queue_engine.join_queue(
        repo=repo,
        user_email=current_user["email"],
        org_id=body.org_id,
        service=body.service,
    )
    return TokenResponse(**token)


@router.get("/me", response_model=TokenResponse | None)
def get_my_token(
    current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> TokenResponse | None:
    token = queue_engine.get_user_token(repo, current_user["email"])
    if token is None:
        return None
    return TokenResponse(**token)


@router.post("/leave", response_model=OkResponse)
def leave_queue(
    current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    queue_engine.leave_queue(repo, current_user["email"])
    return OkResponse(ok=True)
