from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class StrictRequestModel(BaseModel):
    """Base model for all API request bodies; rejects unexpected fields like role/org_id with 422."""

    model_config = ConfigDict(extra="forbid")


class OkResponse(BaseModel):
    ok: bool = True


class ErrorResponse(BaseModel):
    error: str
    code: str


class RequestOtpRequest(StrictRequestModel):
    email: EmailStr
    portal: Literal["user", "staff"] = "user"


class VerifyOtpRequest(StrictRequestModel):
    email: EmailStr
    otp: str = Field(..., min_length=1)
    portal: Literal["user", "staff"] = "user"


class UserResponse(BaseModel):
    email: str
    role: Literal["user", "staff", "manager", "super_admin"]
    strikes: int = 0
    org_id: str | None = None
    is_demo: bool | None = None
    display_name: str | None = None
    consent_at: str | None = None
    consent_version: str | None = None


class AuthResponse(BaseModel):
    token: str
    user: UserResponse
    home_path: str


class MeProfilePatchRequest(StrictRequestModel):
    display_name: str = Field(..., min_length=1)
    consent: bool = True
    consent_version: str | None = None


class MeProfileResponse(BaseModel):
    email: str
    display_name: str | None = None
    consent_at: str | None = None
    consent_version: str | None = None


class PublicConfigResponse(BaseModel):
    demo_staff_enabled: bool = False
    demo_staff_org_id: str = "demo-branch"
    demo_staff_email: str | None = None


class SuperAdminCreateOrgRequest(StrictRequestModel):
    org_id: str = Field(..., min_length=1)
    name: str = Field(..., min_length=1)
    city: str = Field(..., min_length=1)
    lat: float
    lng: float
    type: str = "bank"
    status: Literal["active", "suspended"] = "active"


class SuperAdminPatchOrgRequest(StrictRequestModel):
    name: str | None = None
    city: str | None = None
    lat: float | None = None
    lng: float | None = None
    type: str | None = None
    status: Literal["active", "suspended"] | None = None


class SuperAdminOrgResponse(BaseModel):
    id: str
    name: str
    type: str
    city: str = ""
    lat: float
    lng: float
    radius_m: int | float
    status: Literal["active", "suspended"] = "active"
    qr_enabled: bool = True
    qr_version: int = 1


class SuperAdminAssignManagerRequest(StrictRequestModel):
    email: EmailStr
    org_id: str = Field(..., min_length=1)


class AllowlistRecordResponse(BaseModel):
    email: str
    role: Literal["manager", "staff"]
    org_id: str
    status: Literal["active", "revoked"] = "active"
    created_by: str
    created_at: str
    updated_at: str
    expires_at: str | None = None


class OrgResponse(BaseModel):
    id: str
    name: str
    type: str
    city: str = ""
    lat: float
    lng: float
    radius_m: int | float
    status: Literal["active", "suspended"] = "active"


class ServiceSummaryResponse(BaseModel):
    service: str
    waiting: int
    eta_minutes: int


class CreateServiceRequest(StrictRequestModel):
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
    status: Literal["idle", "busy", "paused", "closed"]
    admin_status: Literal["active", "paused"] = "active"
    name: str | None = None
    label: str | None = None


class ManagerCounterResponse(BaseModel):
    id: str
    org_id: str
    name: str
    service: str
    status: Literal["active", "paused"]
    busy: bool = False
    current_token_id: str | None = None
    created_at: str | None = None
    updated_at: str | None = None


class ManagerCreateCounterRequest(StrictRequestModel):
    name: str = Field(..., min_length=1)
    service: str = Field(..., min_length=1)
    status: Literal["active", "paused"] = "active"
    counter_id: str | None = None


class ManagerPatchCounterRequest(StrictRequestModel):
    name: str | None = None
    service: str | None = None
    status: Literal["active", "paused"] | None = None


class ManagerAddStaffRequest(StrictRequestModel):
    email: EmailStr


class CreateCounterRequest(StrictRequestModel):
    service: str = Field(..., min_length=1)
    counter_id: str | None = None
    label: str | None = None


class StaffMemberResponse(BaseModel):
    id: str
    email: str
    org_id: str
    role: Literal["staff", "manager"] = "staff"
    status: Literal["active", "revoked"] = "active"
    active: bool = True
    added_at: str


class AddStaffRequest(StrictRequestModel):
    email: EmailStr
    role: Literal["staff", "manager"] = "staff"


class QrLookupRequest(StrictRequestModel):
    qr_token: str = Field(..., min_length=1)
    lat: float | None = None
    lng: float | None = None
    accuracy_m: float | None = None


class BranchCounterSummary(BaseModel):
    id: str
    label: str | None = None
    status: Literal["idle", "busy", "paused", "closed"]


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
    city: str = ""
    lat: float
    lng: float
    radius_m: int | float
    qr_enabled: bool = True
    presence: Literal["verified", "unverified"] | None = None
    services: list[BranchServiceDetail]


class RotatingQrResponse(BaseModel):
    qr_token: str
    expires_in: int
    rotates_every: int = 30
    enabled: bool = True


class CounterStatsResponse(BaseModel):
    counter_id: str
    name: str | None = None
    service: str
    status: Literal["idle", "busy", "paused", "closed"]
    admin_status: Literal["active", "paused"] = "active"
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
    currently_waiting: int = 0
    active_counters: int = 0
    estimated_wait_seconds: int = 0
    estimated_wait_minutes: int = 0
    avg_service_seconds: int = 0
    per_counter: list[CounterStatsResponse]
    per_service: list[ServiceStatsResponse] = Field(default_factory=list)


class JoinQueueRequest(StrictRequestModel):
    org_id: str = Field(..., min_length=1)
    service: str = Field(..., min_length=1)
    lat: float | None = None
    lng: float | None = None
    accuracy_m: float | None = None
    qr_token: str = Field(..., min_length=1)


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
    presence: Literal["verified", "unverified"] = "unverified"
    joined_at: str


class TokenWaitResponse(TokenResponse):
    estimated_wait_seconds: int
    estimated_wait_minutes: int
    avg_service_seconds: int


class StaffTokenResponse(BaseModel):
    id: str
    customer_label: str
    org_id: str
    service: str
    number: int
    status: Literal["waiting", "called", "serving", "done", "skipped"]
    position: int
    eta_minutes: int
    counter: int | str | None = None
    presence: Literal["verified", "unverified"] = "unverified"
    joined_at: str
    estimated_wait_seconds: int | None = None
    estimated_wait_minutes: int | None = None
    avg_service_seconds: int | None = None
