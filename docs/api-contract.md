# QueueSmart API Contract (v2 — 3-Tier RBAC & Rotating QR)

Base URL: `http://localhost:8000`. All bodies are JSON. Times are ISO-8601 UTC.
Auth: `Authorization: Bearer <jwt>` on every endpoint except `/api/auth/*`, `/api/health`, and `/api/config/public`.
All `/api/orgs`, `/api/queue`, `/api/me`, `/api/counter`, `/api/manager`, and `/api/super-admin` endpoints require auth (Bearer JWT), including `GET /api/orgs`.
Authorization is always resolved from live DB allowlist/org status (via `get_principal()`, cached in-process 30s), never from JWT claims alone.
Request bodies use strict schema validation (`extra="forbid"`): unexpected fields (e.g. `role`, `org_id`) return `422 VALIDATION_ERROR`.
Errors: `{ "error": "message", "code": "SNAKE_CASE_CODE" }` with the proper HTTP status.

## Roles & Routing
- `super_admin`: configured via `SUPER_ADMIN_EMAILS` env (never stored in DB); home `/super-admin` (1h JWT).
- `manager`: branch manager in `staff_allowlist` (`role: "manager"`, legacy `"admin"` mapped to `"manager"`); home `/manager` (8h JWT).
- `staff`: counter operator in `staff_allowlist` (`role: "staff"`); home `/counter` (8h JWT).
- `user`: customer (`user`); home `/user`.
- Cross-org object access by ID returns `404 NOT_FOUND`. Demo principals (`is_demo: true`) receive `403 FORBIDDEN` on `/api/manager/*` and `/api/super-admin/*` and are confined to `demo-branch`.

## Shared objects

Customer Token:
```json
{
  "id": "T-014",
  "user_email": "a@b.com",
  "org_id": "o1",
  "service": "cash",
  "number": 14,
  "status": "waiting|called|serving|done|skipped",
  "position": 3,
  "eta_minutes": 12,
  "counter": null,
  "presence": "verified|unverified",
  "joined_at": "ISO-8601"
}
```
Token.counter is the counter id (string) once called, otherwise null.

Staff Token (returned on `/api/orgs/{id}/queue`, `/api/counter/{id}/call-next`, and staff WebSocket `queue_update`):
```json
{
  "id": "T-014",
  "customer_label": "Alice",
  "org_id": "o1",
  "service": "cash",
  "number": 14,
  "status": "waiting|called|serving|done|skipped",
  "position": 3,
  "eta_minutes": 12,
  "counter": null,
  "presence": "verified|unverified",
  "joined_at": "ISO-8601"
}
```
Staff payloads NEVER include `user_email` or `qr_src`; `customer_label` uses `users.display_name` or masked email (`a***@domain.com`).

User: `{ "email": "a@b.com", "role": "user|staff|manager|super_admin", "strikes": 0, "org_id": "...", "display_name": "..." }`

## Auth & Profile
| Method | Endpoint | Body | Response |
|---|---|---|---|
| POST | /api/auth/request-otp | `{ email, portal? }` | `{ ok: true }` (6-digit OTP emailed, valid 5 min) |
| POST | /api/auth/verify-otp | `{ email, otp, portal? }` | `{ token, user: { email, role, org_id?, ... }, home_path }` |
| POST | /api/auth/staff/verify-otp | `{ email, otp, portal? }` | `{ token, user: { email, role, org_id? }, home_path }` |
| POST | /api/auth/demo-staff | | `{ token, user, home_path }` (only when `ENABLE_DEMO_STAFF=true`) |
| GET | /api/config/public | | `{ demo_staff_enabled, demo_staff_org_id, demo_staff_email }` |
| GET | /api/me/profile | | `{ email, display_name, consent_at, consent_version }` |
| PATCH | /api/me/profile | `{ display_name, consent, consent_version? }` | `{ email, display_name, consent_at, consent_version }` |

