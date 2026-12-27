from pathlib import Path
import sys

# Ensure `app` is importable when running `python backend/scripts/seed.py` from repo root or `backend/`.
BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.firebase import get_firestore_client
from app.repo import FirestoreRepository, QueueRepository, to_iso_utc, utc_now

SEED_ORG = {
    "id": "org-mumbai-main",
    "name": "QueueSmart Bank - Mumbai Main Branch",
    "type": "bank",
    "lat": 19.0760,
    "lng": 72.8777,
    "radius_m": 50,
}

SEED_COUNTERS = [
    {
        "id": "counter-mumbai-cash-1",
        "org_id": SEED_ORG["id"],
        "service": "cash",
        "status": "idle",
        "current_token_id": None,
    },
    {
        "id": "counter-mumbai-loan-1",
        "org_id": SEED_ORG["id"],
        "service": "loan",
        "status": "idle",
        "current_token_id": None,
    },
    {
        "id": "counter-mumbai-kyc-1",
        "org_id": SEED_ORG["id"],
        "service": "kyc",
        "status": "idle",
        "current_token_id": None,
    },
]

SEED_STAFF_USER = {
    "email": "staff@queuesmart.test",
    "role": "staff",
    "strikes": 0,
}


def seed_database(repo: QueueRepository) -> dict[str, object]:
    """Idempotently seed 1 Mumbai bank org, 3 counters, and 1 staff user."""
    org = repo.upsert_org(SEED_ORG)
    counters = [repo.upsert_counter(counter) for counter in SEED_COUNTERS]
    now = utc_now()
    staff = repo.upsert_user(
        {
            **SEED_STAFF_USER,
            "created_at": to_iso_utc(now),
        }
    )
    repo.upsert_org_staff_member(
        SEED_ORG["id"],
        {
            "id": SEED_STAFF_USER["email"],
            "email": SEED_STAFF_USER["email"],
            "org_id": SEED_ORG["id"],
            "role": "manager",
            "active": True,
            "added_at": to_iso_utc(now),
        },
    )
    return {
        "org": org,
        "counters": counters,
        "staff_user": staff,
    }


def main() -> None:
    client = get_firestore_client()
    repo = FirestoreRepository(client)
    result = seed_database(repo)
    print(
        f"Seeded org={result['org']['id']}, "
        f"counters={len(result['counters'])}, "
        f"staff={result['staff_user']['email']}"
    )


if __name__ == "__main__":
    main()
