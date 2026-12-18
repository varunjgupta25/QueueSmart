from fastapi import APIRouter

from app.errors import ApiError
from app.firebase import get_firestore_client

router = APIRouter()


@router.get("/api/health")
def health_check() -> dict[str, bool]:
    try:
        health_document = (
            get_firestore_client().collection("_health").document("api")
        )
        health_document.get()
        health_document.set({"ok": True})
    except Exception as exc:
        raise ApiError(
            status_code=503,
            code="DB_UNAVAILABLE",
            message="Firestore is unavailable.",
        ) from exc

    return {"ok": True, "db": True}
