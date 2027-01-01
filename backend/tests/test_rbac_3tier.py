from datetime import datetime, timedelta, timezone

from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
import jwt
import pytest

from app.config import get_settings
from app.deps import get_repo
from app.engine import queue_engine
from app.engine.queue_engine import (
    call_next,
    expire_overdue_calls,
    set_rate_limiter_clock,
)
from app.main import app
from app.repo import FakeRepository, to_iso_utc, utc_now
from app.routers.auth import get_otp_service
from app.security import create_access_token, verify_entrance_qr_token
from app.services.otp_service import OtpService
from app.services.staff_auth import set_cache_clock
from scripts.migrate_allowlist import migrate_allowlist

PUBLIC_API_ROUTES = frozenset(
    {
        ("POST", "/api/auth/request-otp"),
        ("POST", "/api/auth/verify-otp"),
        ("POST", "/api/auth/staff/verify-otp"),
        ("POST", "/api/auth/demo-staff"),
        ("GET", "/api/health"),
        ("GET", "/api/config/public"),
    }
)


@pytest.fixture(autouse=True)
def isolated_3tier_env(monkeypatch):
    get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-for-unit-tests-only")
    monkeypatch.setenv("QR_SIGNING_SECRET", "test-qr-signing-secret-for-unit-tests")
    monkeypatch.setenv("SUPER_ADMIN_EMAILS", "super@queuesmart.app")
    monkeypatch.setenv("ENABLE_DEMO_STAFF", "false")
    yield
    app.dependency_overrides.clear()
    get_settings.cache_clear()


def _client(repo: FakeRepository, sent: list[tuple[str, str]] | None = None) -> TestClient:
    sink = sent if sent is not None else []
    app.dependency_overrides[get_repo] = lambda: repo
    app.dependency_overrides[get_otp_service] = lambda: OtpService(
        repo=repo, sender=lambda to, otp: sink.append((to, otp))
    )
    return TestClient(app)


def _auth(email: str, role: str = "user", org_id: str | None = None) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(email, role, org_id=org_id)}"}


def _collect_dep_names(dependant) -> set[str]:
    names: set[str] = set()
    if dependant is None:
        return names
    call = getattr(dependant, "call", None)
    if call is not None:
        names.add(getattr(call, "__qualname__", getattr(call, "__name__", str(call))))
    for sub in getattr(dependant, "dependencies", []) or []:
        names |= _collect_dep_names(sub)
    return names


def test_every_non_public_api_route_has_auth_dependency():
    missing: list[tuple[str, str]] = []
    for route in app.routes:
        if not isinstance(route, APIRoute) or not route.path.startswith("/api/"):
            continue
        dep_names = _collect_dep_names(route.dependant)
        has_auth = any(
            marker in name
            for name in dep_names
            for marker in ("get_principal", "get_current_user", "require_role")
        )
        for method in sorted(route.methods or ()):
            if method in ("HEAD", "OPTIONS"):
                continue
            if (method, route.path) in PUBLIC_API_ROUTES:
                continue
            if not has_auth:
                missing.append((method, route.path))
    assert missing == [], f"Non-public routes missing auth dependencies: {missing}"


