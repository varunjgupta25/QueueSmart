from copy import deepcopy
from datetime import datetime, timezone
import threading
from typing import Any, Protocol

from google.cloud import firestore
from google.cloud.firestore_v1.base_query import FieldFilter

from app.errors import ApiError
from app.services.wait_time import is_valid_service_duration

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


def parse_iso_utc(value: datetime | str | None) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)
    text = str(value).strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=timezone.utc)


def is_counter_paused(counter: dict[str, Any]) -> bool:
    raw_status = str(counter.get("status") or "active").strip().lower()
    return raw_status in ("paused", "closed") or counter.get("active") is False


def is_counter_busy(counter: dict[str, Any]) -> bool:
    if "busy" in counter and counter["busy"] is not None:
        return bool(counter["busy"])
    return str(counter.get("status") or "").strip().lower() == "busy" or (
        counter.get("current_token_id") is not None
    )


class QueueRepository(Protocol):
    def get_user(self, email: str) -> dict[str, Any] | None: ...
    def get_or_create_user(self, email: str, default_role: str = "user") -> dict[str, Any]: ...
    def upsert_user(self, user: dict[str, Any]) -> dict[str, Any]: ...
    def update_user_profile(
        self, email: str, display_name: str, consent_at: str, consent_version: str
    ) -> dict[str, Any]: ...
    def list_staff_users(self) -> list[dict[str, Any]]: ...

    def get_otp(self, email: str) -> dict[str, Any] | None: ...
    def save_otp(self, email: str, record: dict[str, Any]) -> None: ...
    def delete_otp(self, email: str) -> None: ...

    def list_orgs(self) -> list[dict[str, Any]]: ...
    def get_org(self, org_id: str) -> dict[str, Any] | None: ...
    def upsert_org(self, org: dict[str, Any]) -> dict[str, Any]: ...
    def create_org_atomic(self, org: dict[str, Any]) -> dict[str, Any]: ...
    def patch_org(self, org_id: str, updates: dict[str, Any]) -> dict[str, Any] | None: ...
    def increment_org_qr_version(self, org_id: str, now: datetime) -> dict[str, Any]: ...

    def list_org_services(
        self, org_id: str, include_inactive: bool = False
    ) -> list[dict[str, Any]]: ...
    def upsert_org_service(
        self, org_id: str, service_doc: dict[str, Any]
    ) -> dict[str, Any]: ...

    def get_staff_allowlist_entry(self, email: str) -> dict[str, Any] | None: ...
    def list_staff_allowlist(self) -> list[dict[str, Any]]: ...
    def upsert_staff_allowlist_entry(self, entry: dict[str, Any]) -> dict[str, Any]: ...
    def create_staff_allowlist_entry_atomic(self, entry: dict[str, Any]) -> dict[str, Any]: ...
    def patch_staff_allowlist_entry(
        self, email: str, updates: dict[str, Any]
    ) -> dict[str, Any] | None: ...

    def list_org_staff(
        self, org_id: str, include_inactive: bool = False
    ) -> list[dict[str, Any]]: ...
    def upsert_org_staff_member(
        self, org_id: str, member: dict[str, Any]
    ) -> dict[str, Any]: ...
    def get_staff_membership_state(self, email: str) -> dict[str, bool]: ...
    def add_org_staff_atomic(
        self, org_id: str, email: str, role: str, now: datetime
    ) -> dict[str, Any]: ...
    def deactivate_org_staff_atomic(
        self, org_id: str, email_or_id: str, now: datetime
    ) -> dict[str, Any]: ...

    def get_counter(self, counter_id: str) -> dict[str, Any] | None: ...
    def list_counters_for_org(self, org_id: str) -> list[dict[str, Any]]: ...
    def list_busy_counters(self) -> list[dict[str, Any]]: ...
    def upsert_counter(self, counter: dict[str, Any]) -> dict[str, Any]: ...
    def create_counter_atomic(
        self,
        org_id: str,
        counter_id: str,
        service: str,
        label: str | None,
        now: datetime,
        status: str = "active",
    ) -> dict[str, Any]: ...
    def update_counter_atomic(
        self, org_id: str, counter_id: str, updates: dict[str, Any], now: datetime
    ) -> dict[str, Any]: ...
    def delete_counter_atomic(
        self, org_id: str, counter_id: str, now: datetime
    ) -> dict[str, Any]: ...
    def deactivate_counter_atomic(
        self, org_id: str, counter_id: str, now: datetime
    ) -> dict[str, Any]: ...
    def heal_orphaned_counter_atomic(self, counter_id: str) -> bool: ...

    def list_tokens_for_org(self, org_id: str) -> list[dict[str, Any]]: ...
    def list_today_tokens_for_org(
        self, org_id: str, now: datetime
    ) -> list[dict[str, Any]]: ...
    def list_today_active_tokens(
        self, org_id: str, service: str, now: datetime
    ) -> list[dict[str, Any]]: ...
    def list_called_tokens(self) -> list[dict[str, Any]]: ...
    def get_active_token_doc_for_user(self, email: str) -> dict[str, Any] | None: ...
    def create_token_atomic(
        self,
        user_email: str,
        org_id: str,
        service: str,
        now: datetime,
        *,
        presence: str = "unverified",
        qr_src: str | None = None,
        customer_label: str | None = None,
    ) -> dict[str, Any]: ...
    def delete_active_token_for_user(self, email: str) -> dict[str, Any] | None: ...

    def get_service_stats(self, org_id: str, service: str) -> dict[str, Any] | None: ...
    def call_token_atomic(
        self, counter_id: str, token_doc_id: str, now: datetime
    ) -> tuple[bool, dict[str, Any] | None]: ...
    def skip_token_atomic(self, counter_id: str, now: datetime) -> dict[str, Any]: ...
    def complete_token_atomic(
        self, counter_id: str, now: datetime, eta_window: int
    ) -> dict[str, Any]: ...
    def expire_called_token_atomic(
        self, token_doc_id: str, now: datetime, grace_seconds: int
    ) -> dict[str, Any] | None: ...
    def mark_token_alerted_atomic(self, token_doc_id: str) -> bool: ...
    def consume_qr_nonce_atomic(
        self, nonce_key: str, expires_at_ts: int, now: datetime
    ) -> bool: ...
    def is_qr_nonce_consumed(self, nonce_key: str, now: datetime) -> bool: ...

    def append_audit_log(self, entry: dict[str, Any]) -> dict[str, Any]: ...
    def list_audit_logs(self, org_id: str | None = None) -> list[dict[str, Any]]: ...


