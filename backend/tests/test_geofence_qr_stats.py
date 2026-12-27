from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
import pytest

from app.config import QR_ROTATION_SECONDS, get_settings
from app.deps import get_repo
from app.engine import queue_engine
from app.main import app
from app.repo import FakeRepository, utc_now
from app.security import create_access_token, create_qr_token
from scripts.seed import SEED_COUNTERS, SEED_ORG, seed_database


@pytest.fixture(autouse=True)
def isolated_phase4_env(monkeypatch):
    get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-for-unit-tests-only")
    yield
    app.dependency_overrides.clear()
    get_settings.cache_clear()


def _auth(email: str, role: str = "user") -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(email, role)}"}


def test_join_inside_geofence_and_zero_distance_boundary_succeeds():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    with TestClient(app) as client:
        qr_res = client.get(
            f"/api/orgs/{SEED_ORG['id']}/qr",
            headers=_auth("staff@test.com", "staff"),
        )
        assert qr_res.status_code == 200
        qr_token = qr_res.json()["qr_token"]

        # Exact branch coordinates (0m distance)
        join_exact = client.post(
            "/api/queue/join",
            headers=_auth("u1@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": SEED_ORG["lat"],
                "lng": SEED_ORG["lng"],
                "qr_token": qr_token,
            },
        )
        assert join_exact.status_code == 200
        assert join_exact.json()["status"] == "waiting"

        # ~22m north of branch (well inside 50m radius)
        join_near = client.post(
            "/api/queue/join",
            headers=_auth("u2@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": SEED_ORG["lat"] + 0.0002,
                "lng": SEED_ORG["lng"],
                "qr_token": qr_token,
            },
        )
        assert join_near.status_code == 200
        assert join_near.json()["position"] == 2


def test_join_outside_geofence_returns_403_out_of_range_and_does_not_mutate(monkeypatch):
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    events: list[dict] = []
    monkeypatch.setattr(queue_engine, "notify", events.append)

    with TestClient(app) as client:
        qr_token = client.get(
            f"/api/orgs/{SEED_ORG['id']}/qr",
            headers=_auth("staff@test.com", "staff"),
        ).json()["qr_token"]

        far_res = client.post(
            "/api/queue/join",
            headers=_auth("far@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": 19.200,
                "lng": 72.900,
                "qr_token": qr_token,
            },
        )
        assert far_res.status_code == 403
        assert far_res.json()["code"] == "OUT_OF_RANGE"

        # Just outside 50m (~67m north)
        edge_res = client.post(
            "/api/queue/join",
            headers=_auth("edge@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": SEED_ORG["lat"] + 0.0006,
                "lng": SEED_ORG["lng"],
                "qr_token": qr_token,
            },
        )
        assert edge_res.status_code == 403
        assert edge_res.json()["code"] == "OUT_OF_RANGE"

    assert repo.tokens == {}
    assert events == []


def test_join_invalid_coordinates_returns_400():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    with TestClient(app) as client:
        qr_token = client.get(
            f"/api/orgs/{SEED_ORG['id']}/qr",
            headers=_auth("staff@test.com", "staff"),
        ).json()["qr_token"]

        res = client.post(
            "/api/queue/join",
            headers=_auth("u1@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": 91.0,
                "lng": 72.8777,
                "qr_token": qr_token,
            },
        )
        assert res.status_code == 400
        assert res.json()["code"] == "INVALID_COORDINATES"


def test_join_invalid_qr_returns_403_invalid_qr(monkeypatch):
    repo = FakeRepository()
    seed_database(repo)
    repo.upsert_org(
        {
            "id": "org-other",
            "name": "Other Branch",
            "type": "bank",
            "lat": 19.076,
            "lng": 72.8777,
            "radius_m": 50,
        }
    )
    app.dependency_overrides[get_repo] = lambda: repo

    events: list[dict] = []
    monkeypatch.setattr(queue_engine, "notify", events.append)

    with TestClient(app) as client:
        other_qr = client.get(
            "/api/orgs/org-other/qr",
            headers=_auth("staff@test.com", "staff"),
        ).json()["qr_token"]
        valid_qr = client.get(
            f"/api/orgs/{SEED_ORG['id']}/qr",
            headers=_auth("staff@test.com", "staff"),
        ).json()["qr_token"]
        tampered_qr = valid_qr[:-1] + ("0" if valid_qr[-1] != "0" else "1")

        for bad_qr in ("not-a-qr", "QS.abc.def", other_qr, tampered_qr):
            res = client.post(
                "/api/queue/join",
                headers=_auth("u1@test.com"),
                json={
                    "org_id": SEED_ORG["id"],
                    "service": "cash",
                    "lat": SEED_ORG["lat"],
                    "lng": SEED_ORG["lng"],
                    "qr_token": bad_qr,
                },
            )
            assert res.status_code == 403
            assert res.json()["code"] == "INVALID_QR"

    assert repo.tokens == {}
    assert events == []