def test_end_to_end_super_admin_to_manager_to_staff_provisioning_and_jwt_lifetimes():
    repo = FakeRepository()
    sent: list[tuple[str, str]] = []

    with _client(repo, sent) as client:
        # 1. super_admin logs in through shared staff OTP flow (never stored in DB)
        assert (
            client.post(
                "/api/auth/request-otp",
                json={"email": "SUPER@queuesmart.app", "portal": "staff"},
            ).status_code
            == 200
        )
        super_otp = sent[-1][1]
        super_login = client.post(
            "/api/auth/verify-otp",
            json={"email": "super@queuesmart.app", "otp": super_otp, "portal": "staff"},
        )
        assert super_login.status_code == 200
        s_body = super_login.json()
        assert s_body["home_path"] == "/super-admin"
        assert s_body["user"]["role"] == "super_admin"
        assert repo.get_staff_allowlist_entry("super@queuesmart.app") is None
        assert repo.get_user("super@queuesmart.app") is None

        s_claims = jwt.decode(
            s_body["token"],
            "test-jwt-secret-for-unit-tests-only",
            algorithms=["HS256"],
        )
        assert s_claims["exp"] - s_claims["iat"] == 3600  # 1h for super_admin
        super_headers = {"Authorization": f"Bearer {s_body['token']}"}

        # 2. super_admin creates an org and assigns a manager
        org_res = client.post(
            "/api/super-admin/orgs",
            headers=super_headers,
            json={
                "org_id": "hdfc-bandra",
                "name": "HDFC Bandra West",
                "city": "Mumbai",
                "lat": 19.0596,
                "lng": 72.8295,
            },
        )
        assert org_res.status_code == 201
        assert org_res.json()["status"] == "active"

        mgr_assign = client.post(
            "/api/super-admin/managers",
            headers=super_headers,
            json={"email": "Mgr.Bandra@bank.com", "org_id": "hdfc-bandra"},
        )
        assert mgr_assign.status_code == 201
        assert mgr_assign.json()["role"] == "manager"
        assert mgr_assign.json()["status"] == "active"

        # 3. Manager logs in via OTP -> gets role=manager, org_id=hdfc-bandra, home_path=/manager, 8h JWT
        assert (
            client.post(
                "/api/auth/request-otp",
                json={"email": "mgr.bandra@bank.com", "portal": "staff"},
            ).status_code
            == 200
        )
        mgr_login = client.post(
            "/api/auth/verify-otp",
            json={"email": "mgr.bandra@bank.com", "otp": sent[-1][1], "portal": "staff"},
        )
        assert mgr_login.status_code == 200
        m_body = mgr_login.json()
        assert m_body["home_path"] == "/manager"
        assert m_body["user"]["role"] == "manager"
        assert m_body["user"]["org_id"] == "hdfc-bandra"
        m_claims = jwt.decode(
            m_body["token"], "test-jwt-secret-for-unit-tests-only", algorithms=["HS256"]
        )
        assert m_claims["exp"] - m_claims["iat"] == 8 * 3600
        mgr_headers = {"Authorization": f"Bearer {m_body['token']}"}

        # Manager gets 403 on super-admin routes
        assert client.get("/api/super-admin/orgs", headers=mgr_headers).status_code == 403

        # 4. Manager creates a counter and adds a staff email
        ctr_res = client.post(
            "/api/manager/counters",
            headers=mgr_headers,
            json={"name": "Counter 1", "service": "cash"},
        )
        assert ctr_res.status_code == 201
        counter_id = ctr_res.json()["id"]

        staff_add = client.post(
            "/api/manager/staff",
            headers=mgr_headers,
            json={"email": "Op1@bank.com"},
        )
        assert staff_add.status_code == 201
        assert staff_add.json()["role"] == "staff"
        assert staff_add.json()["org_id"] == "hdfc-bandra"

        # 5. Staff logs in -> role=staff scoped to hdfc-bandra, home_path=/counter
        assert (
            client.post(
                "/api/auth/request-otp",
                json={"email": "op1@bank.com", "portal": "staff"},
            ).status_code
            == 200
        )
        staff_login = client.post(
            "/api/auth/verify-otp",
            json={"email": "op1@bank.com", "otp": sent[-1][1], "portal": "staff"},
        )
        assert staff_login.status_code == 200
        st_body = staff_login.json()
        assert st_body["home_path"] == "/counter"
        assert st_body["user"]["role"] == "staff"
        assert st_body["user"]["org_id"] == "hdfc-bandra"
        staff_headers = {"Authorization": f"Bearer {st_body['token']}"}

        # Staff -> 403 on /api/manager/* and /api/super-admin/*
        assert client.get("/api/manager/overview", headers=staff_headers).status_code == 403
        assert client.get("/api/manager/counters", headers=staff_headers).status_code == 403
        assert client.get("/api/manager/qr", headers=staff_headers).status_code == 403
        assert client.get("/api/super-admin/orgs", headers=staff_headers).status_code == 403

        # Staff can read own counter's QR; manager overview reads today's tokens cleanly
        c_qr = client.get(f"/api/counter/{counter_id}/qr", headers=staff_headers)
        assert c_qr.status_code == 200
        overview = client.get("/api/manager/overview", headers=mgr_headers)
        assert overview.status_code == 200
        assert overview.json()["active_counters"] == 1


