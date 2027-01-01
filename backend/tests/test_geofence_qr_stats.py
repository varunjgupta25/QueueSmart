from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
import pytest

from app.config import QR_GRACE_SECONDS, QR_ROTATION_SECONDS, get_settings
from app.deps import get_repo
from app.engine import queue_engine
from app.main import app
from app.repo import FakeRepository, utc_now
from app.security import create_access_token, create_entrance_qr_token
from scripts.seed import SEED_COUNTERS, SEED_ORG, seed_database


@pytest.fixture(autouse=True)
def isolated_phase4_env(monkeypatch):
    get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-for-unit-tests-only")
    yield
    app.dependency_overrides.clear()
    get_settings.cache_clear()


def _auth(email: str, role: str = "user", org_id: str | None = None) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(email, role, org_id=org_id)}"}


def test_join_geofence_bands_verified_unverified_and_out_of_range():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    with TestClient(app) as client:
        qr_res = client.get(
            "/api/manager/qr",
            headers=_auth("staff@queuesmart.test", "manager", SEED_ORG["id"]),
        )
        assert qr_res.status_code == 200
        qr_token = qr_res.json()["qr_token"]

        # Exact branch coordinates (0m distance) -> verified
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
        assert join_exact.json()["presence"] == "verified"

        # ~100m away (<= 300m) -> allowed with unverified
        join_band2 = client.post(
            "/api/queue/join",
            headers=_auth("u2@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": SEED_ORG["lat"] + 0.0009,
                "lng": SEED_ORG["lng"],
                "accuracy_m": 15.0,
                "qr_token": qr_token,
            },
        )
        assert join_band2.status_code == 200
        assert join_band2.json()["presence"] == "unverified"

        # Missing lat/lng -> allowed with unverified
        join_noloc = client.post(
            "/api/queue/join",
            headers=_auth("u3@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "qr_token": qr_token,
            },
        )
        assert join_noloc.status_code == 200
        assert join_noloc.json()["presence"] == "unverified"

        # >300m away with accuracy > 100m -> allowed with unverified
        join_coarse = client.post(
            "/api/queue/join",
            headers=_auth("u4@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": SEED_ORG["lat"] + 0.004,
                "lng": SEED_ORG["lng"],
                "accuracy_m": 250.0,
                "qr_token": qr_token,
            },
        )
        assert join_coarse.status_code == 200
        assert join_coarse.json()["presence"] == "unverified"

        # >300m away with accuracy <= 100m -> 403 OUT_OF_RANGE
        far_res = client.post(
            "/api/queue/join",
            headers=_auth("far@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": 19.200,
                "lng": 72.900,
                "accuracy_m": 20.0,
                "qr_token": qr_token,
            },
        )
        assert far_res.status_code == 403
        assert far_res.json()["code"] == "OUT_OF_RANGE"


def test_join_invalid_coordinates_returns_400():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    with TestClient(app) as client:
        qr_token = client.get(
            "/api/manager/qr",
            headers=_auth("staff@queuesmart.test", "manager", SEED_ORG["id"]),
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


def test_join_invalid_and_expired_qr_codes(monkeypatch):
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    events: list[dict] = []
    monkeypatch.setattr(queue_engine, "notify", events.append)

    with TestClient(app) as client:
        valid_qr = client.get(
            "/api/manager/qr",
            headers=_auth("staff@queuesmart.test", "manager", SEED_ORG["id"]),
        ).json()["qr_token"]
        tampered_qr = valid_qr[:-1] + ("0" if valid_qr[-1] != "0" else "1")

        for idx, bad_qr in enumerate(("not-a-qr", "QS1:abc.def", tampered_qr)):
            res = client.post(
                "/api/queue/join",
                headers=_auth(f"u{idx}@test.com"),
                json={
                    "org_id": SEED_ORG["id"],
                    "service": "cash",
                    "lat": SEED_ORG["lat"],
                    "lng": SEED_ORG["lng"],
                    "qr_token": bad_qr,
                },
            )
            assert res.status_code == 403
            assert res.json()["code"] == "QR_INVALID"

        expired_qr = create_entrance_qr_token(
            SEED_ORG["id"],
            1,
            "manager",
            int((utc_now() - timedelta(seconds=60)).timestamp()),
            secret="test-jwt-secret-for-unit-tests-only",
        )
        exp_res = client.post(
            "/api/queue/join",
            headers=_auth("late@test.com"),
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": SEED_ORG["lat"],
                "lng": SEED_ORG["lng"],
                "qr_token": expired_qr,
            },
        )
        assert exp_res.status_code == 403
        assert exp_res.json()["code"] == "QR_EXPIRED"

    assert repo.tokens == {}
    assert events == []


