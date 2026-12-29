from datetime import timedelta

from fastapi.testclient import TestClient
import pytest

from app.config import get_settings
from app.deps import get_repo
from app.main import app
from app.repo import FakeRepository, utc_now
from app.security import create_access_token
from scripts.seed import SEED_ORG, seed_database


@pytest.fixture(autouse=True)
def isolated_custom_service_env(monkeypatch):
    get_settings.cache_clear()
    monkeypatch.setenv("JWT_SECRET", "test-jwt-secret-for-unit-tests-only")
    yield
    app.dependency_overrides.clear()
    get_settings.cache_clear()


def _auth(email: str, role: str = "user") -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(email, role)}"}


def test_custom_service_crud_validation_duplicates_and_visibility():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    staff_headers = _auth("staff@queuesmart.test", "staff")
    user_headers = _auth("visitor@test.com", "user")

    with TestClient(app) as client:
        # Auth & org guards
        assert (
            client.post(
                f"/api/orgs/{SEED_ORG['id']}/services",
                json={"name": "General Consultation"},
            ).status_code
            == 401
        )
        assert (
            client.post(
                f"/api/orgs/{SEED_ORG['id']}/services",
                headers=user_headers,
                json={"name": "General Consultation"},
            ).status_code
            == 403
        )
        assert (
            client.post(
                "/api/orgs/missing-org/services",
                headers=staff_headers,
                json={"name": "General Consultation"},
            ).status_code
            == 404
        )

        # Validation rejects blank or out-of-range duration
        blank_res = client.post(
            f"/api/orgs/{SEED_ORG['id']}/services",
            headers=staff_headers,
            json={"name": "   "},
        )
        assert blank_res.status_code == 400
        assert blank_res.json()["code"] == "INVALID_SERVICE"

        bad_avg = client.post(
            f"/api/orgs/{SEED_ORG['id']}/services",
            headers=staff_headers,
            json={"name": "Document Pickup", "avg_service_seconds": 5},
        )
        assert bad_avg.status_code == 400
        assert bad_avg.json()["code"] == "INVALID_SERVICE"

        # Create custom service with prefix & custom avg_service_seconds
        created = client.post(
            f"/api/orgs/{SEED_ORG['id']}/services",
            headers=staff_headers,
            json={
                "name": "General Consultation",
                "prefix": "gc",
                "avg_service_seconds": 300,
            },
        )
        assert created.status_code == 201
        body = created.json()
        assert body["id"] == "general-consultation"
        assert body["name"] == "General Consultation"
        assert body["prefix"] == "GC"
        assert body["avg_service_seconds"] == 300
        assert body["active"] is True

        # Create second custom service using default avg_service_seconds=180
        created_default = client.post(
            f"/api/orgs/{SEED_ORG['id']}/services",
            headers=staff_headers,
            json={"name": "Document Pickup", "code": "DOC"},
        )
        assert created_default.status_code == 201
        assert created_default.json()["id"] == "document-pickup"
        assert created_default.json()["prefix"] == "DOC"
        assert created_default.json()["avg_service_seconds"] == 180

        # Duplicate name, slug, or prefix rejected cleanly
        dup_name = client.post(
            f"/api/orgs/{SEED_ORG['id']}/services",
            headers=staff_headers,
            json={"name": "general consultation"},
        )
        assert dup_name.status_code == 409
        assert dup_name.json()["code"] == "SERVICE_EXISTS"

        dup_prefix = client.post(
            f"/api/orgs/{SEED_ORG['id']}/services",
            headers=staff_headers,
            json={"name": "Express Consult", "prefix": "GC"},
        )
        assert dup_prefix.status_code == 409
        assert dup_prefix.json()["code"] == "SERVICE_EXISTS"

        dup_seeded = client.post(
            f"/api/orgs/{SEED_ORG['id']}/services",
            headers=staff_headers,
            json={"name": "Cash Deposit & Withdrawal"},
        )
        assert dup_seeded.status_code == 409
        assert dup_seeded.json()["code"] == "SERVICE_EXISTS"

        # Active GET endpoints include both seeded and custom services
        svcs = client.get(
            f"/api/orgs/{SEED_ORG['id']}/services", headers=user_headers
        ).json()
        svc_ids = [s["service"] for s in svcs]
        assert "cash" in svc_ids
        assert "general-consultation" in svc_ids
        assert "document-pickup" in svc_ids

        catalog = client.get(
            f"/api/orgs/{SEED_ORG['id']}/services/catalog", headers=staff_headers
        ).json()
        gc_item = next(c for c in catalog if c["id"] == "general-consultation")
        assert gc_item["name"] == "General Consultation"
        assert gc_item["prefix"] == "GC"
        assert gc_item["avg_service_seconds"] == 300


