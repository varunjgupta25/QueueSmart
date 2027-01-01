import asyncio
from datetime import datetime, timedelta, timezone
import logging
import threading
from unittest.mock import Mock

from fastapi.testclient import TestClient
import jwt
import pytest
from starlette.websockets import WebSocketDisconnect

from app.config import get_settings
from app.deps import get_repo
from app.engine import queue_engine
from app.engine.queue_engine import (
    call_next,
    complete_counter,
    expire_overdue_calls,
    leave_queue,
)
from app.events import notify, set_event_loop
from app.main import app
from app.realtime.manager import ConnectionManager
from app.repo import FakeRepository
from app.routers.websocket import TokenScrubbingFilter
from app.security import create_access_token
from scripts.seed import SEED_ORG, seed_database


class FakeClock:
    def __init__(self, start: datetime | None = None) -> None:
        self.now_dt = start or datetime(2026, 12, 22, 10, 0, 0, tzinfo=timezone.utc)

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


def _join(client: TestClient, repo: FakeRepository, email: str, service: str = "cash") -> dict:
    qr_token = queue_engine.get_manager_qr(repo, SEED_ORG["id"])["qr_token"]
    res = client.post(
        "/api/queue/join",
        headers=_auth(email),
        json={
            "org_id": SEED_ORG["id"],
            "service": service,
            "lat": SEED_ORG["lat"],
            "lng": SEED_ORG["lng"],
            "qr_token": qr_token,
        },
    )
    assert res.status_code == 200
    return res.json()


def test_h1_leave_while_called_frees_counter_and_allows_next_call():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo
    staff_headers = _auth("staff@queuesmart.test", "manager")

    with TestClient(app) as client:
        _join(client, repo, "u1@test.com", "cash")
        t2 = _join(client, repo, "u2@test.com", "cash")

        called1 = client.post(
            "/api/counter/counter-mumbai-cash-1/call-next", headers=staff_headers
        )
        assert called1.status_code == 200

        # u1 leaves while called -> counter must become idle immediately
        leave = client.post("/api/queue/leave", headers=_auth("u1@test.com"))
        assert leave.status_code == 200
        assert repo.counters["counter-mumbai-cash-1"]["busy"] is False
        assert repo.counters["counter-mumbai-cash-1"]["current_token_id"] is None

        # Next user can be called without COUNTER_BUSY
        called2 = client.post(
            "/api/counter/counter-mumbai-cash-1/call-next", headers=staff_headers
        )
        assert called2.status_code == 200
        assert called2.json()["id"] == t2["id"]


def test_h1_sweeper_heals_preexisting_orphaned_counters():
    repo = FakeRepository()
    seed_database(repo)
    clock = FakeClock()

    # Case 1: busy counter pointing to a missing token doc
    repo.upsert_counter(
        {
            "id": "counter-mumbai-cash-1",
            "org_id": SEED_ORG["id"],
            "service": "cash",
            "status": "busy",
            "current_token_id": "non-existent-doc-id",
        }
    )
    # Case 2: busy counter pointing to a done token
    tok = repo.create_token_atomic("u1@test.com", SEED_ORG["id"], "loan", clock())
    repo.tokens[tok["_doc_id"]]["status"] = "done"
    repo.upsert_counter(
        {
            "id": "counter-mumbai-loan-1",
            "org_id": SEED_ORG["id"],
            "service": "loan",
            "status": "busy",
            "current_token_id": tok["_doc_id"],
        }
    )

    expire_overdue_calls(repo, now=clock)

    assert repo.counters["counter-mumbai-cash-1"]["busy"] is False
    assert repo.counters["counter-mumbai-cash-1"]["current_token_id"] is None
    assert repo.counters["counter-mumbai-loan-1"]["busy"] is False
    assert repo.counters["counter-mumbai-loan-1"]["current_token_id"] is None


