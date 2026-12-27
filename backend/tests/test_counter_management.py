from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
import pytest

from app.config import get_settings
from app.deps import get_repo
from app.engine import queue_engine
from app.main import app
from app.repo import FakeRepository, utc_now
from app.security import create_access_token, create_qr_token
from scripts.seed import SEED_ORG, seed_database


@pytest.fixture(autouse=True)
def isolated_counter_mgmt_env(monkeypatch):
    get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-for-unit-tests-only")
    yield
    app.dependency_overrides.clear()
    get_settings.cache_clear()


def _auth(email: str, role: str = "user") -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(email, role)}"}


def test_create_counter_auth_slug_duplicate_and_ws_broadcast():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    staff_jwt = create_access_token("staff@queuesmart.test", "staff")
    staff_headers = _auth("staff@queuesmart.test", "staff")
    user_headers = _auth("u1@test.com", "user")

    with TestClient(app) as client:
        assert (
            client.post(
                f"/api/orgs/{SEED_ORG['id']}/counters", json={"service": "cash"}
            ).status_code
            == 401
        )
        assert (
            client.post(
                f"/api/orgs/{SEED_ORG['id']}/counters",
                headers=user_headers,
                json={"service": "cash"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                "/api/orgs/missing-org/counters",
                headers=staff_headers,
                json={"service": "cash"},
            ).status_code
            == 404
        )

        with client.websocket_connect(f"/ws/{SEED_ORG['id']}?token={staff_jwt}") as ws:
            assert ws.receive_json()["event"] == "hello"

            # Auto-generated counter_id
            r1 = client.post(
                f"/api/orgs/{SEED_ORG['id']}/counters",
                headers=staff_headers,
                json={"service": "cash", "label": "Express Cash"},
            )
            assert r1.status_code == 201
            c1 = r1.json()
            assert c1 == {
                "id": "counter-mumbai-main-cash-1",
                "service": "cash",
                "status": "idle",
                "label": "Express Cash",
            }
            assert ws.receive_json()["event"] == "queue_update"

            # Explicit counter_id + duplicate guard
            r2 = client.post(
                f"/api/orgs/{SEED_ORG['id']}/counters",
                headers=staff_headers,
                json={"service": "cash", "counter_id": "cash-desk-2"},
            )
            assert r2.status_code == 201
            assert r2.json()["id"] == "cash-desk-2"
            assert ws.receive_json()["event"] == "queue_update"

            dup = client.post(
                f"/api/orgs/{SEED_ORG['id']}/counters",
                headers=staff_headers,
                json={"service": "cash", "counter_id": "cash-desk-2"},
            )
            assert dup.status_code == 409
            assert dup.json()["code"] == "COUNTER_EXISTS"


def test_drop_counter_409_when_serving_preserves_stats_and_recalculates_eta():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    t0 = utc_now().replace(microsecond=0)
    # Record 3 valid 120s completions on cash so rolling average = 120s
    for i in range(3):
        repo.create_token_atomic(f"hist{i}@test.com", SEED_ORG["id"], "cash", t0)
        queue_engine.call_next(repo, "counter-mumbai-cash-1", now=lambda: t0)
        queue_engine.complete_counter(
            repo, "counter-mumbai-cash-1", now=lambda: t0 + timedelta(seconds=120)
        )

    staff_headers = _auth("staff@queuesmart.test", "staff")
    staff_jwt = create_access_token("staff@queuesmart.test", "staff")

    with TestClient(app) as client:
        # Add a second cash counter -> 2 active counters
        created = client.post(
            f"/api/orgs/{SEED_ORG['id']}/counters",
            headers=staff_headers,
            json={"service": "cash", "counter_id": "counter-mumbai-cash-2"},
        )
        assert created.status_code == 201

        qr = client.get(
            f"/api/orgs/{SEED_ORG['id']}/qr", headers=staff_headers
        ).json()["qr_token"]

        # Join 2 waiting cash customers -> with 2 counters and 120s avg, waiting=2 -> 120s (2 min)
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

        stats_before = client.get(
            f"/api/orgs/{SEED_ORG['id']}/stats", headers=staff_headers
        ).json()
        cash_before = next(
            s for s in stats_before["per_service"] if s["service"] == "cash"
        )
        assert cash_before["active_counters"] == 2
        assert cash_before["estimated_wait_seconds"] == 120

        # Call u1 onto counter-mumbai-cash-2 -> dropping it must return 409 COUNTER_BUSY
        called = client.post(
            "/api/counter/counter-mumbai-cash-2/call-next", headers=staff_headers
        )
        assert called.status_code == 200

        blocked = client.delete(
            f"/api/orgs/{SEED_ORG['id']}/counters/counter-mumbai-cash-2",
            headers=staff_headers,
        )
        assert blocked.status_code == 409
        assert blocked.json()["code"] == "COUNTER_BUSY"

        # Simulate 'serving' status too -> still 409 COUNTER_BUSY
        doc_id = repo.counters["counter-mumbai-cash-2"]["current_token_id"]
        repo.tokens[doc_id]["status"] = "serving"
        blocked_serving = client.delete(
            f"/api/orgs/{SEED_ORG['id']}/counters/counter-mumbai-cash-2",
            headers=staff_headers,
        )
        assert blocked_serving.status_code == 409
        assert blocked_serving.json()["code"] == "COUNTER_BUSY"

        # Complete token -> now drop succeeds and emits WS queue_update
        assert (
            client.post(
                "/api/counter/counter-mumbai-cash-2/complete", headers=staff_headers
            ).status_code
            == 200
        )

        with client.websocket_connect(f"/ws/{SEED_ORG['id']}?token={staff_jwt}") as ws:
            assert ws.receive_json()["event"] == "hello"
            dropped = client.delete(
                f"/api/orgs/{SEED_ORG['id']}/counters/counter-mumbai-cash-2",
                headers=staff_headers,
            )
            assert dropped.status_code == 200
            assert dropped.json() == {"ok": True}
            ws_msg = ws.receive_json()
            assert ws_msg["event"] == "queue_update"
            assert ws_msg["service"] == "cash"

        # Dropped counter excluded from /counters dropdown, historical stats preserved
        active_counters = client.get(
            f"/api/orgs/{SEED_ORG['id']}/counters", headers=staff_headers
        ).json()
        assert "counter-mumbai-cash-2" not in [c["id"] for c in active_counters]
        assert len(repo.get_service_stats(SEED_ORG["id"], "cash")["recent_durations"]) == 3

        stats_after = client.get(
            f"/api/orgs/{SEED_ORG['id']}/stats", headers=staff_headers
        ).json()
        assert stats_after["served_today"] >= 4
        cash_after = next(
            s for s in stats_after["per_service"] if s["service"] == "cash"
        )
        assert cash_after["active_counters"] == 1
        assert cash_after["waiting"] == 1
        assert cash_after["estimated_wait_seconds"] == 120


def test_qr_lookup_returns_branch_services_counters_and_enforces_qr_geofence():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    staff_headers = _auth("staff@queuesmart.test", "staff")
    user_headers = _auth("customer@test.com", "user")

    with TestClient(app) as client:
        qr_token = client.get(
            f"/api/orgs/{SEED_ORG['id']}/qr", headers=staff_headers
        ).json()["qr_token"]

        # Invalid QR -> 403 INVALID_QR
        bad_qr = client.post(
            "/api/orgs/qr/lookup",
            headers=user_headers,
            json={"qr_token": "QS.123.bad", "lat": SEED_ORG["lat"], "lng": SEED_ORG["lng"]},
        )
        assert bad_qr.status_code == 403
        assert bad_qr.json()["code"] == "INVALID_QR"

        # Expired QR -> 403 EXPIRED_QR
        expired_qr = create_qr_token(
            SEED_ORG["id"],
            expires_at_ts=int((utc_now() - timedelta(seconds=60)).timestamp()),
            secret="test-jwt-secret-for-unit-tests-only",
        )
        exp_res = client.post(
            "/api/orgs/qr/lookup",
            headers=user_headers,
            json={"qr_token": expired_qr, "lat": SEED_ORG["lat"], "lng": SEED_ORG["lng"]},
        )
        assert exp_res.status_code == 403
        assert exp_res.json()["code"] == "EXPIRED_QR"

        # Far coordinates -> 403 OUT_OF_RANGE
        far_res = client.post(
            "/api/orgs/qr/lookup",
            headers=user_headers,
            json={"qr_token": qr_token, "lat": 19.200, "lng": 72.900},
        )
        assert far_res.status_code == 403
        assert far_res.json()["code"] == "OUT_OF_RANGE"

        # Valid QR + inside geofence -> branch metadata, services, counters, wait times
        ok_res = client.post(
            "/api/orgs/qr/lookup",
            headers=user_headers,
            json={"qr_token": qr_token, "lat": SEED_ORG["lat"], "lng": SEED_ORG["lng"]},
        )
        assert ok_res.status_code == 200
        body = ok_res.json()
        assert body["org_id"] == SEED_ORG["id"]
        assert body["name"] == SEED_ORG["name"]
        assert len(body["services"]) == 3
        cash = next(s for s in body["services"] if s["service"] == "cash")
        assert cash["waiting"] == 0
        assert cash["counters"] == [{"id": "counter-mumbai-cash-1", "label": None, "status": "idle"}]
        assert "estimated_wait_seconds" in cash
        assert "estimated_wait_minutes" in cash
        assert "avg_service_seconds" in cash
        assert body["verified_qr_token"]

        # Join immediately with the verified QR token from lookup without re-scanning
        join_res = client.post(
            "/api/queue/join",
            headers=user_headers,
            json={
                "org_id": body["org_id"],
                "service": "cash",
                "lat": SEED_ORG["lat"],
                "lng": SEED_ORG["lng"],
                "qr_token": body["verified_qr_token"],
            },
        )
        assert join_res.status_code == 200
        assert join_res.json()["status"] == "waiting"

        # Check-in info endpoint reflects waiting=1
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

    staff_headers = _auth("staff@queuesmart.test", "staff")
    user_headers = _auth("scanner@test.com", "user")

    with TestClient(app) as client:
        # Create a brand-new service counter right before customer scans QR
        created = client.post(
            f"/api/orgs/{SEED_ORG['id']}/counters",
            headers=staff_headers,
            json={"service": "account", "label": "Express Account Desk"},
        )
        assert created.status_code == 201
        created_id = created.json()["id"]

        qr_token = client.get(
            f"/api/orgs/{SEED_ORG['id']}/qr", headers=staff_headers
        ).json()["qr_token"]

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

        info_res = client.get(
            f"/api/orgs/{SEED_ORG['id']}/check-in-info", headers=user_headers
        )
        assert info_res.status_code == 200
        account_info = next(
            (s for s in info_res.json()["services"] if s["service"] == "account"), None
        )
        assert account_info is not None
        assert any(c["id"] == created_id for c in account_info["counters"])


def test_staff_crud_immediate_auth_revocation_env_fallback_and_last_manager_guard(
    monkeypatch,
):
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    manager_headers = _auth("staff@queuesmart.test", "staff")
    alice_jwt_headers = _auth("alice@bank.com", "staff")

    with TestClient(app) as client:
        # Initial list shows seeded manager
        r_list = client.get(
            f"/api/orgs/{SEED_ORG['id']}/staff", headers=manager_headers
        )
        assert r_list.status_code == 200
        emails = [m["email"] for m in r_list.json()]
        assert "staff@queuesmart.test" in emails

        # Cannot remove last remaining manager
        r_last = client.delete(
            f"/api/orgs/{SEED_ORG['id']}/staff/staff@queuesmart.test",
            headers=manager_headers,
        )
        assert r_last.status_code == 409
        assert r_last.json()["code"] == "LAST_MANAGER"

        # Add staff email -> normalized lowercase, duplicate rejected
        r_add = client.post(
            f"/api/orgs/{SEED_ORG['id']}/staff",
            headers=manager_headers,
            json={"email": "Alice@Bank.com", "role": "staff"},
        )
        assert r_add.status_code == 201
        assert r_add.json()["email"] == "alice@bank.com"
        assert r_add.json()["role"] == "staff"

        r_dup = client.post(
            f"/api/orgs/{SEED_ORG['id']}/staff",
            headers=manager_headers,
            json={"email": "alice@bank.com", "role": "staff"},
        )
        assert r_dup.status_code == 409
        assert r_dup.json()["code"] == "STAFF_EXISTS"

        # Alice can access staff endpoint while active
        assert (
            client.get(
                f"/api/orgs/{SEED_ORG['id']}/counters", headers=alice_jwt_headers
            ).status_code
            == 200
        )

        # Remove Alice -> existing staff JWT loses staff access immediately
        r_del = client.delete(
            f"/api/orgs/{SEED_ORG['id']}/staff/alice@bank.com",
            headers=manager_headers,
        )
        assert r_del.status_code == 200
        assert r_del.json() == {"ok": True}

        r_revoked = client.get(
            f"/api/orgs/{SEED_ORG['id']}/counters", headers=alice_jwt_headers
        )
        assert r_revoked.status_code == 403
        assert r_revoked.json()["code"] == "FORBIDDEN"

        # Reactivate Alice -> staff access returns immediately
        r_readd = client.post(
            f"/api/orgs/{SEED_ORG['id']}/staff",
            headers=manager_headers,
            json={"email": "alice@bank.com", "role": "staff"},
        )
        assert r_readd.status_code == 201
        assert (
            client.get(
                f"/api/orgs/{SEED_ORG['id']}/counters", headers=alice_jwt_headers
            ).status_code
            == 200
        )

        # Dynamic env allowlist works without restarting/clearing cache
        bob_headers = _auth("bob-env@bank.com", "user")
        assert (
            client.get(
                f"/api/orgs/{SEED_ORG['id']}/counters", headers=bob_headers
            ).status_code
            == 403
        )
        monkeypatch.setenv("STAFF_EMAILS", "bob-env@bank.com")
        assert (
            client.get(
                f"/api/orgs/{SEED_ORG['id']}/counters", headers=bob_headers
            ).status_code
            == 200
        )
