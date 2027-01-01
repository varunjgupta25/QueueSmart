from datetime import datetime, timedelta, timezone

from fastapi import Depends
from fastapi.testclient import TestClient
import jwt
import pytest

from app.config import get_settings
from app.deps import get_repo, require_staff
from app.errors import ApiError
from app.main import app
from app.repo import FakeRepository
from app.routers.auth import get_otp_service
from app.security import (
    create_access_token,
    decode_access_token,
    generate_otp,
    hash_otp,
    verify_otp_hash,
)
from app.services.otp_service import OtpService


class FakeClock:
    def __init__(self, start: float = 1_700_000_000.0) -> None:
        self.now = start

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


@pytest.fixture(autouse=True)
def isolated_auth_env(monkeypatch):
    get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-for-unit-tests-only")
    yield
    app.dependency_overrides.clear()
    get_settings.cache_clear()


def _make_client(repo: FakeRepository, clock: FakeClock, sent: list[tuple[str, str]]) -> TestClient:
    service = OtpService(
        repo=repo,
        clock=clock,
        sender=lambda to, otp: sent.append((to, otp)),
    )
    app.dependency_overrides[get_repo] = lambda: repo
    app.dependency_overrides[get_otp_service] = lambda: service
    return TestClient(app)


def test_otp_hmac_hash_and_verify_helpers():
    otp = generate_otp()
    assert otp.isdigit() and len(otp) == 6
    digest = hash_otp("User@Example.com", otp)
    assert otp not in digest
    assert verify_otp_hash("user@example.com", otp, digest) is True
    assert verify_otp_hash("user@example.com", "000000" if otp != "000000" else "111111", digest) is False


def test_jwt_create_decode_and_expiry():
    now = datetime.now(timezone.utc)
    token = create_access_token("a@b.com", "user", now=now)
    claims = decode_access_token(token)
    assert claims["email"] == "a@b.com"
    assert claims["role"] == "user"

    expired = create_access_token(
        "a@b.com",
        "user",
        expires_minutes=-5,
        now=now - timedelta(minutes=10),
    )
    with pytest.raises(ApiError) as exc_info:
        decode_access_token(expired)
    assert exc_info.value.status_code == 401
    assert exc_info.value.code == "UNAUTHORIZED"


def test_request_and_verify_otp_happy_path_persists_user_and_deletes_otp():
    repo = FakeRepository()
    clock = FakeClock()
    sent: list[tuple[str, str]] = []

    with _make_client(repo, clock, sent) as client:
        req_res = client.post("/api/auth/request-otp", json={"email": "User@Example.com"})
        assert req_res.status_code == 200
        assert req_res.json() == {"ok": True}
        assert len(sent) == 1
        to_email, issued_otp = sent[0]
        assert to_email == "user@example.com"
        assert issued_otp.isdigit() and len(issued_otp) == 6

        stored_otp = repo.get_otp("user@example.com")
        assert stored_otp is not None
        assert issued_otp not in str(stored_otp)

        ver_res = client.post(
            "/api/auth/verify-otp",
            json={"email": "user@example.com", "otp": issued_otp},
        )
        assert ver_res.status_code == 200
        body = ver_res.json()
        assert body["user"] == {"email": "user@example.com", "role": "user", "strikes": 0}
        decoded = jwt.decode(
            body["token"],
            "test-jwt-secret-for-unit-tests-only",
            algorithms=["HS256"],
        )
        assert decoded["email"] == "user@example.com"
        assert decoded["role"] == "user"
        assert repo.get_otp("user@example.com") is None
        assert repo.get_user("user@example.com") is not None


def test_three_wrong_otp_attempts_locks_user_for_one_hour():
    repo = FakeRepository()
    clock = FakeClock()
    sent: list[tuple[str, str]] = []

    with _make_client(repo, clock, sent) as client:
        assert client.post("/api/auth/request-otp", json={"email": "a@b.com"}).status_code == 200
        issued_otp = sent[0][1]
        wrong_otp = "000000" if issued_otp != "000000" else "111111"

        res1 = client.post("/api/auth/verify-otp", json={"email": "a@b.com", "otp": wrong_otp})
        assert res1.status_code == 400
        assert res1.json()["code"] == "INVALID_OTP"
        assert "2 attempt(s) remaining" in res1.json()["error"]

        res2 = client.post("/api/auth/verify-otp", json={"email": "a@b.com", "otp": wrong_otp})
        assert res2.status_code == 400
        assert res2.json()["code"] == "INVALID_OTP"
        assert "1 attempt(s) remaining" in res2.json()["error"]

        res3 = client.post("/api/auth/verify-otp", json={"email": "a@b.com", "otp": wrong_otp})
        assert res3.status_code == 429
        assert res3.json()["code"] == "OTP_LOCKED"
        assert res3.headers["Retry-After"] == "3600"

        clock.advance(3599)
        res_still_locked = client.post(
            "/api/auth/verify-otp", json={"email": "A@B.COM", "otp": issued_otp}
        )
        assert res_still_locked.status_code == 429
        assert res_still_locked.json()["code"] == "OTP_LOCKED"

        res_req_locked = client.post("/api/auth/request-otp", json={"email": "a@b.com"})
        assert res_req_locked.status_code == 429
        assert res_req_locked.json()["code"] == "OTP_LOCKED"
        assert len(sent) == 1

        clock.advance(1)
        res_unlocked = client.post("/api/auth/request-otp", json={"email": "a@b.com"})
        assert res_unlocked.status_code == 200
        assert len(sent) == 2

        res_ok = client.post(
            "/api/auth/verify-otp", json={"email": "a@b.com", "otp": sent[1][1]}
        )
        assert res_ok.status_code == 200


