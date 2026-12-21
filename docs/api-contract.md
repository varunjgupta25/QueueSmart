# QueueSmart API Contract (v1)

Base URL: `http://localhost:8000`. All bodies are JSON. Times are ISO-8601 UTC.
Auth: `Authorization: Bearer <jwt>` on every endpoint except the two auth ones.
All /api/orgs and /api/queue endpoints require auth (Bearer JWT), including GET /api/orgs.
Staff endpoints need `role: "staff"` in the JWT, otherwise 403.
Errors: `{ "error": "message", "code": "SNAKE_CASE_CODE" }` with the proper HTTP status.

## Shared objects

Token:
{ "id": "T-014", "user_email": "a@b.com", "org_id": "o1", "service": "cash",
  "number": 14, "status": "waiting|called|serving|done|skipped",
  "position": 3, "eta_minutes": 12, "counter": null, "joined_at": "ISO-8601" }

Token.counter is the counter id (string) once called, otherwise null.

User: { "email": "a@b.com", "role": "user|staff", "strikes": 0 }

## Auth
| Method | Endpoint | Body | Response |
|---|---|---|---|
| POST | /api/auth/request-otp | { email } | { ok: true } (6-digit OTP emailed, valid 5 min) |
| POST | /api/auth/verify-otp | { email, otp } | { token, user } |

Backend generates and verifies the OTP and calls `send_otp(to_email, otp)` from
`app/mailer.py` to deliver it. Signature is fixed: the connectivity owner supplies the real SMTP implementation.

### Auth errors
- `400` `INVALID_OTP`: wrong code
- `400` `OTP_EXPIRED`: code older than 5 min
- `429` `OTP_LOCKED`: too many wrong attempts, header `Retry-After` in seconds

## Orgs
| Method | Endpoint | Body | Response |
|---|---|---|---|
| GET | /api/orgs | | [ { id, name, type, lat, lng, radius_m } ] |
| GET | /api/orgs/{id}/services | | [ { service, waiting, eta_minutes } ] |
| GET | /api/orgs/{id}/qr | | { qr_token, expires_in } (staff only, rotates every 60s) |
| GET | /api/orgs/{id}/stats | | { served_today, avg_wait_minutes, per_counter: [...] } (staff only) |
| GET | /api/orgs/{id}/counters | | [ { id, service, status } ] (staff only) |

## Queue (user)
| Method | Endpoint | Body | Response |
|---|---|---|---|
| POST | /api/queue/join | { org_id, service, lat, lng, qr_token } | Token |
| GET | /api/queue/me | | Token or null |
| POST | /api/queue/leave | | { ok: true } |

Rules: one active token per user. Join is rejected if the user is more than the
org's radius away, or the QR token is invalid or expired.

### Queue join errors
- `404` `ORG_NOT_FOUND`
- `404` `SERVICE_NOT_FOUND`
- `409` `ALREADY_IN_QUEUE`
- `403` `OUT_OF_RANGE`: user is farther than the org's radius_m
- `400` `INVALID_QR`: qr_token not valid
- `400` `EXPIRED_QR`: qr_token expired

OUT_OF_RANGE, INVALID_QR and EXPIRED_QR are enforced once backend Phase 4 lands. Until then join accepts lat, lng and qr_token without validating them.
The entrance QR encodes only the qr_token string and nothing else.

## Counter (staff)
| Method | Endpoint | Body | Response |
|---|---|---|---|
| POST | /api/counter/{id}/call-next | | Token
| POST | /api/counter/{id}/skip | | { ok: true } (no-show, 2 min grace) |
| POST | /api/counter/{id}/complete | | { ok: true } |

## WebSocket
`ws://localhost:8000/ws/{org_id}`. Server to client events:
- hello: { event: "hello", org }
- queue_update: { event: "queue_update", service, tokens: [Token] }
- your_turn_soon: { event: "your_turn_soon", token_id, eta_minutes }
- called: { event: "called", token_id, counter }
- skipped: { event: "skipped", token_id }

## ETA rule
eta_minutes = (people ahead x rolling avg service time of last 20 served tokens
for that service) / active counters. Alert fires when eta <= 10 min or 3 or fewer people ahead.
