# QueueSmart

QueueSmart is a verified virtual-queue and check-in **software platform** used by participating organizations (such as banks, clinics, government offices, and other service centers) to reduce physical waiting lines. **QueueSmart is not a bank, financial institution, or underlying service provider**, and it never collects bank account numbers, card details, PINs, or financial transactions.

## Architecture

- **Backend (`backend/`):** Python FastAPI, Firebase Firestore (`FirestoreRepository` + `FakeRepository` for tests), email-OTP + HS256 JWT authentication, WebSocket room broadcasting (`/ws/{org_id}`), rolling-average wait-time estimator, and a 2-minute no-show grace timer.
- **Frontend (`frontend/`):** React, React Router, Vite, Tailwind CSS, `html5-qrcode` camera scanner, `qrcode.react` kiosk display, and real-time WebSocket client (with mock fallback controlled by `VITE_USE_MOCKS`).
- **Deployment (`render.yaml`, `frontend/vercel.json`):** Configured for Render (`uvicorn app.main:app --host 0.0.0.0 --port $PORT`, health check `/api/health`) and Vercel SPA routing (`/(.*)` → `/index.html`).

## QR Check-In & Branch-Pinned 25m Geofence

- **Signed `QS1:` Payloads:** Entrance QR codes use `QS1:<base64url>.<hmac>` tokens signed with `QR_SIGNING_SECRET` (fallback `JWT_SECRET`), embedding `org_id`, branch `(lat, lng)`, `radius_m` (`25m` default via `QR_GEOFENCE_RADIUS_METERS`), `nonce`, `iat`, and `exp`.
- **On-Premise Verification:** Both `POST /api/orgs/qr/lookup` and `POST /api/queue/join` enforce Haversine distance (`<= 25m`), `QR_TTL_SECONDS` (`60s`) + `QR_GRACE_SECONDS` (`20s`), `QR_MAX_ACCURACY_METERS`, and single-use/replay tracking in `qr_nonces`.
- **In-App Scanning:** `UserCheckInPage` validates the `QS1:` prefix inside the app before requesting lookup/join and keeps camera scanning decoupled from GPS errors.

## Legal & Trust Routes (DPDP Act 2023 / Rules 2025)

All legal pages are accessible without authentication and covered by `frontend/vercel.json` SPA rewrites:
- `/privacy` — Privacy Policy (effective December 27, 2026; data scope, `25m` check-in GPS, on-device-only camera scanning, retention, processors, DPDP rights, Grievance Officer contact)
- `/cookies` — Cookie & Storage Policy (essential `localStorage` / `sessionStorage` only, zero tracking or ad cookies)
- `/terms` — Terms of Service (fair use, no GPS spoofing/QR replay, branch discretion over counters)

## Local Development

### Backend
```powershell
cd backend
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
# Optional: seed demo org/counters (pass --overwrite-org to reset coordinates & 25m radius)
.\.venv\Scripts\python.exe scripts/seed.py --overwrite-org
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Run backend tests:
```powershell
cd backend
$env:PYTHONPATH="."; .\.venv\Scripts\python.exe -m pytest -v
```

### Frontend
```powershell
cd frontend
npm install
npm run dev
```

Run frontend tests and production build:
```powershell
cd frontend
npm test
npm run build
```
