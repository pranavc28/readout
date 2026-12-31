"""Adapter registry, credential resolution, UI loader, and draft persistence."""
from __future__ import annotations

import copy
import json
import os
import re
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from serving.request_context import get_request_api_key

REPO_ROOT = Path(__file__).resolve().parent.parent

BASE_MODEL = "thinkingmachines/Inkling-2-Mini:peft:65536:free"
DEFAULT_EFFORT = 0.25
DEFAULT_RANK = 16
DEFAULT_OAI_BASE_URL = "https://tinker.thinkingmachines.dev/services/tinker-prod/oai/api/v1"
DEFAULT_BACKEND = "oai"
APP_NAME = "Readout"
DEFAULT_REPO_URL = "https://github.com/pranavc28/readout"

DEFAULT_ADAPTERS: dict[str, dict[str, Any]] = {
    "ai_deslop": {
        "id": "ai_deslop",
        "name": "ai_deslop_rpo",
        "display_label": "Full Rewrite",
        "short_description": "Rewrites sentences to cut filler, hedging, and AI fluff.",
        "uri": "tinker://2f7714a8-6223-5bf6-838e-303c35a6d4f5:train:0/sampler_weights/ai_deslop_rpo-final-sampler",
        "base_model": BASE_MODEL,
        "effort": DEFAULT_EFFORT,
        "rank": DEFAULT_RANK,
        "reasoning_effort": "low",
        "slice_name": "kep_full",
        "public": True,
        "expires_at": None,
        "description": "Peak AI-draft de-slopping and natural engineering voice.",
    },
    "v3_champion": {
        "id": "v3_champion",
        "name": "v3_champion_rpo",
        "display_label": "Light Edit",
        "short_description": "Smooths clarity and flow while keeping your phrasing intact.",
        "uri": "tinker://76d23482-dc8f-52d8-bd0b-8501b84cf4d1:train:0/sampler_weights/v3_champion_rpo-final-sampler",
        "base_model": BASE_MODEL,
        "effort": DEFAULT_EFFORT,
        "rank": DEFAULT_RANK,
        "reasoning_effort": "low",
        "slice_name": "kep_surgical",
        "public": True,
        "expires_at": None,
        "description": "Peak reliability and preserve-first restraint on human RFCs, Swift proposals, and technical specs.",
    },
}

# Additional models that can offer extra suggestions on a highlighted passage (mode="all_models").
# Off unless READOUT_EXTRA_MODELS names them: each one adds upstream calls, the base models are
# billed on the key in use, and a trained checkpoint only answers other people's keys once published.
EXTRA_MODELS: dict[str, dict[str, Any]] = {
    "inkling_2_small": {
        "display_label": "Inkling 2 Small",
        "short_description": "Larger general model, not trained on Readout edits.",
        "uri": "thinkingmachines/Inkling-2-Small",
    },
    "inkling_small": {
        "display_label": "Inkling Small",
        "short_description": "First-generation general model, not trained on Readout edits.",
        "uri": "thinkingmachines/Inkling-Small",
    },
    "inkling_2_mini": {
        "display_label": "Inkling 2 Mini",
        "short_description": "The model Readout's own takes are trained from, without that training.",
        "uri": BASE_MODEL,
    },
    "v3_champion_gspo": {
        "display_label": "Structure Edit",
        "short_description": "Restructures messy human documents more freely.",
        "uri": "tinker://bf66b8aa-79cc-55dc-874e-f3e55a899267:train:0/sampler_weights/v3_champion_gspo-final-sampler",
    },
    "human_rfc": {
        "display_label": "RFC Edit",
        "short_description": "Strong on human RFC prose, but dropped facts more often in testing. Check its facts.",
        "uri": "tinker://9e79c41f-11f3-50fb-892b-519020b49af0:train:0/sampler_weights/human_rfc_rpo-final-sampler",
    },
    "v2_champion": {
        "display_label": "Earlier Rewrite",
        "short_description": "Previous-generation rewrite tuned to strip AI phrasing.",
        "uri": "tinker://9639d737-8e5e-500e-8980-d9434a58e5d4:train:0/sampler_weights/v2_champion_rpo-final-sampler",
    },
}

