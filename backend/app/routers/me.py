from typing import Any

from fastapi import APIRouter, Depends

from app.deps import get_principal, get_repo
from app.engine import queue_engine
from app.repo import QueueRepository
from app.schemas import MeProfilePatchRequest, MeProfileResponse

router = APIRouter(
    prefix="/api/me",
    tags=["me"],
    dependencies=[Depends(get_principal)],
)


@router.get("/profile", response_model=MeProfileResponse)
def get_my_profile(
    principal: dict[str, Any] = Depends(get_principal),
    repo: QueueRepository = Depends(get_repo),
) -> MeProfileResponse:
    user = repo.get_user(principal["email"]) or {}
    return MeProfileResponse(
        email=principal["email"],
        display_name=user.get("display_name"),
        consent_at=user.get("consent_at"),
        consent_version=user.get("consent_version"),
    )


@router.patch("/profile", response_model=MeProfileResponse)
def patch_my_profile(
    body: MeProfilePatchRequest,
    principal: dict[str, Any] = Depends(get_principal),
    repo: QueueRepository = Depends(get_repo),
) -> MeProfileResponse:
    updated = queue_engine.update_customer_profile(
        repo=repo,
        user_email=principal["email"],
        display_name=body.display_name,
        consent=body.consent,
        consent_version=body.consent_version,
    )
    return MeProfileResponse(**updated)