def test_h2_token_ids_are_unique_across_services():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    with TestClient(app) as client:
        cash_tok = _join(client, repo, "u1@test.com", "cash")
        loan_tok = _join(client, repo, "u2@test.com", "loan")
        assert cash_tok["number"] == 1
        assert loan_tok["number"] == 1
        assert cash_tok["id"] != loan_tok["id"]


def test_ws_auth_rejects_invalid_tokens_with_4401_and_accepts_valid():
    repo = FakeRepository()
    seed_database(repo)
    repo.upsert_staff_allowlist_entry(
        {
            "email": "dbstaff@test.com",
            "role": "staff",
            "org_id": SEED_ORG["id"],
            "status": "active",
            "created_by": "seed",
            "created_at": "2026-12-21T00:00:00Z",
            "updated_at": "2026-12-21T00:00:00Z",
        }
    )
    app.dependency_overrides[get_repo] = lambda: repo

    expired_token = jwt.encode(
        {
            "sub": "u1@test.com",
            "email": "u1@test.com",
            "role": "user",
            "exp": int((datetime.now(timezone.utc) - timedelta(minutes=1)).timestamp()),
        },
        "test-jwt-secret-for-unit-tests-only",
        algorithm="HS256",
    )
    wrong_secret_token = jwt.encode(
        {
            "sub": "u1@test.com",
            "email": "u1@test.com",
            "role": "user",
            "exp": int((datetime.now(timezone.utc) + timedelta(minutes=5)).timestamp()),
        },
        "wrong-secret",
        algorithm="HS256",
    )

    with TestClient(app) as client:
        for url in (
            f"/ws/{SEED_ORG['id']}",
            f"/ws/{SEED_ORG['id']}?token=not-a-jwt",
            f"/ws/{SEED_ORG['id']}?token={expired_token}",
            f"/ws/{SEED_ORG['id']}?token={wrong_secret_token}",
        ):
            with pytest.raises(WebSocketDisconnect) as exc_info:
                with client.websocket_connect(url) as ws:
                    ws.receive_json()
            assert exc_info.value.code == 4401

        user_jwt = create_access_token("u1@test.com", "user")
        # JWT says user, DB allowlist says staff -> DB role wins
        staff_jwt = create_access_token("dbstaff@test.com", "user")

        with client.websocket_connect(f"/ws/{SEED_ORG['id']}?token={user_jwt}") as ws_u:
            assert ws_u.receive_json() == {"event": "hello", "org": SEED_ORG["id"]}

        with client.websocket_connect(f"/ws/{SEED_ORG['id']}?token={staff_jwt}") as ws_s:
            assert ws_s.receive_json() == {"event": "hello", "org": SEED_ORG["id"]}


