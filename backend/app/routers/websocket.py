from fastapi import APIRouter, WebSocket

router = APIRouter()


@router.websocket("/ws/{org_id}")
async def organization_websocket(websocket: WebSocket, org_id: str) -> None:
    await websocket.accept()
    await websocket.send_json({"event": "hello", "org": org_id})