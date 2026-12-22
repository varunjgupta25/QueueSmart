import asyncio
from typing import Any

from app.realtime.manager import manager

_main_loop: asyncio.AbstractEventLoop | None = None


def set_event_loop(loop: asyncio.AbstractEventLoop | None) -> None:
    """Store the FastAPI event loop so worker threads can schedule WS broadcasts."""
    global _main_loop
    _main_loop = loop


def notify(event: dict[str, Any]) -> None:
    """Dispatch an internal engine event to connected WebSocket clients."""
    try:
        loop = _main_loop
        if loop is None or loop.is_closed():
            return None
        asyncio.run_coroutine_threadsafe(manager.dispatch_event(event), loop)
    except Exception:
        # Never raise into the queue engine and never log tokens or emails.
        return None
