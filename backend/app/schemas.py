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
