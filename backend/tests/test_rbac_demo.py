from datetime import timedelta

from fastapi.testclient import TestClient
import jwt
import pytest
from starlette.websockets import WebSocketDisconnect

from app.config import get_settings
from app.deps import get_repo
from app.main import app
from app.repo import FakeRepository, to_iso_utc, utc_now
from app.routers.auth import get_otp_service
from app.security import create_access_token
from app.services.otp_service import OtpService


@pytest.fixture(autouse=True)
def isolated_rbac_env(monkeypatch):
    get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-for-unit-tests-only")
    monkeypatch.setenv("SUPER_ADMIN_EMAILS", "super@queuesmart.app")
    monkeypatch.setenv("ENABLE_DEMO_STAFF", "false")
    monkeypatch.setenv("DEMO_STAFF_EMAIL", "")
    monkeypatch.setenv("DEMO_STAFF_ORG_ID", "demo-branch")
    yield
    app.dependency_overrides.clear()
    get_settings.cache_clear()


def _setup_client(repo: FakeRepository, sent: list[tuple[str, str]] | None = None) -> TestClient:
    sink = sent if sent is not None else []
    otp_service = OtpService(repo=repo, sender=lambda to, otp: sink.append((to, otp)))
    app.dependency_overrides[get_repo] = lambda: repo
    app.dependency_overrides[get_otp_service] = lambda: otp_service
    return TestClient(app)


def _seed_two_branches(repo: FakeRepository) -> None:
    repo.upsert_org(
        {
            "id": "org-a",
            "name": "Branch A",
            "type": "clinic",
            "city": "Mumbai",
            "lat": 19.076,
            "lng": 72.8777,
            "radius_m": 25,
            "status": "active",
            "qr_enabled": True,
            "qr_version": 1,
        }
    )
    repo.upsert_org(
        {
            "id": "org-b",
            "name": "Branch B",
            "type": "bank",
            "city": "Pune",
            "lat": 19.1,
            "lng": 72.9,
            "radius_m": 25,
            "status": "active",
            "qr_enabled": True,
            "qr_version": 1,
        }
    )
    repo.upsert_counter(
        {
            "id": "counter-a-1",
            "org_id": "org-a",
            "service": "consult",
            "name": "Consult 1",
            "status": "active",
            "busy": False,
            "current_token_id": None,
        }
    )
    repo.upsert_counter(
        {
            "id": "counter-b-1",
            "org_id": "org-b",
            "service": "cash",
            "name": "Cash 1",
            "status": "active",
            "busy": False,
            "current_token_id": None,
        }
    )


def test_staff_login_strict_allowlist_and_expiry_enforcement():
    repo = FakeRepository()
    _seed_two_branches(repo)
    sent: list[tuple[str, str]] = []
    now = utc_now()

    repo.upsert_staff_allowlist_entry(
        {
            "email": "active.staff@example.com",
            "role": "staff",
            "org_id": "org-a",
            "status": "active",
            "created_by": "manager@example.com",
            "created_at": to_iso_utc(now),
            "updated_at": to_iso_utc(now),
            "expires_at": None,
        }
    )
    repo.upsert_staff_allowlist_entry(
        {
            "email": "disabled.staff@example.com",
            "role": "staff",
            "org_id": "org-a",
            "status": "revoked",
            "created_by": "manager@example.com",
            "created_at": to_iso_utc(now),
            "updated_at": to_iso_utc(now),
            "expires_at": None,
        }
    )
    repo.upsert_staff_allowlist_entry(
        {
            "email": "expired.staff@example.com",
            "role": "staff",
            "org_id": "org-a",
            "status": "active",
            "created_by": "manager@example.com",
            "created_at": to_iso_utc(now - timedelta(days=2)),
            "updated_at": to_iso_utc(now - timedelta(days=2)),
            "expires_at": to_iso_utc(now - timedelta(minutes=1)),
        }
    )

    with _setup_client(repo, sent) as client:
        r_unlisted = client.post(
            "/api/auth/request-otp",
            json={"email": "outsider@example.com", "portal": "staff"},
        )
        assert r_unlisted.status_code == 403
        assert r_unlisted.json()["code"] == "STAFF_NOT_ALLOWLISTED"

        assert (
            client.post("/api/auth/request-otp", json={"email": "outsider@example.com"}).status_code
            == 200
        )
        user_otp = sent[-1][1]
        r_strict_verify = client.post(
            "/api/auth/staff/verify-otp",
            json={"email": "outsider@example.com", "otp": user_otp},
        )
        assert r_strict_verify.status_code == 403
        assert r_strict_verify.json()["code"] == "STAFF_NOT_ALLOWLISTED"

        r_inactive = client.post(
            "/api/auth/request-otp",
            json={"email": "disabled.staff@example.com", "portal": "staff"},
        )
        assert r_inactive.status_code == 403
        assert r_inactive.json()["code"] == "STAFF_ACCESS_REVOKED"

        r_expired = client.post(
            "/api/auth/request-otp",
            json={"email": "expired.staff@example.com", "portal": "staff"},
        )
        assert r_expired.status_code == 403
        assert r_expired.json()["code"] == "STAFF_ACCESS_EXPIRED"

        r_req = client.post(
            "/api/auth/request-otp",
            json={"email": "ACTIVE.Staff@Example.com", "portal": "staff"},
        )
        assert r_req.status_code == 200
        staff_otp = sent[-1][1]

        r_ver = client.post(
            "/api/auth/verify-otp",
            json={
                "email": "Active.Staff@example.com",
                "otp": staff_otp,
                "portal": "staff",
            },
        )
        assert r_ver.status_code == 200
        body = r_ver.json()
        assert body["home_path"] == "/counter"
        assert body["user"] == {
            "email": "active.staff@example.com",
            "role": "staff",
            "strikes": 0,
            "org_id": "org-a",
            "is_demo": False,
        }
        claims = jwt.decode(
            body["token"],
            "test-jwt-secret-for-unit-tests-only",
            algorithms=["HS256"],
        )
        assert claims["sub"] == "active.staff@example.com"
        assert claims["role"] == "staff"
        assert claims["org_id"] == "org-a"
        assert claims["is_demo"] is False
        assert "iat" in claims and "exp" in claims


