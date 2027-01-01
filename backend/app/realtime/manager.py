from dataclasses import dataclass
import threading
from typing import Any

from fastapi import WebSocket

MAX_CONNECTIONS_PER_USER = 5
_STAFF_ROLES = frozenset({"staff", "manager", "admin"})


def mask_email_for_label(email: str) -> str:
    cleaned = (email or "").strip().lower()
    if "@" not in cleaned:
        return "Customer"
    local, domain = cleaned.split("@", 1)
    prefix = local[0] if local else "u"
    return f"{prefix}***@{domain}"


def sanitize_token_for_staff(token: dict[str, Any]) -> dict[str, Any]:
    """Build staff-facing token payload containing `customer_label` and never `user_email`."""
    label = str(token.get("customer_label") or "").strip()
    if not label:
        label = mask_email_for_label(str(token.get("user_email") or ""))
    sanitized = {
        k: v
        for k, v in token.items()
        if k not in ("user_email", "qr_src", "_doc_id")
    }
    sanitized["customer_label"] = label
    return sanitized


def sanitize_token_for_customer(token: dict[str, Any]) -> dict[str, Any]:
    """Strip internal-only fields like `qr_src` from customer payloads."""
    return {
        k: v
        for k, v in token.items()
        if k not in ("qr_src", "customer_label", "_doc_id")
    }


@dataclass(eq=False)
class SocketConnection:
    websocket: WebSocket
    org_id: str
    email: str
    role: str


class ConnectionManager:
    """Thread-safe per-org WebSocket room manager.

    Assumes a single server process (no cross-process pub/sub yet).
    """

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._rooms: dict[str, dict[WebSocket, SocketConnection]] = {}
        self._user_sockets: dict[str, set[WebSocket]] = {}

    def register(
        self, websocket: WebSocket, org_id: str, email: str, role: str
    ) -> bool:
        normalized_email = email.strip().lower()
        with self._lock:
            user_conns = self._user_sockets.setdefault(normalized_email, set())
            if len(user_conns) >= MAX_CONNECTIONS_PER_USER:
                return False
            conn = SocketConnection(
                websocket=websocket,
                org_id=org_id,
                email=normalized_email,
                role=role,
            )
            self._rooms.setdefault(org_id, {})[websocket] = conn
            user_conns.add(websocket)
            return True

    def disconnect(self, websocket: WebSocket) -> None:
        with self._lock:
            for org_id in list(self._rooms.keys()):
                room = self._rooms[org_id]
                conn = room.pop(websocket, None)
                if conn is not None:
                    if not room:
                        self._rooms.pop(org_id, None)
                    user_conns = self._user_sockets.get(conn.email)
                    if user_conns is not None:
                        user_conns.discard(websocket)
                        if not user_conns:
                            self._user_sockets.pop(conn.email, None)
                    break

    def _get_room_connections(self, org_id: str) -> list[SocketConnection]:
        with self._lock:
            room = self._rooms.get(org_id)
            return list(room.values()) if room else []

    @staticmethod
    def _build_payload(event: dict[str, Any], conn: SocketConnection) -> dict[str, Any] | None:
        event_type = event.get("event")
        if event_type == "completed":
            return None

        is_staff = conn.role in _STAFF_ROLES

        if event_type == "queue_update":
            service = event["service"]
            all_tokens = event["tokens"]
            if is_staff:
                return {
                    "event": "queue_update",
                    "service": service,
                    "tokens": [sanitize_token_for_staff(t) for t in all_tokens],
                }
            own_tokens = [
                sanitize_token_for_customer(t)
                for t in all_tokens
                if t.get("user_email") == conn.email
            ]
            return {"event": "queue_update", "service": service, "tokens": own_tokens}

        owner_email = (event.get("user_email") or "").strip().lower()

        if event_type == "called":
            if is_staff or conn.email == owner_email:
                return {
                    "event": "called",
                    "token_id": event["token_id"],
                    "counter": event["counter"],
                }
            return None

        if event_type == "skipped":
            if is_staff or conn.email == owner_email:
                return {
                    "event": "skipped",
                    "token_id": event["token_id"],
                }
            return None

        if event_type == "your_turn_soon":
            if conn.email == owner_email:
                return {
                    "event": "your_turn_soon",
                    "token_id": event["token_id"],
                    "eta_minutes": event["eta_minutes"],
                }
            return None

        return None

    async def dispatch_event(self, event: dict[str, Any]) -> None:
        if event.get("event") == "completed":
            return
        org_id = event.get("org_id")
        if not org_id:
            return

        connections = self._get_room_connections(str(org_id))
        if not connections:
            return

        dead_sockets: list[WebSocket] = []
        for conn in connections:
            payload = self._build_payload(event, conn)
            if payload is None:
                continue
            try:
                await conn.websocket.send_json(payload)
            except Exception:
                dead_sockets.append(conn.websocket)

        for ws in dead_sockets:
            self.disconnect(ws)


manager = ConnectionManager()