def test_ws_targeting_and_lifecycle_events():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    staff_jwt = create_access_token("staff@queuesmart.test", "manager", org_id=SEED_ORG["id"])
    u1_jwt = create_access_token("u1@test.com", "user")
    u2_jwt = create_access_token("u2@test.com", "user")
    staff_headers = _auth("staff@queuesmart.test", "manager")

    with TestClient(app) as client:
        with (
            client.websocket_connect(f"/ws/{SEED_ORG['id']}?token={staff_jwt}") as ws_staff,
            client.websocket_connect(f"/ws/{SEED_ORG['id']}?token={u1_jwt}") as ws_u1,
            client.websocket_connect(f"/ws/{SEED_ORG['id']}?token={u2_jwt}") as ws_u2,
        ):
            assert ws_staff.receive_json()["event"] == "hello"
            assert ws_u1.receive_json()["event"] == "hello"
            assert ws_u2.receive_json()["event"] == "hello"

            # Join u1: u1 gets your_turn_soon + queue_update([u1]), u2 gets queue_update([]), staff gets queue_update([customer_label])
            t1 = _join(client, repo, "u1@test.com", "cash")
            assert ws_u1.receive_json() == {
                "event": "your_turn_soon",
                "token_id": t1["id"],
                "eta_minutes": 0,
            }
            assert ws_u1.receive_json() == {
                "event": "queue_update",
                "service": "cash",
                "tokens": [t1],
            }
            assert ws_u2.receive_json() == {
                "event": "queue_update",
                "service": "cash",
                "tokens": [],
            }
            staff_q1 = ws_staff.receive_json()
            assert staff_q1["event"] == "queue_update"
            assert len(staff_q1["tokens"]) == 1
            assert staff_q1["tokens"][0]["customer_label"] == "u***@test.com"
            assert "user_email" not in staff_q1["tokens"][0]

            # Join u2: u2 gets your_turn_soon + queue_update([u2]), u1 gets queue_update([u1]) without u2
            t2 = _join(client, repo, "u2@test.com", "cash")
            u1_msg = ws_u1.receive_json()
            assert u1_msg["event"] == "queue_update"
            assert [t["user_email"] for t in u1_msg["tokens"]] == ["u1@test.com"]
            assert "u2@test.com" not in str(u1_msg)

            assert ws_u2.receive_json()["event"] == "your_turn_soon"
            u2_q = ws_u2.receive_json()
            assert u2_q == {"event": "queue_update", "service": "cash", "tokens": [t2]}

            staff_q2 = ws_staff.receive_json()
            assert len(staff_q2["tokens"]) == 2

            # Call-next u1 -> called to staff and u1 ONLY (not u2) + queue_update
            client.post("/api/counter/counter-mumbai-cash-1/call-next", headers=staff_headers)
            assert ws_staff.receive_json() == {
                "event": "called",
                "token_id": t1["id"],
                "counter": "counter-mumbai-cash-1",
            }
            assert ws_u1.receive_json() == {
                "event": "called",
                "token_id": t1["id"],
                "counter": "counter-mumbai-cash-1",
            }
            assert ws_staff.receive_json()["event"] == "queue_update"
            assert ws_u1.receive_json()["event"] == "queue_update"
            u2_after_call = ws_u2.receive_json()
            assert u2_after_call["event"] == "queue_update"
            assert u2_after_call["tokens"][0]["position"] == 1

            # Skip u1 -> skipped to staff and u1 ONLY (not u2) + queue_update
            client.post("/api/counter/counter-mumbai-cash-1/skip", headers=staff_headers)
            assert ws_staff.receive_json() == {"event": "skipped", "token_id": t1["id"]}
            assert ws_u1.receive_json() == {"event": "skipped", "token_id": t1["id"]}
            assert ws_staff.receive_json()["event"] == "queue_update"
            assert ws_u1.receive_json() == {"event": "queue_update", "service": "cash", "tokens": []}
            assert ws_u2.receive_json()["event"] == "queue_update"

            # Call-next u2, then complete u2 -> complete sends queue_update, NEVER 'completed'
            client.post("/api/counter/counter-mumbai-cash-1/call-next", headers=staff_headers)
            assert ws_staff.receive_json()["event"] == "called"
            assert ws_u2.receive_json()["event"] == "called"
            assert ws_staff.receive_json()["event"] == "queue_update"
            assert ws_u1.receive_json()["event"] == "queue_update"
            assert ws_u2.receive_json()["event"] == "queue_update"

            client.post("/api/counter/counter-mumbai-cash-1/complete", headers=staff_headers)
            assert ws_staff.receive_json() == {"event": "queue_update", "service": "cash", "tokens": []}
            assert ws_u1.receive_json() == {"event": "queue_update", "service": "cash", "tokens": []}
            assert ws_u2.receive_json() == {"event": "queue_update", "service": "cash", "tokens": []}

            # Join u2 again, then leave -> queue_update
            _join(client, repo, "u2@test.com", "cash")
            assert ws_u2.receive_json()["event"] == "your_turn_soon"
            assert ws_staff.receive_json()["event"] == "queue_update"
            assert ws_u1.receive_json()["event"] == "queue_update"
            assert ws_u2.receive_json()["event"] == "queue_update"

            client.post("/api/queue/leave", headers=_auth("u2@test.com"))
            assert ws_staff.receive_json() == {"event": "queue_update", "service": "cash", "tokens": []}
            assert ws_u1.receive_json() == {"event": "queue_update", "service": "cash", "tokens": []}
            assert ws_u2.receive_json() == {"event": "queue_update", "service": "cash", "tokens": []}