def test_join_expired_qr_returns_403_expired_qr():
    repo = FakeRepository()
    seed_database(repo)

    issued_at = datetime(2026, 12, 24, 10, 0, 0, tzinfo=timezone.utc)
    qr_payload = queue_engine.get_org_qr(repo, SEED_ORG["id"], now=lambda: issued_at)
    assert qr_payload["expires_in"] == QR_ROTATION_SECONDS

    # 59 seconds later -> still valid
    within_ttl = issued_at + timedelta(seconds=QR_ROTATION_SECONDS - 1)
    tok = queue_engine.join_queue(
        repo=repo,
        user_email="ok@test.com",
        org_id=SEED_ORG["id"],
        service="cash",
        lat=SEED_ORG["lat"],
        lng=SEED_ORG["lng"],
        qr_token=qr_payload["qr_token"],
        now=lambda: within_ttl,
    )
    assert tok["status"] == "waiting"

    # 60s..79s later -> accepted within 20s QR_GRACE_SECONDS window
    within_grace = issued_at + timedelta(seconds=QR_ROTATION_SECONDS + 10)
    tok2 = queue_engine.join_queue(
        repo=repo,
        user_email="grace@test.com",
        org_id=SEED_ORG["id"],
        service="cash",
        lat=SEED_ORG["lat"],
        lng=SEED_ORG["lng"],
        qr_token=qr_payload["qr_token"],
        now=lambda: within_grace,
    )
    assert tok2["status"] == "waiting"

    # Past TTL + grace window (60 + 20 = 80s) -> EXPIRED_QR
    past_grace = issued_at + timedelta(seconds=QR_ROTATION_SECONDS + 20)
    with pytest.raises(Exception) as exc_info:
        queue_engine.join_queue(
            repo=repo,
            user_email="exact-expiry@test.com",
            org_id=SEED_ORG["id"],
            service="cash",
            lat=SEED_ORG["lat"],
            lng=SEED_ORG["lng"],
            qr_token=qr_payload["qr_token"],
            now=lambda: past_grace,
        )
    assert getattr(exc_info.value, "code", None) == "EXPIRED_QR"
    assert getattr(exc_info.value, "status_code", None) == 403

    # Expired token against HTTP endpoint (uses utc_now) -> 403 EXPIRED_QR
    expired_ts = int((utc_now() - timedelta(seconds=120)).timestamp())
    expired_token = create_qr_token(
        SEED_ORG["id"],
        expires_at_ts=expired_ts,
        secret="test-jwt-secret-for-unit-tests-only",
    )

    app.dependency_overrides[get_repo] = lambda: repo
    with TestClient(app) as client:
        res = client.post(
            "/api/queue/join",
            headers=_auth("late@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": SEED_ORG["lat"],
                "lng": SEED_ORG["lng"],
                "qr_token": expired_token,
            },
        )
        assert res.status_code == 403
        assert res.json()["code"] == "EXPIRED_QR"


def test_org_qr_endpoint_auth_and_contract_shape():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    with TestClient(app) as client:
        assert client.get(f"/api/orgs/{SEED_ORG['id']}/qr").status_code == 401
        assert (
            client.get(
                f"/api/orgs/{SEED_ORG['id']}/qr", headers=_auth("user@test.com", "user")
            ).status_code
            == 403
        )
        missing = client.get(
            "/api/orgs/missing-org/qr", headers=_auth("staff@test.com", "staff")
        )
        assert missing.status_code == 404
        assert missing.json()["code"] == "ORG_NOT_FOUND"

        res = client.get(
            f"/api/orgs/{SEED_ORG['id']}/qr", headers=_auth("staff@test.com", "staff")
        )
        assert res.status_code == 200
        body = res.json()
        assert set(body.keys()) == {"qr_token", "expires_in"}
        assert isinstance(body["qr_token"], str) and body["qr_token"].startswith("QS1:")
        assert body["expires_in"] == 60