class FirestoreRepository:
    """Thin Firebase Admin Firestore data-access layer."""

    def __init__(self, client: firestore.Client) -> None:
        self._db = client
        self._users = client.collection("users")
        self._otps = client.collection("otps")
        self._orgs = client.collection("orgs")
        self._staff_allowlist = client.collection("staff_allowlist")
        self._counters = client.collection("counters")
        self._tokens = client.collection("tokens")
        self._sequences = client.collection("token_sequences")
        self._service_stats = client.collection("service_stats")
        self._qr_nonces = client.collection("qr_nonces")
        self._audit_log = client.collection("audit_log")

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
        payload: dict[str, Any] = {
            "email": normalized,
            "role": user.get("role", "user"),
            "strikes": int(user.get("strikes", 0)),
            "created_at": to_iso_utc(user.get("created_at") or utc_now()),
        }
        for field in ("display_name", "consent_at", "consent_version"):
            if field in user and user[field] is not None:
                payload[field] = user[field]
        self._users.document(normalized).set(payload, merge=True)
        stored = self._users.document(normalized).get()
        return stored.to_dict() if stored.exists else payload

    def update_user_profile(
        self, email: str, display_name: str, consent_at: str, consent_version: str
    ) -> dict[str, Any]:
        normalized = email.strip().lower()
        doc_ref = self._users.document(normalized)
        snap = doc_ref.get()
        if not snap.exists:
            payload = {
                "email": normalized,
                "role": "user",
                "strikes": 0,
                "created_at": to_iso_utc(utc_now()),
                "display_name": display_name,
                "consent_at": consent_at,
                "consent_version": consent_version,
            }
            doc_ref.set(payload)
            return payload
        updates = {
            "display_name": display_name,
            "consent_at": consent_at,
            "consent_version": consent_version,
        }
        doc_ref.set(updates, merge=True)
        updated = doc_ref.get()
        return updated.to_dict() or {**snap.to_dict(), **updates}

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
        payload = {
            "status": "active",
            "qr_enabled": True,
            "qr_version": 1,
            "city": "",
            **dict(org),
        }
        self._orgs.document(payload["id"]).set(payload, merge=True)
        snap = self._orgs.document(payload["id"]).get()
        return snap.to_dict() if snap.exists else payload

    def create_org_atomic(self, org: dict[str, Any]) -> dict[str, Any]:
        org_id = str(org["id"]).strip()
        org_ref = self._orgs.document(org_id)
        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> dict[str, Any]:
            snap = next(iter(txn.get(org_ref)), None)
            if snap is not None and snap.exists:
                raise ApiError(409, "ORG_EXISTS", f"Organization '{org_id}' already exists.")
            payload = {
                "status": "active",
                "qr_enabled": True,
                "qr_version": 1,
                "city": "",
                **dict(org),
                "id": org_id,
            }
            txn.set(org_ref, payload)
            return payload

        return _txn(transaction)

    def patch_org(self, org_id: str, updates: dict[str, Any]) -> dict[str, Any] | None:
        org_ref = self._orgs.document(org_id)
        snap = org_ref.get()
        if not snap.exists:
            return None
        org_ref.set(updates, merge=True)
        updated = org_ref.get()
        return updated.to_dict()

    def increment_org_qr_version(self, org_id: str, now: datetime) -> dict[str, Any]:
        org_ref = self._orgs.document(org_id)
        now_iso = to_iso_utc(now)
        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> dict[str, Any]:
            snap = next(iter(txn.get(org_ref)), None)
            if snap is None or not snap.exists:
                raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")
            data = snap.to_dict() or {}
            next_version = int(data.get("qr_version") or 1) + 1
            updates = {"qr_version": next_version, "updated_at": now_iso}
            txn.set(org_ref, updates, merge=True)
            return {**data, **updates}

        return _txn(transaction)

    def list_staff_users(self) -> list[dict[str, Any]]:
        query = self._users.where(filter=FieldFilter("role", "==", "staff"))
        return [snap.to_dict() for snap in query.stream()]

    def get_staff_allowlist_entry(self, email: str) -> dict[str, Any] | None:
        normalized = email.strip().lower()
        snap = self._staff_allowlist.document(normalized).get()
        if not snap.exists:
            return None
        return {"email": normalized, **(snap.to_dict() or {})}

    def list_staff_allowlist(self) -> list[dict[str, Any]]:
        docs = [
            {"email": snap.id, **(snap.to_dict() or {})}
            for snap in self._staff_allowlist.stream()
        ]
        docs.sort(key=lambda item: str(item.get("email") or ""))
        return docs

    def upsert_staff_allowlist_entry(self, entry: dict[str, Any]) -> dict[str, Any]:
        normalized = str(entry["email"]).strip().lower()
        payload = {**entry, "email": normalized}
        self._staff_allowlist.document(normalized).set(payload, merge=True)
        stored = self._staff_allowlist.document(normalized).get()
        return {"email": normalized, **(stored.to_dict() or payload)}

    def create_staff_allowlist_entry_atomic(self, entry: dict[str, Any]) -> dict[str, Any]:
        normalized = str(entry["email"]).strip().lower()
        entry_ref = self._staff_allowlist.document(normalized)
        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> dict[str, Any]:
            snap = next(iter(txn.get(entry_ref)), None)
            if snap is not None and snap.exists:
                raise ApiError(
                    409,
                    "EMAIL_EXISTS",
                    f"'{normalized}' is already registered on the staff allowlist.",
                )
            payload = {**entry, "email": normalized}
            txn.set(entry_ref, payload)
            return payload

        return _txn(transaction)

    def patch_staff_allowlist_entry(
        self, email: str, updates: dict[str, Any]
    ) -> dict[str, Any] | None:
        normalized = email.strip().lower()
        ref = self._staff_allowlist.document(normalized)
        snap = ref.get()
        if not snap.exists:
            return None
        ref.set(updates, merge=True)
        updated = ref.get()
        return {"email": normalized, **(updated.to_dict() or {})}

    def _staff_col(self, org_id: str):
        return self._orgs.document(org_id).collection("staff")

    def _services_col(self, org_id: str):
        return self._orgs.document(org_id).collection("services")

    def list_org_services(
        self, org_id: str, include_inactive: bool = False
    ) -> list[dict[str, Any]]:
        docs = [
            {"id": snap.id, **(snap.to_dict() or {})}
            for snap in self._services_col(org_id).stream()
        ]
        if include_inactive:
            return docs
        return [d for d in docs if d.get("active", True) is not False]

    def upsert_org_service(
        self, org_id: str, service_doc: dict[str, Any]
    ) -> dict[str, Any]:
        doc_id = str(service_doc["id"]).strip().lower()
        payload = {**service_doc, "id": doc_id, "org_id": org_id}
        self._services_col(org_id).document(doc_id).set(payload, merge=True)
        return payload

    def list_org_staff(
        self, org_id: str, include_inactive: bool = False
    ) -> list[dict[str, Any]]:
        docs = [
            {"id": snap.id, **(snap.to_dict() or {})}
            for snap in self._staff_col(org_id).stream()
        ]
        if include_inactive:
            return docs
        return [d for d in docs if d.get("active", True) is not False]

    def upsert_org_staff_member(
        self, org_id: str, member: dict[str, Any]
    ) -> dict[str, Any]:
        normalized = str(member["email"]).strip().lower()
        doc_id = str(member.get("id") or normalized).strip().lower()
        payload = {
            "id": doc_id,
            "email": normalized,
            "org_id": org_id,
            "role": member.get("role", "staff"),
            "active": member.get("active", True) is not False,
            "added_at": to_iso_utc(member.get("added_at") or utc_now()),
        }
        self._staff_col(org_id).document(doc_id).set(payload, merge=True)
        return payload

    def get_staff_membership_state(self, email: str) -> dict[str, bool]:
        normalized = email.strip().lower()
        has_active = False
        has_inactive = False
        for org_snap in self._orgs.stream():
            staff_snap = self._staff_col(org_snap.id).document(normalized).get()
            if not staff_snap.exists:
                continue
            data = staff_snap.to_dict() or {}
            if data.get("active", True) is not False:
                has_active = True
            else:
                has_inactive = True
        return {"active": has_active, "inactive": has_inactive}

    def add_org_staff_atomic(
        self, org_id: str, email: str, role: str, now: datetime
    ) -> dict[str, Any]:
        normalized = email.strip().lower()
        staff_ref = self._staff_col(org_id).document(normalized)
        user_ref = self._users.document(normalized)
        now_iso = to_iso_utc(now)
        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> dict[str, Any]:
            snap = next(iter(txn.get(staff_ref)), None)
            if snap is not None and snap.exists:
                existing = snap.to_dict() or {}
                if existing.get("active", True) is not False:
                    raise ApiError(
                        409,
                        "STAFF_EXISTS",
                        f"'{normalized}' is already an active staff member.",
                    )

            user_snap = next(iter(txn.get(user_ref)), None)
            doc = {
                "id": normalized,
                "email": normalized,
                "org_id": org_id,
                "role": role,
                "active": True,
                "added_at": now_iso,
            }
            txn.set(staff_ref, doc)
            if user_snap is not None and user_snap.exists:
                txn.set(user_ref, {"role": "staff"}, merge=True)
            else:
                txn.set(
                    user_ref,
                    {
                        "email": normalized,
                        "role": "staff",
                        "strikes": 0,
                        "created_at": now_iso,
                    },
                )
            return doc

        return _txn(transaction)

    def deactivate_org_staff_atomic(
        self, org_id: str, email_or_id: str, now: datetime
    ) -> dict[str, Any]:
        key = email_or_id.strip().lower()
        staff_docs = self.list_org_staff(org_id, include_inactive=False)
        target = next(
            (
                d
                for d in staff_docs
                if str(d.get("email") or "").strip().lower() == key
                or str(d.get("id") or "").strip().lower() == key
            ),
            None,
        )
        if target is None:
            raise ApiError(404, "STAFF_NOT_FOUND", f"Active staff member '{key}' not found.")

        if target.get("role") == "manager":
            active_managers = [d for d in staff_docs if d.get("role") == "manager"]
            if len(active_managers) <= 1:
                raise ApiError(409, "LAST_MANAGER", "Cannot remove the last remaining manager.")

        doc_id = str(target.get("id") or target["email"]).strip().lower()
        target_email = str(target["email"]).strip().lower()
        staff_ref = self._staff_col(org_id).document(doc_id)
        now_iso = to_iso_utc(now)
        staff_ref.set({"active": False, "removed_at": now_iso}, merge=True)

        membership = self.get_staff_membership_state(target_email)
        if not membership["active"]:
            user_ref = self._users.document(target_email)
            user_snap = user_ref.get()
            if user_snap.exists:
                user_ref.set({"role": "user"}, merge=True)

        return {**target, "active": False, "removed_at": now_iso}

    def get_counter(self, counter_id: str) -> dict[str, Any] | None:
        snap = self._counters.document(counter_id).get()
        if not snap.exists:
            return None
        return snap.to_dict()

    def list_counters_for_org(self, org_id: str) -> list[dict[str, Any]]:
        query = self._counters.where(filter=FieldFilter("org_id", "==", org_id))
        return [{"id": snap.id, **(snap.to_dict() or {})} for snap in query.stream()]

    def list_busy_counters(self) -> list[dict[str, Any]]:
        query = self._counters.where(filter=FieldFilter("busy", "==", True))
        return [snap.to_dict() for snap in query.stream()]

    def upsert_counter(self, counter: dict[str, Any]) -> dict[str, Any]:
        payload = dict(counter)
        if payload.get("status") in ("idle", "busy"):
            payload["busy"] = payload["status"] == "busy"
            payload["status"] = "active"
        payload.setdefault("name", payload.get("label") or payload["id"])
        self._counters.document(payload["id"]).set(payload, merge=True)
        return payload

    def create_counter_atomic(
        self,
        org_id: str,
        counter_id: str,
        service: str,
        label: str | None,
        now: datetime,
        status: str = "active",
    ) -> dict[str, Any]:
        counter_ref = self._counters.document(counter_id)
        now_iso = to_iso_utc(now)
        display_name = label or counter_id
        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> dict[str, Any]:
            snap = next(iter(txn.get(counter_ref)), None)
            if snap is not None and snap.exists:
                raise ApiError(409, "COUNTER_EXISTS", f"Counter '{counter_id}' already exists.")
            doc: dict[str, Any] = {
                "id": counter_id,
                "org_id": org_id,
                "service": service,
                "name": display_name,
                "label": display_name,
                "status": "paused" if status == "paused" else "active",
                "active": status != "paused",
                "busy": False,
                "current_token_id": None,
                "created_at": now_iso,
                "updated_at": now_iso,
            }
            txn.set(counter_ref, doc)
            return doc

        return _txn(transaction)

    def update_counter_atomic(
        self, org_id: str, counter_id: str, updates: dict[str, Any], now: datetime
    ) -> dict[str, Any]:
        counter_ref = self._counters.document(counter_id)
        now_iso = to_iso_utc(now)
        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> dict[str, Any]:
            snap = next(iter(txn.get(counter_ref)), None)
            if snap is None or not snap.exists:
                raise ApiError(404, "COUNTER_NOT_FOUND", f"Counter '{counter_id}' not found.")
            counter = snap.to_dict() or {}
            if counter.get("org_id") != org_id:
                raise ApiError(404, "NOT_FOUND", "Resource not found.")
            patch: dict[str, Any] = {"updated_at": now_iso}
            if "name" in updates and updates["name"] is not None:
                patch["name"] = updates["name"]
                patch["label"] = updates["name"]
            if "service" in updates and updates["service"] is not None:
                patch["service"] = updates["service"]
            if "status" in updates and updates["status"] is not None:
                patch["status"] = updates["status"]
                patch["active"] = updates["status"] != "paused"
            merged = {**counter, **patch}
            txn.set(counter_ref, patch, merge=True)
            return merged

        return _txn(transaction)

    def delete_counter_atomic(
        self, org_id: str, counter_id: str, now: datetime
    ) -> dict[str, Any]:
        counter_ref = self._counters.document(counter_id)
        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> dict[str, Any]:
            snap = next(iter(txn.get(counter_ref)), None)
            if snap is None or not snap.exists:
                raise ApiError(404, "COUNTER_NOT_FOUND", f"Counter '{counter_id}' not found.")
            counter = snap.to_dict() or {}
            if counter.get("org_id") != org_id:
                raise ApiError(404, "NOT_FOUND", "Resource not found.")

            token_doc_id = counter.get("current_token_id")
            if is_counter_busy(counter) or token_doc_id is not None:
                token_active = True
                if token_doc_id:
                    token_snap = next(
                        iter(txn.get(self._tokens.document(str(token_doc_id)))), None
                    )
                    if token_snap is not None and token_snap.exists:
                        token_status = (token_snap.to_dict() or {}).get("status")
                        token_active = token_status in ACTIVE_TOKEN_STATUSES
                    else:
                        token_active = False
                if token_active:
                    raise ApiError(
                        409,
                        "COUNTER_BUSY",
                        f"Counter '{counter_id}' is currently holding an active token.",
                    )

            txn.delete(counter_ref)
            return counter

        return _txn(transaction)

    def deactivate_counter_atomic(
        self, org_id: str, counter_id: str, now: datetime
    ) -> dict[str, Any]:
        return self.delete_counter_atomic(org_id, counter_id, now)

    def heal_orphaned_counter_atomic(self, counter_id: str) -> bool:
        counter_ref = self._counters.document(counter_id)
        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> bool:
            counter_snap = next(iter(txn.get(counter_ref)), None)
            if counter_snap is None or not counter_snap.exists:
                return False
            counter = counter_snap.to_dict() or {}
            if not is_counter_busy(counter):
                return False

            token_doc_id = counter.get("current_token_id")
            if token_doc_id:
                token_ref = self._tokens.document(str(token_doc_id))
                token_snap = next(iter(txn.get(token_ref)), None)
                if token_snap is not None and token_snap.exists:
                    token = token_snap.to_dict() or {}
                    if token.get("status") in ACTIVE_TOKEN_STATUSES:
                        return False

            patch: dict[str, Any] = {"busy": False, "current_token_id": None}
            if counter.get("status") == "busy":
                patch["status"] = "active"
            txn.set(counter_ref, patch, merge=True)
            return True

        return _txn(transaction)

    def list_tokens_for_org(self, org_id: str) -> list[dict[str, Any]]:
        query = self._tokens.where(filter=FieldFilter("org_id", "==", org_id))
        return [{**(snap.to_dict() or {}), "_doc_id": snap.id} for snap in query.stream()]

    def list_today_tokens_for_org(
        self, org_id: str, now: datetime
    ) -> list[dict[str, Any]]:
        # Pure equality filters (org_id ==, day ==) require zero composite indexes.
        day_str = now.astimezone(timezone.utc).strftime("%Y%m%d")
        query = (
            self._tokens.where(filter=FieldFilter("org_id", "==", org_id))
            .where(filter=FieldFilter("day", "==", day_str))
        )
        return [{**(snap.to_dict() or {}), "_doc_id": snap.id} for snap in query.stream()]

    def list_today_active_tokens(
        self, org_id: str, service: str, now: datetime
    ) -> list[dict[str, Any]]:
        # Uses equality-only query on (org_id, day) to avoid composite indexes.
        today_tokens = self.list_today_tokens_for_org(org_id, now)
        return [
            tok
            for tok in today_tokens
            if tok.get("service") == service and tok.get("status") in ACTIVE_TOKEN_STATUSES
        ]

    def list_called_tokens(self) -> list[dict[str, Any]]:
        query = self._tokens.where(filter=FieldFilter("status", "==", "called"))
        return [{**(snap.to_dict() or {}), "_doc_id": snap.id} for snap in query.stream()]

    def get_active_token_doc_for_user(self, email: str) -> dict[str, Any] | None:
        normalized = email.strip().lower()
        query = self._tokens.where(filter=FieldFilter("user_email", "==", normalized))
        for snap in query.stream():
            data = snap.to_dict() or {}
            if data.get("status") in ACTIVE_TOKEN_STATUSES:
                return {**data, "_doc_id": snap.id}
        return None

    def create_token_atomic(
        self,
        user_email: str,
        org_id: str,
        service: str,
        now: datetime,
        *,
        presence: str = "unverified",
        qr_src: str | None = None,
        customer_label: str | None = None,
    ) -> dict[str, Any]:
        normalized = user_email.strip().lower()
        day_str = now.astimezone(timezone.utc).strftime("%Y%m%d")
        seq_ref = self._sequences.document(f"{org_id}_{service}_{day_str}")
        user_query = self._tokens.where(filter=FieldFilter("user_email", "==", normalized))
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

            txn.set(seq_ref, {"last_number": next_number}, merge=True)

            doc_id = f"{org_id}_{service}_{day_str}_{next_number:03d}"
            token_doc: dict[str, Any] = {
                "id": doc_id,
                "user_email": normalized,
                "org_id": org_id,
                "service": service,
                "day": day_str,
                "date": day_str,
                "number": next_number,
                "status": "waiting",
                "counter": None,
                "alerted": False,
                "presence": presence,
                "qr_src": qr_src,
                "customer_label": customer_label,
                "joined_at": now_iso,
                "created_at": now_iso,
            }
            txn.set(self._tokens.document(doc_id), token_doc)
            return {**token_doc, "_doc_id": doc_id}

        return _txn(transaction)

    def delete_active_token_for_user(self, email: str) -> dict[str, Any] | None:
        normalized = email.strip().lower()
        user_query = self._tokens.where(filter=FieldFilter("user_email", "==", normalized))
        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> dict[str, Any] | None:
            user_snaps = list(txn.get(user_query))
            active_snap = next(
                (
                    snap
                    for snap in user_snaps
                    if (snap.to_dict() or {}).get("status") in ACTIVE_TOKEN_STATUSES
                ),
                None,
            )
            if active_snap is None:
                return None

            token = active_snap.to_dict() or {}
            doc_id = active_snap.id
            counter_id = token.get("counter")
            if token.get("status") in ("called", "serving") and counter_id:
                counter_ref = self._counters.document(str(counter_id))
                counter_snap = next(iter(txn.get(counter_ref)), None)
                if counter_snap is not None and counter_snap.exists:
                    counter = counter_snap.to_dict() or {}
                    if counter.get("current_token_id") == doc_id:
                        patch: dict[str, Any] = {"busy": False, "current_token_id": None}
                        if counter.get("status") == "busy":
                            patch["status"] = "active"
                        txn.set(counter_ref, patch, merge=True)

            txn.delete(active_snap.reference)
            return {**token, "_doc_id": doc_id}

        return _txn(transaction)

    def get_service_stats(self, org_id: str, service: str) -> dict[str, Any] | None:
        snap = self._service_stats.document(f"{org_id}_{service}").get()
        if not snap.exists:
            return None
        return snap.to_dict()

    def call_token_atomic(
        self, counter_id: str, token_doc_id: str, now: datetime
    ) -> tuple[bool, dict[str, Any] | None]:
        counter_ref = self._counters.document(counter_id)
        token_ref = self._tokens.document(token_doc_id)
        now_iso = to_iso_utc(now)
        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> tuple[bool, dict[str, Any] | None]:
            counter_snap = next(iter(txn.get(counter_ref)), None)
            if counter_snap is None or not counter_snap.exists:
                raise ApiError(404, "COUNTER_NOT_FOUND", f"Counter '{counter_id}' not found.")
            counter = counter_snap.to_dict() or {}
            if is_counter_paused(counter):
                raise ApiError(409, "COUNTER_PAUSED", f"Counter '{counter_id}' is paused.")
            if is_counter_busy(counter):
                raise ApiError(409, "COUNTER_BUSY", f"Counter '{counter_id}' is busy.")

            token_snap = next(iter(txn.get(token_ref)), None)
            if token_snap is None or not token_snap.exists:
                return (False, None)
            token = token_snap.to_dict() or {}
            if (
                token.get("status") != "waiting"
                or token.get("org_id") != counter.get("org_id")
                or token.get("service") != counter.get("service")
            ):
                return (False, None)

            updated_token = {
                **token,
                "status": "called",
                "counter": counter_id,
                "called_at": now_iso,
            }
            txn.set(token_ref, updated_token)
            txn.set(
                counter_ref,
                {"busy": True, "current_token_id": token_doc_id},
                merge=True,
            )
            return (True, {**updated_token, "_doc_id": token_doc_id})

        return _txn(transaction)

    def skip_token_atomic(self, counter_id: str, now: datetime) -> dict[str, Any]:
        counter_ref = self._counters.document(counter_id)
        now_iso = to_iso_utc(now)
        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> dict[str, Any]:
            counter_snap = next(iter(txn.get(counter_ref)), None)
            if counter_snap is None or not counter_snap.exists:
                raise ApiError(404, "COUNTER_NOT_FOUND", f"Counter '{counter_id}' not found.")
            counter = counter_snap.to_dict() or {}
            token_doc_id = counter.get("current_token_id")
            if not token_doc_id:
                raise ApiError(409, "NO_TOKEN_AT_COUNTER", f"No token at counter '{counter_id}'.")

            token_ref = self._tokens.document(token_doc_id)
            token_snap = next(iter(txn.get(token_ref)), None)
            if token_snap is None or not token_snap.exists:
                raise ApiError(409, "NO_TOKEN_AT_COUNTER", f"No token at counter '{counter_id}'.")
            token = token_snap.to_dict() or {}
            if token.get("status") != "called":
                raise ApiError(
                    409,
                    "INVALID_TRANSITION",
                    f"Cannot skip token with status '{token.get('status')}'.",
                )

            updated_token = {**token, "status": "skipped", "skipped_at": now_iso}
            txn.set(token_ref, updated_token)
            patch: dict[str, Any] = {"busy": False, "current_token_id": None}
            if counter.get("status") == "busy":
                patch["status"] = "active"
            txn.set(counter_ref, patch, merge=True)
            return {**updated_token, "_doc_id": token_doc_id}

        return _txn(transaction)

    def complete_token_atomic(
        self, counter_id: str, now: datetime, eta_window: int
    ) -> dict[str, Any]:
        counter_ref = self._counters.document(counter_id)
        now_iso = to_iso_utc(now)
        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> dict[str, Any]:
            counter_snap = next(iter(txn.get(counter_ref)), None)
            if counter_snap is None or not counter_snap.exists:
                raise ApiError(404, "COUNTER_NOT_FOUND", f"Counter '{counter_id}' not found.")
            counter = counter_snap.to_dict() or {}
            token_doc_id = counter.get("current_token_id")
            if not token_doc_id:
                raise ApiError(409, "NO_TOKEN_AT_COUNTER", f"No token at counter '{counter_id}'.")

            token_ref = self._tokens.document(token_doc_id)
            token_snap = next(iter(txn.get(token_ref)), None)
            if token_snap is None or not token_snap.exists:
                raise ApiError(409, "NO_TOKEN_AT_COUNTER", f"No token at counter '{counter_id}'.")
            token = token_snap.to_dict() or {}
            if token.get("status") not in ("called", "serving"):
                raise ApiError(
                    409,
                    "INVALID_TRANSITION",
                    f"Cannot complete token with status '{token.get('status')}'.",
                )

            called_at = (
                parse_iso_utc(token.get("called_at"))
                or parse_iso_utc(token.get("joined_at"))
                or now
            )
            duration_seconds = max(0.0, (now - called_at).total_seconds())

            stats_id = f"{token['org_id']}_{token['service']}"
            stats_ref = self._service_stats.document(stats_id)
            stats_snap = next(iter(txn.get(stats_ref)), None)
            recent = list(
                ((stats_snap.to_dict() or {}).get("recent_durations") or [])
                if stats_snap is not None and stats_snap.exists
                else []
            )
            if is_valid_service_duration(duration_seconds):
                recent.append(duration_seconds)
                recent = recent[-eta_window:]

            updated_token = {**token, "status": "done", "completed_at": now_iso}
            txn.set(stats_ref, {"recent_durations": recent}, merge=True)
            txn.set(token_ref, updated_token)
            patch: dict[str, Any] = {"busy": False, "current_token_id": None}
            if counter.get("status") == "busy":
                patch["status"] = "active"
            txn.set(counter_ref, patch, merge=True)
            return {**updated_token, "_doc_id": token_doc_id}

        return _txn(transaction)

    def expire_called_token_atomic(
        self, token_doc_id: str, now: datetime, grace_seconds: int
    ) -> dict[str, Any] | None:
        token_ref = self._tokens.document(token_doc_id)
        now_iso = to_iso_utc(now)
        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> dict[str, Any] | None:
            token_snap = next(iter(txn.get(token_ref)), None)
            if token_snap is None or not token_snap.exists:
                return None
            token = token_snap.to_dict() or {}
            if token.get("status") != "called":
                return None
            called_at = parse_iso_utc(token.get("called_at"))
            if called_at is None or (now - called_at).total_seconds() <= grace_seconds:
                return None

            counter_id = token.get("counter")
            if counter_id:
                counter_ref = self._counters.document(str(counter_id))
                counter_snap = next(iter(txn.get(counter_ref)), None)
                if counter_snap is not None and counter_snap.exists:
                    counter = counter_snap.to_dict() or {}
                    if counter.get("current_token_id") == token_doc_id:
                        patch: dict[str, Any] = {"busy": False, "current_token_id": None}
                        if counter.get("status") == "busy":
                            patch["status"] = "active"
                        txn.set(counter_ref, patch, merge=True)

            updated_token = {**token, "status": "skipped", "skipped_at": now_iso}
            txn.set(token_ref, updated_token)
            return {**updated_token, "_doc_id": token_doc_id}

        return _txn(transaction)

    def mark_token_alerted_atomic(self, token_doc_id: str) -> bool:
        token_ref = self._tokens.document(token_doc_id)
        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> bool:
            token_snap = next(iter(txn.get(token_ref)), None)
            if token_snap is None or not token_snap.exists:
                return False
            token = token_snap.to_dict() or {}
            if token.get("status") != "waiting" or token.get("alerted") is True:
                return False
            txn.set(token_ref, {"alerted": True}, merge=True)
            return True

        return _txn(transaction)

    def consume_qr_nonce_atomic(
        self, nonce_key: str, expires_at_ts: int, now: datetime
    ) -> bool:
        nonce_ref = self._qr_nonces.document(nonce_key)
        now_ts = int(now.timestamp())
        transaction = self._db.transaction()

        @firestore.transactional
        def _txn(txn: firestore.Transaction) -> bool:
            snap = next(iter(txn.get(nonce_ref)), None)
            if snap is not None and snap.exists:
                existing_exp = int((snap.to_dict() or {}).get("expires_at_ts", 0))
                if existing_exp > now_ts:
                    return False
            txn.set(
                nonce_ref,
                {
                    "nonce_key": nonce_key,
                    "expires_at_ts": int(expires_at_ts),
                    "used_at": to_iso_utc(now),
                },
            )
            return True

        return _txn(transaction)

    def is_qr_nonce_consumed(self, nonce_key: str, now: datetime) -> bool:
        now_ts = int(now.timestamp())
        snap = self._qr_nonces.document(nonce_key).get()
        if not snap.exists:
            return False
        existing_exp = int((snap.to_dict() or {}).get("expires_at_ts", 0))
        return existing_exp > now_ts

    def append_audit_log(self, entry: dict[str, Any]) -> dict[str, Any]:
        payload = {
            "actor": str(entry.get("actor") or "").strip().lower(),
            "role": str(entry.get("role") or ""),
            "org_id": entry.get("org_id"),
            "action": str(entry.get("action") or ""),
            "target": str(entry.get("target") or ""),
            "at": to_iso_utc(entry.get("at") or utc_now()),
        }
        self._audit_log.add(payload)
        return payload

    def list_audit_logs(self, org_id: str | None = None) -> list[dict[str, Any]]:
        if org_id is not None:
            query = self._audit_log.where(filter=FieldFilter("org_id", "==", org_id))
            return [snap.to_dict() for snap in query.stream()]
        return [snap.to_dict() for snap in self._audit_log.stream()]


