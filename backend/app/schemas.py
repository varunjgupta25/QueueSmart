from typing import Literal

from pydantic import BaseModel, EmailStr, Field


class OkResponse(BaseModel):
    ok: bool = True


class ErrorResponse(BaseModel):
    error: str
    code: str


class RequestOtpRequest(BaseModel):
    email: EmailStr


class VerifyOtpRequest(BaseModel):
    email: EmailStr
    otp: str = Field(..., min_length=1)


class UserResponse(BaseModel):
    email: str
    role: Literal["user", "staff"]
    strikes: int = 0


class AuthResponse(BaseModel):
    token: str
    user: UserResponse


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


class CounterResponse(BaseModel):
    id: str
    service: str
    status: Literal["idle", "busy", "closed"]


class OrgQrResponse(BaseModel):
    qr_token: str
    expires_in: int


class CounterStatsResponse(BaseModel):
    counter_id: str
    service: str
    status: Literal["idle", "busy", "closed"]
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