### Auth errors
- `400` `INVALID_OTP`: wrong code
- `400` `OTP_EXPIRED`: code older than 5 min
- `429` `OTP_LOCKED`: too many wrong attempts, header `Retry-After` in seconds
- `403` `STAFF_NOT_ALLOWLISTED` | `STAFF_ACCESS_REVOKED` | `STAFF_ACCESS_EXPIRED` | `ORG_SUSPENDED`
- `400` `INVALID_DISPLAY_NAME`: outside 2–60 chars after control-char stripping
- `400` `CONSENT_REQUIRED`

## Super Admin (`/api/super-admin/*`, `super_admin` only)
| Method | Endpoint | Body | Response |
|---|---|---|---|
| GET | /api/super-admin/orgs | | `[ { id, name, type, city, lat, lng, radius_m, status, qr_enabled, qr_version } ]` |
| POST | /api/super-admin/orgs | `{ org_id, name, city, lat, lng, type?, status? }` | Org object (201) |
| PATCH | /api/super-admin/orgs/{org_id} | `{ name?, city?, lat?, lng?, type?, status? }` | Org object |
| GET | /api/super-admin/managers | | `[ AllowlistRecord ]` |
| POST | /api/super-admin/managers | `{ email, org_id }` | AllowlistRecord (`role: "manager"`, 201; 409 if email exists in any org) |
| DELETE | /api/super-admin/managers/{email} | | `{ ok: true }` (revokes manager access) |

## Manager (`/api/manager/*`, `manager` only, scoped to own `org_id`)
| Method | Endpoint | Body | Response |
|---|---|---|---|
| GET | /api/manager/overview | | `{ served_today, avg_wait_minutes, currently_waiting, active_counters, per_counter, per_service }` |
| GET | /api/manager/counters | | `[ { id, org_id, name, service, status: "active|paused", busy, current_token_id } ]` |
| POST | /api/manager/counters | `{ name, service, status?, counter_id? }` | ManagerCounter (201; cap 30/org) |
| PATCH | /api/manager/counters/{counter_id} | `{ name?, service?, status? }` | ManagerCounter (404 cross-org) |
| DELETE | /api/manager/counters/{counter_id} | | `{ ok: true }` (409 `COUNTER_BUSY` if holding active token; 404 cross-org) |
| GET | /api/manager/services | | `[ OrgService ]` |
| POST | /api/manager/services | `{ name, prefix?, code?, avg_service_seconds? }` | OrgService (201) |
| DELETE | /api/manager/services/{service_id} | | `{ ok: true }` |
| GET | /api/manager/staff | | `[ AllowlistRecord ]` |
| POST | /api/manager/staff | `{ email }` | AllowlistRecord (`role: "staff"` forced; cap 50/org; 409 if email exists anywhere) |
| DELETE | /api/manager/staff/{email} | | `{ ok: true }` (409 self, 403/409 manager, 404 cross-org) |
| GET | /api/manager/qr | | `{ qr_token, expires_in: 30, rotates_every: 30, enabled }` (`Cache-Control: no-store`) |
| POST | /api/manager/qr/pause | | `{ ok: true }` (`qr_enabled=false`) |
| POST | /api/manager/qr/resume | | `{ ok: true }` (`qr_enabled=true`) |
| POST | /api/manager/qr/regenerate | | `{ qr_token, expires_in: 30, rotates_every: 30, enabled }` (increments `qr_version`) |

