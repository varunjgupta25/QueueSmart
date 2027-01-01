from datetime import timedelta

from fastapi.testclient import TestClient
import pytest

from app.config import get_settings
from app.deps import get_repo
from app.engine import queue_engine
from app.main import app
from app.repo import FakeRepository, utc_now
from app.security import create_access_token
from scripts.seed import SEED_ORG, seed_database


@pytest.fixture(autouse=True)
def isolated_counter_mgmt_env(monkeypatch):
    get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-for-unit-tests-only")
    yield
    app.dependency_overrides.clear()
    get_settings.cache_clear()


def _auth(email: str, role: str = "user", org_id: str | None = None) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(email, role, org_id=org_id)}"}


def test_manager_create_counter_auth_slug_duplicate_and_ws_broadcast():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    manager_jwt = create_access_token("staff@queuesmart.test", "manager", org_id=SEED_ORG["id"])
    manager_headers = {"Authorization": f"Bearer {manager_jwt}"}
    user_headers = _auth("u1@test.com", "user")

    with TestClient(app) as client:
        assert client.post("/api/manager/counters", json={"service": "cash", "name": "Desk 1"}).status_code == 401
        assert (
            client.post(
                "/api/manager/counters",
                headers=user_headers,
                json={"service": "cash", "name": "Desk 1"},
            ).status_code
            == 403
        )

        with client.websocket_connect(f"/ws/{SEED_ORG['id']}?token={manager_jwt}") as ws:
            assert ws.receive_json()["event"] == "hello"

            r1 = client.post(
                "/api/manager/counters",
                headers=manager_headers,
                json={"service": "cash", "name": "Express Cash"},
            )
            assert r1.status_code == 201
            c1 = r1.json()
            assert c1["id"] == "counter-mumbai-main-cash-1"
            assert c1["service"] == "cash"
            assert c1["name"] == "Express Cash"
            assert c1["status"] == "active"
            assert ws.receive_json()["event"] == "queue_update"

            r2 = client.post(
                "/api/manager/counters",
                headers=manager_headers,
                json={"service": "cash", "counter_id": "cash-desk-2", "name": "Desk 2"},
            )
            assert r2.status_code == 201
            assert r2.json()["id"] == "cash-desk-2"
            assert ws.receive_json()["event"] == "queue_update"

            dup = client.post(
                "/api/manager/counters",
                headers=manager_headers,
                json={"service": "cash", "counter_id": "cash-desk-2", "name": "Desk 2"},
            )
            assert dup.status_code == 409
            assert dup.json()["code"] == "COUNTER_EXISTS"


def test_drop_counter_409_when_serving_preserves_stats_and_recalculates_eta():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    t0 = utc_now().replace(microsecond=0)
    for i in range(3):
        repo.create_token_atomic(f"hist{i}@test.com", SEED_ORG["id"], "cash", t0)
        queue_engine.call_next(repo, "counter-mumbai-cash-1", now=lambda: t0)
        queue_engine.complete_counter(
            repo, "counter-mumbai-cash-1", now=lambda: t0 + timedelta(seconds=120)
        )

    manager_jwt = create_access_token("staff@queuesmart.test", "manager", org_id=SEED_ORG["id"])
    manager_headers = {"Authorization": f"Bearer {manager_jwt}"}

    with TestClient(app) as client:
        created = client.post(
            "/api/manager/counters",
            headers=manager_headers,
            json={"service": "cash", "counter_id": "counter-mumbai-cash-2", "name": "Cash Desk 2"},
        )
        assert created.status_code == 201

        qr = client.get("/api/manager/qr", headers=manager_headers).json()["qr_token"]

        for idx in (1, 2):
            res = client.post(
                "/api/queue/join",
                headers=_auth(f"u{idx}@test.com"),
                json={
                    "org_id": SEED_ORG["id"],
                    "service": "cash",
                    "lat": SEED_ORG["lat"],
                    "lng": SEED_ORG["lng"],
                    "qr_token": qr,
                },
            )
            assert res.status_code == 200

        stats_before = client.get("/api/manager/overview", headers=manager_headers).json()
        cash_before = next(s for s in stats_before["per_service"] if s["service"] == "cash")
        assert cash_before["active_counters"] == 2
        assert cash_before["estimated_wait_seconds"] == 120

        called = client.post(
            "/api/counter/counter-mumbai-cash-2/call-next", headers=manager_headers
        )
        assert called.status_code == 200

        blocked = client.delete(
            "/api/manager/counters/counter-mumbai-cash-2",
            headers=manager_headers,
        )
        assert blocked.status_code == 409
        assert blocked.json()["code"] == "COUNTER_BUSY"

        doc_id = repo.counters["counter-mumbai-cash-2"]["current_token_id"]
        repo.tokens[doc_id]["status"] = "serving"
        blocked_serving = client.delete(
            "/api/manager/counters/counter-mumbai-cash-2",
            headers=manager_headers,
        )
        assert blocked_serving.status_code == 409
        assert blocked_serving.json()["code"] == "COUNTER_BUSY"

        assert (
            client.post(
                "/api/counter/counter-mumbai-cash-2/complete", headers=manager_headers
            ).status_code
            == 200
        )

        with client.websocket_connect(f"/ws/{SEED_ORG['id']}?token={manager_jwt}") as ws:
            assert ws.receive_json()["event"] == "hello"
            dropped = client.delete(
                "/api/manager/counters/counter-mumbai-cash-2",
                headers=manager_headers,
            )
            assert dropped.status_code == 200
            assert dropped.json() == {"ok": True}
            ws_msg = ws.receive_json()
            assert ws_msg["event"] == "queue_update"
            assert ws_msg["service"] == "cash"

        active_counters = client.get(
            f"/api/orgs/{SEED_ORG['id']}/counters", headers=manager_headers
        ).json()
        assert "counter-mumbai-cash-2" not in [c["id"] for c in active_counters]
        assert len(repo.get_service_stats(SEED_ORG["id"], "cash")["recent_durations"]) == 3

        stats_after = client.get("/api/manager/overview", headers=manager_headers).json()
        assert stats_after["served_today"] >= 4
        cash_after = next(s for s in stats_after["per_service"] if s["service"] == "cash")
        assert cash_after["active_counters"] == 1
        assert cash_after["waiting"] == 1
        assert cash_after["estimated_wait_seconds"] == 120