def test_org_scoping_404_and_ws_isolation():
    repo = FakeRepository()
    _seed_two_branches(repo)
    now = utc_now()

    repo.upsert_staff_allowlist_entry(
        {
            "email": "staffa@example.com",
            "role": "staff",
            "org_id": "org-a",
            "status": "active",
            "created_by": "manager@example.com",
            "created_at": to_iso_utc(now),
            "updated_at": to_iso_utc(now),
        }
    )

    staff_a_jwt = create_access_token("staffa@example.com", "staff", org_id="org-a")
    staff_a_headers = {"Authorization": f"Bearer {staff_a_jwt}"}

    with _setup_client(repo) as client:
        orgs_res = client.get("/api/orgs", headers=staff_a_headers)
        assert orgs_res.status_code == 200
        assert [o["id"] for o in orgs_res.json()] == ["org-a"]

        # Own org allowed
        assert client.get("/api/orgs/org-a/stats", headers=staff_a_headers).status_code == 200
        assert client.get("/api/orgs/org-a/counters", headers=staff_a_headers).status_code == 200
        assert client.get("/api/counter/counter-a-1/qr", headers=staff_a_headers).status_code == 200

        # Another org's resources -> 404 NOT_FOUND
        assert client.get("/api/orgs/org-b/stats", headers=staff_a_headers).status_code == 404
        assert client.get("/api/orgs/org-b/counters", headers=staff_a_headers).status_code == 404
        assert client.get("/api/counter/counter-b-1/qr", headers=staff_a_headers).status_code == 404
        assert (
            client.post("/api/counter/counter-b-1/call-next", headers=staff_a_headers).status_code
            == 404
        )

        # WS connection to wrong org closes 4403
        with pytest.raises(WebSocketDisconnect) as ws_exc:
            with client.websocket_connect(f"/ws/org-b?token={staff_a_jwt}") as ws:
                ws.receive_json()
        assert ws_exc.value.code == 4403


def test_demo_evaluator_mode_toggle_isolation_and_guards(monkeypatch):
    repo = FakeRepository()
    _seed_two_branches(repo)
    sent: list[tuple[str, str]] = []

    with _setup_client(repo, sent) as client:
        pub_off = client.get("/api/config/public")
        assert pub_off.status_code == 200
        assert pub_off.json()["demo_staff_enabled"] is False
        assert client.post("/api/auth/demo-staff").status_code == 403

        get_settings.cache_clear()
        monkeypatch.setenv("ENABLE_DEMO_STAFF", "true")
        monkeypatch.setenv("DEMO_STAFF_EMAIL", "evaluator@demo.queuesmart")
        monkeypatch.setenv("DEMO_STAFF_ORG_ID", "demo-branch")

        demo_res = client.post("/api/auth/demo-staff")
        assert demo_res.status_code == 200
        demo_body = demo_res.json()
        assert demo_body["home_path"] == "/counter"
        assert demo_body["user"]["role"] == "staff"
        assert demo_body["user"]["org_id"] == "demo-branch"
        assert demo_body["user"]["is_demo"] is True

        demo_jwt = demo_body["token"]
        demo_headers = {"Authorization": f"Bearer {demo_jwt}"}

        orgs_res = client.get("/api/orgs", headers=demo_headers)
        assert orgs_res.status_code == 200
        assert [o["id"] for o in orgs_res.json()] == ["demo-branch"]

        assert client.get("/api/orgs/demo-branch/stats", headers=demo_headers).status_code == 200
        assert (
            client.post(
                "/api/counter/counter-demo-branch-consult-1/call-next",
                headers=demo_headers,
            ).status_code
            == 200
        )

        # Blocked from real branches (404) and from every manager/super-admin route (403)
        assert client.get("/api/orgs/org-a/stats", headers=demo_headers).status_code == 404
        assert (
            client.post("/api/counter/counter-a-1/call-next", headers=demo_headers).status_code
            == 404
        )
        assert client.get("/api/manager/overview", headers=demo_headers).status_code == 403
        assert client.get("/api/super-admin/orgs", headers=demo_headers).status_code == 403

        # Turning ENABLE_DEMO_STAFF=false immediately invalidates demo JWT
        get_settings.cache_clear()
        monkeypatch.setenv("ENABLE_DEMO_STAFF", "false")
        assert client.get("/api/orgs/demo-branch/stats", headers=demo_headers).status_code == 403