def test_role_boundaries_404_cross_org_409_conflicts_and_422_extra_forbid():
    repo = FakeRepository()
    now_iso = to_iso_utc(utc_now())
    repo.upsert_org(
        {"id": "org-1", "name": "Org 1", "type": "bank", "lat": 19.0, "lng": 72.8, "status": "active"}
    )
    repo.upsert_org(
        {"id": "org-2", "name": "Org 2", "type": "bank", "lat": 19.1, "lng": 72.9, "status": "active"}
    )
    repo.upsert_counter({"id": "c-org-2", "org_id": "org-2", "service": "cash", "name": "C2", "status": "active"})
    repo.upsert_staff_allowlist_entry(
        {"email": "mgr1@b.com", "role": "manager", "org_id": "org-1", "status": "active", "created_by": "super", "created_at": now_iso, "updated_at": now_iso}
    )
    repo.upsert_staff_allowlist_entry(
        {"email": "mgr1b@b.com", "role": "manager", "org_id": "org-1", "status": "active", "created_by": "super", "created_at": now_iso, "updated_at": now_iso}
    )
    repo.upsert_staff_allowlist_entry(
        {"email": "staff2@b.com", "role": "staff", "org_id": "org-2", "status": "active", "created_by": "mgr2", "created_at": now_iso, "updated_at": now_iso}
    )

    mgr1 = _auth("mgr1@b.com", "manager", "org-1")
    forged_staff_jwt = _auth("outsider@b.com", "super_admin")

    with _client(repo) as client:
        # Never authorize from JWT claims
        assert client.get("/api/super-admin/orgs", headers=forged_staff_jwt).status_code == 403

        # Client-sent role or org_id -> 422 extra="forbid"
        assert (
            client.post(
                "/api/manager/staff",
                headers=mgr1,
                json={"email": "new@b.com", "role": "manager"},
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/api/manager/staff",
                headers=mgr1,
                json={"email": "new@b.com", "org_id": "org-2"},
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/api/manager/counters",
                headers=mgr1,
                json={"name": "Desk", "service": "cash", "org_id": "org-2"},
            ).status_code
            == 422
        )

        # Cannot add super_admin email as staff -> 403
        assert (
            client.post(
                "/api/manager/staff",
                headers=mgr1,
                json={"email": "super@queuesmart.app"},
            ).status_code
            == 403
        )

        # Cannot overwrite an email that exists in another org -> 409
        dup_other = client.post(
            "/api/manager/staff", headers=mgr1, json={"email": "staff2@b.com"}
        )
        assert dup_other.status_code == 409
        assert dup_other.json()["code"] == "EMAIL_EXISTS"

        # Cannot touch another org's counter or staff -> 404
        assert (
            client.patch(
                "/api/manager/counters/c-org-2",
                headers=mgr1,
                json={"name": "Hijack"},
            ).status_code
            == 404
        )
        assert (
            client.delete("/api/manager/counters/c-org-2", headers=mgr1).status_code
            == 404
        )
        assert (
            client.delete("/api/manager/staff/staff2@b.com", headers=mgr1).status_code
            == 404
        )

        # Cannot remove self -> 409; cannot remove another manager -> 403
        assert (
            client.delete("/api/manager/staff/mgr1@b.com", headers=mgr1).status_code == 409
        )
        assert (
            client.delete("/api/manager/staff/mgr1b@b.com", headers=mgr1).status_code
            == 403
        )


def test_revoking_staff_and_suspending_org_block_valid_jwt_after_cache_invalidates():
    repo = FakeRepository()
    now = utc_now()
    now_iso = to_iso_utc(now)
    mono = [1000.0]
    set_cache_clock(lambda: mono[0])

    repo.upsert_org(
        {"id": "org-live", "name": "Live Branch", "type": "bank", "lat": 19.0, "lng": 72.8, "status": "active"}
    )
    repo.upsert_counter({"id": "c-live-1", "org_id": "org-live", "service": "cash", "name": "C1", "status": "active"})
    repo.upsert_staff_allowlist_entry(
        {"email": "s1@live.com", "role": "staff", "org_id": "org-live", "status": "active", "created_by": "m@live.com", "created_at": now_iso, "updated_at": now_iso}
    )
    repo.upsert_staff_allowlist_entry(
        {"email": "m@live.com", "role": "manager", "org_id": "org-live", "status": "active", "created_by": "super", "created_at": now_iso, "updated_at": now_iso}
    )

    s1_headers = _auth("s1@live.com", "staff", "org-live")
    m_headers = _auth("m@live.com", "manager", "org-live")

    with _client(repo) as client:
        # Warm 30s TTL cache
        assert client.get("/api/counter/c-live-1/qr", headers=s1_headers).status_code == 200
        assert client.get("/api/manager/overview", headers=m_headers).status_code == 200

        # Simulate external DB revocation bypassing local cache invalidation
        repo.patch_staff_allowlist_entry("s1@live.com", {"status": "revoked"})
        # Within 30s cache window -> still cached
        mono[0] += 5.0
        assert client.get("/api/orgs/org-live/counters", headers=s1_headers).status_code == 200
        # After 30s cache TTL expires -> rejected immediately!
        mono[0] += 31.0
        r_rev = client.get("/api/orgs/org-live/counters", headers=s1_headers)
        assert r_rev.status_code == 403
        assert r_rev.json()["code"] == "STAFF_ACCESS_REVOKED"

        # Suspending org via API immediately blocks manager's still-valid JWT
        super_headers = _auth("super@queuesmart.app", "super_admin")
        susp = client.patch(
            "/api/super-admin/orgs/org-live",
            headers=super_headers,
            json={"status": "suspended"},
        )
        assert susp.status_code == 200
        r_susp = client.get("/api/manager/overview", headers=m_headers)
        assert r_susp.status_code == 403
        assert r_susp.json()["code"] == "ORG_SUSPENDED"