ROUTING_THRESHOLDS: dict[str, float] = {
    "ai_clear": 0.90,
    "ai_lex_assisted": 0.65,
    "human_clear": 0.45,
    "section_hot_ai": 0.75,
    "section_clean": 0.25,
    "section_spec_restraint": 0.85,
    "tiebreak_similarity": 0.96,
}


def _get_env(readout_var: str, legacy_var: str, default: str = "") -> str:
    """Resolve READOUT_* env vars with backwards-compatible fallback to DOC_POLISH_*."""
    val = os.environ.get(readout_var, "").strip()
    if val:
        return val
    legacy = os.environ.get(legacy_var, "").strip()
    if legacy:
        return legacy
    return default


def get_backend() -> str:
    """Return active inference backend ('oai' default, or 'sdk')."""
    raw = _get_env("READOUT_BACKEND", "DOC_POLISH_BACKEND", DEFAULT_BACKEND).lower()
    if raw in ("oai", "sdk"):
        return raw
    return DEFAULT_BACKEND


def get_repo_url() -> str:
    """Return canonical Readout repository URL."""
    return _get_env("READOUT_REPO", "DOC_POLISH_REPO", DEFAULT_REPO_URL)


def get_base_model() -> str:
    """Return active base model identifier (override via READOUT_BASE_MODEL for paid Tinker tiers)."""
    return _get_env("READOUT_BASE_MODEL", "DOC_POLISH_BASE_MODEL", BASE_MODEL)


def get_rpm(default: int = 30) -> int:
    """Return configured per-IP requests/minute rate limit."""
    raw = _get_env("READOUT_RPM", "DOC_POLISH_RPM", str(default))
    try:
        return max(0, int(raw))
    except ValueError:
        return default


def get_global_rpm(default: int = 0) -> int:
    """Return configured global shared-pool requests/minute cap (0 = disabled; bypassed by BYOK)."""
    raw = _get_env("READOUT_GLOBAL_RPM", "DOC_POLISH_GLOBAL_RPM", str(default))
    try:
        return max(0, int(raw))
    except ValueError:
        return default


def get_max_upstream_concurrency(default: int = 12) -> int:
    """Return max concurrent in-flight upstream inference requests across the process."""
    raw = _get_env(
        "READOUT_MAX_UPSTREAM_CONCURRENCY",
        "DOC_POLISH_MAX_UPSTREAM_CONCURRENCY",
        str(default),
    )
    try:
        return max(1, int(raw))
    except ValueError:
        return default


def get_queue_timeout_s(default: float = 45.0) -> float:
    """Return max seconds a request may wait for an upstream concurrency slot."""
    raw = _get_env("READOUT_QUEUE_TIMEOUT_S", "DOC_POLISH_QUEUE_TIMEOUT_S", str(default))
    try:
        return max(1.0, float(raw))
    except ValueError:
        return default


def get_prefetch_limit(default: int = 50) -> int:
    """Return default number of background suggestion prefetches the UI should run."""
    raw = _get_env("READOUT_PREFETCH_LIMIT", "DOC_POLISH_PREFETCH_LIMIT", str(default))
    try:
        return max(0, min(100, int(raw)))
    except ValueError:
        return default


def get_cache_ttl_s(default: float = 300.0) -> float:
    """Return TTL in seconds for short-lived selection polish response caching."""
    raw = _get_env("READOUT_CACHE_TTL_S", "DOC_POLISH_CACHE_TTL_S", str(default))
    try:
        return max(0.0, float(raw))
    except ValueError:
        return default


def get_cache_max_entries(default: int = 256) -> int:
    """Return maximum entries in the in-memory selection polish LRU cache."""
    raw = _get_env("READOUT_CACHE_MAX_ENTRIES", "DOC_POLISH_CACHE_MAX_ENTRIES", str(default))
    try:
        return max(0, int(raw))
    except ValueError:
        return default


