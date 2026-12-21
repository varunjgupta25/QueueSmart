from typing import Any


def notify(event: dict[str, Any]) -> None:
    """No-op event hook for Phase 2; Phase 3 plugs WebSocket broadcasting here."""
    return None
