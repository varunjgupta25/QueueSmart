from typing import Any

from fastapi import APIRouter, Depends

from app.deps import get_principal, get_repo
from app.engine import queue_engine
from app.repo import QueueRepository
from app.schemas import JoinQueueRequest, OkResponse, TokenResponse, TokenWaitResponse

router = APIRouter(
    prefix="/api/queue",
    tags=["queue"],
    dependencies=[Depends(get_principal)],
)


@router.post("/join", response_model=TokenResponse)
def join_queue(
    body: JoinQueueRequest,
    principal: dict[str, Any] = Depends(get_principal),
    repo: QueueRepository = Depends(get_repo),
) -> TokenResponse:
    token = queue_engine.join_queue(
        repo=repo,
        user_email=principal["email"],
        org_id=body.org_id,
        service=body.service,
        qr_token=body.qr_token,
        lat=body.lat,
        lng=body.lng,
        accuracy_m=body.accuracy_m,
    )
    return TokenResponse(**token)


@router.get("/me", response_model=TokenWaitResponse | None)
def get_my_token(
    principal: dict[str, Any] = Depends(get_principal),
    repo: QueueRepository = Depends(get_repo),
) -> TokenWaitResponse | None:
    token = queue_engine.get_user_token(repo, principal["email"])
    if token is None:
        return None
    return TokenWaitResponse(**token)


@router.post("/leave", response_model=OkResponse)
def leave_queue(
    principal: dict[str, Any] = Depends(get_principal),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    queue_engine.leave_queue(repo, principal["email"])
    return OkResponse(ok=True)