def test_qr_pause_resume_regenerate_zero_writes_counter_rate_limit_and_no_static_route():
    repo = FakeRepository()
    now_iso = to_iso_utc(utc_now())
    mono = [500.0]
    set_rate_limiter_clock(lambda: mono[0])

    repo.upsert_org(
        {"id": "org-qr", "name": "QR Branch", "type": "bank", "lat": 19.0, "lng": 72.8, "status": "active", "qr_enabled": True, "qr_version": 1}
    )
    repo.upsert_org(
        {"id": "org-other", "name": "Other Branch", "type": "bank", "lat": 19.1, "lng": 72.9, "status": "active"}
    )
    repo.upsert_counter({"id": "c-qr-1", "org_id": "org-qr", "service": "cash", "name": "C1", "status": "active"})
    repo.upsert_counter({"id": "c-other-1", "org_id": "org-other", "service": "cash", "name": "C2", "status": "active"})
    repo.upsert_staff_allowlist_entry(
        {"email": "mgr@qr.com", "role": "manager", "org_id": "org-qr", "status": "active", "created_by": "super", "created_at": now_iso, "updated_at": now_iso}
    )
    repo.upsert_staff_allowlist_entry(
        {"email": "staff@qr.com", "role": "staff", "org_id": "org-qr", "status": "active", "created_by": "mgr@qr.com", "created_at": now_iso, "updated_at": now_iso}
    )

    mgr_headers = _auth("mgr@qr.com", "manager", "org-qr")
    staff_headers = _auth("staff@qr.com", "staff", "org-qr")
    user_headers = _auth("cust@qr.com", "user")

    with _client(repo) as client:
        # Static / old printable QR route removed
        assert client.get("/api/orgs/org-qr/qr", headers=mgr_headers).status_code == 404

        # QR endpoints do ZERO repo writes
        writes_before = repo.write_ops
        m_qr_res = client.get("/api/manager/qr", headers=mgr_headers)
        assert m_qr_res.status_code == 200
        assert "no-store" in (m_qr_res.headers.get("cache-control") or "")
        m_qr = m_qr_res.json()["qr_token"]

        c_qr_res = client.get("/api/counter/c-qr-1/qr", headers=staff_headers)
        assert c_qr_res.status_code == 200
        assert "no-store" in (c_qr_res.headers.get("cache-control") or "")
        c_qr = c_qr_res.json()["qr_token"]
        assert repo.write_ops == writes_before

        # Counter QR payload has src = counter:<id>
        decoded_c = verify_entrance_qr_token(c_qr, int(utc_now().timestamp()))
        assert decoded_c["src"] == "counter:c-qr-1"

        # Counter QR rate limit: 1 req / 5s per user -> 429 on immediate repeat, ok after 5s
        assert client.get("/api/counter/c-qr-1/qr", headers=staff_headers).status_code == 429
        mono[0] += 5.1
        assert client.get("/api/counter/c-qr-1/qr", headers=staff_headers).status_code == 200

        # Staff cannot call manager QR controls (403) and gets 404 on other org's counter QR
        assert client.get("/api/manager/qr", headers=staff_headers).status_code == 403
        assert client.post("/api/manager/qr/pause", headers=staff_headers).status_code == 403
        assert client.post("/api/manager/qr/regenerate", headers=staff_headers).status_code == 403
        assert client.get("/api/counter/c-other-1/qr", headers=staff_headers).status_code == 404

        # Pause -> joins fail with QR_PAUSED; Resume -> old still-in-window token works again
        assert client.post("/api/manager/qr/pause", headers=mgr_headers).status_code == 200
        paused_join = client.post(
            "/api/queue/join",
            headers=user_headers,
            json={"org_id": "org-qr", "service": "cash", "lat": 19.0, "lng": 72.8, "qr_token": m_qr},
        )
        assert paused_join.status_code == 403
        assert paused_join.json()["code"] == "QR_PAUSED"

        assert client.post("/api/manager/qr/resume", headers=mgr_headers).status_code == 200

        # Regenerate bumps ver -> old QR codes die immediately with QR_INVALID; new code works (tracking qr_src)
        regen = client.post("/api/manager/qr/regenerate", headers=mgr_headers)
        assert regen.status_code == 200
        new_qr = regen.json()["qr_token"]
        old_rejected = client.post(
            "/api/queue/join",
            headers=user_headers,
            json={"org_id": "org-qr", "service": "cash", "lat": 19.0, "lng": 72.8, "qr_token": c_qr},
        )
        assert old_rejected.status_code == 403
        assert old_rejected.json()["code"] == "QR_INVALID"

        ok_join = client.post(
            "/api/queue/join",
            headers=user_headers,
            json={"org_id": "org-qr", "service": "cash", "lat": 19.0, "lng": 72.8, "qr_token": new_qr},
        )
        assert ok_join.status_code == 200
        assert "qr_src" not in ok_join.json()
        stored_tok = next(iter(repo.tokens.values()))
        assert stored_tok["qr_src"] == "manager"
        assert stored_tok["day"] == utc_now().astimezone(timezone.utc).strftime("%Y%m%d")


