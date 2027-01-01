"""Idempotent allowlist migration script: admin->manager, active->status.

Dry-run by default. Pass --apply to persist changes to Firestore.
Do not store super_admin in Firestore staff_allowlist.
"""

import argparse
from pathlib import Path
import sys
from typing import Any

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.firebase import get_firestore_client
from app.repo import QueueRepository, to_iso_utc, utc_now


def transform_allowlist_record(
    doc: dict[str, Any], *, now_iso: str | None = None
) -> tuple[dict[str, Any], bool]:
    """Return `(migrated_record, changed)` without touching DB.

    - Legacy role `admin` -> `manager`
    - Legacy `active: bool` -> `status: 'active' | 'revoked'`
    - Normalizes email lowercase and ensures `created_at` / `updated_at` / `created_by`.
    """
    timestamp = now_iso or to_iso_utc(utc_now()) or ""
    email = str(doc.get("email") or "").strip().lower()
    raw_role = str(doc.get("role") or "staff").strip().lower()
    if raw_role == "admin":
        new_role = "manager"
    elif raw_role in ("manager", "staff"):
        new_role = raw_role
    else:
        raise ValueError(
            f"Unsupported role '{raw_role}' on staff_allowlist record '{email}'. "
            "super_admin must never be stored in Firestore."
        )

    raw_status = doc.get("status")
    if isinstance(raw_status, str) and raw_status.strip().lower() in ("active", "revoked"):
        new_status = raw_status.strip().lower()
    else:
        new_status = "active" if doc.get("active", True) is not False else "revoked"

    created_by = str(doc.get("created_by") or doc.get("added_by") or "migration").strip().lower()
    created_at = str(doc.get("created_at") or timestamp)
    updated_at = str(doc.get("updated_at") or created_at)

    migrated: dict[str, Any] = {
        "email": email,
        "role": new_role,
        "org_id": str(doc.get("org_id") or "").strip(),
        "status": new_status,
        "created_by": created_by,
        "created_at": created_at,
        "updated_at": updated_at,
    }
    if doc.get("expires_at") is not None:
        migrated["expires_at"] = doc.get("expires_at")

    changed = (
        doc.get("role") != new_role
        or doc.get("status") != new_status
        or doc.get("created_by") != created_by
        or doc.get("email") != email
        or not doc.get("updated_at")
    )
    if changed:
        migrated["updated_at"] = timestamp
    return migrated, changed


def migrate_allowlist(
    repo: QueueRepository,
    *,
    apply: bool = False,
    now_iso: str | None = None,
) -> list[dict[str, Any]]:
    """Inspect all staff_allowlist records and optionally write normalized records."""
    timestamp = now_iso or to_iso_utc(utc_now()) or ""
    report: list[dict[str, Any]] = []
    for record in repo.list_staff_allowlist():
        migrated, changed = transform_allowlist_record(record, now_iso=timestamp)
        report.append(
            {
                "email": migrated["email"],
                "before_role": record.get("role"),
                "after_role": migrated["role"],
                "before_status": record.get("status", record.get("active")),
                "after_status": migrated["status"],
                "changed": changed,
                "applied": bool(apply and changed),
                "migrated": migrated,
            }
        )
        if apply and changed:
            repo.upsert_staff_allowlist_entry(migrated)
    return report


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Migrate Firestore staff_allowlist records (dry-run by default)."
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Write transformed records back to Firestore. Omit for dry-run.",
    )
    args = parser.parse_args()

    from app.repo import FirestoreRepository

    client = get_firestore_client()
    repo = FirestoreRepository(client)
    results = migrate_allowlist(repo, apply=args.apply)
    changed_count = sum(1 for r in results if r["changed"])
    mode = "APPLY" if args.apply else "DRY-RUN"
    print(f"[{mode}] Inspected {len(results)} records; {changed_count} need migration.")
    for item in results:
        if item["changed"]:
            print(
                f"  - {item['email']}: role {item['before_role']} -> {item['after_role']}, "
                f"status {item['before_status']} -> {item['after_status']}"
            )


if __name__ == "__main__":
    main()
