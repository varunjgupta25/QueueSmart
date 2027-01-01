from concurrent.futures import ThreadPoolExecutor
import threading

from fastapi.testclient import TestClient
import pytest

from app.config import get_settings
from app.deps import get_repo
from app.engine import queue_engine
from app.main import app
from app.repo import FakeRepository
from app.security import create_access_token
from scripts.seed import SEED_ORG, seed_database


@pytest.fixture(autouse=True)
def isolated_queue_env(monkeypatch):
    get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-for-unit-tests-only")
    yield
    app.dependency_overrides.clear()
    get_settings.cache_clear()


def _auth_header(email: str, role: str = "user") -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(email, role)}"}


def test_orgs_and_services_endpoints_match_contract():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    with TestClient(app) as client:
        orgs_res = client.get("/api/orgs", headers=_auth_header("u1@test.com"))
        assert orgs_res.status_code == 200
        assert orgs_res.json() == [
            {
                "id": SEED_ORG["id"],
                "name": SEED_ORG["name"],
                "type": SEED_ORG["type"],
                "city": SEED_ORG["city"],
                "lat": SEED_ORG["lat"],
                "lng": SEED_ORG["lng"],
                "radius_m": SEED_ORG["radius_m"],
                "status": "active",
            }
        ]

        svc_res = client.get(
            f"/api/orgs/{SEED_ORG['id']}/services",
            headers=_auth_header("u1@test.com"),
        )
        assert svc_res.status_code == 200
        assert svc_res.json() == [
            {"service": "cash", "waiting": 0, "eta_minutes": 0},
            {"service": "loan", "waiting": 0, "eta_minutes": 0},
            {"service": "kyc", "waiting": 0, "eta_minutes": 0},
        ]

        missing_res = client.get(
            "/api/orgs/does-not-exist/services",
            headers=_auth_header("u1@test.com"),
        )
        assert missing_res.status_code == 404
        assert missing_res.json()["code"] == "ORG_NOT_FOUND"


def test_queue_join_me_leave_and_duplicate_join_409():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    u1_headers = _auth_header("u1@test.com")
    u2_headers = _auth_header("u2@test.com")

    with TestClient(app) as client:
        assert client.get("/api/queue/me", headers=u1_headers).json() is None

        qr_token = queue_engine.get_manager_qr(repo, SEED_ORG["id"])["qr_token"]

        bad_org = client.post(
            "/api/queue/join",
            headers=u1_headers,
            json={"org_id": "unknown", "service": "cash", "lat": 19.076, "lng": 72.8777, "qr_token": qr_token},
        )
        assert bad_org.status_code == 403
        assert bad_org.json()["code"] == "QR_INVALID"

        bad_svc = client.post(
            "/api/queue/join",
            headers=u1_headers,
            json={"org_id": SEED_ORG["id"], "service": "forex", "lat": 19.076, "lng": 72.8777, "qr_token": qr_token},
        )
        assert bad_svc.status_code == 404
        assert bad_svc.json()["code"] == "SERVICE_NOT_FOUND"

        join1 = client.post(
            "/api/queue/join",
            headers=u1_headers,
            json={"org_id": SEED_ORG["id"], "service": "cash", "lat": SEED_ORG["lat"], "lng": SEED_ORG["lng"], "qr_token": qr_token},
        )
        assert join1.status_code == 200
        tok1 = join1.json()
        assert set(tok1.keys()) == {
            "id",
            "user_email",
            "org_id",
            "service",
            "number",
            "status",
            "position",
            "eta_minutes",
            "counter",
            "presence",
            "joined_at",
        }
        assert tok1["number"] == 1
        assert tok1["status"] == "waiting"
        assert tok1["position"] == 1
        assert tok1["eta_minutes"] == 0
        assert tok1["counter"] is None
        assert tok1["presence"] == "verified"

        dup_join = client.post(
            "/api/queue/join",
            headers=u1_headers,
            json={"org_id": SEED_ORG["id"], "service": "loan", "lat": SEED_ORG["lat"], "lng": SEED_ORG["lng"], "qr_token": qr_token},
        )
        assert dup_join.status_code == 409
        assert dup_join.json()["code"] == "ALREADY_IN_QUEUE"

        join2 = client.post(
            "/api/queue/join",
            headers=u2_headers,
            json={"org_id": SEED_ORG["id"], "service": "cash", "lat": SEED_ORG["lat"], "lng": SEED_ORG["lng"], "qr_token": qr_token},
        )
        assert join2.status_code == 200
        tok2 = join2.json()
        assert tok2["number"] == 2
        assert tok2["position"] == 2
        assert tok2["eta_minutes"] == 3

        me2 = client.get("/api/queue/me", headers=u2_headers)
        assert me2.status_code == 200
        assert me2.json()["position"] == 2
        assert me2.json()["eta_minutes"] == 3

        svcs = client.get(f"/api/orgs/{SEED_ORG['id']}/services", headers=u1_headers).json()
        cash_svc = next(item for item in svcs if item["service"] == "cash")
        assert cash_svc == {"service": "cash", "waiting": 2, "eta_minutes": 6}

        leave1 = client.post("/api/queue/leave", headers=u1_headers)
        assert leave1.status_code == 200
        assert leave1.json() == {"ok": True}

        assert client.get("/api/queue/me", headers=u1_headers).json() is None
        me2_after = client.get("/api/queue/me", headers=u2_headers).json()
        assert me2_after["position"] == 1
        assert me2_after["eta_minutes"] == 0

        leave_again = client.post("/api/queue/leave", headers=u1_headers)
        assert leave_again.status_code == 404
        assert leave_again.json()["code"] == "NO_ACTIVE_TOKEN"


def test_concurrent_joins_allocate_distinct_token_numbers():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    qr_token = queue_engine.get_manager_qr(repo, SEED_ORG["id"])["qr_token"]
    barrier = threading.Barrier(2)
    payload = {
        "org_id": SEED_ORG["id"],
        "service": "cash",
        "lat": SEED_ORG["lat"],
        "lng": SEED_ORG["lng"],
        "qr_token": qr_token,
    }

    with TestClient(app) as client:
        def _join(email: str):
            headers = _auth_header(email)
            barrier.wait(timeout=5)
            return client.post("/api/queue/join", headers=headers, json=payload)

        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(_join, "c1@test.com")
            f2 = pool.submit(_join, "c2@test.com")
            r1 = f1.result()
            r2 = f2.result()

    assert r1.status_code == 200
    assert r2.status_code == 200
    numbers = {r1.json()["number"], r2.json()["number"]}
    assert numbers == {1, 2}


def test_seed_database_is_idempotent():
    repo = FakeRepository()
    seed_database(repo)
    seed_database(repo)

    assert len(repo.orgs) == 1
    assert len(repo.counters) == 3
    assert {c["service"] for c in repo.counters.values()} == {"cash", "loan", "kyc"}
    assert len(repo.users) == 1
    assert repo.get_user("staff@queuesmart.test")["role"] == "staff"