def test_join_failure_cooldown_after_3_failures_and_profile_privacy(monkeypatch):
    repo = FakeRepository()
    now_iso = to_iso_utc(utc_now())
    mono = [2000.0]
    set_rate_limiter_clock(lambda: mono[0])

    repo.upsert_org({"id": "org-p", "name": "Branch P", "type": "bank", "lat": 19.0, "lng": 72.8, "status": "active"})
    repo.upsert_counter({"id": "c-p-1", "org_id": "org-p", "service": "cash", "name": "C1", "status": "active"})
    repo.upsert_staff_allowlist_entry(
        {"email": "staff@p.com", "role": "staff", "org_id": "org-p", "status": "active", "created_by": "m@p.com", "created_at": now_iso, "updated_at": now_iso}
    )

    user_headers = _auth("alice.customer@example.com", "user")
    bad_user_headers = _auth("abuser@example.com", "user")
    staff_headers = _auth("staff@p.com", "staff", "org-p")

    with _client(repo) as client:
        # Customer profile: strip control chars, require consent, reject phone/age via extra="forbid"
        extra_res = client.patch(
            "/api/me/profile",
            headers=user_headers,
            json={"display_name": "Alice", "phone": "9999999999"},
        )
        assert extra_res.status_code == 422

        prof_res = client.patch(
            "/api/me/profile",
            headers=user_headers,
            json={"display_name": "Alice\n\x07 Wonder", "consent": True},
        )
        assert prof_res.status_code == 200
        assert prof_res.json()["display_name"] == "Alice Wonder"
        assert prof_res.json()["consent_at"] is not None

        qr = client.get("/api/counter/c-p-1/qr", headers=staff_headers).json()["qr_token"]
        joined = client.post(
            "/api/queue/join",
            headers=user_headers,
            json={"org_id": "org-p", "service": "cash", "lat": 19.0, "lng": 72.8, "qr_token": qr},
        )
        assert joined.status_code == 200

        # Staff payloads expose customer_label ("Alice Wonder") and NEVER user_email
        q_rows = client.get("/api/orgs/org-p/queue", headers=staff_headers).json()
        assert len(q_rows) == 1
        assert q_rows[0]["customer_label"] == "Alice Wonder"
        assert "user_email" not in q_rows[0]

        called = client.post("/api/counter/c-p-1/call-next", headers=staff_headers)
        assert called.status_code == 200
        assert called.json()["customer_label"] == "Alice Wonder"
        assert "user_email" not in called.json()

        # Recall re-emits called notification without resetting grace timer
        events: list[dict] = []
        monkeypatch.setattr(queue_engine, "notify", events.append)
        before_called_at = repo.tokens[q_rows[0]["id"]]["called_at"]
        recall = client.post("/api/counter/c-p-1/recall", headers=staff_headers)
        assert recall.status_code == 200
        assert repo.tokens[q_rows[0]["id"]]["called_at"] == before_called_at
        assert events == [
            {
                "event": "called",
                "token_id": q_rows[0]["id"],
                "counter": "c-p-1",
                "org_id": "org-p",
                "service": "cash",
                "user_email": "alice.customer@example.com",
            }
        ]

        # 3 QR/range failures -> 5 min cooldown with TOO_MANY_ATTEMPTS (429 + Retry-After)
        for _ in range(3):
            r_fail = client.post(
                "/api/queue/join",
                headers=bad_user_headers,
                json={"org_id": "org-p", "service": "cash", "lat": 19.0, "lng": 72.8, "qr_token": "tampered"},
            )
            assert r_fail.status_code == 403
        r_cd = client.post(
            "/api/queue/join",
            headers=bad_user_headers,
            json={"org_id": "org-p", "service": "cash", "lat": 19.0, "lng": 72.8, "qr_token": qr},
        )
        assert r_cd.status_code == 429
        assert r_cd.json()["code"] == "TOO_MANY_ATTEMPTS"
        assert int(r_cd.headers["retry-after"]) > 0


