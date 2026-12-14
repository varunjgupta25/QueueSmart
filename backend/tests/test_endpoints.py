from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_endpoint_reads_and_writes_firestore_document():
    health_document = Mock()
    firestore_client = Mock()
    firestore_client.collection.return_value.document.return_value = health_document

    with patch("app.routers.health.get_firestore_client", return_value=firestore_client):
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
        response = client.get("/api/health")

    assert response.status_code == 503
    assert response.json() == {"detail": {"ok": False, "db": False}}


def test_websocket_endpoint_accepts_and_sends_hello():
    with client.websocket_connect("/ws/org-123") as websocket:
        assert websocket.receive_json() == {"event": "hello", "org": "org-123"}