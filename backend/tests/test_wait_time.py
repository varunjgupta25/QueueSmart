from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
import pytest

from app.config import DEFAULT_SERVICE_SECONDS, get_settings
from app.deps import get_repo
from app.engine import queue_engine
from app.main import app
from app.repo import FakeRepository
from app.security import create_access_token
from app.services.wait_time import (
    compute_avg_service_seconds,
    estimate_wait,
    filter_valid_durations,
)
from scripts.seed import SEED_ORG, seed_database


@pytest.fixture(autouse=True)
def isolated_wait_env(monkeypatch):
    get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-for-unit-tests-only")
    yield
    app.dependency_overrides.clear()
    get_settings.cache_clear()


def _auth(email: str, role: str = "user") -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(email, role)}"}


def test_wait_time_fallback_when_no_history_or_fewer_than_three_samples():
    assert compute_avg_service_seconds(None) == DEFAULT_SERVICE_SECONDS
    assert compute_avg_service_seconds([]) == DEFAULT_SERVICE_SECONDS
    assert compute_avg_service_seconds([60.0, 90.0]) == DEFAULT_SERVICE_SECONDS

    est = estimate_wait(ahead_count=2, durations=[60.0, 90.0], active_counters=1)
    assert est == {
        "estimated_wait_seconds": 2 * DEFAULT_SERVICE_SECONDS,
        "estimated_wait_minutes": 6,
        "avg_service_seconds": DEFAULT_SERVICE_SECONDS,
    }


def test_wait_time_rolling_average_uses_last_20_valid_samples():
    # 5 older samples at 600s, followed by 20 samples at 90s -> average is 90s
    durations = [600.0] * 5 + [90.0] * 20
    filtered = filter_valid_durations(durations)
    assert len(filtered) == 20
    assert all(d == 90.0 for d in filtered)
    assert compute_avg_service_seconds(durations) == 90

    est = estimate_wait(ahead_count=3, durations=durations, active_counters=1)
    assert est == {
        "estimated_wait_seconds": 270,
        "estimated_wait_minutes": 5,
        "avg_service_seconds": 90,
    }


def test_wait_time_outlier_clamping_ignores_under_15s_and_over_45m():
    # Outliers: 2s, 14.9s (< 15s) and 2701s, 7200s (> 45m)
    durations = [2.0, 14.9, 100.0, 120.0, 140.0, 2701.0, 7200.0]
    assert filter_valid_durations(durations) == [100.0, 120.0, 140.0]
    assert compute_avg_service_seconds(durations) == 120

    # If filtering leaves fewer than 3 valid samples, fall back to default
    mostly_outliers = [3.0, 10.0, 120.0, 150.0, 4000.0]
    assert compute_avg_service_seconds(mostly_outliers) == DEFAULT_SERVICE_SECONDS


def test_wait_time_multi_counter_division_and_zero_ahead():
    durations = [100.0, 100.0, 100.0]
    # 3 ahead * 100s / 2 counters = 150s -> ceil(150/60) = 3 min
    assert estimate_wait(ahead_count=3, durations=durations, active_counters=2) == {
        "estimated_wait_seconds": 150,
        "estimated_wait_minutes": 3,
        "avg_service_seconds": 100,
    }
    # Guard active_counters <= 0 with max(active_counters, 1)
    assert estimate_wait(ahead_count=1, durations=durations, active_counters=0) == {
        "estimated_wait_seconds": 100,
        "estimated_wait_minutes": 2,
        "avg_service_seconds": 100,
    }
    # 0 ahead -> 0 wait
    assert estimate_wait(ahead_count=0, durations=durations, active_counters=2) == {
        "estimated_wait_seconds": 0,
        "estimated_wait_minutes": 0,
        "avg_service_seconds": 100,
    }


def test_endpoints_and_ws_expose_wait_metrics_and_ignore_outlier_completions():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    t0 = datetime.now(timezone.utc).replace(microsecond=0)
    qr = queue_engine.get_manager_qr(repo, SEED_ORG["id"], now=lambda: t0)["qr_token"]

    # Record 3 valid 120s completions + 1 outlier 5s completion + 1 outlier 3600s completion
    for idx, dur in enumerate([120, 120, 120, 5, 3600]):
        repo.create_token_atomic(f"done{idx}@test.com", SEED_ORG["id"], "cash", t0)
        queue_engine.call_next(repo, "counter-mumbai-cash-1", now=lambda: t0)
        queue_engine.complete_counter(
            repo, "counter-mumbai-cash-1", now=lambda d=dur: t0 + timedelta(seconds=d)
        )

    assert repo.get_service_stats(SEED_ORG["id"], "cash")["recent_durations"] == [
        120.0,
        120.0,
        120.0,
    ]

    with TestClient(app) as client:
        staff_headers = _auth("staff@queuesmart.test", "staff")
        u1_headers = _auth("u1@test.com")
        u2_headers = _auth("u2@test.com")

        # Join 2 users: u1 is 1st (0 ahead), u2 is 2nd (1 ahead -> 120s = 2 min)
        client.post(
            "/api/queue/join",
            headers=u1_headers,
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": SEED_ORG["lat"],
                "lng": SEED_ORG["lng"],
                "qr_token": qr,
            },
        )
        client.post(
            "/api/queue/join",
            headers=u2_headers,
            json={
                "org_id": SEED_ORG["id"],
                "service": "cash",
                "lat": SEED_ORG["lat"],
                "lng": SEED_ORG["lng"],
                "qr_token": qr,
            },
        )

        me2 = client.get("/api/queue/me", headers=u2_headers)
        assert me2.status_code == 200
        me2_body = me2.json()
        assert me2_body["estimated_wait_seconds"] == 120
        assert me2_body["estimated_wait_minutes"] == 2
        assert me2_body["avg_service_seconds"] == 120

        q_res = client.get(
            f"/api/orgs/{SEED_ORG['id']}/queue?service=cash", headers=staff_headers
        )
        assert q_res.status_code == 200
        q_items = q_res.json()
        assert len(q_items) == 2
        assert q_items[0]["estimated_wait_seconds"] == 0
        assert q_items[1]["estimated_wait_seconds"] == 120
        assert q_items[1]["estimated_wait_minutes"] == 2
        assert q_items[1]["avg_service_seconds"] == 120

        st_res = client.get(f"/api/orgs/{SEED_ORG['id']}/stats", headers=staff_headers)
        assert st_res.status_code == 200
        st_body = st_res.json()
        assert st_body["estimated_wait_seconds"] == 240
        assert st_body["estimated_wait_minutes"] == 4
        assert st_body["avg_service_seconds"] > 0
        cash_svc = next(s for s in st_body["per_service"] if s["service"] == "cash")
        assert cash_svc == {
            "service": "cash",
            "waiting": 2,
            "active_counters": 1,
            "avg_service_seconds": 120,
            "estimated_wait_seconds": 240,
            "estimated_wait_minutes": 4,
        }
