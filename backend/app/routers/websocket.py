import logging
import re

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect

from app.deps import get_repo
from app.realtime.manager import manager
from app.repo import QueueRepository
from app.security import decode_access_token
from app.services.staff_auth import resolve_effective_access

router = APIRouter()

_TOKEN_QUERY_RE = re.compile(r"(token=)[^\s&\"']+")
_MAX_CLIENT_MSG_BYTES = 4096


class TokenScrubbingFilter(logging.Filter):
    """Strip `token=...` query parameters from access log records."""

    @staticmethod
    def scrub(text: str) -> str:
        return _TOKEN_QUERY_RE.sub(r"\1[REDACTED]", text)

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = self.scrub(record.msg)
        if isinstance(record.args, tuple):
            record.args = tuple(
                self.scrub(arg) if isinstance(arg, str) else arg for arg in record.args
            )
        elif isinstance(record.args, dict):
            record.args = {
                k: (self.scrub(v) if isinstance(v, str) else v)
                for k, v in record.args.items()
            }
        return True


def install_access_log_filter() -> None:
    """Attach TokenScrubbingFilter to uvicorn.access if not already present."""
    access_logger = logging.getLogger("uvicorn.access")
    if not any(isinstance(f, TokenScrubbingFilter) for f in access_logger.filters):
        access_logger.addFilter(TokenScrubbingFilter())


@router.websocket("/ws/{org_id}")
async def organization_websocket(
    websocket: WebSocket,
    org_id: str,
    repo: QueueRepository = Depends(get_repo),
) -> None:
    token = websocket.query_params.get("token")
    if not token:
        await websocket.accept()
        await websocket.close(code=4401)
        return

    try:
        payload = decode_access_token(token)
        email = payload["email"]
        stored = repo.get_user(email)
        access = resolve_effective_access(
            repo,
            email,
            stored_user=stored,
            jwt_role=str(payload["role"]),
            jwt_org_id=payload.get("org_id"),
            jwt_is_demo=bool(payload.get("is_demo", False)),
        )
        role = access["role"]
        scoped_org = access.get("org_id")
    except Exception:
        await websocket.accept()
        await websocket.close(code=4401)
        return

    if role == "staff" and scoped_org and str(scoped_org) != str(org_id):
        await websocket.accept()
        await websocket.close(code=4403)
        return

    await websocket.accept()
    if not manager.register(websocket, org_id=org_id, email=email, role=role):
        await websocket.close(code=4429)
        return

    try:
        await websocket.send_json({"event": "hello", "org": org_id})
        while True:
            message = await websocket.receive()
            if message.get("type") == "websocket.disconnect":
                break
            text = message.get("text")
            raw_bytes = message.get("bytes")
            if (text is not None and len(text) > _MAX_CLIENT_MSG_BYTES) or (
                raw_bytes is not None and len(raw_bytes) > _MAX_CLIENT_MSG_BYTES
            ):
                # Ignore oversized client frames without acting on them.
                continue
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        manager.disconnect(websocket)