## Orgs
| Method | Endpoint | Body | Response |
|---|---|---|---|
| GET | /api/orgs | | `[ { id, name, type, city, lat, lng, radius_m, status } ]` |
| POST | /api/orgs/qr/lookup | `{ qr_token, lat?, lng?, accuracy_m? }` | `{ org_id, name, type, city, lat, lng, radius_m, qr_enabled, presence, services }` |
| GET | /api/orgs/{id}/check-in-info | | Branch check-in info |
| GET | /api/orgs/{id}/services | | `[ { service, waiting, eta_minutes } ]` |
| GET | /api/orgs/{id}/counters | | `[ { id, service, status, admin_status, name, label } ]` (staff/manager own org, else 404) |
| GET | /api/orgs/{id}/queue | | `[ StaffToken ]` (`customer_label`, never `user_email`) |
| GET | /api/orgs/{id}/stats | | OrgStats (today's tokens only) |

## Queue (user)
| Method | Endpoint | Body | Response |
|---|---|---|---|
| POST | /api/queue/join | `{ org_id, service, qr_token, lat?, lng?, accuracy_m? }` | Token |
| GET | /api/queue/me | | TokenWait or null |
| POST | /api/queue/leave | | `{ ok: true }` |

### Rotating Entrance QR & Join Policy Rules
- Static and printable QR codes are removed entirely.
- Token format: `base64url(payload).base64url(HMAC_SHA256(QR_SIGNING_SECRET, payload))` with payload `{ v: 1, org, ver, iat, src, n }` (`src` = `"manager"` or `"counter:<id>"`).
- Rotation: **30 s** (`exp = iat + 30`), server grace acceptance until `iat + 40 s` (10 s grace). Server time only; 0 Firestore writes per QR fetch/rotation.
- GPS band policy (`effective_distance = max(0, distance - accuracy_m)`):
  - `<= 25 m`: allowed, `presence = "verified"`
  - `<= 300 m` or `lat`/`lng` omitted or `accuracy_m > 100 m`: allowed, `presence = "unverified"`
  - `> 300 m` with `accuracy_m <= 100 m` (or omitted accuracy): rejected `403 OUT_OF_RANGE`
- In-process rate limits (single-process assumption): max 5 join attempts/min per user; 3 QR/range failures within 10 min triggers a 5-min cooldown (`429 TOO_MANY_ATTEMPTS` + `Retry-After`).

### Queue join errors
- `404` `ORG_NOT_FOUND` | `SERVICE_NOT_FOUND`
- `409` `ALREADY_IN_QUEUE`
- `403` `OUT_OF_RANGE`: outside 300 m perimeter with accuracy <= 100 m
- `403` `QR_INVALID`: invalid signature, format, org mismatch, or superseded `qr_version`
- `403` `QR_EXPIRED`: older than 30 s + 10 s grace
- `403` `QR_PAUSED`: manager paused entrance QR (`qr_enabled = false`)
- `403` `ORG_SUSPENDED`: branch suspended
- `429` `TOO_MANY_ATTEMPTS`: join rate limit or 5-min failure cooldown (`Retry-After`)

## Counter (`staff` and `manager`, own org only, else `404`)
| Method | Endpoint | Body | Response |
|---|---|---|---|
| GET | /api/counter/{id}/qr | | `{ qr_token, expires_in: 30, rotates_every: 30, enabled }` (1 req / 5s per user limit; `Cache-Control: no-store`) |
| POST | /api/counter/{id}/call-next | | StaffToken (`customer_label`, never `user_email`) |
| POST | /api/counter/{id}/recall | | `{ ok: true }` (re-emits `called` WS event; does NOT reset 120 s grace timer) |
| POST | /api/counter/{id}/skip | | `{ ok: true }` (no-show, 2 min grace) |
| POST | /api/counter/{id}/complete | | `{ ok: true }` |

## WebSocket
`ws://localhost:8000/ws/{org_id}?token=<jwt>`. Server to client events:
- `hello`: `{ event: "hello", org }`
- `queue_update`: `{ event: "queue_update", service, tokens: [StaffToken for staff/manager | own CustomerToken for user] }`
- `your_turn_soon`: `{ event: "your_turn_soon", token_id, eta_minutes }`
- `called`: `{ event: "called", token_id, counter }`
- `skipped`: `{ event: "skipped", token_id }`

## ETA rule
`eta_minutes = ceil((people_ahead * rolling_avg_service_time_of_last_20_served_tokens) / active_counters)`. Alert fires when `eta <= 10 min` or `3` or fewer people ahead.
