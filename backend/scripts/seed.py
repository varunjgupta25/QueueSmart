import argparse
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
    "name": "Demo Bank — Mumbai Main Branch",
    "type": "bank",
    "lat": 19.0760,
    "lng": 72.8777,
    "radius_m": 25,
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


def seed_database(
    repo: QueueRepository, overwrite_org: bool = False
) -> dict[str, object]:
    """Idempotently seed 1 sample demo branch (supports banks, clinics, offices, etc.), 3 default counters, and 1 staff user."""
    existing_org = repo.get_org(SEED_ORG["id"])
    if existing_org is None or overwrite_org:
        org = repo.upsert_org(SEED_ORG)
    else:
        org = existing_org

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
    parser = argparse.ArgumentParser(description="Seed QueueSmart Firestore data.")
    parser.add_argument(
        "--overwrite-org",
        "--force",
        dest="overwrite_org",
        action="store_true",
        help="Overwrite existing org lat, lng, and radius_m (25m) in Firestore.",
    )
    args = parser.parse_args()

    client = get_firestore_client()
    repo = FirestoreRepository(client)
    result = seed_database(repo, overwrite_org=args.overwrite_org)
    print(
        f"Seeded org={result['org']['id']} (radius_m={result['org'].get('radius_m')}, overwrite={args.overwrite_org}), "
        f"counters={len(result['counters'])}, "
        f"staff={result['staff_user']['email']}"
    )


if __name__ == "__main__":
    main()