def test_custom_service_counter_checkin_and_safe_delete():
    repo = FakeRepository()
    seed_database(repo)
    app.dependency_overrides[get_repo] = lambda: repo

    staff_headers = _auth("staff@queuesmart.test", "staff")
    u1_headers = _auth("patient1@clinic.test", "user")
    u2_headers = _auth("patient2@clinic.test", "user")

    with TestClient(app) as client:
        # 1. Create custom service
        assert (
            client.post(
                f"/api/orgs/{SEED_ORG['id']}/services",
                headers=staff_headers,
                json={
                    "name": "General Consultation",
                    "prefix": "GC",
                    "avg_service_seconds": 300,
                },
            ).status_code
            == 201
        )

        # 2. Create counter for the custom service
        counter_res = client.post(
            f"/api/orgs/{SEED_ORG['id']}/counters",
            headers=staff_headers,
            json={"service": "general-consultation", "label": "Room 1"},
        )
        assert counter_res.status_code == 201
        counter_id = counter_res.json()["id"]

        # 3. Cannot delete while active counter references it
        blocked_by_counter = client.delete(
            f"/api/orgs/{SEED_ORG['id']}/services/general-consultation",
            headers=staff_headers,
        )
        assert blocked_by_counter.status_code == 409
        assert blocked_by_counter.json()["code"] == "SERVICE_IN_USE"

        # 4. Customer QR lookup & join see custom label, prefix, and 300s fallback ETA
        qr_token = client.get(
            f"/api/orgs/{SEED_ORG['id']}/qr", headers=staff_headers
        ).json()["qr_token"]
        lookup = client.post(
            "/api/orgs/qr/lookup",
            headers=u1_headers,
            json={"qr_token": qr_token, "lat": SEED_ORG["lat"], "lng": SEED_ORG["lng"]},
        )
        assert lookup.status_code == 200
        gc_branch_svc = next(
            s for s in lookup.json()["services"] if s["service"] == "general-consultation"
        )
        assert gc_branch_svc["label"] == "General Consultation"
        assert gc_branch_svc["prefix"] == "GC"
        assert gc_branch_svc["avg_service_seconds"] == 300

        assert (
            client.post(
                "/api/queue/join",
                headers=u1_headers,
                json={
                    "org_id": SEED_ORG["id"],
                    "service": "general-consultation",
                    "lat": SEED_ORG["lat"],
                    "lng": SEED_ORG["lng"],
                    "qr_token": lookup.json()["verified_qr_token"],
                },
            ).status_code
            == 200
        )

        # Second customer sees 300s (5 min) wait ahead
        qr_token2 = client.get(
            f"/api/orgs/{SEED_ORG['id']}/qr", headers=staff_headers
        ).json()["qr_token"]
        j2 = client.post(
            "/api/queue/join",
            headers=u2_headers,
            json={
                "org_id": SEED_ORG["id"],
                "service": "general-consultation",
                "lat": SEED_ORG["lat"],
                "lng": SEED_ORG["lng"],
                "qr_token": qr_token2,
            },
        )
        assert j2.status_code == 200
        assert j2.json()["eta_minutes"] == 5

        # Complete both tokens cleanly
        for _ in range(2):
            assert (
                client.post(
                    f"/api/counter/{counter_id}/call-next", headers=staff_headers
                ).status_code
                == 200
            )
            assert (
                client.post(
                    f"/api/counter/{counter_id}/complete", headers=staff_headers
                ).status_code
                == 200
            )

        # Drop counter then delete service -> soft-disabled cleanly, history preserved
        assert (
            client.delete(
                f"/api/orgs/{SEED_ORG['id']}/counters/{counter_id}",
                headers=staff_headers,
            ).status_code
            == 200
        )
        del_res = client.delete(
            f"/api/orgs/{SEED_ORG['id']}/services/general-consultation",
            headers=staff_headers,
        )
        assert del_res.status_code == 200
        assert del_res.json() == {"ok": True}

        # Removed from active listings
        svcs_after = client.get(
            f"/api/orgs/{SEED_ORG['id']}/services", headers=u1_headers
        ).json()
        assert all(s["service"] != "general-consultation" for s in svcs_after)

        # Historical done tokens preserved
        done_tokens = [
            t
            for t in repo.list_tokens_for_org(SEED_ORG["id"])
            if t.get("service") == "general-consultation" and t.get("status") == "done"
        ]
        assert len(done_tokens) == 2

        # Deleting again -> 404 SERVICE_NOT_FOUND
        del_again = client.delete(
            f"/api/orgs/{SEED_ORG['id']}/services/general-consultation",
            headers=staff_headers,
        )
        assert del_again.status_code == 404
        assert del_again.json()["code"] == "SERVICE_NOT_FOUND"

        # Can re-create service with same name after soft-delete
        recreate = client.post(
            f"/api/orgs/{SEED_ORG['id']}/services",
            headers=staff_headers,
            json={"name": "General Consultation", "prefix": "GC"},
        )
        assert recreate.status_code == 201