def test_rerequesting_otp_does_not_reset_failed_attempts():
    repo = FakeRepository()
    clock = FakeClock()
    sent: list[tuple[str, str]] = []

    with _make_client(repo, clock, sent) as client:
        client.post("/api/auth/request-otp", json={"email": "u@test.com"})
        wrong_1 = "000000" if sent[0][1] != "000000" else "111111"

        assert client.post("/api/auth/verify-otp", json={"email": "u@test.com", "otp": wrong_1}).status_code == 400
        assert client.post("/api/auth/verify-otp", json={"email": "u@test.com", "otp": wrong_1}).status_code == 400

        assert client.post("/api/auth/request-otp", json={"email": "u@test.com"}).status_code == 200
        wrong_2 = "000000" if sent[1][1] != "000000" else "111111"

        res3 = client.post("/api/auth/verify-otp", json={"email": "u@test.com", "otp": wrong_2})
        assert res3.status_code == 429
        assert res3.json()["code"] == "OTP_LOCKED"


def test_expired_otp_rejected_after_five_minutes():
    repo = FakeRepository()
    clock = FakeClock()
    sent: list[tuple[str, str]] = []

    with _make_client(repo, clock, sent) as client:
        client.post("/api/auth/request-otp", json={"email": "exp@test.com"})
        clock.advance(301)

        res = client.post(
            "/api/auth/verify-otp",
            json={"email": "exp@test.com", "otp": sent[0][1]},
        )
        assert res.status_code == 400
        assert res.json()["code"] == "OTP_EXPIRED"


def test_request_otp_send_spam_is_rate_limited():
    repo = FakeRepository()
    clock = FakeClock()
    sent: list[tuple[str, str]] = []

    with _make_client(repo, clock, sent) as client:
        for _ in range(5):
            assert client.post("/api/auth/request-otp", json={"email": "spam@test.com"}).status_code == 200

        res_6 = client.post("/api/auth/request-otp", json={"email": "spam@test.com"})
        assert res_6.status_code == 429
        assert res_6.json()["code"] == "OTP_RATE_LIMITED"
        assert len(sent) == 5


def test_protected_endpoint_401_cases():
    repo = FakeRepository()
    app.dependency_overrides[get_repo] = lambda: repo

    with TestClient(app) as client:
        assert client.get("/api/orgs").status_code == 401
        assert client.get("/api/orgs", headers={"Authorization": "Basic abc"}).status_code == 401
        assert client.get("/api/orgs", headers={"Authorization": "Bearer bad.token.here"}).status_code == 401

        expired = create_access_token(
            "u@test.com",
            "user",
            expires_minutes=-1,
            now=datetime.now(timezone.utc) - timedelta(minutes=5),
        )
        res = client.get("/api/orgs", headers={"Authorization": f"Bearer {expired}"})
        assert res.status_code == 401
        assert res.json()["code"] == "UNAUTHORIZED"


def test_require_staff_returns_403_for_normal_user():
    repo = FakeRepository()
    repo.upsert_org({"id": "org-1", "name": "Branch 1", "type": "bank", "lat": 19.0, "lng": 72.8, "status": "active"})
    repo.upsert_staff_allowlist_entry(
        {
            "email": "staff@test.com",
            "role": "staff",
            "org_id": "org-1",
            "status": "active",
            "created_by": "super@test.com",
            "created_at": "2026-12-21T00:00:00Z",
            "updated_at": "2026-12-21T00:00:00Z",
        }
    )
    app.dependency_overrides[get_repo] = lambda: repo

    @app.get("/api/_test-staff-only")
    def _staff_probe(user=Depends(require_staff)):
        return {"email": user["email"], "role": user["role"]}

    try:
        user_token = create_access_token("normal@test.com", "user")
        staff_token = create_access_token("staff@test.com", "staff")

        with TestClient(app) as client:
            res_user = client.get(
                "/api/_test-staff-only",
                headers={"Authorization": f"Bearer {user_token}"},
            )
            assert res_user.status_code == 403
            assert res_user.json()["code"] == "FORBIDDEN"

            res_staff = client.get(
                "/api/_test-staff-only",
                headers={"Authorization": f"Bearer {staff_token}"},
            )
            assert res_staff.status_code == 200
            assert res_staff.json() == {"email": "staff@test.com", "role": "staff"}
    finally:
        app.router.routes = [
            route for route in app.router.routes if getattr(route, "path", None) != "/api/_test-staff-only"
        ]