def test_org_stats_endpoint_auth_shape_and_metrics():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    t0 = datetime(2026, 12, 24, 10, 0, 0, tzinfo=timezone.utc)
    qr = queue_engine.get_org_qr(repo, SEED_ORG["id"], now=lambda: t0)["qr_token"]

    # Join 2 cash users at t0, call & complete u1 (wait 60s, service 120s), leave u2 waiting.
    queue_engine.join_queue(
        repo, "u1@test.com", SEED_ORG["id"], "cash", SEED_ORG["lat"], SEED_ORG["lng"], qr, now=lambda: t0
    )
    queue_engine.join_queue(
        repo, "u2@test.com", SEED_ORG["id"], "cash", SEED_ORG["lat"], SEED_ORG["lng"], qr, now=lambda: t0
    )
    queue_engine.call_next(repo, "counter-mumbai-cash-1", now=lambda: t0 + timedelta(seconds=60))
    queue_engine.complete_counter(
        repo, "counter-mumbai-cash-1", now=lambda: t0 + timedelta(seconds=180)
    )

    stats = queue_engine.get_org_stats(repo, SEED_ORG["id"], now=lambda: t0 + timedelta(seconds=180))
    assert stats["served_today"] == 1
    assert stats["avg_wait_minutes"] == 1.0
    assert len(stats["per_counter"]) == len(SEED_COUNTERS)

    cash_row = next(r for r in stats["per_counter"] if r["counter_id"] == "counter-mumbai-cash-1")
    assert cash_row == {
        "counter_id": "counter-mumbai-cash-1",
        "service": "cash",
        "status": "idle",
        "waiting": 1,
        "served_today": 1,
        "avg_service_seconds": 120,
        "estimated_wait_seconds": 180,
        "estimated_wait_minutes": 3,
    }

    with TestClient(app) as client:
        assert client.get(f"/api/orgs/{SEED_ORG['id']}/stats").status_code == 401
        assert (
            client.get(
                f"/api/orgs/{SEED_ORG['id']}/stats", headers=_auth("user@test.com", "user")
            ).status_code
            == 403
        )
        missing = client.get(
            "/api/orgs/missing-org/stats", headers=_auth("staff@test.com", "staff")
        )
        assert missing.status_code == 404
        assert missing.json()["code"] == "ORG_NOT_FOUND"

        res = client.get(
            f"/api/orgs/{SEED_ORG['id']}/stats", headers=_auth("staff@test.com", "staff")
        )
        assert res.status_code == 200
        body = res.json()
        assert set(body.keys()) == {
            "served_today",
            "avg_wait_minutes",
            "estimated_wait_seconds",
            "estimated_wait_minutes",
            "avg_service_seconds",
            "per_counter",
            "per_service",
        }
        assert len(body["per_counter"]) == len(SEED_COUNTERS)


