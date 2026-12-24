from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import threading

from fastapi.testclient import TestClient
import pytest

from app.config import get_settings
from app.deps import get_repo
from app.engine.queue_engine import (
    call_next,
    complete_counter,
    expire_overdue_calls,
    should_alert,
    skip_counter,
)
from app.errors import ApiError
from app.main import app
from app.repo import FakeRepository
from app.security import create_access_token
from scripts.seed import SEED_ORG, seed_database

TOKEN_CONTRACT_FIELDS = {
    "id",
    "user_email",
    "org_id",
    "service",
    "number",
    "status",
    "position",
    "eta_minutes",
    "counter",
    "joined_at",
}

COUNTER_CONTRACT_FIELDS = {"id", "service", "status"}


class FakeClock:
    def __init__(self, start: datetime | None = None) -> None:
        self.now_dt = start or datetime(2026, 12, 21, 10, 0, 0, tzinfo=timezone.utc)

    def __call__(self) -> datetime:
        return self.now_dt

    def advance(self, seconds: float) -> datetime:
        self.now_dt = self.now_dt + timedelta(seconds=seconds)
        return self.now_dt


@pytest.fixture(autouse=True)
def isolated_env(monkeypatch):
    get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-for-unit-tests-only")
    yield
    app.dependency_overrides.clear()
    get_settings.cache_clear()


def _auth(email: str, role: str = "user") -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(email, role)}"}