def test_qr_lookup_returns_branch_services_counters_and_rejects_paused_qr():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    manager_headers = _auth("staff@queuesmart.test", "manager", SEED_ORG["id"])
    user_headers = _auth("customer@test.com", "user")

    with TestClient(app) as client:
        qr_token = client.get("/api/manager/qr", headers=manager_headers).json()["qr_token"]

        bad_qr = client.post(
            "/api/orgs/qr/lookup",
            headers=user_headers,
            json={"qr_token": "QS1:bad", "lat": SEED_ORG["lat"], "lng": SEED_ORG["lng"]},
        )
        assert bad_qr.status_code == 403
        assert bad_qr.json()["code"] == "QR_INVALID"

        far_res = client.post(
            "/api/orgs/qr/lookup",
            headers=user_headers,
            json={"qr_token": qr_token, "lat": 19.200, "lng": 72.900},
        )
        assert far_res.status_code == 403
        assert far_res.json()["code"] == "OUT_OF_RANGE"

        ok_res = client.post(
            "/api/orgs/qr/lookup",
            headers=user_headers,
            json={"qr_token": qr_token, "lat": SEED_ORG["lat"], "lng": SEED_ORG["lng"]},
        )
        assert ok_res.status_code == 200
        body = ok_res.json()
        assert body["org_id"] == SEED_ORG["id"]
        assert body["name"] == SEED_ORG["name"]
        assert body["presence"] == "verified"
        assert len(body["services"]) == 3
        cash = next(s for s in body["services"] if s["service"] == "cash")
        assert cash["waiting"] == 0
        assert cash["counters"] == [
            {"id": "counter-mumbai-cash-1", "label": "Cash Desk 1", "status": "idle"}
        ]

        join_res = client.post(
            "/api/queue/join",
            headers=user_headers,
            json={
                "org_id": body["org_id"],
                "service": "cash",
                "lat": SEED_ORG["lat"],
                "lng": SEED_ORG["lng"],
                "qr_token": qr_token,
            },
        )
        assert join_res.status_code == 200
        assert join_res.json()["status"] == "waiting"

        info_res = client.get(
            f"/api/orgs/{SEED_ORG['id']}/check-in-info", headers=user_headers
        )
        assert info_res.status_code == 200
        cash_after = next(s for s in info_res.json()["services"] if s["service"] == "cash")
        assert cash_after["waiting"] == 1
        assert cash_after["estimated_wait_minutes"] == 3


def test_created_counter_appears_immediately_on_qr_lookup_and_check_in_info():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    manager_headers = _auth("staff@queuesmart.test", "manager", SEED_ORG["id"])
    user_headers = _auth("scanner@test.com", "user")

    with TestClient(app) as client:
        created = client.post(
            "/api/manager/counters",
            headers=manager_headers,
            json={"service": "account", "name": "Express Account Desk"},
        )
        assert created.status_code == 201
        created_id = created.json()["id"]

        qr_token = client.get("/api/manager/qr", headers=manager_headers).json()["qr_token"]

        lookup_res = client.post(
            "/api/orgs/qr/lookup",
            headers=user_headers,
            json={"qr_token": qr_token, "lat": SEED_ORG["lat"], "lng": SEED_ORG["lng"]},
        )
        assert lookup_res.status_code == 200
        services = lookup_res.json()["services"]
        account = next((s for s in services if s["service"] == "account"), None)
        assert account is not None
        assert account["counters"] == [
            {"id": created_id, "label": "Express Account Desk", "status": "idle"}
        ]
