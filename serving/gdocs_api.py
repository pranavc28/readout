"""Direct Google Docs export via Google Drive API v3 (OAuth2 drive.file scope).

Uploads styled HTML directly as `application/vnd.google-apps.document` so Google Drive
converts headings (H1-H6), bold, italic, strikethrough, links, lists, tables, blockquotes,
and code blocks into native Google Docs formatting with zero manual copy-paste.
"""
from __future__ import annotations

import json
import os
import secrets
import time
import urllib.parse
import uuid
from pathlib import Path
from typing import Any

import httpx

from serving.request_context import get_request_voice_scope

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_DRIVE_UPLOAD_URL = (
    "https://www.googleapis.com/upload/drive/v3/files"
    "?uploadType=multipart&fields=id,name,webViewLink"
)
GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file"


def get_google_client_id() -> str:
    return os.environ.get("GOOGLE_CLIENT_ID", "").strip()


def get_google_client_secret() -> str:
    return os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()


def is_google_oauth_configured() -> bool:
    return bool(get_google_client_id() and get_google_client_secret())


def format_readout_coauthor_title(title: str) -> str:
    """Ensure exported Google Doc title includes `, Readout` as co-author."""
    clean = (title or "Untitled Draft").strip()
    if clean.lower().endswith(".md"):
        clean = clean[:-3].strip()
    if not clean:
        clean = "Untitled Draft"
    if clean.lower().endswith(", readout"):
        return clean
    return f"{clean}, Readout"


def _tokens_dir() -> Path:
    data_dir = os.environ.get("READOUT_DATA_DIR", "").strip() or "/tmp/readout-data"
    path = Path(data_dir) / "gdocs_tokens"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _safe_scope_id(scope: str | None = None) -> str:
    raw = (scope or get_request_voice_scope() or "default").strip()
    cleaned = "".join(ch for ch in raw if ch.isalnum() or ch in ("-", "_"))[:64]
    return cleaned or "default"


def _token_path(scope: str | None = None) -> Path:
    return _tokens_dir() / f"{_safe_scope_id(scope)}.json"


def _state_path(state_token: str) -> Path:
    safe = "".join(ch for ch in state_token if ch.isalnum() or ch in ("-", "_"))[:64]
    return _tokens_dir() / f"state_{safe}.json"


def save_google_tokens(token_data: dict[str, Any], scope: str | None = None) -> None:
    payload = dict(token_data)
    if "expires_in" in payload and "expires_at" not in payload:
        payload["expires_at"] = time.time() + float(payload["expires_in"]) - 60.0
    p = _token_path(scope)
    p.write_text(json.dumps(payload, indent=2), encoding="utf8")
    try:
        os.chmod(p, 0o600)
    except OSError:
        pass


def load_google_tokens(scope: str | None = None) -> dict[str, Any] | None:
    p = _token_path(scope)
    if not p.is_file():
        return None
    try:
        data = json.loads(p.read_text(encoding="utf8"))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def clear_google_tokens(scope: str | None = None) -> None:
    p = _token_path(scope)
    if p.is_file():
        try:
            p.unlink()
        except OSError:
            pass


def build_google_auth_url(redirect_uri: str, scope: str | None = None) -> str:
    state = secrets.token_urlsafe(24)
    _state_path(state).write_text(
        json.dumps({"scope": _safe_scope_id(scope), "created_at": time.time(), "redirect_uri": redirect_uri}),
        encoding="utf8",
    )
    params = {
        "client_id": get_google_client_id(),
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": GOOGLE_DRIVE_SCOPE,
        "access_type": "offline",
        "prompt": "consent",
        "state": state,
    }
    return f"{GOOGLE_AUTH_URL}?{urllib.parse.urlencode(params)}"


def exchange_google_code(code: str, state: str, fallback_redirect_uri: str) -> tuple[str, dict[str, Any]]:
    st_path = _state_path(state)
    scope = "default"
    redirect_uri = fallback_redirect_uri
    if st_path.is_file():
        try:
            st = json.loads(st_path.read_text(encoding="utf8"))
            scope = str(st.get("scope") or "default")
            redirect_uri = str(st.get("redirect_uri") or fallback_redirect_uri)
        finally:
            try:
                st_path.unlink()
            except OSError:
                pass

    with httpx.Client(timeout=20.0) as client:
        resp = client.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": get_google_client_id(),
                "client_secret": get_google_client_secret(),
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            },
        )
    if resp.status_code >= 400:
        raise RuntimeError(f"Google OAuth token exchange failed ({resp.status_code}): {resp.text[:240]}")
    tokens = resp.json()
    save_google_tokens(tokens, scope=scope)
    return scope, tokens


