# QueueSmart API Contract (v1)

Base URL: `http://localhost:8000`. All bodies are JSON. Times are ISO-8601 UTC.
Auth: `Authorization: Bearer <jwt>` on every endpoint except the two auth ones.
Staff endpoints need `role: "staff"` in the JWT, otherwise 403.
Errors: `{ "error": "message", "code": "SNAKE_CASE_CODE" }` with the proper HTTP status.

## Shared objects

Token:
{ "id": "T-014", "user_email": "a@b.com", "org_id": "o1", "service": "cash",
  "number": 14, "status": "waiting|called|serving|done|skipped",
  "position": 3, "eta_minutes": 12, "counter": null, "joined_at": "ISO-8601" }

User: { "email": "a@b.com", "role": "user|staff", "strikes": 0 }

## Auth
| Method | Endpoint | Body | Response |
|---|---|---|---|
| POST | /api/auth/request-otp | { email } | { ok: true } (6-digit OTP emailed, valid 5 min) |
| POST | /api/auth/verify-otp | { email, otp } | { token, user } |

Backend generates and verifies the OTP and calls `send_otp(to_email, otp)` from
`app/mailer.py` to deliver it. Signature is fixed: the connectivity owner supplies the real SMTP implementation.

## Orgs
| Method | Endpoint | Body | Response |
|---|---|---|---|
| GET | /api/orgs | | [ { id, name, type, lat, lng, radius_m } ] |
| GET | /api/orgs/{id}/services | | [ { service, waiting, eta_minutes } ] |
| GET | /api/orgs/{id}/qr | | { qr_token, expires_in } (staff only, rotates every 60s) |
| GET | /api/orgs/{id}/stats | | { served_today, avg_wait_minutes, per_counter: [...] } (staff only) |

## Queue (user)
| Method | Endpoint | Body | Response |
|---|---|---|---|
| POST | /api/queue/join | { org_id, service, lat, lng, qr_token } | Token |
| GET | /api/queue/me | | Token or null |
| POST | /api/queue/leave | | { ok: true } |

Rules: one active token per user. Join is rejected if the user is more than the
org's radius away, or the QR token is invalid or expired.

## Counter (staff)
| Method | Endpoint | Body | Response |
|---|---|---|---|
| POST | /api/counter/{id}/call-next | | Token
