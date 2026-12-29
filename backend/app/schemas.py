from typing import Literal

from pydantic import BaseModel, EmailStr, Field


class OkResponse(BaseModel):
    ok: bool = True


class ErrorResponse(BaseModel):
    error: str
    code: str


class RequestOtpRequest(BaseModel):
    email: EmailStr
    portal: Literal["user", "staff"] = "user"


class VerifyOtpRequest(BaseModel):
    email: EmailStr
    otp: str = Field(..., min_length=1)
    portal: Literal["user", "staff"] = "user"


class UserResponse(BaseModel):
    email: str
    role: Literal["user", "staff", "admin"]
    strikes: int = 0
    org_id: str | None = None
    is_demo: bool | None = None


class AuthResponse(BaseModel):
    token: str
    user: UserResponse


class PublicConfigResponse(BaseModel):
    demo_staff_enabled: bool = False
    demo_staff_org_id: str = "demo-branch"
    demo_staff_email: str | None = None


class StaffAllowlistCreateRequest(BaseModel):
    email: EmailStr
    role: Literal["staff", "admin"] = "staff"
    org_id: str = Field(..., min_length=1)
    active: bool = True
    expires_at: str | None = None


class StaffAllowlistPatchRequest(BaseModel):
    active: bool | None = None
    role: Literal["staff", "admin"] | None = None
    org_id: str | None = None
    expires_at: str | None = None


class StaffAllowlistResponse(BaseModel):
    email: str
    role: Literal["staff", "admin"] = "staff"
    org_id: str
    active: bool = True
    is_demo: bool = False
    added_by: str
    created_at: str
    expires_at: str | None = None


class OrgResponse(BaseModel):
    id: str
    name: str
    type: str
    lat: float
    lng: float
    radius_m: int | float


class ServiceSummaryResponse(BaseModel):
    service: str
    waiting: int
    eta_minutes: int


class CreateServiceRequest(BaseModel):
    name: str = Field(..., min_length=1)
    prefix: str | None = None
    code: str | None = None
    avg_service_seconds: int | None = None


class OrgServiceResponse(BaseModel):
    id: str
    org_id: str
    name: str
    prefix: str | None = None
    avg_service_seconds: int = 180
    active: bool = True
    active_counters: int = 0
    waiting: int = 0
    created_at: str | None = None


class CounterResponse(BaseModel):
    id: str
    service: str
    status: Literal["idle", "busy", "closed"]
    label: str | None = None


class CreateCounterRequest(BaseModel):
    service: str = Field(..., min_length=1)
    counter_id: str | None = None
    label: str | None = None


class StaffMemberResponse(BaseModel):
    id: str
    email: str
    org_id: str
    role: Literal["staff", "manager"] = "staff"
    active: bool = True
    added_at: str


class AddStaffRequest(BaseModel):
    email: EmailStr
    role: Literal["staff", "manager"] = "staff"


class QrLookupRequest(BaseModel):
    qr_token: str = Field(..., min_length=1)
    lat: float | None = None
    lng: float | None = None
    accuracy: float | None = None


class BranchCounterSummary(BaseModel):
    id: str
    label: str | None = None
    status: Literal["idle", "busy", "closed"]


class BranchServiceDetail(BaseModel):
    service: str
    label: str
    prefix: str | None = None
    waiting: int
    counters: list[BranchCounterSummary]
    estimated_wait_seconds: int
    estimated_wait_minutes: int
    avg_service_seconds: int


class QrLookupResponse(BaseModel):
    org_id: str
    name: str
    type: str
    lat: float
    lng: float
    radius_m: int | float
    verified_qr_token: str | None = None
    services: list[BranchServiceDetail]


class OrgQrResponse(BaseModel):
    qr_token: str
    expires_in: int


class CounterStatsResponse(BaseModel):
    counter_id: str
    service: str
    status: Literal["idle", "busy", "closed"]
    label: str | None = None
    waiting: int
    served_today: int
    avg_service_seconds: int | float
    estimated_wait_seconds: int = 0
    estimated_wait_minutes: int = 0


class ServiceStatsResponse(BaseModel):
    service: str
    waiting: int
    active_counters: int
    avg_service_seconds: int
    estimated_wait_seconds: int
    estimated_wait_minutes: int


class OrgStatsResponse(BaseModel):
    served_today: int
    avg_wait_minutes: int | float
    estimated_wait_seconds: int = 0
    estimated_wait_minutes: int = 0
    avg_service_seconds: int = 0
    per_counter: list[CounterStatsResponse]
    per_service: list[ServiceStatsResponse] = Field(default_factory=list)


class JoinQueueRequest(BaseModel):
    org_id: str = Field(..., min_length=1)
    service: str = Field(..., min_length=1)
    lat: float
    lng: float
    accuracy: float | None = None
    qr_token: str


class TokenResponse(BaseModel):
    id: str
    user_email: str
    org_id: str
    service: str
    number: int
    status: Literal["waiting", "called", "serving", "done", "skipped"]
    position: int
    eta_minutes: int
    counter: int | str | None = None
    joined_at: str


class TokenWaitResponse(TokenResponse):
    estimated_wait_seconds: int
    estimated_wait_minutes: int
    avg_service_seconds: int
