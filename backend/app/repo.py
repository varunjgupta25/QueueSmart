from copy import deepcopy
from datetime import datetime, timezone
import threading
from typing import Any, Protocol

from google.cloud import firestore
from google.cloud.firestore_v1.base_query import FieldFilter

from app.errors import ApiError

ACTIVE_TOKEN_STATUSES = frozenset({"waiting", "called", "serving"})


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def to_iso_utc(value: datetime | str | None) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        return value
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    else:
        value = value.astimezone(timezone.utc)
    return value.isoformat().replace("+00:00", "Z")


def compute_token_view(token: dict[str, Any], org_tokens: list[dict[str, Any]]) -> dict[str, Any]:
    """Build the exact API contract Token object with live position and ETA."""
    waiting_ahead = sum(
        1
        for other in org_tokens
        if other.get("service") == token.get("service")
        and other.get("status") == "waiting"
        and int(other.get("number", 0)) < int(token.get("number", 0))
    )
    position = waiting_ahead + 1
    # Placeholder: replaced by the rolling-average ETA in Phase 2
    eta_minutes = (position - 1) * 3
    return {
        "id": token["id"],
        "user_email": token["user_email"],
        "org_id": token["org_id"],
        "service": token["service"],
        "number": int(token["number"]),
        "status": token["status"],
        "position": position,
        "eta_minutes": eta_minutes,
        "counter": token.get("counter"),
        "joined_at": to_iso_utc(token["joined_at"]),
    }


class QueueRepository(Protocol):
    def get_user(self, email: str) -> dict[str, Any] | None: ...
    def get_or_create_user(self, email: str, default_role: str = "user") -> dict[str, Any]: ...
    def upsert_user(self, user: dict[str, Any]) -> dict[str, Any]: ...

    def get_otp(self, email: str) -> dict[str, Any] | None: ...
    def save_otp(self, email: str, record: dict[str, Any]) -> None: ...
    def delete_otp(self, email: str) -> None: ...

    def list_orgs(self) -> list[dict[str, Any]]: ...
    def get_org(self, org_id: str) -> dict[str, Any] | None: ...
    def upsert_org(self, org: dict[str, Any]) -> dict[str, Any]: ...

    def list_counters_for_org(self, org_id: str) -> list[dict[str, Any]]: ...
    def upsert_counter(self, counter: dict[str, Any]) -> dict[str, Any]: ...

    def list_tokens_for_org(self, org_id: str) -> list[dict[str, Any]]: ...
    def get_active_token_for_user(self, email: str) -> dict[str, Any] | None: ...
    def create_token_atomic(
        self, user_email: str, org_id: str, service: str, now: datetime
    ) -> dict[str, Any]: ...
    def delete_active_token_for_user(self, email: str) -> bool: ...


