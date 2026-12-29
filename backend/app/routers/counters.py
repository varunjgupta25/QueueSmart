from typing import Any

from fastapi import APIRouter, Depends

from app.deps import get_repo, require_org_access, require_staff
from app.engine import queue_engine
from app.repo import QueueRepository
from app.schemas import OkResponse, TokenResponse

router = APIRouter(prefix="/api/counter", tags=["counters"])


def _verify_counter_org_access(
    repo: QueueRepository, counter_id: str, staff_user: dict[str, Any]
) -> None:
    counter = repo.get_counter(counter_id)
    if counter is not None and counter.get("org_id"):
        require_org_access(str(counter["org_id"]), staff_user)


@router.post("/{counter_id}/call-next", response_model=TokenResponse)
def call_next_token(
    counter_id: str,
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> TokenResponse:
    _verify_counter_org_access(repo, counter_id, staff_user)
    token = queue_engine.call_next(repo, counter_id)
    return TokenResponse(**token)


@router.post("/{counter_id}/skip", response_model=OkResponse)
def skip_counter_token(
    counter_id: str,
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    _verify_counter_org_access(repo, counter_id, staff_user)
    queue_engine.skip_counter(repo, counter_id)
    return OkResponse(ok=True)


@router.post("/{counter_id}/complete", response_model=OkResponse)
def complete_counter_token(
    counter_id: str,
    staff_user: dict[str, Any] = Depends(require_staff),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    _verify_counter_org_access(repo, counter_id, staff_user)
    queue_engine.complete_counter(repo, counter_id)
    return OkResponse(ok=True)
