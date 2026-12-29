from unittest.mock import Mock, patch

from fastapi.testclient import TestClient
import pytest

from app.config import get_settings
from app.deps import get_repo
from app.main import app
from app.repo import FakeRepository


@pytest.fixture(autouse=True)
def configure_test_jwt_secret(monkeypatch):
    get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-for-unit-tests-only")
    yield
    app.dependency_overrides.clear()
    get_settings.cache_clear()


@pytest.fixture(autouse=True)
def configure_test_jwt_secret(monkeypatch):
    get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-for-unit-tests-only")
    yield
    get_settings.cache_clear()


def test_health_endpoint_reads_and_writes_firestore_document():
    health_document = Mock()
    firestore_client = Mock()
    firestore_client.collection.return_value.document.return_value = health_document

    with patch("app.routers.health.get_firestore_client", return_value=firestore_client):
        with TestClient(app) as client:
            response = client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {"ok": True, "db": True}
    firestore_client.collection.assert_called_once_with("_health")
    health_document.get.assert_called_once_with()
    health_document.set.assert_called_once_with({"ok": True})


def test_health_endpoint_reports_firestore_failure():
    with patch(
        "app.routers.health.get_firestore_client",
        side_effect=RuntimeError("Firestore unavailable"),
    ):
        with TestClient(app) as client:
            response = client.get("/api/health")

    assert response.status_code == 503
    assert response.json() == {
        "error": "Firestore is unavailable.",
        "code": "DB_UNAVAILABLE",
    }


def test_websocket_endpoint_accepts_and_sends_hello():
    from app.security import create_access_token

    app.dependency_overrides[get_repo] = lambda: FakeRepository()
    token = create_access_token("ws@test.com", "user")
    with TestClient(app) as client:
        with client.websocket_connect(f"/ws/org-123?token={token}") as websocket:
            assert websocket.receive_json() == {"event": "hello", "org": "org-123"}


def test_app_refuses_startup_when_jwt_secret_empty(monkeypatch):
    get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET", "")

    with pytest.raises(RuntimeError, match="JWT_SECRET"):
        with TestClient(app):
            pass


def test_validation_errors_return_contract_error_shape():
    app.dependency_overrides[get_repo] = lambda: FakeRepository()
    with TestClient(app) as client:
        response = client.post("/api/auth/request-otp", json={"email": "not-an-email"})

    assert response.status_code == 422
    body = response.json()
    assert body["code"] == "VALIDATION_ERROR"
    assert isinstance(body["error"], str) and body["error"]


def test_cors_allows_localhost_and_lan_hotspot_origins_only():
    app.dependency_overrides[get_repo] = lambda: FakeRepository()
    allowed = (
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://192.168.137.1:5173",
        "http://10.157.223.216:5173",
        "http://172.16.5.10:5173",
        "https://172.31.255.4:5173",
    )
    disallowed = (
        "http://8.8.8.8:5173",
        "http://172.32.0.1:5173",
        "http://192.168.1.5:3000",
    )
    with TestClient(app) as client:
        for origin in allowed:
            res = client.options(
                "/api/auth/request-otp",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "POST",
                },
            )
            assert res.status_code == 200, f"Expected 200 for allowed origin {origin}"
            assert res.headers.get("access-control-allow-origin") == origin

        for origin in disallowed:
            res = client.options(
                "/api/auth/request-otp",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "POST",
                },
            )
            assert res.status_code == 400, f"Expected 400 for disallowed origin {origin}"


def test_mount_frontend_dist_serves_spa_and_keeps_api_404(tmp_path):
    from fastapi import FastAPI
    from app.errors import register_exception_handlers
    from app.main import mount_frontend_dist

    dist_dir = tmp_path / "frontend_dist"
    assets_dir = dist_dir / "assets"
    assets_dir.mkdir(parents=True)
    (dist_dir / "index.html").write_text("<html><body>SPA_ROOT</body></html>", encoding="utf-8")
    (assets_dir / "app.js").write_text("console.log('ok');", encoding="utf-8")
    (dist_dir / "manifest.webmanifest").write_text('{"name":"QueueSmart"}', encoding="utf-8")
    (dist_dir / "sw.js").write_text("self.addEventListener('fetch', () => {});", encoding="utf-8")

    test_app = FastAPI()
    register_exception_handlers(test_app)

    @test_app.get("/api/ping")
    def ping():
        return {"ok": True}

    assert mount_frontend_dist(test_app, dist_dir) is True

    with TestClient(test_app) as client:
        assert client.get("/api/ping").json() == {"ok": True}
        assert client.get("/privacy").text == "<html><body>SPA_ROOT</body></html>"
        assert client.get("/org/entrance-qr").text == "<html><body>SPA_ROOT</body></html>"
        assert client.get("/assets/app.js").text == "console.log('ok');"

        manifest_res = client.get("/manifest.webmanifest")
        assert manifest_res.status_code == 200
        assert "application/manifest+json" in manifest_res.headers.get("content-type", "")

        sw_res = client.get("/sw.js")
        assert sw_res.status_code == 200
        assert "no-cache" in sw_res.headers.get("cache-control", "")

        missing_api = client.get("/api/does-not-exist")
        assert missing_api.status_code == 404
        assert missing_api.json()["code"] == "NOT_FOUND"