def test_your_turn_soon_fires_once_at_threshold_crossing_only():
    repo = FakeRepository()
    seed_database(repo)
    clock = FakeClock()
    app.dependency_overrides[get_repo] = lambda: repo

    u5_jwt = create_access_token("u5@test.com", "user")
    staff_jwt = create_access_token("staff@queuesmart.test", "manager", org_id=SEED_ORG["id"])

    with TestClient(app) as client:
        # Join 4 users first -> u5 joins at position 5, eta = 4*3 = 12 (no alert)
        for i in range(1, 5):
            _join(client, repo, f"u{i}@test.com", "cash")

        with (
            client.websocket_connect(f"/ws/{SEED_ORG['id']}?token={u5_jwt}") as ws_u5,
            client.websocket_connect(f"/ws/{SEED_ORG['id']}?token={staff_jwt}") as ws_staff,
        ):
            assert ws_u5.receive_json()["event"] == "hello"
            assert ws_staff.receive_json()["event"] == "hello"

            t5 = _join(client, repo, "u5@test.com", "cash")
            assert t5["position"] == 5
            assert t5["eta_minutes"] == 12
            assert ws_u5.receive_json()["event"] == "queue_update"
            assert ws_staff.receive_json()["event"] == "queue_update"

            # u1 leaves -> u5 moves to position 4, eta = 9 (<= 10) -> alert fires ONCE for u5 ONLY
            leave_queue(repo, "u1@test.com")
            assert ws_u5.receive_json() == {
                "event": "your_turn_soon",
                "token_id": t5["id"],
                "eta_minutes": 9,
            }
            assert ws_u5.receive_json()["event"] == "queue_update"
            # Staff must NOT receive your_turn_soon
            assert ws_staff.receive_json()["event"] == "queue_update"

            # u2 leaves -> u5 moves to position 3, eta = 6 -> NO second your_turn_soon
            leave_queue(repo, "u2@test.com")
            assert ws_u5.receive_json()["event"] == "queue_update"
            assert ws_staff.receive_json()["event"] == "queue_update"


def test_auto_skip_broadcasts_skipped_and_queue_update():
    repo = FakeRepository()
    seed_database(repo)
    clock = FakeClock()
    app.dependency_overrides[get_repo] = lambda: repo
    u1_jwt = create_access_token("u1@test.com", "user")

    with TestClient(app) as client:
        with client.websocket_connect(f"/ws/{SEED_ORG['id']}?token={u1_jwt}") as ws_u1:
            assert ws_u1.receive_json()["event"] == "hello"
            tok = repo.create_token_atomic("u1@test.com", SEED_ORG["id"], "cash", clock())
            call_next(repo, "counter-mumbai-cash-1", now=clock)
            assert ws_u1.receive_json() == {
                "event": "called",
                "token_id": tok["id"],
                "counter": "counter-mumbai-cash-1",
            }
            assert ws_u1.receive_json()["event"] == "queue_update"

            clock.advance(121)
            expire_overdue_calls(repo, now=clock)
            assert ws_u1.receive_json() == {"event": "skipped", "token_id": tok["id"]}
            assert ws_u1.receive_json() == {"event": "queue_update", "service": "cash", "tokens": []}