class FirestoreRepository:
    """Thin Firebase Admin Firestore data-access layer (equality queries only)."""

    def __init__(self, client: firestore.Client) -> None:
        self._db = client
        self._users = client.collection("users")
        self._otps = client.collection("otps")
        self._orgs = client.collection("orgs")
        self._counters = client.collection("counters")
        self._tokens = client.collection("tokens")
        self._sequences = client.collection("token_sequences")

    def get_user(self, email: str) -> dict[str, Any] | None:
        snap = self._users.document(email.strip().lower()).get()
        if not snap.exists:
            return None
        return snap.to_dict()

    def get_or_create_user(self, email: str, default_role: str = "user") -> dict[str, Any]:
        normalized = email.strip().lower()
        doc_ref = self._users.document(normalized)
        snap = doc_ref.get()
        if snap.exists:
            return snap.to_dict()
        user_doc = {
            "email": normalized,
            "role": default_role,
            "strikes": 0,
            "created_at": to_iso_utc(utc_now()),
        }
        doc_ref.set(user_doc)
        return user_doc

    def upsert_user(self, user: dict[str, Any]) -> dict[str, Any]:
        normalized = user["email"].strip().lower()
        payload = {
            "email": normalized,
            "role": user.get("role", "user"),
            "strikes": int(user.get("strikes", 0)),
            "created_at": to_iso_utc(user.get("created_at") or utc_now()),
        }
        self._users.document(normalized).set(payload, merge=True)
        return payload

    def get_otp(self, email: str) -> dict[str, Any] | None:
        snap = self._otps.document(email.strip().lower()).get()
        if not snap.exists:
            return None
        return snap.to_dict()

    def save_otp(self, email: str, record: dict[str, Any]) -> None:
        self._otps.document(email.strip().lower()).set(record)

    def delete_otp(self, email: str) -> None:
        self._otps.document(email.strip().lower()).delete()

    def list_orgs(self) -> list[dict[str, Any]]:
        return [snap.to_dict() for snap in self._orgs.stream()]

    def get_org(self, org_id: str) -> dict[str, Any] | None:
        snap = self._orgs.document(org_id).get()
        if not snap.exists:
            return None
        return snap.to_dict()

    def upsert_org(self, org: dict[str, Any]) -> dict[str, Any]:
        payload = dict(org)
        self._orgs.document(payload["id"]).set(payload, merge=True)
        return payload

    def list_counters_for_org(self, org_id: str) -> list[dict[str, Any]]:
        query = self._counters.where(filter=FieldFilter("org_id", "==", org_id))
        return [snap.to_dict() for snap in query.stream()]

    def upsert_counter(self, counter: dict[str, Any]) -> dict[str, Any]:
        payload = dict(counter)
        self._counters.document(payload["id"]).set(payload, merge=True)
        return payload

    def list_tokens_for_org(self, org_id: str) -> list[dict[str, Any]]:
        query = self._tokens.where(filter=FieldFilter("org_id", "==", org_id))
        return [snap.to_dict() for snap in query.stream()]

    def get_active_token_for_user(self, email: str) -> dict[str, Any] | None:
        normalized = email.strip().lower()
        query = self._tokens.where(filter=FieldFilter("user_email", "==", normalized))
        active = next(
            (
                snap.to_dict()
                for snap in query.stream()
                if (snap.to_dict() or {}).get("status") in ACTIVE_TOKEN_STATUSES
            ),
            None,
        )
        if active is None:
            return None
        org_tokens = self.list_tokens_for_org(active["org_id"])
        return compute_token_view(active, org_tokens)

    def create_token_atomic(
        self, user_email: str, org_id: str, service: str, now: datetime
    ) -> dict[str, Any]:
        normalized = user_email.strip().lower()
        date_str = now.astimezone(timezone.utc).strftime("%Y%m%d")
        seq_ref = self._sequences.document(f"{org_id}_{service}_{date_str}")
        user_query = self._tokens.where(filter=FieldFilter("user_email", "==", normalized))
        org_query = self._tokens.where(filter=FieldFilter("org_id", "==", org_id))
        now_iso = to_iso_utc(now)

        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> dict[str, Any]:
            user_snaps = list(txn.get(user_query))
            for snap in user_snaps:
                data = snap.to_dict() or {}
                if data.get("status") in ACTIVE_TOKEN_STATUSES:
                    raise ApiError(
                        status_code=409,
                        code="ALREADY_IN_QUEUE",
                        message="User already has an active queue token.",
                    )

            seq_snap = next(iter(txn.get(seq_ref)), None)
            last_number = (
                int((seq_snap.to_dict() or {}).get("last_number", 0))
                if seq_snap is not None and seq_snap.exists
                else 0
            )
            next_number = last_number + 1
            org_tokens = [snap.to_dict() for snap in txn.get(org_query)]

            txn.set(seq_ref, {"last_number": next_number}, merge=True)

            doc_id = f"{org_id}_{service}_{date_str}_{next_number:03d}"
            token_doc = {
                "id": f"T-{next_number:03d}",
                "user_email": normalized,
                "org_id": org_id,
                "service": service,
                "number": next_number,
                "status": "waiting",
                "counter": None,
                "joined_at": now_iso,
                "created_at": now_iso,
            }
            txn.set(self._tokens.document(doc_id), token_doc)
            return compute_token_view(token_doc, org_tokens)

        return _txn(transaction)

    def delete_active_token_for_user(self, email: str) -> bool:
        normalized = email.strip().lower()
        query = self._tokens.where(filter=FieldFilter("user_email", "==", normalized))
        for snap in query.stream():
            data = snap.to_dict() or {}
            if data.get("status") in ACTIVE_TOKEN_STATUSES:
                snap.reference.delete()
                return True
        return False


