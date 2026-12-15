from unittest.mock import patch

from fastapi.testclient import TestClient
import jwt
import pytest

from app.config import get_settings
from app.main import app
from app.services.otp_service import OtpService, otp_service


class FakeClock:
    def __init__(self, start: float = 1_700_000_000.0) -> None:
        self.now = start

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


@pytest.fixture(autouse=True)
def isolated_otp_env(monkeypatch):
    get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-for-unit-tests-only")
    otp_service.reset()
    yield
    otp_service.reset()
    get_settings.cache_clear()


def test_request_and_verify_otp_happy_path():
    sent: list[tuple[str, str]] = []
    clock = FakeClock()
    service = OtpService(clock=clock, sender=lambda to, otp: sent.append((to, otp)))

    with patch("app.routers.auth.otp_service", service):
        client = TestClient(app)

        req_res = client.post("/api/auth/request-otp", json={"email": "User@Example.com"})
        assert req_res.status_code == 200
        assert req_res.json() == {"ok": True}
        assert len(sent) == 1
        to_email, issued_otp = sent[0]
        assert to_email == "user@example.com"
        assert issued_otp.isdigit() and len(issued_otp) == 6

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


def test_three_wrong_otp_attempts_locks_user_for_one_hour():
    sent: list[tuple[str, str]] = []
    clock = FakeClock()
    service = OtpService(clock=clock, sender=lambda to, otp: sent.append((to, otp)))

    with patch("app.routers.auth.otp_service", service):
        client = TestClient(app)
        assert client.post("/api/auth/request-otp", json={"email": "a@b.com"}).status_code == 200
        issued_otp = sent[0][1]
        wrong_otp = "000000" if issued_otp != "000000" else "111111"

        # Attempts 1 and 2 fail with 401 INVALID_OTP
        res1 = client.post("/api/auth/verify-otp", json={"email": "a@b.com", "otp": wrong_otp})
        assert res1.status_code == 401
        assert res1.json()["code"] == "INVALID_OTP"
        assert "2 attempt(s) remaining" in res1.json()["error"]

        res2 = client.post("/api/auth/verify-otp", json={"email": "a@b.com", "otp": wrong_otp})
        assert res2.status_code == 401
        assert res2.json()["code"] == "INVALID_OTP"
        assert "1 attempt(s) remaining" in res2.json()["error"]

        # Attempt 3 triggers 1-hour lockout
        res3 = client.post("/api/auth/verify-otp", json={"email": "a@b.com", "otp": wrong_otp})
        assert res3.status_code == 429
        assert res3.json()["code"] == "OTP_LOCKED"
        assert res3.headers["Retry-After"] == "3600"

        # Even with the previously issued valid OTP or different casing, login is blocked
        clock.advance(3599)
        res_still_locked = client.post(
            "/api/auth/verify-otp", json={"email": "A@B.COM", "otp": issued_otp}
        )
        assert res_still_locked.status_code == 429
        assert res_still_locked.json()["code"] == "OTP_LOCKED"

        # Requesting a new OTP while locked is also blocked (does not email or reset lock)
        res_req_locked = client.post("/api/auth/request-otp", json={"email": "a@b.com"})
        assert res_req_locked.status_code == 429
        assert res_req_locked.json()["code"] == "OTP_LOCKED"
        assert len(sent) == 1

        # After 1 full hour (3600s), user can request a fresh OTP and log in
        clock.advance(1)
        res_unlocked = client.post("/api/auth/request-otp", json={"email": "a@b.com"})
        assert res_unlocked.status_code == 200
        assert len(sent) == 2
        new_otp = sent[1][1]

        res_ok = client.post(
            "/api/auth/verify-otp", json={"email": "a@b.com", "otp": new_otp}
        )
        assert res_ok.status_code == 200


def test_rerequesting_otp_does_not_reset_failed_attempts():
    sent: list[tuple[str, str]] = []
    clock = FakeClock()
    service = OtpService(clock=clock, sender=lambda to, otp: sent.append((to, otp)))

    with patch("app.routers.auth.otp_service", service):
        client = TestClient(app)
        client.post("/api/auth/request-otp", json={"email": "u@test.com"})
        wrong_1 = "000000" if sent[0][1] != "000000" else "111111"

        assert client.post("/api/auth/verify-otp", json={"email": "u@test.com", "otp": wrong_1}).status_code == 401
        assert client.post("/api/auth/verify-otp", json={"email": "u@test.com", "otp": wrong_1}).status_code == 401

        # Attacker requests a new OTP hoping to reset attempts
        assert client.post("/api/auth/request-otp", json={"email": "u@test.com"}).status_code == 200
        wrong_2 = "000000" if sent[1][1] != "000000" else "111111"

        # 3rd wrong attempt still locks for 1 hour
        res3 = client.post("/api/auth/verify-otp", json={"email": "u@test.com", "otp": wrong_2})
        assert res3.status_code == 429
        assert res3.json()["code"] == "OTP_LOCKED"


def test_expired_otp_rejected_after_five_minutes():
    sent: list[tuple[str, str]] = []
    clock = FakeClock()
    service = OtpService(clock=clock, sender=lambda to, otp: sent.append((to, otp)))

    with patch("app.routers.auth.otp_service", service):
        client = TestClient(app)
        client.post("/api/auth/request-otp", json={"email": "exp@test.com"})
        clock.advance(301)

        res = client.post(
            "/api/auth/verify-otp",
            json={"email": "exp@test.com", "otp": sent[0][1]},
        )
        assert res.status_code == 401
        assert res.json()["code"] == "OTP_EXPIRED"


def test_request_otp_send_spam_is_rate_limited():
    sent: list[tuple[str, str]] = []
    clock = FakeClock()
    service = OtpService(clock=clock, sender=lambda to, otp: sent.append((to, otp)))

    with patch("app.routers.auth.otp_service", service):
        client = TestClient(app)
        for _ in range(5):
            assert client.post("/api/auth/request-otp", json={"email": "spam@test.com"}).status_code == 200

        res_6 = client.post("/api/auth/request-otp", json={"email": "spam@test.com"})
        assert res_6.status_code == 429
        assert res_6.json()["code"] == "OTP_RATE_LIMITED"
        assert len(sent) == 5