def test_notify_from_worker_thread_and_no_loop_safety():
    # With no event loop set -> raises nothing
    set_event_loop(None)
    notify({"event": "skipped", "token_id": "x", "org_id": "o1", "user_email": "a@b.com"})

    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo
    u1_jwt = create_access_token("u1@test.com", "user")

    with TestClient(app) as client:
        with client.websocket_connect(f"/ws/{SEED_ORG['id']}?token={u1_jwt}") as ws_u1:
            assert ws_u1.receive_json()["event"] == "hello"
            t = threading.Thread(
                target=notify,
                args=(
                    {
                        "event": "called",
                        "token_id": "T-999",
                        "counter": "c1",
                        "org_id": SEED_ORG["id"],
                        "user_email": "u1@test.com",
                    },
                ),
            )
            t.start()
            t.join(timeout=5)
            assert ws_u1.receive_json() == {
                "event": "called",
                "token_id": "T-999",
                "counter": "c1",
            }


def test_manager_drops_dead_socket_and_enforces_5_connection_cap():
    mgr = ConnectionManager()

    class DeadSocket:
        async def send_json(self, _payload):
            raise RuntimeError("socket closed")

    class LiveSocket:
        def __init__(self):
            self.sent = []

        async def send_json(self, payload):
            self.sent.append(payload)

    dead = DeadSocket()
    live = LiveSocket()
    assert mgr.register(dead, "o1", "staff@test.com", "staff") is True
    assert mgr.register(live, "o1", "staff@test.com", "staff") is True

    asyncio.run(
        mgr.dispatch_event(
            {"event": "skipped", "token_id": "T-1", "org_id": "o1", "user_email": "u@test.com"}
        )
    )
    assert live.sent == [{"event": "skipped", "token_id": "T-1"}]
    assert len(mgr._get_room_connections("o1")) == 1

    # 6th connection by same user via WebSocket endpoint gets 4429
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo
    user_jwt = create_access_token("cap@test.com", "user")

    with TestClient(app) as client:
        sockets = []
        try:
            for _ in range(5):
                ws = client.websocket_connect(f"/ws/{SEED_ORG['id']}?token={user_jwt}")
                conn = ws.__enter__()
                assert conn.receive_json()["event"] == "hello"
                sockets.append(ws)

            with pytest.raises(WebSocketDisconnect) as exc_info:
                with client.websocket_connect(f"/ws/{SEED_ORG['id']}?token={user_jwt}") as ws6:
                    ws6.receive_json()
            assert exc_info.value.code == 4429
        finally:
            for ws in sockets:
                ws.__exit__(None, None, None)


def test_access_log_filter_strips_token():
    log_filter = TokenScrubbingFilter()
    record = logging.LogRecord(
        name="uvicorn.access",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg='%s - "%s %s HTTP/%s" %d',
        args=("127.0.0.1", "GET", "/ws/org-1?token=secret.jwt.value&foo=bar", "1.1", 101),
        exc_info=None,
    )
    assert log_filter.filter(record) is True
    formatted = record.getMessage()
    assert "secret.jwt.value" not in formatted
    assert "token=[REDACTED]" in formatted


def test_list_today_active_tokens_excludes_old_and_finished_tokens():
    repo = FakeRepository()
    seed_database(repo)
    clock = FakeClock()

    t_today = repo.create_token_atomic("u1@test.com", SEED_ORG["id"], "cash", clock())
    t_done = repo.create_token_atomic("u2@test.com", SEED_ORG["id"], "cash", clock())
    repo.tokens[t_done["_doc_id"]]["status"] = "done"

    yesterday = clock() - timedelta(days=1)
    t_old = repo.create_token_atomic("u3@test.com", SEED_ORG["id"], "cash", yesterday)

    today_active = repo.list_today_active_tokens(SEED_ORG["id"], "cash", clock())
    assert [t["id"] for t in today_active] == [t_today["id"]]
    assert t_old["id"] not in [t["id"] for t in today_active]