def _join(client: TestClient, email: str, service: str = "cash") -> dict:
    qr_res = client.get(
        f"/api/orgs/{SEED_ORG['id']}/qr",
        headers=_auth("qr-helper@test.com", "staff"),
    )
    assert qr_res.status_code == 200
    res = client.post(
        "/api/queue/join",
        headers=_auth(email),
        json={
            "org_id": SEED_ORG["id"],
            "service": service,
            "lat": SEED_ORG["lat"],
            "lng": SEED_ORG["lng"],
            "qr_token": qr_res.json()["qr_token"],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert set(body.keys()) == TOKEN_CONTRACT_FIELDS
    return body


def test_counters_endpoint_shape_and_auth():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    with TestClient(app) as client:
        unauth = client.get(f"/api/orgs/{SEED_ORG['id']}/counters")
        assert unauth.status_code == 401
        assert unauth.json()["code"] == "UNAUTHORIZED"

        non_staff = client.get(
            f"/api/orgs/{SEED_ORG['id']}/counters",
            headers=_auth("user@test.com", "user"),
        )
        assert non_staff.status_code == 403
        assert non_staff.json()["code"] == "FORBIDDEN"

        missing_org = client.get(
            "/api/orgs/missing-org/counters",
            headers=_auth("staff@test.com", "staff"),
        )
        assert missing_org.status_code == 404
        assert missing_org.json()["code"] == "ORG_NOT_FOUND"

        ok = client.get(
            f"/api/orgs/{SEED_ORG['id']}/counters",
            headers=_auth("staff@test.com", "staff"),
        )
        assert ok.status_code == 200
        items = ok.json()
        assert len(items) == 3
        for item in items:
            assert set(item.keys()) == COUNTER_CONTRACT_FIELDS
            assert item["status"] == "idle"


def test_call_next_lowest_number_and_errors():
    repo = FakeRepository()
    seed_database(repo)
    repo.upsert_counter(
        {
            "id": "counter-mumbai-cash-closed",
            "org_id": SEED_ORG["id"],
            "service": "cash",
            "status": "closed",
            "current_token_id": None,
        }
    )
    app.dependency_overrides[get_repo] = lambda: repo
    staff_headers = _auth("staff@test.com", "staff")

    with TestClient(app) as client:
        # Auth checks
        assert client.post("/api/counter/counter-mumbai-cash-1/call-next").status_code == 401
        assert (
            client.post(
                "/api/counter/counter-mumbai-cash-1/call-next",
                headers=_auth("user@test.com", "user"),
            ).status_code
            == 403
        )

        # Missing counter
        r_missing = client.post("/api/counter/does-not-exist/call-next", headers=staff_headers)
        assert r_missing.status_code == 404
        assert r_missing.json()["code"] == "COUNTER_NOT_FOUND"

        # Closed counter
        r_closed = client.post(
            "/api/counter/counter-mumbai-cash-closed/call-next", headers=staff_headers
        )
        assert r_closed.status_code == 409
        assert r_closed.json()["code"] == "COUNTER_CLOSED"

        # Empty queue
        r_empty = client.post("/api/counter/counter-mumbai-cash-1/call-next", headers=staff_headers)
        assert r_empty.status_code == 404
        assert r_empty.json()["code"] == "QUEUE_EMPTY"

        # Join two users -> lowest number called first
        t1 = _join(client, "u1@test.com", "cash")
        t2 = _join(client, "u2@test.com", "cash")
        assert t1["number"] < t2["number"]

        called = client.post(
            "/api/counter/counter-mumbai-cash-1/call-next", headers=staff_headers
        )
        assert called.status_code == 200
        called_body = called.json()
        assert set(called_body.keys()) == TOKEN_CONTRACT_FIELDS
        assert called_body["id"] == t1["id"]
        assert called_body["status"] == "called"
        assert called_body["counter"] == "counter-mumbai-cash-1"
        assert called_body["position"] == 0
        assert called_body["eta_minutes"] == 0

        # Counter busy
        r_busy = client.post(
            "/api/counter/counter-mumbai-cash-1/call-next", headers=staff_headers
        )
        assert r_busy.status_code == 409
        assert r_busy.json()["code"] == "COUNTER_BUSY"


def test_skip_complete_transitions_and_rejoin():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo
    staff_headers = _auth("staff@test.com", "staff")

    with TestClient(app) as client:
        # No token at counter
        r_skip_empty = client.post("/api/counter/counter-mumbai-cash-1/skip", headers=staff_headers)
        assert r_skip_empty.status_code == 409
        assert r_skip_empty.json()["code"] == "NO_TOKEN_AT_COUNTER"

        r_comp_empty = client.post(
            "/api/counter/counter-mumbai-cash-1/complete", headers=staff_headers
        )
        assert r_comp_empty.status_code == 409
        assert r_comp_empty.json()["code"] == "NO_TOKEN_AT_COUNTER"

        # Join -> call-next -> skip -> rejoin at the back
        t1 = _join(client, "u1@test.com", "cash")
        _join(client, "u2@test.com", "cash")

        c1 = client.post("/api/counter/counter-mumbai-cash-1/call-next", headers=staff_headers)
        assert c1.status_code == 200

        s1 = client.post("/api/counter/counter-mumbai-cash-1/skip", headers=staff_headers)
        assert s1.status_code == 200
        assert s1.json() == {"ok": True}

        # Counter returned to idle
        counters = client.get(
            f"/api/orgs/{SEED_ORG['id']}/counters", headers=staff_headers
        ).json()
        cash_counter = next(c for c in counters if c["id"] == "counter-mumbai-cash-1")
        assert cash_counter["status"] == "idle"

        # Skipped user is no longer blocked and rejoins with a higher number
        assert client.get("/api/queue/me", headers=_auth("u1@test.com")).json() is None
        t1_rejoin = _join(client, "u1@test.com", "cash")
        assert t1_rejoin["number"] > t1["number"]
        assert t1_rejoin["status"] == "waiting"

        # Call u2 -> simulate 'serving' -> cannot skip 'serving', can complete 'serving'
        c2 = client.post("/api/counter/counter-mumbai-cash-1/call-next", headers=staff_headers)
        assert c2.status_code == 200
        doc_id = repo.counters["counter-mumbai-cash-1"]["current_token_id"]
        repo.tokens[doc_id]["status"] = "serving"

        bad_skip = client.post("/api/counter/counter-mumbai-cash-1/skip", headers=staff_headers)
        assert bad_skip.status_code == 409
        assert bad_skip.json()["code"] == "INVALID_TRANSITION"

        comp = client.post("/api/counter/counter-mumbai-cash-1/complete", headers=staff_headers)
        assert comp.status_code == 200
        assert comp.json() == {"ok": True}
        assert repo.counters["counter-mumbai-cash-1"]["status"] == "idle"

        # Done user can join again
        t2_rejoin = _join(client, "u2@test.com", "cash")
        assert t2_rejoin["status"] == "waiting"


def test_invalid_transition_when_counter_points_to_waiting_token():
    repo = FakeRepository()
    seed_database(repo)
    clock = FakeClock()
    tok = repo.create_token_atomic("u1@test.com", SEED_ORG["id"], "cash", clock())
    repo.counters["counter-mumbai-cash-1"]["current_token_id"] = tok["_doc_id"]

    with pytest.raises(ApiError) as exc_skip:
        skip_counter(repo, "counter-mumbai-cash-1", now=clock)
    assert exc_skip.value.code == "INVALID_TRANSITION"

    with pytest.raises(ApiError) as exc_comp:
        complete_counter(repo, "counter-mumbai-cash-1", now=clock)
    assert exc_comp.value.code == "INVALID_TRANSITION"


def test_eta_rolling_window_multiple_counters_and_skips():
    repo = FakeRepository()
    seed_database(repo)
    clock = FakeClock()
    app.dependency_overrides[get_repo] = lambda: repo

    # 1. Default 180s with no stats: 2 waiting tokens, 1 active counter -> 2nd token eta = ceil(1*180/60/1) = 3
    with TestClient(app) as client:
        _join(client, "u1@test.com", "cash")
        t2 = _join(client, "u2@test.com", "cash")
        assert t2["eta_minutes"] == 3

        # Services endpoint returns new-joiner ETA: 2 active -> ceil(2*180/60/1) = 6
        svcs = client.get(f"/api/orgs/{SEED_ORG['id']}/services", headers=_auth("u1@test.com")).json()
        cash_svc = next(s for s in svcs if s["service"] == "cash")
        assert cash_svc == {"service": "cash", "waiting": 2, "eta_minutes": 6}

    # 2. Complete 20 tokens at 60s each, plus 5 older tokens at 600s -> window keeps last 20 (60s avg)
    for i in range(25):
        email = f"hist{i}@test.com"
        repo.create_token_atomic(email, SEED_ORG["id"], "loan", clock())
        call_next(repo, "counter-mumbai-loan-1", now=clock)
        duration = 600 if i < 5 else 60
        clock.advance(duration)
        complete_counter(repo, "counter-mumbai-loan-1", now=clock)

    stats = repo.get_service_stats(SEED_ORG["id"], "loan")
    assert stats is not None
    assert len(stats["recent_durations"]) == 20
    assert all(d == 60.0 for d in stats["recent_durations"])

    # 3. Skipped tokens never touch stats
    repo.create_token_atomic("skipper@test.com", SEED_ORG["id"], "loan", clock())
    call_next(repo, "counter-mumbai-loan-1", now=clock)
    clock.advance(30)
    skip_counter(repo, "counter-mumbai-loan-1", now=clock)
    assert len(repo.get_service_stats(SEED_ORG["id"], "loan")["recent_durations"]) == 20

    # 4. Multiple active counters divide the wait
    with TestClient(app) as client:
        _join(client, "l1@test.com", "loan")
        _join(client, "l2@test.com", "loan")
        l3 = _join(client, "l3@test.com", "loan")
        # 2 people ahead * 60s / 60 / 1 counter = 2 min
        assert l3["eta_minutes"] == 2

        repo.upsert_counter(
            {
                "id": "counter-mumbai-loan-2",
                "org_id": SEED_ORG["id"],
                "service": "loan",
                "status": "idle",
                "current_token_id": None,
            }
        )
        me3 = client.get("/api/queue/me", headers=_auth("l3@test.com")).json()
        # 2 people ahead * 60s / 60 / 2 counters = 1 min
        assert me3["eta_minutes"] == 1


def test_should_alert_boundaries():
    assert should_alert(3, 25) is True
    assert should_alert(4, 25) is False
    assert should_alert(8, 10) is True
    assert should_alert(8, 11) is False


def test_grace_timer_fake_clock_idempotent_and_complete_race():
    repo = FakeRepository()
    seed_database(repo)
    clock = FakeClock()

    repo.create_token_atomic("u1@test.com", SEED_ORG["id"], "cash", clock())
    called = call_next(repo, "counter-mumbai-cash-1", now=clock)
    assert called["status"] == "called"

    # At 119s: not expired
    clock.advance(119)
    assert expire_overdue_calls(repo, now=clock) == []
    assert repo.counters["counter-mumbai-cash-1"]["status"] == "busy"

    # At 121s: expired, counter idle, idempotent on second run
    clock.advance(2)
    expired = expire_overdue_calls(repo, now=clock)
    assert len(expired) == 1
    assert expired[0]["status"] == "skipped"
    assert repo.counters["counter-mumbai-cash-1"]["status"] == "idle"
    assert repo.counters["counter-mumbai-cash-1"]["current_token_id"] is None
    assert expire_overdue_calls(repo, now=clock) == []

    # Complete just before expiry beats the sweep
    repo.create_token_atomic("u2@test.com", SEED_ORG["id"], "cash", clock())
    call_next(repo, "counter-mumbai-cash-1", now=clock)
    clock.advance(119)
    complete_counter(repo, "counter-mumbai-cash-1", now=clock)
    clock.advance(10)
    assert expire_overdue_calls(repo, now=clock) == []


def test_concurrency_single_counter_and_two_counters_same_service():
    # 1. Two simultaneous call-next on one counter -> exactly 1 success, 1 COUNTER_BUSY
    repo1 = FakeRepository()
    seed_database(repo1)
    clock = FakeClock()
    repo1.create_token_atomic("u1@test.com", SEED_ORG["id"], "cash", clock())
    repo1.create_token_atomic("u2@test.com", SEED_ORG["id"], "cash", clock())

    barrier1 = threading.Barrier(2)

    def _call_one():
        barrier1.wait(timeout=5)
        try:
            return ("ok", call_next(repo1, "counter-mumbai-cash-1", now=clock))
        except ApiError as exc:
            return ("err", exc.code)

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(_call_one)
        f2 = pool.submit(_call_one)
        results = [f1.result(), f2.result()]

    statuses = sorted(r[0] for r in results)
    assert statuses == ["err", "ok"]
    err_code = next(r[1] for r in results if r[0] == "err")
    assert err_code == "COUNTER_BUSY"

    # 2. Two counters of same service calling at once -> 2 DIFFERENT tokens
    repo2 = FakeRepository()
    seed_database(repo2)
    repo2.upsert_counter(
        {
            "id": "counter-mumbai-cash-2",
            "org_id": SEED_ORG["id"],
            "service": "cash",
            "status": "idle",
            "current_token_id": None,
        }
    )
    repo2.create_token_atomic("a1@test.com", SEED_ORG["id"], "cash", clock())
    repo2.create_token_atomic("a2@test.com", SEED_ORG["id"], "cash", clock())

    barrier2 = threading.Barrier(2)

    def _call_counter(cid: str):
        barrier2.wait(timeout=5)
        return call_next(repo2, cid, now=clock)

    with ThreadPoolExecutor(max_workers=2) as pool:
        fa = pool.submit(_call_counter, "counter-mumbai-cash-1")
        fb = pool.submit(_call_counter, "counter-mumbai-cash-2")
        ta = fa.result()
        tb = fb.result()

    assert ta["id"] != tb["id"]
    assert {ta["number"], tb["number"]} == {1, 2}
