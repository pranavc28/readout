"""Per-request ContextVars for HTTP / Streamable HTTP MCP hosting."""
from __future__ import annotations

import hashlib
from contextvars import ContextVar, Token

_REQUEST_API_KEY: ContextVar[str | None] = ContextVar("readout_request_api_key", default=None)
_REQUEST_CLIENT_IP: ContextVar[str | None] = ContextVar("readout_request_client_ip", default=None)
_REQUEST_VOICE_SCOPE: ContextVar[str | None] = ContextVar("readout_request_voice_scope", default=None)


def get_request_api_key() -> str | None:
    """Return the per-request BYOK Tinker API key override, if present."""
    val = _REQUEST_API_KEY.get()
    return val if isinstance(val, str) and val.strip() else None


def get_request_client_ip() -> str | None:
    """Return the client IP associated with the current HTTP/MCP request."""
    val = _REQUEST_CLIENT_IP.get()
    return val if isinstance(val, str) and val.strip() else None


def get_request_voice_scope() -> str | None:
    """Return the sanitized per-client voice profile scope hash for multi-tenant hosting."""
    val = _REQUEST_VOICE_SCOPE.get()
    return val if isinstance(val, str) and val.strip() else None


def derive_voice_scope(
    *,
    user_id: str | None = None,
    api_key: str | None = None,
    client_ip: str | None = None,
) -> str:
    """Derive a stable, filesystem-safe 24-char hex scope ID for multi-tenant voice isolation."""
    if isinstance(user_id, str) and user_id.strip():
        raw = f"user:{user_id.strip()}"
    elif isinstance(api_key, str) and api_key.strip():
        raw = f"key:{api_key.strip()}"
    elif isinstance(client_ip, str) and client_ip.strip():
        raw = f"ip:{client_ip.strip()}"
    else:
        raw = "anonymous"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]


def set_request_context(
    *,
    api_key: str | None = None,
    client_ip: str | None = None,
    voice_scope: str | None = None,
) -> tuple[Token[str | None], Token[str | None], Token[str | None]]:
    """Bind per-request ContextVars and return their reset tokens."""
    t_key = _REQUEST_API_KEY.set(api_key.strip() if isinstance(api_key, str) and api_key.strip() else None)
    t_ip = _REQUEST_CLIENT_IP.set(client_ip.strip() if isinstance(client_ip, str) and client_ip.strip() else None)
    t_scope = _REQUEST_VOICE_SCOPE.set(
        voice_scope.strip() if isinstance(voice_scope, str) and voice_scope.strip() else None
    )
    return t_key, t_ip, t_scope


def reset_request_context(
    tokens: tuple[Token[str | None], Token[str | None], Token[str | None]],
) -> None:
    """Reset per-request ContextVars using tokens from ``set_request_context``."""
    t_key, t_ip, t_scope = tokens
    _REQUEST_API_KEY.reset(t_key)
    _REQUEST_CLIENT_IP.reset(t_ip)
    _REQUEST_VOICE_SCOPE.reset(t_scope)
