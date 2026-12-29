from fastapi import APIRouter

from app.config import get_settings
from app.errors import ApiError
from app.firebase import get_firestore_client
from app.schemas import PublicConfigResponse
from app.services.staff_auth import get_demo_org_id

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


@router.get("/api/config/public", response_model=PublicConfigResponse)
def get_public_config() -> PublicConfigResponse:
    settings = get_settings()
    demo_email = (settings.demo_staff_email or "").strip().lower()
    enabled = bool(settings.enable_demo_staff and demo_email)
    return PublicConfigResponse(
        demo_staff_enabled=enabled,
        demo_staff_org_id=get_demo_org_id(),
        demo_staff_email=demo_email if enabled else None,
    )
