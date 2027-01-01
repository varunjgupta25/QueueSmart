from fastapi import APIRouter, Depends

from app.config import get_settings
from app.deps import get_repo
from app.engine import queue_engine
from app.errors import ApiError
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
from app.services.staff_auth import (
    get_demo_org_id,
    home_path_for_role,
    resolve_staff_login,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def get_otp_service(repo: QueueRepository = Depends(get_repo)) -> OtpService:
    return OtpService(repo=repo)


def _issue_auth_response(user: dict, *, include_staff_fields: bool) -> AuthResponse:
    role = str(user.get("role") or "user")
    org_id = user.get("org_id")
    is_demo = bool(user.get("is_demo", False))
    token = create_access_token(
        email=user["email"],
        role=role,
        org_id=org_id if role in ("staff", "manager") else None,
        is_demo=is_demo,
    )
    return AuthResponse(
        token=token,
        home_path=home_path_for_role(role),
        user=UserResponse(
            email=user["email"],
            role=role,
            strikes=int(user.get("strikes", 0)),
            org_id=org_id if (include_staff_fields and role in ("staff", "manager")) else None,
            is_demo=is_demo if include_staff_fields else None,
            display_name=user.get("display_name"),
            consent_at=user.get("consent_at"),
            consent_version=user.get("consent_version"),
        ),
    )


@router.post("/request-otp", response_model=OkResponse)
def request_otp(
    body: RequestOtpRequest,
    service: OtpService = Depends(get_otp_service),
    repo: QueueRepository = Depends(get_repo),
) -> OkResponse:
    if body.portal == "staff":
        resolve_staff_login(repo, str(body.email), strict_portal=True)
    # Plain def runs in FastAPI's threadpool so synchronous delivery never blocks the event loop.
    service.request_otp(str(body.email))
    return OkResponse(ok=True)


@router.post("/verify-otp", response_model=AuthResponse, response_model_exclude_none=True)
def verify_otp(
    body: VerifyOtpRequest,
    service: OtpService = Depends(get_otp_service),
    repo: QueueRepository = Depends(get_repo),
) -> AuthResponse:
    strict_staff = body.portal == "staff"
    user = service.verify_otp(str(body.email), body.otp, strict_staff=strict_staff)
    if user.get("is_demo"):
        queue_engine.ensure_demo_sandbox(repo, org_id=user.get("org_id"))
    include_staff_fields = strict_staff or user["role"] in ("staff", "manager", "super_admin")
    return _issue_auth_response(user, include_staff_fields=include_staff_fields)


@router.post("/staff/verify-otp", response_model=AuthResponse, response_model_exclude_none=True)
def verify_staff_otp(
    body: VerifyOtpRequest,
    service: OtpService = Depends(get_otp_service),
    repo: QueueRepository = Depends(get_repo),
) -> AuthResponse:
    user = service.verify_otp(str(body.email), body.otp, strict_staff=True)
    if user.get("is_demo"):
        queue_engine.ensure_demo_sandbox(repo, org_id=user.get("org_id"))
    return _issue_auth_response(user, include_staff_fields=True)


@router.post("/demo-staff", response_model=AuthResponse, response_model_exclude_none=True)
def demo_staff_login(
    repo: QueueRepository = Depends(get_repo),
) -> AuthResponse:
    settings = get_settings()
    demo_email = (settings.demo_staff_email or "").strip().lower()
    if not settings.enable_demo_staff or not demo_email:
        raise ApiError(
            status_code=403,
            code="DEMO_MODE_DISABLED",
            message="Demo evaluator mode is currently disabled.",
        )

    demo_org_id = get_demo_org_id()
    queue_engine.ensure_demo_sandbox(repo, org_id=demo_org_id)
    user = repo.get_or_create_user(demo_email, default_role="staff")
    return _issue_auth_response(
        {
            **user,
            "email": demo_email,
            "role": "staff",
            "org_id": demo_org_id,
            "is_demo": True,
        },
        include_staff_fields=True,
    )
