from fastapi import APIRouter, Depends

from app.deps import get_repo
from app.repo import QueueRepository
from app.schemas import (
    AuthResponse,
    OkResponse,
    RequestOtpRequest,
    UserResponse,
    VerifyOtpRequest,
)
from app.security import create_access_token
from app.services.otp_service import OtpService

router = APIRouter(prefix="/api/auth", tags=["auth"])


def get_otp_service(repo: QueueRepository = Depends(get_repo)) -> OtpService:
    return OtpService(repo=repo)


@router.post("/request-otp", response_model=OkResponse)
def request_otp(
    body: RequestOtpRequest,
    service: OtpService = Depends(get_otp_service),
) -> OkResponse:
    # Plain def runs in FastAPI's threadpool so synchronous SMTP never blocks the event loop.
    service.request_otp(str(body.email))
    return OkResponse(ok=True)


@router.post("/verify-otp", response_model=AuthResponse)
def verify_otp(
    body: VerifyOtpRequest,
    service: OtpService = Depends(get_otp_service),
) -> AuthResponse:
    user = service.verify_otp(str(body.email), body.otp)
    token = create_access_token(email=user["email"], role=user["role"])
    return AuthResponse(
        token=token,
        user=UserResponse(
            email=user["email"],
            role=user["role"],
            strikes=int(user.get("strikes", 0)),
        ),
    )
