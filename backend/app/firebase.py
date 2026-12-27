import json
from pathlib import Path

import firebase_admin
from firebase_admin import credentials, firestore

from app.config import BACKEND_DIR, get_settings


def get_firestore_client():
    try:
        app = firebase_admin.get_app()
    except ValueError:
        settings = get_settings()
        project_id = settings.firebase_project_id
        options = {"projectId": project_id} if project_id else None
        credential = None
        if settings.firebase_credentials_json:
            cred_info = json.loads(settings.firebase_credentials_json)
            credential = credentials.Certificate(cred_info)
        elif settings.firebase_key_path:
            key_path = Path(settings.firebase_key_path).expanduser()
            if not key_path.is_absolute() and not key_path.exists():
                candidate = BACKEND_DIR / key_path
                if candidate.exists():
                    key_path = candidate
            credential = credentials.Certificate(str(key_path))
        app = firebase_admin.initialize_app(credential=credential, options=options)

    return firestore.client(app=app)