class FakeRepository:
    """Thread-safe in-memory repository for pytest (simulates Firestore semantics)."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self.users: dict[str, dict[str, Any]] = {}
        self.otps: dict[str, dict[str, Any]] = {}
        self.orgs: dict[str, dict[str, Any]] = {}
        self.counters: dict[str, dict[str, Any]] = {}
        self.tokens: dict[str, dict[str, Any]] = {}
        self.token_sequences: dict[str, dict[str, int]] = {}

    def get_user(self, email: str) -> dict[str, Any] | None:
        with self._lock:
            doc = self.users.get(email.strip().lower())
            return deepcopy(doc) if doc is not None else None

    def get_or_create_user(self, email: str, default_role: str = "user") -> dict[str, Any]:
        normalized = email.strip().lower()
        with self._lock:
            existing = self.users.get(normalized)
            if existing is not None:
                return deepcopy(existing)
            user_doc = {
                "email": normalized,
                "role": default_role,
                "strikes": 0,
                "created_at": to_iso_utc(utc_now()),
            }
            self.users[normalized] = user_doc
            return deepcopy(user_doc)

    def upsert_user(self, user: dict[str, Any]) -> dict[str, Any]:
        normalized = user["email"].strip().lower()
        with self._lock:
            existing = self.users.get(normalized, {})
            merged = {
                **existing,
                "email": normalized,
                "role": user.get("role", existing.get("role", "user")),
                "strikes": int(user.get("strikes", existing.get("strikes", 0))),
                "created_at": to_iso_utc(
                    user.get("created_at") or existing.get("created_at") or utc_now()
                ),
            }
            self.users[normalized] = merged
            return deepcopy(merged)

    def get_otp(self, email: str) -> dict[str, Any] | None:
        with self._lock:
            doc = self.otps.get(email.strip().lower())
            return deepcopy(doc) if doc is not None else None

    def save_otp(self, email: str, record: dict[str, Any]) -> None:
        with self._lock:
            self.otps[email.strip().lower()] = deepcopy(record)

    def delete_otp(self, email: str) -> None:
        with self._lock:
            self.otps.pop(email.strip().lower(), None)

    def list_orgs(self) -> list[dict[str, Any]]:
        with self._lock:
            return [deepcopy(org) for org in self.orgs.values()]

    def get_org(self, org_id: str) -> dict[str, Any] | None:
        with self._lock:
            org = self.orgs.get(org_id)
            return deepcopy(org) if org is not None else None

    def upsert_org(self, org: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            existing = self.orgs.get(org["id"], {})
            merged = {**existing, **deepcopy(org)}
            self.orgs[org["id"]] = merged
            return deepcopy(merged)

    def list_counters_for_org(self, org_id: str) -> list[dict[str, Any]]:
        with self._lock:
            return [
                deepcopy(c) for c in self.counters.values() if c.get("org_id") == org_id
            ]

    def upsert_counter(self, counter: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            existing = self.counters.get(counter["id"], {})
            merged = {**existing, **deepcopy(counter)}
            self.counters[counter["id"]] = merged
            return deepcopy(merged)

    def list_tokens_for_org(self, org_id: str) -> list[dict[str, Any]]:
        with self._lock:
            return [deepcopy(t) for t in self.tokens.values() if t.get("org_id") == org_id]

    def get_active_token_for_user(self, email: str) -> dict[str, Any] | None:
        normalized = email.strip().lower()
        with self._lock:
            active = next(
                (
                    t
                    for t in self.tokens.values()
                    if t.get("user_email") == normalized
                    and t.get("status") in ACTIVE_TOKEN_STATUSES
                ),
                None,
            )
            if active is None:
                return None
            org_tokens = [t for t in self.tokens.values() if t.get("org_id") == active["org_id"]]
            return compute_token_view(active, org_tokens)

    def create_token_atomic(
        self, user_email: str, org_id: str, service: str, now: datetime
    ) -> dict[str, Any]:
        normalized = user_email.strip().lower()
        date_str = now.astimezone(timezone.utc).strftime("%Y%m%d")
        seq_key = f"{org_id}_{service}_{date_str}"
        now_iso = to_iso_utc(now)

        with self._lock:
            for existing in self.tokens.values():
                if (
                    existing.get("user_email") == normalized
                    and existing.get("status") in ACTIVE_TOKEN_STATUSES
                ):
                    raise ApiError(
                        status_code=409,
                        code="ALREADY_IN_QUEUE",
                        message="User already has an active queue token.",
                    )

            seq_doc = self.token_sequences.setdefault(seq_key, {"last_number": 0})
            next_number = int(seq_doc["last_number"]) + 1
            seq_doc["last_number"] = next_number

            org_tokens = [t for t in self.tokens.values() if t.get("org_id") == org_id]
            doc_id = f"{seq_key}_{next_number:03d}"
            token_doc = {
                "id": f"T-{next_number:03d}",
                "user_email": normalized,
                "org_id": org_id,
                "service": service,
                "number": next_number,
                "status": "waiting",
                "counter": None,
                "joined_at": now_iso,
                "created_at": now_iso,
            }
            self.tokens[doc_id] = token_doc
            return compute_token_view(token_doc, org_tokens)

    def delete_active_token_for_user(self, email: str) -> bool:
        normalized = email.strip().lower()
        with self._lock:
            for doc_id, token in list(self.tokens.items()):
                if (
                    token.get("user_email") == normalized
                    and token.get("status") in ACTIVE_TOKEN_STATUSES
                ):
                    del self.tokens[doc_id]
                    return True
            return False
