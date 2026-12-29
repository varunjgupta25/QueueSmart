from datetime import datetime, timedelta, timezone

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
            "lat": 19.076,
            "lng": 72.8777,
            "radius_m": 25,
        }
    )
    repo.upsert_org(
        {
            "id": "org-b",
            "name": "Branch B",
            "type": "bank",
            "lat": 19.1,
            "lng": 72.9,
            "radius_m": 25,
        }
    )
    repo.upsert_counter(
        {
            "id": "counter-a-1",
            "org_id": "org-a",
            "service": "consult",
            "status": "idle",
            "current_token_id": None,
        }
    )
    repo.upsert_counter(
        {
            "id": "counter-b-1",
            "org_id": "org-b",
            "service": "cash",
            "status": "idle",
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
            "active": True,
            "is_demo": False,
            "added_by": "admin@example.com",
            "created_at": to_iso_utc(now),
            "expires_at": None,
        }
    )
    repo.upsert_staff_allowlist_entry(
        {
            "email": "disabled.staff@example.com",
            "role": "staff",
            "org_id": "org-a",
            "active": False,
            "is_demo": False,
            "added_by": "admin@example.com",
            "created_at": to_iso_utc(now),
            "expires_at": None,
        }
    )
    repo.upsert_staff_allowlist_entry(
        {
            "email": "expired.staff@example.com",
            "role": "staff",
            "org_id": "org-a",
            "active": True,
            "is_demo": False,
            "added_by": "admin@example.com",
            "created_at": to_iso_utc(now - timedelta(days=2)),
            "expires_at": to_iso_utc(now - timedelta(minutes=1)),
        }
    )

    with _setup_client(repo, sent) as client:
        # Unlisted email rejected on staff OTP request & verify
        r_unlisted = client.post(
            "/api/auth/request-otp",
            json={"email": "outsider@example.com", "portal": "staff"},
        )
        assert r_unlisted.status_code == 403
        assert r_unlisted.json()["code"] == "STAFF_NOT_ALLOWLISTED"

        # Normal user request-otp works, but strict staff verify still rejects 403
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

        # Inactive allowlist entry rejected 403
        r_inactive = client.post(
            "/api/auth/request-otp",
            json={"email": "disabled.staff@example.com", "portal": "staff"},
        )
        assert r_inactive.status_code == 403
        assert r_inactive.json()["code"] == "STAFF_ACCESS_INACTIVE"

        # Expired allowlist entry rejected 403
        r_expired = client.post(
            "/api/auth/request-otp",
            json={"email": "expired.staff@example.com", "portal": "staff"},
        )
        assert r_expired.status_code == 403
        assert r_expired.json()["code"] == "STAFF_ACCESS_EXPIRED"

        # Mixed-case active allowlisted staff email succeeds and mints full claims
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


def test_org_id_scoping_and_admin_allowlist_crud():
    repo = FakeRepository()
    _seed_two_branches(repo)
    now = utc_now()

    repo.upsert_staff_allowlist_entry(
        {
            "email": "root.admin@example.com",
            "role": "admin",
            "org_id": "org-a",
            "active": True,
            "is_demo": False,
            "added_by": "seed",
            "created_at": to_iso_utc(now),
            "expires_at": None,
        }
    )

    admin_headers = {
        "Authorization": f"Bearer {create_access_token('root.admin@example.com', 'admin', org_id='org-a')}"
    }
    normal_headers = {
        "Authorization": f"Bearer {create_access_token('cust@example.com', 'user')}"
    }

    with _setup_client(repo) as client:
        # Non-admin blocked from /api/admin/staff
        assert client.get("/api/admin/staff", headers=normal_headers).status_code == 403

        # Admin adds branch-A staff with future expires_at
        future_exp = to_iso_utc(now + timedelta(days=2))
        add_res = client.post(
            "/api/admin/staff",
            headers=admin_headers,
            json={
                "email": "StaffA@Example.com",
                "role": "staff",
                "org_id": "org-a",
                "expires_at": future_exp,
            },
        )
        assert add_res.status_code == 201
        assert add_res.json()["email"] == "staffa@example.com"
        assert add_res.json()["org_id"] == "org-a"
        assert add_res.json()["added_by"] == "root.admin@example.com"

        list_res = client.get("/api/admin/staff", headers=admin_headers)
        assert list_res.status_code == 200
        assert len(list_res.json()) == 2

        staff_a_jwt = create_access_token("staffa@example.com", "staff", org_id="org-a")
        staff_a_headers = {"Authorization": f"Bearer {staff_a_jwt}"}

        # Non-admin staff cannot call admin endpoints
        assert client.get("/api/admin/staff", headers=staff_a_headers).status_code == 403

        # Scoped staff sees only org-a in GET /api/orgs
        orgs_res = client.get("/api/orgs", headers=staff_a_headers)
        assert orgs_res.status_code == 200
        assert [o["id"] for o in orgs_res.json()] == ["org-a"]

        # Scoped staff allowed on org-a, rejected 403 on org-b & counter-b-1
        assert client.get("/api/orgs/org-a/stats", headers=staff_a_headers).status_code == 200
        assert client.get("/api/orgs/org-a/counters", headers=staff_a_headers).status_code == 200
        assert client.get("/api/orgs/org-b/stats", headers=staff_a_headers).status_code == 403
        assert client.get("/api/orgs/org-b/counters", headers=staff_a_headers).status_code == 403
        assert client.get("/api/orgs/org-b/qr", headers=staff_a_headers).status_code == 403
        assert (
            client.post("/api/counter/counter-b-1/call-next", headers=staff_a_headers).status_code
            == 403
        )

        # WS connection to wrong org closes 4403
        with pytest.raises(WebSocketDisconnect) as ws_exc:
            with client.websocket_connect(f"/ws/org-b?token={staff_a_jwt}") as ws:
                ws.receive_json()
        assert ws_exc.value.code == 4403

        # Admin cannot revoke self
        self_revoke = client.patch(
            "/api/admin/staff/root.admin@example.com",
            headers=admin_headers,
            json={"active": False},
        )
        assert self_revoke.status_code == 409

        # Admin revokes staffa@example.com -> immediate 403 on existing JWT
        revoke_res = client.patch(
            "/api/admin/staff/staffa@example.com",
            headers=admin_headers,
            json={"active": False},
        )
        assert revoke_res.status_code == 200
        assert revoke_res.json()["active"] is False
        assert client.get("/api/orgs/org-a/stats", headers=staff_a_headers).status_code == 403