def is_dev_mode() -> bool:
    """Return True when READOUT_DEV (or legacy DOC_POLISH_DEV) is enabled."""
    return _get_env("READOUT_DEV", "DOC_POLISH_DEV", "").lower() in ("1", "true", "yes")


def is_multi_tenant() -> bool:
    """Return True when running as a shared multi-user hosted server (e.g. Render)."""
    return _get_env("READOUT_MULTI_TENANT", "DOC_POLISH_MULTI_TENANT", "").lower() in ("1", "true", "yes")


def get_oai_base_url() -> str:
    """Return Tinker OpenAI-compatible base URL."""
    return os.environ.get("TINKER_OAI_BASE_URL", DEFAULT_OAI_BASE_URL).strip().rstrip("/")


def get_adapters() -> dict[str, dict[str, Any]]:
    """Return active adapter configurations with optional env/JSON overrides."""
    adapters = copy.deepcopy(DEFAULT_ADAPTERS)
    resolved_base_model = get_base_model()
    for cfg in adapters.values():
        cfg["base_model"] = resolved_base_model

    reg_path = _get_env("READOUT_REGISTRY_JSON", "DOC_POLISH_REGISTRY_JSON")
    if reg_path:
        try:
            overrides = json.loads(Path(reg_path).read_text(encoding="utf8"))
            if isinstance(overrides, dict):
                for adapter_id, patch in overrides.items():
                    if isinstance(patch, dict):
                        if adapter_id in adapters:
                            adapters[adapter_id].update(patch)
                        else:
                            adapters[adapter_id] = dict(patch)
        except Exception:
            pass

    ai_uri = _get_env("READOUT_AI_DESLOP_URI", "DOC_POLISH_AI_DESLOP_URI")
    if ai_uri:
        adapters["ai_deslop"]["uri"] = ai_uri

    v3_uri = _get_env("READOUT_V3_CHAMPION_URI", "DOC_POLISH_V3_CHAMPION_URI")
    if v3_uri:
        adapters["v3_champion"]["uri"] = v3_uri

    return adapters


def get_extra_models() -> dict[str, dict[str, Any]]:
    """Return the extra suggestion models enabled by READOUT_EXTRA_MODELS ("all" or a comma-separated list)."""
    wanted = [w.strip().lower() for w in os.environ.get("READOUT_EXTRA_MODELS", "").split(",") if w.strip()]
    if not wanted:
        return {}
    unknown = sorted(set(wanted) - set(EXTRA_MODELS) - {"all"})
    if unknown:
        raise ValueError(f"Unknown READOUT_EXTRA_MODELS entries {unknown}; expected 'all' or any of {list(EXTRA_MODELS)}")
    return {
        mid: {"id": mid, "effort": DEFAULT_EFFORT, "reasoning_effort": "low", **copy.deepcopy(cfg)}
        for mid, cfg in EXTRA_MODELS.items()
        if "all" in wanted or mid in wanted
    }


def get_adapter(adapter_id: str) -> dict[str, Any]:
    """Look up a single adapter definition by ID."""
    adapters = {**get_extra_models(), **get_adapters()}
    if adapter_id not in adapters:
        raise ValueError(f"Unknown adapter {adapter_id!r}; expected one of {sorted(adapters)}")
    return adapters[adapter_id]


def _read_tinker_credentials_store() -> tuple[str | None, str]:
    """Safely inspect ~/.tinker/credentials.json via SDK store or direct JSON parse."""
    try:
        from tinker.lib import credentials as tinker_creds  # type: ignore

        cred_path = os.environ.get("TINKER_CREDENTIALS_PATH", "").strip()
        path = Path(cred_path).expanduser() if cred_path else tinker_creds.default_credentials_path()
        if path.is_file():
            store = tinker_creds.JsonCredentialStore(path)
            rec = store.get_default_key()
            if rec is not None and getattr(rec, "key", None):
                key = str(rec.key).strip()
                if key:
                    return key, "tinker_credentials"
    except Exception:
        pass

    try:
        cred_path = os.environ.get("TINKER_CREDENTIALS_PATH", "").strip()
        path = Path(cred_path).expanduser() if cred_path else Path("~/.tinker/credentials.json").expanduser()
        if path.is_file():
            data = json.loads(path.read_text(encoding="utf8"))
            if isinstance(data, dict):
                keys = data.get("keys")
                default_id = data.get("default")
                if isinstance(keys, dict):
                    rec = keys.get(default_id) if isinstance(default_id, str) else None
                    if rec is None and len(keys) == 1:
                        rec = next(iter(keys.values()))
                    if isinstance(rec, dict) and isinstance(rec.get("key"), str) and rec["key"].strip():
                        return rec["key"].strip(), "tinker_credentials_json"
    except Exception:
        pass

    return None, "none"