def test_recall_does_not_extend_120s_grace_timer():
    repo = FakeRepository()
    t0 = datetime(2026, 12, 24, 10, 0, 0, tzinfo=timezone.utc)
    repo.upsert_org({"id": "org-r", "name": "R", "type": "bank", "lat": 19.0, "lng": 72.8, "status": "active"})
    repo.upsert_counter({"id": "c-r-1", "org_id": "org-r", "service": "cash", "name": "C1", "status": "active"})
    repo.create_token_atomic("u@r.com", "org-r", "cash", t0)
    call_next(repo, "c-r-1", caller_org_id="org-r", now=lambda: t0)

    # Recall at t0 + 90s must NOT reset grace timer
    queue_engine.recall_counter(repo, "c-r-1", "org-r", now=lambda: t0 + timedelta(seconds=90))
    # At t0 + 121s -> still expires!
    expired = expire_overdue_calls(repo, now=lambda: t0 + timedelta(seconds=121))
    assert len(expired) == 1
    assert expired[0]["status"] == "skipped"


def test_migration_script_dry_run_maps_admin_and_active():
    repo = FakeRepository()
    repo.upsert_staff_allowlist_entry(
        {
            "email": "old.admin@bank.com",
            "role": "admin",
            "org_id": "org-1",
            "active": True,
            "added_by": "seed",
            "created_at": "2026-12-01T00:00:00Z",
        }
    )
    repo.upsert_staff_allowlist_entry(
        {
            "email": "old.revoked@bank.com",
            "role": "staff",
            "org_id": "org-1",
            "active": False,
            "added_by": "old.admin@bank.com",
            "created_at": "2026-12-01T00:00:00Z",
        }
    )

    dry_report = migrate_allowlist(repo, apply=False, now_iso="2026-12-27T00:00:00Z")
    assert len(dry_report) == 2
    by_email = {item["email"]: item for item in dry_report}
    assert by_email["old.admin@bank.com"]["after_role"] == "manager"
    assert by_email["old.admin@bank.com"]["after_status"] == "active"
    assert by_email["old.admin@bank.com"]["applied"] is False
    assert by_email["old.revoked@bank.com"]["after_role"] == "staff"
    assert by_email["old.revoked@bank.com"]["after_status"] == "revoked"
    # Dry-run leaves DB untouched
    assert repo.get_staff_allowlist_entry("old.admin@bank.com")["role"] == "admin"

    apply_report = migrate_allowlist(repo, apply=True, now_iso="2026-12-27T00:00:00Z")
    assert all(item["applied"] for item in apply_report)
    assert repo.get_staff_allowlist_entry("old.admin@bank.com")["role"] == "manager"
    assert repo.get_staff_allowlist_entry("old.admin@bank.com")["status"] == "active"
    # Idempotent second dry-run reports zero needed changes
    repeat = migrate_allowlist(repo, apply=False, now_iso="2026-12-27T00:00:00Z")
    assert all(not item["changed"] for item in repeat)