def test_stats_and_counters_normalize_legacy_open_status_and_empty_states():
    repo = FakeRepository()
    repo.upsert_org(SEED_ORG)
    repo.upsert_counter(
        {
            "id": "counter-mumbai-cash-1",
            "org_id": SEED_ORG["id"],
            "service": "cash",
            "status": "open",
        }
    )
    repo.upsert_counter(
        {
            "id": "counter-mumbai-loan-1",
            "org_id": SEED_ORG["id"],
            "service": "loan",
            "status": "open",
            "current_token_id": "tok-1",
        }
    )
    # Token with malformed/empty timestamp should not crash stats
    repo.tokens["bad-ts"] = {
        "id": "bad-ts",
        "user_email": "legacy@test.com",
        "org_id": SEED_ORG["id"],
        "service": "cash",
        "number": 1,
        "status": "done",
        "joined_at": "",
        "called_at": "not-a-timestamp",
        "completed_at": None,
        "counter": "counter-mumbai-cash-1",
    }
    app.dependency_overrides[get_repo] = lambda: repo

    with TestClient(app) as client:
        staff_headers = _auth("staff@test.com", "staff")
        counters_res = client.get(f"/api/orgs/{SEED_ORG['id']}/counters", headers=staff_headers)
        assert counters_res.status_code == 200
        assert counters_res.json() == [
            {"id": "counter-mumbai-cash-1", "service": "cash", "status": "idle"},
            {"id": "counter-mumbai-loan-1", "service": "loan", "status": "busy"},
        ]

        stats_res = client.get(f"/api/orgs/{SEED_ORG['id']}/stats", headers=staff_headers)
        assert stats_res.status_code == 200
        stats_body = stats_res.json()
        assert stats_body["served_today"] == 0
        assert stats_body["avg_wait_minutes"] == 0
        assert [c["status"] for c in stats_body["per_counter"]] == ["idle", "busy"]


def test_join_validation_order_expired_invalid_out_of_range_and_duplicate():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    with TestClient(app) as client:
        valid_qr = client.get(
            f"/api/orgs/{SEED_ORG['id']}/qr",
            headers=_auth("staff@test.com", "staff"),
        ).json()["qr_token"]
        expired_qr = create_qr_token(
            SEED_ORG["id"],
            expires_at_ts=int((utc_now() - timedelta(seconds=60)).timestamp()),
            secret="test-jwt-secret-for-unit-tests-only",
        )

        # Valid QR + outside geofence -> 403 OUT_OF_RANGE
        out_res = client.post(
            "/api/queue/join",
            headers=_auth("u1@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": 19.200,
                "lng": 72.900,
                "qr_token": valid_qr,
            },
        )
        assert out_res.status_code == 403
        assert out_res.json()["code"] == "OUT_OF_RANGE"

        # Invalid QR -> 403 INVALID_QR
        inv_res = client.post(
            "/api/queue/join",
            headers=_auth("u1@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": SEED_ORG["lat"],
                "lng": SEED_ORG["lng"],
                "qr_token": "QS.9999999999.badsignature",
            },
        )
        assert inv_res.status_code == 403
        assert inv_res.json()["code"] == "INVALID_QR"

        # Expired QR -> 403 EXPIRED_QR
        exp_res = client.post(
            "/api/queue/join",
            headers=_auth("u1@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": SEED_ORG["lat"],
                "lng": SEED_ORG["lng"],
                "qr_token": expired_qr,
            },
        )
        assert exp_res.status_code == 403
        assert exp_res.json()["code"] == "EXPIRED_QR"

        # Valid QR + inside geofence -> 200 OK
        ok_res = client.post(
            "/api/queue/join",
            headers=_auth("u1@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": SEED_ORG["lat"],
                "lng": SEED_ORG["lng"],
                "qr_token": valid_qr,
            },
        )
        assert ok_res.status_code == 200

        # Duplicate join -> 409 ALREADY_IN_QUEUE
        dup_res = client.post(
            "/api/queue/join",
            headers=_auth("u1@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "loan",
                "lat": SEED_ORG["lat"],
                "lng": SEED_ORG["lng"],
                "qr_token": valid_qr,
            },
        )
        assert dup_res.status_code == 409
        assert dup_res.json()["code"] == "ALREADY_IN_QUEUE"


def test_org_queue_endpoint_auth_and_service_filter():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    with TestClient(app) as client:
        assert client.get(f"/api/orgs/{SEED_ORG['id']}/queue").status_code == 401
        assert (
            client.get(
                f"/api/orgs/{SEED_ORG['id']}/queue", headers=_auth("u1@test.com", "user")
            ).status_code
            == 403
        )
        staff_headers = _auth("staff@test.com", "staff")
        assert (
            client.get("/api/orgs/missing/queue", headers=staff_headers).status_code
            == 404
        )

        qr_token = client.get(
            f"/api/orgs/{SEED_ORG['id']}/qr", headers=staff_headers
        ).json()["qr_token"]
        client.post(
            "/api/queue/join",
            headers=_auth("u1@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": SEED_ORG["lat"],
                "lng": SEED_ORG["lng"],
                "qr_token": qr_token,
            },
        )
        client.post(
            "/api/queue/join",
            headers=_auth("u2@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "loan",
                "lat": SEED_ORG["lat"],
                "lng": SEED_ORG["lng"],
                "qr_token": qr_token,
            },
        )

        cash_only = client.get(
            f"/api/orgs/{SEED_ORG['id']}/queue?service=cash", headers=staff_headers
        )
        assert cash_only.status_code == 200
        assert [t["user_email"] for t in cash_only.json()] == ["u1@test.com"]

        all_active = client.get(
            f"/api/orgs/{SEED_ORG['id']}/queue", headers=staff_headers
        )
        assert all_active.status_code == 200
        assert {t["service"] for t in all_active.json()} == {"cash", "loan"}


