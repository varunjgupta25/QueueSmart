from typing import Any

from fastapi import APIRouter, Depends, Response

from app.deps import get_repo, require_role
from app.engine import queue_engine
from app.repo import QueueRepository
from app.schemas import OkResponse, RotatingQrResponse, StaffTokenResponse

router = APIRouter(
    prefix="/api/counter",
    tags=["counters"],
    dependencies=[Depends(require_role("staff", "manager"))],
)


@router.get("/{counter_id}/qr", response_model=RotatingQrResponse)
def get_counter_qr(
    counter_id: str,
    response: Response,
    principal: dict[str, Any] = Depends(require_role("staff", "manager")),
    repo: QueueRepository = Depends(get_repo),
) -> RotatingQrResponse:
    payload = queue_engine.get_counter_qr(
        repo=repo,
        counter_id=counter_id,
        caller_org_id=str(principal.get("org_id") or ""),
        caller_email=str(principal["email"]),
    )
    response.headers["Cache-Control"] = "no-store"
    return RotatingQrResponse(**payload)


@router.post("/{counter_id}/call-next", response_model=StaffTokenResponse, response_model_exclude_none=True)
def call_next_token(
    counter_id: str,
    principal: dict[str, Any] = Depends(require_role("staff", "manager")),
    repo: QueueRepository = Depends(get_repo),
) -> StaffTokenResponse:
    token = queue_engine.call_next(
        repo, counter_id, caller_org_id=str(principal.get("org_id") or "")
    )
    return StaffTokenResponse(**token)


@router.post("/{counter_id}/recall", response_model=OkResponse)
def recall_counter_token(
    counter_id: str,
    principal: dict[str, Any] = Depends(require_role("staff", "manager")),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    queue_engine.recall_counter(
        repo, counter_id, caller_org_id=str(principal.get("org_id") or "")
    )
    return OkResponse(ok=True)


@router.post("/{counter_id}/skip", response_model=OkResponse)
def skip_counter_token(
    counter_id: str,
    principal: dict[str, Any] = Depends(require_role("staff", "manager")),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    queue_engine.skip_counter(
        repo, counter_id, caller_org_id=str(principal.get("org_id") or "")
    )
    return OkResponse(ok=True)


@router.post("/{counter_id}/complete", response_model=OkResponse)
def complete_counter_token(
    counter_id: str,
    principal: dict[str, Any] = Depends(require_role("staff", "manager")),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    queue_engine.complete_counter(
        repo, counter_id, caller_org_id=str(principal.get("org_id") or "")
    )
    return OkResponse(ok=True)