def resolve_api_key(api_key: str | None = None) -> tuple[str | None, str]:
    """Resolve Tinker API key: explicit > HTTP request header > TINKER_API_KEY > ~/.tinker/credentials.json."""
    if isinstance(api_key, str) and api_key.strip():
        return api_key.strip(), "explicit"

    header_key = get_request_api_key()
    if header_key:
        return header_key, "header"

    env_key = os.environ.get("TINKER_API_KEY", "").strip()
    if env_key:
        return env_key, "env"

    return _read_tinker_credentials_store()


def get_registry_status(api_key: str | None = None) -> dict[str, Any]:
    """Return sanitized serving status suitable for /api/status and readout://status."""
    server_key, server_source = (
        (os.environ.get("TINKER_API_KEY", "").strip(), "env")
        if os.environ.get("TINKER_API_KEY", "").strip()
        else _read_tinker_credentials_store()
    )
    effective_key, effective_source = resolve_api_key(api_key)
    adapters = get_adapters()
    backend = get_backend()
    has_key = bool(effective_key)
    has_server_key = bool(server_key)
    byok_active = effective_source in ("explicit", "header")

    return {
        "ok": True,
        "app_name": APP_NAME,
        "repo_url": get_repo_url(),
        "ready": has_key,
        "status": "ready" if has_key else "needs_api_key",
        "tinker_ready": has_key,
        "tinker_configured": has_key,
        "has_api_key": has_key,
        "has_server_key": has_server_key,
        "server_key_configured": has_server_key,
        "api_key_source": effective_source,
        "server_key_source": server_source,
        "byok_supported": True,
        "byok_active": byok_active,
        "backend": backend,
        "oai_base_url": get_oai_base_url(),
        "base_model": get_base_model(),
        "effort": DEFAULT_EFFORT,
        "rank": DEFAULT_RANK,
        "per_ip_rpm": get_rpm(),
        "global_rpm": get_global_rpm(),
        "max_upstream_concurrency": get_max_upstream_concurrency(),
        "prefetch_limit": get_prefetch_limit(),
        "adapters": adapters,
        "thresholds": dict(ROUTING_THRESHOLDS),
        "message": (
            f"Connected via {backend} ({effective_source})"
            if has_key
            else "No server TINKER_API_KEY configured; supply X-Tinker-API-Key (BYOK) or configure TINKER_API_KEY."
        ),
    }


get_status = get_registry_status


def load_sample_document() -> dict[str, Any]:
    """Return an empty starter workspace (Readout does not auto-load a sample RFC)."""
    return {
        "title": "Untitled Draft",
        "markdown": "",
        "source": "empty",
        "origin": "unknown",
        "words": 0,
    }