def test_qr_rotation_30s_and_10s_grace_boundaries():
    repo = FakeRepository()
    seed_database(repo)

    issued_at = datetime(2026, 12, 24, 10, 0, 0, tzinfo=timezone.utc)
    qr_payload = queue_engine.get_manager_qr(repo, SEED_ORG["id"], now=lambda: issued_at)
    assert qr_payload["rotates_every"] == QR_ROTATION_SECONDS == 30
    assert QR_GRACE_SECONDS == 10

    # At 29s -> valid
    tok1 = queue_engine.join_queue(
        repo=repo,
        user_email="ok29@test.com",
        org_id=SEED_ORG["id"],
        service="cash",
        qr_token=qr_payload["qr_token"],
        lat=SEED_ORG["lat"],
        lng=SEED_ORG["lng"],
        now=lambda: issued_at + timedelta(seconds=29),
    )
    assert tok1["status"] == "waiting"

    # At 40s (inside 10s grace) -> still valid
    tok2 = queue_engine.join_queue(
        repo=repo,
        user_email="ok40@test.com",
        org_id=SEED_ORG["id"],
        service="cash",
        qr_token=qr_payload["qr_token"],
        lat=SEED_ORG["lat"],
        lng=SEED_ORG["lng"],
        now=lambda: issued_at + timedelta(seconds=40),
    )
    assert tok2["status"] == "waiting"

    # At 41s (past 30s + 10s grace) -> rejected QR_EXPIRED
    with pytest.raises(Exception) as exc_info:
        queue_engine.join_queue(
            repo=repo,
            user_email="expired41@test.com",
            org_id=SEED_ORG["id"],
            service="cash",
            qr_token=qr_payload["qr_token"],
            lat=SEED_ORG["lat"],
            lng=SEED_ORG["lng"],
            now=lambda: issued_at + timedelta(seconds=41),
        )
    assert getattr(exc_info.value, "code", None) == "QR_EXPIRED"


def test_org_stats_and_queue_sanitized_for_staff():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    t0 = utc_now().replace(microsecond=0)
    qr = queue_engine.get_manager_qr(repo, SEED_ORG["id"], now=lambda: t0)["qr_token"]

    queue_engine.join_queue(
        repo, "u1@test.com", SEED_ORG["id"], "cash", qr, SEED_ORG["lat"], SEED_ORG["lng"], now=lambda: t0
    )
    queue_engine.join_queue(
        repo, "u2@test.com", SEED_ORG["id"], "cash", qr, SEED_ORG["lat"], SEED_ORG["lng"], now=lambda: t0
    )
    queue_engine.call_next(repo, "counter-mumbai-cash-1", now=lambda: t0 + timedelta(seconds=60))
    queue_engine.complete_counter(
        repo, "counter-mumbai-cash-1", now=lambda: t0 + timedelta(seconds=180)
    )

    stats = queue_engine.get_org_stats(repo, SEED_ORG["id"], now=lambda: t0 + timedelta(seconds=180))
    assert stats["served_today"] == 1
    assert stats["avg_wait_minutes"] == 1.0
    assert stats["currently_waiting"] == 1
    assert stats["active_counters"] == len(SEED_COUNTERS)

    with TestClient(app) as client:
        manager_headers = _auth("staff@queuesmart.test", "manager", SEED_ORG["id"])
        q_res = client.get(
            f"/api/orgs/{SEED_ORG['id']}/queue?service=cash", headers=manager_headers
        )
        assert q_res.status_code == 200
        rows = q_res.json()
        assert len(rows) == 1
        assert rows[0]["customer_label"] == "u***@test.com"
        assert "user_email" not in rows[0]
        assert "qr_src" not in rows[0]
