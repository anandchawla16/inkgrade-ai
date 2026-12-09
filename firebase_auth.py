"""Firebase Admin SDK initialization and FastAPI token verification helpers."""

import json
import os
from typing import Any, Dict, Optional

from fastapi import Depends, HTTPException, Request, status

_firebase_app = None
_init_attempted = False
_init_error: Optional[str] = None


def _parse_bool(val: Optional[str], default: bool = False) -> bool:
    if val is None:
        return default
    return val.strip().lower() in {"1", "true", "yes", "on"}


def is_auth_required() -> bool:
    """Return True when API routes must reject unauthenticated callers."""
    return _parse_bool(os.environ.get("FIREBASE_AUTH_REQUIRED"), default=False)


def get_public_web_config() -> Dict[str, str]:
    """Return non-secret Firebase Web SDK settings configured via environment."""
    keys = {
        "apiKey": os.environ.get("FIREBASE_API_KEY", "").strip(),
        "authDomain": os.environ.get("FIREBASE_AUTH_DOMAIN", "").strip(),
        "projectId": os.environ.get("FIREBASE_PROJECT_ID", "").strip(),
        "storageBucket": os.environ.get("FIREBASE_STORAGE_BUCKET", "").strip(),
        "messagingSenderId": os.environ.get("FIREBASE_MESSAGING_SENDER_ID", "").strip(),
        "appId": os.environ.get("FIREBASE_APP_ID", "").strip(),
    }
    return {k: v for k, v in keys.items() if v}


def is_web_config_complete(cfg: Optional[Dict[str, str]] = None) -> bool:
    """Check whether required Firebase Web SDK fields are populated."""
    data = cfg if cfg is not None else get_public_web_config()
    return all(bool(data.get(k)) for k in ("apiKey", "authDomain", "projectId", "appId"))


def init_firebase_admin() -> bool:
    """Initialize firebase_admin once if credentials are present; return True if active."""
    global _firebase_app, _init_attempted, _init_error
    if _firebase_app is not None:
        return True
    if _init_attempted:
        return False

    _init_attempted = True
    try:
        import firebase_admin
        from firebase_admin import credentials

        if firebase_admin._apps:
            _firebase_app = firebase_admin.get_app()
            return True

        sa_value = os.environ.get("FIREBASE_SERVICE_ACCOUNT_JSON", "").strip()
        gac_path = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
        project_id = os.environ.get("FIREBASE_PROJECT_ID", "").strip() or None
        options = {"projectId": project_id} if project_id else None

        if sa_value:
            if sa_value.startswith("{"):
                cred = credentials.Certificate(json.loads(sa_value))
            elif os.path.exists(sa_value):
                cred = credentials.Certificate(sa_value)
            else:
                _init_error = f"FIREBASE_SERVICE_ACCOUNT_JSON path not found: {sa_value}"
                return False
            _firebase_app = firebase_admin.initialize_app(cred, options=options)
            return True

        if gac_path and os.path.exists(gac_path):
            cred = credentials.Certificate(gac_path)
            _firebase_app = firebase_admin.initialize_app(cred, options=options)
            return True

        if os.environ.get("K_SERVICE") or os.environ.get("CLOUD_RUN_JOB"):
            cred = credentials.ApplicationDefault()
            _firebase_app = firebase_admin.initialize_app(cred, options=options)
            return True

        _init_error = "No Firebase Admin service account configured."
        return False
    except Exception as exc:
        _init_error = str(exc)
        return False


def get_admin_status() -> Dict[str, Any]:
    """Return safe diagnostics about Firebase Admin SDK initialization."""
    enabled = init_firebase_admin()
    return {
        "admin_enabled": enabled,
        "auth_required": is_auth_required(),
        "web_configured": is_web_config_complete(),
        "error": None if enabled else _init_error,
    }


def _extract_bearer_token(request: Request) -> Optional[str]:
    auth_header = request.headers.get("Authorization") or ""
    if auth_header.lower().startswith("bearer "):
        token = auth_header[7:].strip()
        return token or None
    return None


SUPER_ADMIN_EMAILS = {
    "info@arcsolution.com",
    "anandchawla16@gmail.com",
}


def is_super_admin_email(email: Optional[str]) -> bool:
    if not email:
        return False
    return email.strip().lower() in SUPER_ADMIN_EMAILS


def get_firestore_client():
    """Return an initialized Cloud Firestore client if Firebase Admin SDK is active."""
    if not init_firebase_admin():
        return None
    try:
        from firebase_admin import firestore
        return firestore.client()
    except Exception:
        return None


def get_storage_bucket():
    """Return Firebase / Cloud Storage bucket when Admin SDK is active (e.g. on Cloud Run)."""
    if not init_firebase_admin():
        return None
    bucket_name = (os.environ.get("FIREBASE_STORAGE_BUCKET") or "").strip()
    if not bucket_name:
        proj = (os.environ.get("FIREBASE_PROJECT_ID") or "").strip()
        if proj:
            bucket_name = f"{proj}.firebasestorage.app"
    if not bucket_name:
        return None
    try:
        from firebase_admin import storage
        return storage.bucket(bucket_name)
    except Exception:
        return None


def verify_id_token_str(token: str) -> Dict[str, Any]:
    """Verify a Firebase ID token string using firebase_admin.auth."""
    if not init_firebase_admin():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Firebase Admin SDK is not configured on the server.",
        )
    try:
        from firebase_admin import auth

        decoded = auth.verify_id_token(token)
        email = decoded.get("email")
        return {
            "uid": decoded.get("uid"),
            "email": email,
            "name": decoded.get("name"),
            "picture": decoded.get("picture"),
            "email_verified": bool(decoded.get("email_verified", False)),
            "is_super_admin": is_super_admin_email(email),
        }
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid or expired Firebase ID token: {exc}",
        ) from exc


async def get_optional_user(request: Request) -> Optional[Dict[str, Any]]:
    """
    FastAPI dependency that verifies Bearer tokens when provided and Admin SDK is enabled.
    Enforces authentication if FIREBASE_AUTH_REQUIRED=true.
    """
    token = _extract_bearer_token(request)
    if not token:
        if is_auth_required():
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication required. Sign in with Firebase to continue.",
            )
        return None

    if not init_firebase_admin():
        if is_auth_required():
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Firebase Admin credentials missing while FIREBASE_AUTH_REQUIRED=true.",
            )
        return None

    return verify_id_token_str(token)


async def require_authenticated_user(
    user: Optional[Dict[str, Any]] = Depends(get_optional_user),
    request: Request = None,
) -> Dict[str, Any]:
    """Strict dependency requiring a verified Firebase user regardless of FIREBASE_AUTH_REQUIRED."""
    if user is not None:
        return user
    token = _extract_bearer_token(request) if request else None
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing Authorization: Bearer <firebase-id-token> header.",
        )
    return verify_id_token_str(token)


async def require_super_admin(
    user: Dict[str, Any] = Depends(require_authenticated_user),
) -> Dict[str, Any]:
    """Strict dependency allowing only authorized InkGrade Super Admin emails."""
    if not is_super_admin_email(user.get("email")):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Super Admin access is restricted to authorized administrators only.",
        )
    return user