class FakeRepository:
    """Thread-safe in-memory repository for pytest (simulates Firestore semantics)."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self.users: dict[str, dict[str, Any]] = {}
        self.otps: dict[str, dict[str, Any]] = {}
        self.orgs: dict[str, dict[str, Any]] = {}
        self.staff_allowlist: dict[str, dict[str, Any]] = {}
        self.org_services: dict[str, dict[str, dict[str, Any]]] = {}
        self.org_staff: dict[str, dict[str, dict[str, Any]]] = {}
        self.counters: dict[str, dict[str, Any]] = {}
        self.tokens: dict[str, dict[str, Any]] = {}
        self.token_sequences: dict[str, dict[str, int]] = {}
        self.service_stats: dict[str, dict[str, Any]] = {}
        self.qr_nonces: dict[str, int] = {}
        self.audit_logs: list[dict[str, Any]] = []
        self.write_ops: int = 0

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
            self.write_ops += 1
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
            for field in ("display_name", "consent_at", "consent_version"):
                if field in user and user[field] is not None:
                    merged[field] = user[field]
            self.users[normalized] = merged
            self.write_ops += 1
            return deepcopy(merged)

    def update_user_profile(
        self, email: str, display_name: str, consent_at: str, consent_version: str
    ) -> dict[str, Any]:
        normalized = email.strip().lower()
        with self._lock:
            existing = self.users.get(
                normalized,
                {
                    "email": normalized,
                    "role": "user",
                    "strikes": 0,
                    "created_at": to_iso_utc(utc_now()),
                },
            )
            merged = {
                **existing,
                "display_name": display_name,
                "consent_at": consent_at,
                "consent_version": consent_version,
            }
            self.users[normalized] = merged
            self.write_ops += 1
            return deepcopy(merged)

    def get_otp(self, email: str) -> dict[str, Any] | None:
        with self._lock:
            doc = self.otps.get(email.strip().lower())
            return deepcopy(doc) if doc is not None else None

    def save_otp(self, email: str, record: dict[str, Any]) -> None:
        with self._lock:
            self.otps[email.strip().lower()] = deepcopy(record)
            self.write_ops += 1

    def delete_otp(self, email: str) -> None:
        with self._lock:
            self.otps.pop(email.strip().lower(), None)
            self.write_ops += 1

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
            defaults = {"status": "active", "qr_enabled": True, "qr_version": 1, "city": ""}
            merged = {**defaults, **existing, **deepcopy(org)}
            self.orgs[org["id"]] = merged
            self.write_ops += 1
            return deepcopy(merged)

    def create_org_atomic(self, org: dict[str, Any]) -> dict[str, Any]:
        org_id = str(org["id"]).strip()
        with self._lock:
            if org_id in self.orgs:
                raise ApiError(409, "ORG_EXISTS", f"Organization '{org_id}' already exists.")
            payload = {
                "status": "active",
                "qr_enabled": True,
                "qr_version": 1,
                "city": "",
                **deepcopy(org),
                "id": org_id,
            }
            self.orgs[org_id] = payload
            self.write_ops += 1
            return deepcopy(payload)

    def patch_org(self, org_id: str, updates: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            existing = self.orgs.get(org_id)
            if existing is None:
                return None
            merged = {**existing, **deepcopy(updates)}
            self.orgs[org_id] = merged
            self.write_ops += 1
            return deepcopy(merged)

    def increment_org_qr_version(self, org_id: str, now: datetime) -> dict[str, Any]:
        now_iso = to_iso_utc(now)
        with self._lock:
            existing = self.orgs.get(org_id)
            if existing is None:
                raise ApiError(404, "ORG_NOT_FOUND", f"Organization '{org_id}' not found.")
            next_version = int(existing.get("qr_version") or 1) + 1
            updated = {**existing, "qr_version": next_version, "updated_at": now_iso}
            self.orgs[org_id] = updated
            self.write_ops += 1
            return deepcopy(updated)

    def list_org_services(
        self, org_id: str, include_inactive: bool = False
    ) -> list[dict[str, Any]]:
        with self._lock:
            svc_map = self.org_services.get(org_id, {})
            docs = [deepcopy(d) for d in svc_map.values()]
            if include_inactive:
                return docs
            return [d for d in docs if d.get("active", True) is not False]

    def upsert_org_service(
        self, org_id: str, service_doc: dict[str, Any]
    ) -> dict[str, Any]:
        doc_id = str(service_doc["id"]).strip().lower()
        with self._lock:
            svc_map = self.org_services.setdefault(org_id, {})
            existing = svc_map.get(doc_id, {})
            merged = {
                **existing,
                **deepcopy(service_doc),
                "id": doc_id,
                "org_id": org_id,
            }
            svc_map[doc_id] = merged
            self.write_ops += 1
            return deepcopy(merged)

    def list_staff_users(self) -> list[dict[str, Any]]:
        with self._lock:
            return [deepcopy(u) for u in self.users.values() if u.get("role") == "staff"]

    def get_staff_allowlist_entry(self, email: str) -> dict[str, Any] | None:
        normalized = email.strip().lower()
        with self._lock:
            doc = self.staff_allowlist.get(normalized)
            return deepcopy(doc) if doc is not None else None

    def list_staff_allowlist(self) -> list[dict[str, Any]]:
        with self._lock:
            return [
                deepcopy(d)
                for _, d in sorted(self.staff_allowlist.items(), key=lambda kv: kv[0])
            ]

    def upsert_staff_allowlist_entry(self, entry: dict[str, Any]) -> dict[str, Any]:
        normalized = str(entry["email"]).strip().lower()
        with self._lock:
            existing = self.staff_allowlist.get(normalized, {})
            merged = {**existing, **deepcopy(entry), "email": normalized}
            self.staff_allowlist[normalized] = merged
            self.write_ops += 1
            return deepcopy(merged)

    def create_staff_allowlist_entry_atomic(self, entry: dict[str, Any]) -> dict[str, Any]:
        normalized = str(entry["email"]).strip().lower()
        with self._lock:
            if normalized in self.staff_allowlist:
                raise ApiError(
                    409,
                    "EMAIL_EXISTS",
                    f"'{normalized}' is already registered on the staff allowlist.",
                )
            payload = {**deepcopy(entry), "email": normalized}
            self.staff_allowlist[normalized] = payload
            self.write_ops += 1
            return deepcopy(payload)

    def patch_staff_allowlist_entry(
        self, email: str, updates: dict[str, Any]
    ) -> dict[str, Any] | None:
        normalized = email.strip().lower()
        with self._lock:
            existing = self.staff_allowlist.get(normalized)
            if existing is None:
                return None
            merged = {**existing, **deepcopy(updates), "email": normalized}
            self.staff_allowlist[normalized] = merged
            self.write_ops += 1
            return deepcopy(merged)

    def list_org_staff(
        self, org_id: str, include_inactive: bool = False
    ) -> list[dict[str, Any]]:
        with self._lock:
            staff_map = self.org_staff.get(org_id, {})
            docs = [deepcopy(d) for d in staff_map.values()]
            if include_inactive:
                return docs
            return [d for d in docs if d.get("active", True) is not False]

    def upsert_org_staff_member(
        self, org_id: str, member: dict[str, Any]
    ) -> dict[str, Any]:
        normalized = str(member["email"]).strip().lower()
        doc_id = str(member.get("id") or normalized).strip().lower()
        with self._lock:
            staff_map = self.org_staff.setdefault(org_id, {})
            existing = staff_map.get(doc_id, {})
            merged = {
                **existing,
                "id": doc_id,
                "email": normalized,
                "org_id": org_id,
                "role": member.get("role", existing.get("role", "staff")),
                "active": member.get("active", True) is not False,
                "added_at": to_iso_utc(
                    member.get("added_at") or existing.get("added_at") or utc_now()
                ),
            }
            staff_map[doc_id] = merged
            self.write_ops += 1
            return deepcopy(merged)

    def get_staff_membership_state(self, email: str) -> dict[str, bool]:
        normalized = email.strip().lower()
        with self._lock:
            has_active = False
            has_inactive = False
            for staff_map in self.org_staff.values():
                rec = staff_map.get(normalized)
                if rec is None:
                    continue
                if rec.get("active", True) is not False:
                    has_active = True
                else:
                    has_inactive = True
            return {"active": has_active, "inactive": has_inactive}

    def add_org_staff_atomic(
        self, org_id: str, email: str, role: str, now: datetime
    ) -> dict[str, Any]:
        normalized = email.strip().lower()
        now_iso = to_iso_utc(now)
        with self._lock:
            staff_map = self.org_staff.setdefault(org_id, {})
            existing = staff_map.get(normalized)
            if existing is not None and existing.get("active", True) is not False:
                raise ApiError(
                    409,
                    "STAFF_EXISTS",
                    f"'{normalized}' is already an active staff member.",
                )
            doc = {
                "id": normalized,
                "email": normalized,
                "org_id": org_id,
                "role": role,
                "active": True,
                "added_at": now_iso,
            }
            staff_map[normalized] = doc
            self.write_ops += 1
            return deepcopy(doc)

    def deactivate_org_staff_atomic(
        self, org_id: str, email_or_id: str, now: datetime
    ) -> dict[str, Any]:
        key = email_or_id.strip().lower()
        now_iso = to_iso_utc(now)
        with self._lock:
            staff_map = self.org_staff.get(org_id, {})
            active_docs = [d for d in staff_map.values() if d.get("active", True) is not False]
            target = next(
                (
                    d
                    for d in active_docs
                    if str(d.get("email") or "").strip().lower() == key
                    or str(d.get("id") or "").strip().lower() == key
                ),
                None,
            )
            if target is None:
                raise ApiError(404, "STAFF_NOT_FOUND", f"Active staff member '{key}' not found.")
            if target.get("role") == "manager":
                active_managers = [d for d in active_docs if d.get("role") == "manager"]
                if len(active_managers) <= 1:
                    raise ApiError(409, "LAST_MANAGER", "Cannot remove the last remaining manager.")
            target["active"] = False
            target["removed_at"] = now_iso
            self.write_ops += 1
            return deepcopy(target)

    def get_counter(self, counter_id: str) -> dict[str, Any] | None:
        with self._lock:
            counter = self.counters.get(counter_id)
            return deepcopy(counter) if counter is not None else None

    def list_counters_for_org(self, org_id: str) -> list[dict[str, Any]]:
        with self._lock:
            return [deepcopy(c) for c in self.counters.values() if c.get("org_id") == org_id]

    def list_busy_counters(self) -> list[dict[str, Any]]:
        with self._lock:
            return [deepcopy(c) for c in self.counters.values() if is_counter_busy(c)]

    def upsert_counter(self, counter: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            existing = self.counters.get(counter["id"], {})
            merged = {**existing, **deepcopy(counter)}
            if merged.get("status") in ("idle", "busy"):
                merged["busy"] = merged["status"] == "busy"
                merged["status"] = "active"
            merged.setdefault("name", merged.get("label") or counter["id"])
            self.counters[counter["id"]] = merged
            self.write_ops += 1
            return deepcopy(merged)

    def create_counter_atomic(
        self,
        org_id: str,
        counter_id: str,
        service: str,
        label: str | None,
        now: datetime,
        status: str = "active",
    ) -> dict[str, Any]:
        now_iso = to_iso_utc(now)
        display_name = label or counter_id
        with self._lock:
            if counter_id in self.counters:
                raise ApiError(409, "COUNTER_EXISTS", f"Counter '{counter_id}' already exists.")
            doc: dict[str, Any] = {
                "id": counter_id,
                "org_id": org_id,
                "service": service,
                "name": display_name,
                "label": display_name,
                "status": "paused" if status == "paused" else "active",
                "active": status != "paused",
                "busy": False,
                "current_token_id": None,
                "created_at": now_iso,
                "updated_at": now_iso,
            }
            self.counters[counter_id] = doc
            self.write_ops += 1
            return deepcopy(doc)

    def update_counter_atomic(
        self, org_id: str, counter_id: str, updates: dict[str, Any], now: datetime
    ) -> dict[str, Any]:
        now_iso = to_iso_utc(now)
        with self._lock:
            counter = self.counters.get(counter_id)
            if counter is None:
                raise ApiError(404, "COUNTER_NOT_FOUND", f"Counter '{counter_id}' not found.")
            if counter.get("org_id") != org_id:
                raise ApiError(404, "NOT_FOUND", "Resource not found.")
            if "name" in updates and updates["name"] is not None:
                counter["name"] = updates["name"]
                counter["label"] = updates["name"]
            if "service" in updates and updates["service"] is not None:
                counter["service"] = updates["service"]
            if "status" in updates and updates["status"] is not None:
                counter["status"] = updates["status"]
                counter["active"] = updates["status"] != "paused"
            counter["updated_at"] = now_iso
            self.write_ops += 1
            return deepcopy(counter)

    def delete_counter_atomic(
        self, org_id: str, counter_id: str, now: datetime
    ) -> dict[str, Any]:
        with self._lock:
            counter = self.counters.get(counter_id)
            if counter is None:
                raise ApiError(404, "COUNTER_NOT_FOUND", f"Counter '{counter_id}' not found.")
            if counter.get("org_id") != org_id:
                raise ApiError(404, "NOT_FOUND", "Resource not found.")
            token_doc_id = counter.get("current_token_id")
            if is_counter_busy(counter) or token_doc_id is not None:
                token_active = True
                if token_doc_id:
                    token = self.tokens.get(str(token_doc_id))
                    token_active = (
                        token is not None and token.get("status") in ACTIVE_TOKEN_STATUSES
                    )
                if token_active:
                    raise ApiError(
                        409,
                        "COUNTER_BUSY",
                        f"Counter '{counter_id}' is currently holding an active token.",
                    )
            removed = deepcopy(self.counters.pop(counter_id))
            self.write_ops += 1
            return removed

    def deactivate_counter_atomic(
        self, org_id: str, counter_id: str, now: datetime
    ) -> dict[str, Any]:
        return self.delete_counter_atomic(org_id, counter_id, now)

    def heal_orphaned_counter_atomic(self, counter_id: str) -> bool:
        with self._lock:
            counter = self.counters.get(counter_id)
            if counter is None or not is_counter_busy(counter):
                return False
            token_doc_id = counter.get("current_token_id")
            if token_doc_id:
                token = self.tokens.get(str(token_doc_id))
                if token is not None and token.get("status") in ACTIVE_TOKEN_STATUSES:
                    return False
            counter["busy"] = False
            counter["current_token_id"] = None
            if counter.get("status") == "busy":
                counter["status"] = "active"
            self.write_ops += 1
            return True

    def list_tokens_for_org(self, org_id: str) -> list[dict[str, Any]]:
        with self._lock:
            return [
                {**deepcopy(t), "_doc_id": doc_id}
                for doc_id, t in self.tokens.items()
                if t.get("org_id") == org_id
            ]

    def list_today_tokens_for_org(
        self, org_id: str, now: datetime
    ) -> list[dict[str, Any]]:
        day_str = now.astimezone(timezone.utc).strftime("%Y%m%d")
        iso_prefix = now.astimezone(timezone.utc).strftime("%Y-%m-%d")
        with self._lock:
            result: list[dict[str, Any]] = []
            for doc_id, t in self.tokens.items():
                if t.get("org_id") != org_id:
                    continue
                doc_day = t.get("day") or t.get("date")
                joined = str(t.get("joined_at") or "")
                if doc_day == day_str or (doc_day is None and joined.startswith(iso_prefix)):
                    result.append({**deepcopy(t), "_doc_id": doc_id})
            return result

    def list_today_active_tokens(
        self, org_id: str, service: str, now: datetime
    ) -> list[dict[str, Any]]:
        return [
            tok
            for tok in self.list_today_tokens_for_org(org_id, now)
            if tok.get("service") == service and tok.get("status") in ACTIVE_TOKEN_STATUSES
        ]

    def list_called_tokens(self) -> list[dict[str, Any]]:
        with self._lock:
            return [
                {**deepcopy(t), "_doc_id": doc_id}
                for doc_id, t in self.tokens.items()
                if t.get("status") == "called"
            ]

    def get_active_token_doc_for_user(self, email: str) -> dict[str, Any] | None:
        normalized = email.strip().lower()
        with self._lock:
            for doc_id, token in self.tokens.items():
                if (
                    token.get("user_email") == normalized
                    and token.get("status") in ACTIVE_TOKEN_STATUSES
                ):
                    return {**deepcopy(token), "_doc_id": doc_id}
            return None

    def create_token_atomic(
        self,
        user_email: str,
        org_id: str,
        service: str,
        now: datetime,
        *,
        presence: str = "unverified",
        qr_src: str | None = None,
        customer_label: str | None = None,
    ) -> dict[str, Any]:
        normalized = user_email.strip().lower()
        day_str = now.astimezone(timezone.utc).strftime("%Y%m%d")
        seq_key = f"{org_id}_{service}_{day_str}"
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

            doc_id = f"{seq_key}_{next_number:03d}"
            token_doc: dict[str, Any] = {
                "id": doc_id,
                "user_email": normalized,
                "org_id": org_id,
                "service": service,
                "day": day_str,
                "date": day_str,
                "number": next_number,
                "status": "waiting",
                "counter": None,
                "alerted": False,
                "presence": presence,
                "qr_src": qr_src,
                "customer_label": customer_label,
                "joined_at": now_iso,
                "created_at": now_iso,
            }
            self.tokens[doc_id] = token_doc
            self.write_ops += 1
            return {**deepcopy(token_doc), "_doc_id": doc_id}

    def delete_active_token_for_user(self, email: str) -> dict[str, Any] | None:
        normalized = email.strip().lower()
        with self._lock:
            for doc_id, token in list(self.tokens.items()):
                if (
                    token.get("user_email") == normalized
                    and token.get("status") in ACTIVE_TOKEN_STATUSES
                ):
                    counter_id = token.get("counter")
                    if token.get("status") in ("called", "serving") and counter_id:
                        counter = self.counters.get(str(counter_id))
                        if counter is not None and counter.get("current_token_id") == doc_id:
                            counter["busy"] = False
                            counter["current_token_id"] = None
                            if counter.get("status") == "busy":
                                counter["status"] = "active"
                    removed = {**deepcopy(token), "_doc_id": doc_id}
                    del self.tokens[doc_id]
                    self.write_ops += 1
                    return removed
            return None

    def get_service_stats(self, org_id: str, service: str) -> dict[str, Any] | None:
        with self._lock:
            stats = self.service_stats.get(f"{org_id}_{service}")
            return deepcopy(stats) if stats is not None else None

    def call_token_atomic(
        self, counter_id: str, token_doc_id: str, now: datetime
    ) -> tuple[bool, dict[str, Any] | None]:
        now_iso = to_iso_utc(now)
        with self._lock:
            counter = self.counters.get(counter_id)
            if counter is None:
                raise ApiError(404, "COUNTER_NOT_FOUND", f"Counter '{counter_id}' not found.")
            if is_counter_paused(counter):
                raise ApiError(409, "COUNTER_PAUSED", f"Counter '{counter_id}' is paused.")
            if is_counter_busy(counter):
                raise ApiError(409, "COUNTER_BUSY", f"Counter '{counter_id}' is busy.")

            token = self.tokens.get(token_doc_id)
            if (
                token is None
                or token.get("status") != "waiting"
                or token.get("org_id") != counter.get("org_id")
                or token.get("service") != counter.get("service")
            ):
                return (False, None)

            token["status"] = "called"
            token["counter"] = counter_id
            token["called_at"] = now_iso
            counter["busy"] = True
            counter["current_token_id"] = token_doc_id
            self.write_ops += 1
            return (True, {**deepcopy(token), "_doc_id": token_doc_id})

    def skip_token_atomic(self, counter_id: str, now: datetime) -> dict[str, Any]:
        now_iso = to_iso_utc(now)
        with self._lock:
            counter = self.counters.get(counter_id)
            if counter is None:
                raise ApiError(404, "COUNTER_NOT_FOUND", f"Counter '{counter_id}' not found.")
            token_doc_id = counter.get("current_token_id")
            if not token_doc_id:
                raise ApiError(409, "NO_TOKEN_AT_COUNTER", f"No token at counter '{counter_id}'.")

            token = self.tokens.get(token_doc_id)
            if token is None:
                raise ApiError(409, "NO_TOKEN_AT_COUNTER", f"No token at counter '{counter_id}'.")
            if token.get("status") != "called":
                raise ApiError(
                    409,
                    "INVALID_TRANSITION",
                    f"Cannot skip token with status '{token.get('status')}'.",
                )

            token["status"] = "skipped"
            token["skipped_at"] = now_iso
            counter["busy"] = False
            counter["current_token_id"] = None
            if counter.get("status") == "busy":
                counter["status"] = "active"
            self.write_ops += 1
            return {**deepcopy(token), "_doc_id": token_doc_id}

    def complete_token_atomic(
        self, counter_id: str, now: datetime, eta_window: int
    ) -> dict[str, Any]:
        now_iso = to_iso_utc(now)
        with self._lock:
            counter = self.counters.get(counter_id)
            if counter is None:
                raise ApiError(404, "COUNTER_NOT_FOUND", f"Counter '{counter_id}' not found.")
            token_doc_id = counter.get("current_token_id")
            if not token_doc_id:
                raise ApiError(409, "NO_TOKEN_AT_COUNTER", f"No token at counter '{counter_id}'.")

            token = self.tokens.get(token_doc_id)
            if token is None:
                raise ApiError(409, "NO_TOKEN_AT_COUNTER", f"No token at counter '{counter_id}'.")
            if token.get("status") not in ("called", "serving"):
                raise ApiError(
                    409,
                    "INVALID_TRANSITION",
                    f"Cannot complete token with status '{token.get('status')}'.",
                )

            called_at = (
                parse_iso_utc(token.get("called_at"))
                or parse_iso_utc(token.get("joined_at"))
                or now
            )
            duration_seconds = max(0.0, (now - called_at).total_seconds())

            stats_id = f"{token['org_id']}_{token['service']}"
            stats = self.service_stats.setdefault(stats_id, {"recent_durations": []})
            recent = list(stats.get("recent_durations") or [])
            if is_valid_service_duration(duration_seconds):
                recent.append(duration_seconds)
                stats["recent_durations"] = recent[-eta_window:]

            token["status"] = "done"
            token["completed_at"] = now_iso
            counter["busy"] = False
            counter["current_token_id"] = None
            if counter.get("status") == "busy":
                counter["status"] = "active"
            self.write_ops += 1
            return {**deepcopy(token), "_doc_id": token_doc_id}

    def expire_called_token_atomic(
        self, token_doc_id: str, now: datetime, grace_seconds: int
    ) -> dict[str, Any] | None:
        now_iso = to_iso_utc(now)
        with self._lock:
            token = self.tokens.get(token_doc_id)
            if token is None or token.get("status") != "called":
                return None
            called_at = parse_iso_utc(token.get("called_at"))
            if called_at is None or (now - called_at).total_seconds() <= grace_seconds:
                return None

            counter_id = token.get("counter")
            if counter_id and counter_id in self.counters:
                counter = self.counters[counter_id]
                if counter.get("current_token_id") == token_doc_id:
                    counter["busy"] = False
                    counter["current_token_id"] = None
                    if counter.get("status") == "busy":
                        counter["status"] = "active"

            token["status"] = "skipped"
            token["skipped_at"] = now_iso
            self.write_ops += 1
            return {**deepcopy(token), "_doc_id": token_doc_id}

    def mark_token_alerted_atomic(self, token_doc_id: str) -> bool:
        with self._lock:
            token = self.tokens.get(token_doc_id)
            if (
                token is None
                or token.get("status") != "waiting"
                or token.get("alerted") is True
            ):
                return False
            token["alerted"] = True
            self.write_ops += 1
            return True

    def consume_qr_nonce_atomic(
        self, nonce_key: str, expires_at_ts: int, now: datetime
    ) -> bool:
        now_ts = int(now.timestamp())
        with self._lock:
            existing_exp = self.qr_nonces.get(nonce_key)
            if existing_exp is not None and existing_exp > now_ts:
                return False
            self.qr_nonces[nonce_key] = int(expires_at_ts)
            self.write_ops += 1
            return True

    def is_qr_nonce_consumed(self, nonce_key: str, now: datetime) -> bool:
        now_ts = int(now.timestamp())
        with self._lock:
            existing_exp = self.qr_nonces.get(nonce_key)
            return existing_exp is not None and existing_exp > now_ts

    def append_audit_log(self, entry: dict[str, Any]) -> dict[str, Any]:
        payload = {
            "actor": str(entry.get("actor") or "").strip().lower(),
            "role": str(entry.get("role") or ""),
            "org_id": entry.get("org_id"),
            "action": str(entry.get("action") or ""),
            "target": str(entry.get("target") or ""),
            "at": to_iso_utc(entry.get("at") or utc_now()),
        }
        with self._lock:
            self.audit_logs.append(deepcopy(payload))
            self.write_ops += 1
            return deepcopy(payload)

    def list_audit_logs(self, org_id: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            if org_id is not None:
                return [deepcopy(item) for item in self.audit_logs if item.get("org_id") == org_id]
            return [deepcopy(item) for item in self.audit_logs]
