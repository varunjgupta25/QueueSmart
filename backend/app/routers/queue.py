from typing import Any

from fastapi import APIRouter, Depends

from app.deps import get_current_user, get_repo
from app.engine import queue_engine
from app.repo import QueueRepository
from app.schemas import JoinQueueRequest, OkResponse, TokenResponse, TokenWaitResponse

router = APIRouter(prefix="/api/queue", tags=["queue"])


@router.post("/join", response_model=TokenResponse)
def join_queue(
    body: JoinQueueRequest,
    current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> TokenResponse:
    token = queue_engine.join_queue(
        repo=repo,
        user_email=current_user["email"],
        org_id=body.org_id,
        service=body.service,
        lat=body.lat,
        lng=body.lng,
        accuracy=body.accuracy,
        qr_token=body.qr_token,
    )
    return TokenResponse(**token)


@router.get("/me", response_model=TokenWaitResponse | None)
def get_my_token(
    current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> TokenWaitResponse | None:
    token = queue_engine.get_user_token(repo, current_user["email"])
    if token is None:
        return None
    return TokenWaitResponse(**token)


@router.post("/leave", response_model=OkResponse)
def leave_queue(
    current_user: dict[str, Any] = Depends(get_current_user),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    queue_engine.leave_queue(repo, current_user["email"])
    return OkResponse(ok=True)