def test_two_branches_branch_pinned_25m_geofence_and_qs1_security(monkeypatch):
    monkeypatch.setenv("QR_SIGNING_SECRET", "branch-qr-signing-secret-test")
    monkeypatch.setenv("QR_MAX_ACCURACY_METERS", "50")

    repo = FakeRepository()
    seed_database(repo)
    pune_org = {
        "id": "org-pune-west",
        "name": "QueueSmart Bank - Pune West Branch",
        "type": "bank",
        "lat": 18.5204,
        "lng": 73.8567,
        "radius_m": 25,
    }
    repo.upsert_org(pune_org)
    repo.upsert_counter(
        {
            "id": "counter-pune-cash-1",
            "org_id": pune_org["id"],
            "service": "cash",
            "status": "idle",
            "current_token_id": None,
        }
    )
    app.dependency_overrides[get_repo] = lambda: repo

    staff_headers = _auth("staff@test.com", "staff")
    u1_headers = _auth("branch-u1@test.com")
    u2_headers = _auth("branch-u2@test.com")

    with TestClient(app) as client:
        mumbai_qr = client.get(
            f"/api/orgs/{SEED_ORG['id']}/qr", headers=staff_headers
        ).json()["qr_token"]
        pune_qr = client.get(
            f"/api/orgs/{pune_org['id']}/qr", headers=staff_headers
        ).json()["qr_token"]

        assert mumbai_qr.startswith("QS1:")
        assert pune_qr.startswith("QS1:")
        assert mumbai_qr != pune_qr

        # Non-QS1 payment URI / legacy prefix rejected before geofence
        for non_qs1 in ("upi://pay?pa=bank@upi", "https://evil.example/qr", "QS.123.abc"):
            bad = client.post(
                "/api/orgs/qr/lookup",
                headers=u1_headers,
                json={"qr_token": non_qs1, "lat": SEED_ORG["lat"], "lng": SEED_ORG["lng"]},
            )
            assert bad.status_code == 403
            assert bad.json()["code"] == "INVALID_QR"

        # Scanning Pune QR while physically at Mumbai -> 403 OUT_OF_RANGE
        wrong_branch = client.post(
            "/api/orgs/qr/lookup",
            headers=u1_headers,
            json={"qr_token": pune_qr, "lat": SEED_ORG["lat"], "lng": SEED_ORG["lng"]},
        )
        assert wrong_branch.status_code == 403
        assert wrong_branch.json()["code"] == "OUT_OF_RANGE"

        # 33m north of Pune branch -> outside 25m default geofence
        outside_25m = client.post(
            "/api/orgs/qr/lookup",
            headers=u1_headers,
            json={
                "qr_token": pune_qr,
                "lat": pune_org["lat"] + 0.0003,
                "lng": pune_org["lng"],
            },
        )
        assert outside_25m.status_code == 403
        assert outside_25m.json()["code"] == "OUT_OF_RANGE"
        assert "25m" in outside_25m.json()["error"]

        # Low GPS accuracy -> 403 LOW_GPS_ACCURACY
        low_acc = client.post(
            "/api/orgs/qr/lookup",
            headers=u1_headers,
            json={
                "qr_token": pune_qr,
                "lat": pune_org["lat"],
                "lng": pune_org["lng"],
                "accuracy": 120.0,
            },
        )
        assert low_acc.status_code == 403
        assert low_acc.json()["code"] == "LOW_GPS_ACCURACY"

        # Inside 25m (~11m away) at Pune -> lookup succeeds with Pune metadata and verified_qr_token
        ok_lookup = client.post(
            "/api/orgs/qr/lookup",
            headers=u1_headers,
            json={
                "qr_token": pune_qr,
                "lat": pune_org["lat"] + 0.0001,
                "lng": pune_org["lng"],
                "accuracy": 12.0,
            },
        )
        assert ok_lookup.status_code == 200
        lookup_body = ok_lookup.json()
        assert lookup_body["org_id"] == pune_org["id"]
        assert lookup_body["radius_m"] == 25
        verified_token = lookup_body["verified_qr_token"]
        assert verified_token.startswith("QS1:")

        # u1 joins using step-2 verified_qr_token
        join_res = client.post(
            "/api/queue/join",
            headers=u1_headers,
            json={
                "org_id": pune_org["id"],
                "service": "cash",
                "lat": pune_org["lat"] + 0.0001,
                "lng": pune_org["lng"],
                "accuracy": 12.0,
                "qr_token": verified_token,
            },
        )
        assert join_res.status_code == 200

        # Single-use step-2 verified_qr_token replay by u2 -> 403 INVALID_QR
        replay_checkin = client.post(
            "/api/queue/join",
            headers=u2_headers,
            json={
                "org_id": pune_org["id"],
                "service": "cash",
                "lat": pune_org["lat"],
                "lng": pune_org["lng"],
                "qr_token": verified_token,
            },
        )
        assert replay_checkin.status_code == 403
        assert replay_checkin.json()["code"] == "INVALID_QR"

        # u1 leaves queue and tries to replay screenshot of original entrance pune_qr -> 403 INVALID_QR
        assert client.post("/api/queue/leave", headers=u1_headers).status_code == 200
        replay_entrance = client.post(
            "/api/queue/join",
            headers=u1_headers,
            json={
                "org_id": pune_org["id"],
                "service": "cash",
                "lat": pune_org["lat"],
                "lng": pune_org["lng"],
                "qr_token": pune_qr,
            },
        )
        assert replay_entrance.status_code == 403
        assert replay_entrance.json()["code"] == "INVALID_QR"

        # Meanwhile u2 scanning the live entrance pune_qr directly still succeeds
        u2_ok = client.post(
            "/api/queue/join",
            headers=u2_headers,
            json={
                "org_id": pune_org["id"],
                "service": "cash",
                "lat": pune_org["lat"],
                "lng": pune_org["lng"],
                "qr_token": pune_qr,
            },
        )
        assert u2_ok.status_code == 200