def _get_valid_access_token(scope: str | None = None) -> str | None:
    tokens = load_google_tokens(scope)
    if not tokens:
        return None
    access_token = str(tokens.get("access_token") or "").strip()
    expires_at = float(tokens.get("expires_at") or 0.0)
    if access_token and (expires_at == 0.0 or time.time() < expires_at):
        return access_token

    refresh_token = str(tokens.get("refresh_token") or "").strip()
    if not refresh_token or not is_google_oauth_configured():
        return None

    with httpx.Client(timeout=20.0) as client:
        resp = client.post(
            GOOGLE_TOKEN_URL,
            data={
                "client_id": get_google_client_id(),
                "client_secret": get_google_client_secret(),
                "refresh_token": refresh_token,
                "grant_type": "refresh_token",
            },
        )
    if resp.status_code >= 400:
        clear_google_tokens(scope)
        return None

    refreshed = resp.json()
    merged = {**tokens, **refreshed}
    merged["expires_at"] = time.time() + float(refreshed.get("expires_in", 3600)) - 60.0
    save_google_tokens(merged, scope=scope)
    return str(merged.get("access_token") or "").strip() or None


def export_html_to_google_docs(
    *,
    title: str,
    html: str,
    public_base_url: str = "",
    scope: str | None = None,
) -> dict[str, Any]:
    """Create a real styled Google Doc directly via Google Drive API v3."""
    doc_title = format_readout_coauthor_title(title)

    if not is_google_oauth_configured():
        return {
            "ok": False,
            "configured": False,
            "auth_required": False,
            "title": doc_title,
            "error": (
                "Direct Google Drive OAuth is not configured on this server yet "
                "(set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET)."
            ),
        }

    access_token = _get_valid_access_token(scope)
    if not access_token:
        base = (public_base_url or os.environ.get("READOUT_PUBLIC_URL", "")).rstrip("/")
        auth_url = f"{base}/auth/google" if base else "/auth/google"
        return {
            "ok": False,
            "configured": True,
            "auth_required": True,
            "auth_url": auth_url,
            "title": doc_title,
            "message": "Sign in with Google once to export directly to Google Docs.",
        }

    boundary = f"readout_gdocs_{uuid.uuid4().hex}"
    metadata = json.dumps(
        {
            "name": doc_title,
            "mimeType": "application/vnd.google-apps.document",
        }
    )
    body = (
        f"--{boundary}\r\n"
        "Content-Type: application/json; charset=UTF-8\r\n\r\n"
        f"{metadata}\r\n"
        f"--{boundary}\r\n"
        "Content-Type: text/html; charset=UTF-8\r\n\r\n"
        f"{html}\r\n"
        f"--{boundary}--\r\n"
    ).encode("utf8")

    with httpx.Client(timeout=30.0) as client:
        resp = client.post(
            GOOGLE_DRIVE_UPLOAD_URL,
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": f"multipart/related; boundary={boundary}",
            },
            content=body,
        )

    if resp.status_code == 401:
        clear_google_tokens(scope)
        base = (public_base_url or os.environ.get("READOUT_PUBLIC_URL", "")).rstrip("/")
        return {
            "ok": False,
            "configured": True,
            "auth_required": True,
            "auth_url": f"{base}/auth/google" if base else "/auth/google",
            "title": doc_title,
            "message": "Google session expired — please reconnect once.",
        }

    if resp.status_code >= 400:
        raise RuntimeError(f"Google Drive export failed ({resp.status_code}): {resp.text[:240]}")

    created = resp.json()
    doc_id = str(created.get("id") or "")
    url = str(created.get("webViewLink") or f"https://docs.google.com/document/d/{doc_id}/edit")
    return {
        "ok": True,
        "configured": True,
        "auth_required": False,
        "doc_id": doc_id,
        "title": str(created.get("name") or doc_title),
        "url": url,
    }
