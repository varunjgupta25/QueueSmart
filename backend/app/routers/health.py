from fastapi import APIRouter, HTTPException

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
        raise HTTPException(
            status_code=503,
            detail={"ok": False, "db": False},
        ) from exc

    return {"ok": True, "db": True}