def test_stale_50m_org_record_enforces_and_reports_25m_and_seed_overwrite():
    repo = FakeRepository()
    seed_database(repo)
    # Simulate an older Firestore org doc carrying stale radius_m=50 and drifted coords
    repo.upsert_org(
        {
            **SEED_ORG,
            "lat": 19.076,
            "lng": 72.8777,
            "radius_m": 50,
        }
    )
    app.dependency_overrides[get_repo] = lambda: repo

    staff_headers = _auth("staff@test.com", "staff")
    user_headers = _auth("stale-check@test.com")

    with TestClient(app) as client:
        info = client.get(
            f"/api/orgs/{SEED_ORG['id']}/check-in-info", headers=user_headers
        )
        assert info.status_code == 200
        assert info.json()["radius_m"] == 25

        qr_token = client.get(
            f"/api/orgs/{SEED_ORG['id']}/qr", headers=staff_headers
        ).json()["qr_token"]

        # ~33m away would have passed 50m, must fail 25m geofence with "25m" in error
        out_res = client.post(
            "/api/orgs/qr/lookup",
            headers=user_headers,
            json={
                "qr_token": qr_token,
                "lat": SEED_ORG["lat"] + 0.0003,
                "lng": SEED_ORG["lng"],
            },
        )
        assert out_res.status_code == 403
        assert out_res.json()["code"] == "OUT_OF_RANGE"
        assert "within 25m" in out_res.json()["error"]

        # Explicit overwrite_org=True updates stale org doc back to SEED_ORG radius_m=25
        seed_database(repo, overwrite_org=True)
        assert repo.get_org(SEED_ORG["id"])["radius_m"] == 25