def load_app_html() -> str:
    """Load bundled Readout UI HTML from READOUT_APP_HTML (fallback DOC_POLISH_APP_HTML) or studio_ui/dist/."""
    candidates: list[Path] = []
    readout_override = os.environ.get("READOUT_APP_HTML", "").strip()
    if readout_override:
        candidates.append(Path(readout_override))
    legacy_override = os.environ.get("DOC_POLISH_APP_HTML", "").strip()
    if legacy_override:
        candidates.append(Path(legacy_override))
    candidates.append(REPO_ROOT / "studio_ui" / "dist" / "readout.html")
    candidates.append(Path(__file__).resolve().parent / "assets" / "readout.html")
    candidates.append(REPO_ROOT / "plugins" / "readout" / "assets" / "readout.html")
    candidates.append(REPO_ROOT / "studio_ui" / "dist" / "studio.html")

    for path in candidates:
        try:
            if path.is_file():
                return path.read_text(encoding="utf8")
        except Exception:
            continue

    return """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Readout</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 2rem auto; max-width: 720px; line-height: 1.6; color: #18181b; padding: 0 1rem; }
    code { background: #f4f4f5; padding: 0.15rem 0.35rem; border-radius: 4px; }
    .card { border: 1px solid #e4e4e7; border-radius: 10px; padding: 1.25rem; background: #fafafa; }
  </style>
</head>
<body>
  <h1>Readout</h1>
  <div class="card">
    <p>The Readout API &amp; MCP server is running, but the frontend bundle has not been built yet.</p>
    <p>Build the UI bundle with <code>cd studio_ui &amp;&amp; npm install &amp;&amp; npm run build</code>, or call the REST API (<code>/api/status</code>, <code>/api/inspect</code>, <code>/api/scorecard</code>, <code>/api/polish-selection</code>, <code>/api/polish-document</code>) and MCP endpoint (<code>/mcp</code>) directly.</p>
  </div>
</body>
</html>
"""


load_studio_html = load_app_html


_SAFE_DRAFT_ID_RE = re.compile(r"[^A-Za-z0-9_-]+")


class DraftStore:
    """Thread-safe in-memory draft store with optional JSON persistence under READOUT_DATA_DIR."""

    def __init__(self, data_dir: str | Path | None = None) -> None:
        self._lock = threading.Lock()
        self._drafts: dict[str, dict[str, Any]] = {}
        self._explicit_dir = Path(data_dir) if data_dir else None

    def _drafts_dir(self) -> Path | None:
        if self._explicit_dir is not None:
            return self._explicit_dir / "drafts"
        env_dir = _get_env("READOUT_DATA_DIR", "DOC_POLISH_DATA_DIR")
        if env_dir:
            return Path(env_dir).expanduser() / "drafts"
        return None

    @staticmethod
    def _sanitize_id(draft_id: str) -> str:
        cleaned = _SAFE_DRAFT_ID_RE.sub("-", draft_id.strip()).strip("-")
        return cleaned[:64] if cleaned else uuid.uuid4().hex[:12]

    def save(
        self,
        markdown: str,
        *,
        title: str = "Untitled Draft",
        draft_id: str = "",
        metadata: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        did = self._sanitize_id(draft_id) if draft_id and draft_id.strip() else uuid.uuid4().hex[:12]
        now = datetime.now(timezone.utc).isoformat()
        record: dict[str, Any] = {
            "draft_id": did,
            "title": (title or "Untitled Draft").strip() or "Untitled Draft",
            "markdown": markdown,
            "saved_at": now,
            "words": len(markdown.split()),
            "metadata": dict(metadata) if isinstance(metadata, dict) else {},
        }
        with self._lock:
            self._drafts[did] = record
            ddir = self._drafts_dir()
            if ddir is not None:
                try:
                    ddir.mkdir(parents=True, exist_ok=True)
                    (ddir / f"{did}.json").write_text(
                        json.dumps(record, indent=2) + "\n",
                        encoding="utf8",
                    )
                except Exception:
                    pass
        return dict(record)

    def get(self, draft_id: str) -> dict[str, Any] | None:
        did = self._sanitize_id(draft_id)
        with self._lock:
            if did in self._drafts:
                return dict(self._drafts[did])
            ddir = self._drafts_dir()
            if ddir is not None:
                path = ddir / f"{did}.json"
                if path.is_file():
                    try:
                        rec = json.loads(path.read_text(encoding="utf8"))
                        if isinstance(rec, dict):
                            self._drafts[did] = rec
                            return dict(rec)
                    except Exception:
                        return None
        return None


_GLOBAL_DRAFT_STORE = DraftStore()


def get_draft_store() -> DraftStore:
    """Return the process-wide shared DraftStore instance."""
    return _GLOBAL_DRAFT_STORE
