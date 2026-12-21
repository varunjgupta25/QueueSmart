from typing import Any

from fastapi import APIRouter, Depends

from app.deps import get_repo, require_staff
from app.engine import queue_engine
from app.repo import QueueRepository
from app.schemas import OkResponse, TokenResponse

router = APIRouter(prefix="/api/counter", tags=["counters"])


@router.post("/{counter_id}/call-next", response_model=TokenResponse)
def call_next_token(
    counter_id: str,
    _staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> TokenResponse:
    token = queue_engine.call_next(repo, counter_id)
    return TokenResponse(**token)


@router.post("/{counter_id}/skip", response_model=OkResponse)
def skip_counter_token(
    counter_id: str,
    _staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    queue_engine.skip_counter(repo, counter_id)
    return OkResponse(ok=True)


@router.post("/{counter_id}/complete", response_model=OkResponse)
def complete_counter_token(
    counter_id: str,
    _staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    queue_engine.complete_counter(repo, counter_id)
    return OkResponse(ok=True)