def test_demo_evaluator_mode_toggle_isolation_and_guards(monkeypatch):
    repo = FakeRepository()
    _seed_two_branches(repo)
    sent: list[tuple[str, str]] = []

    with _setup_client(repo, sent) as client:
        # Disabled by default
        pub_off = client.get("/api/config/public")
        assert pub_off.status_code == 200
        assert pub_off.json() == {
            "demo_staff_enabled": False,
            "demo_staff_org_id": "demo-branch",
            "demo_staff_email": None,
        }
        assert client.post("/api/auth/demo-staff").status_code == 403

        # Enable demo mode
        get_settings.cache_clear()
        monkeypatch.setenv("ENABLE_DEMO_STAFF", "true")
        monkeypatch.setenv("DEMO_STAFF_EMAIL", "evaluator@demo.queuesmart")
        monkeypatch.setenv("DEMO_STAFF_ORG_ID", "demo-branch")

        pub_on = client.get("/api/config/public")
        assert pub_on.status_code == 200
        assert pub_on.json() == {
            "demo_staff_enabled": True,
            "demo_staff_org_id": "demo-branch",
            "demo_staff_email": "evaluator@demo.queuesmart",
        }

        demo_res = client.post("/api/auth/demo-staff")
        assert demo_res.status_code == 200
        demo_body = demo_res.json()
        assert demo_body["user"]["role"] == "staff"
        assert demo_body["user"]["org_id"] == "demo-branch"
        assert demo_body["user"]["is_demo"] is True

        demo_jwt = demo_body["token"]
        demo_headers = {"Authorization": f"Bearer {demo_jwt}"}

        # Auto-ensured isolated demo-branch exists; production branches hidden
        orgs_res = client.get("/api/orgs", headers=demo_headers)
        assert orgs_res.status_code == 200
        assert [o["id"] for o in orgs_res.json()] == ["demo-branch"]

        # Full queue dashboard/counter flow works on demo-branch
        stats_res = client.get("/api/orgs/demo-branch/stats", headers=demo_headers)
        assert stats_res.status_code == 200
        assert stats_res.json()["per_counter"]

        call_res = client.post(
            "/api/counter/counter-demo-branch-consult-1/call-next",
            headers=demo_headers,
        )
        assert call_res.status_code == 200

        # Blocked from real branches, admin endpoints, and staff add/remove
        assert client.get("/api/orgs/org-a/stats", headers=demo_headers).status_code == 403
        assert client.post("/api/counter/counter-a-1/call-next", headers=demo_headers).status_code == 403
        assert client.get("/api/admin/staff", headers=demo_headers).status_code == 403
        assert (
            client.post(
                "/api/orgs/demo-branch/staff",
                headers=demo_headers,
                json={"email": "new@demo.app", "role": "staff"},
            ).status_code
            == 403
        )

        # Turning ENABLE_DEMO_STAFF=false immediately invalidates demo JWT
        get_settings.cache_clear()
        monkeypatch.setenv("ENABLE_DEMO_STAFF", "false")
        assert client.get("/api/orgs/demo-branch/stats", headers=demo_headers).status_code == 403
