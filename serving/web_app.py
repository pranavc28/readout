"""FastAPI web server + REST API + mounted Streamable HTTP MCP endpoint for Readout."""
from __future__ import annotations

import collections
import contextlib
import threading
import time
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, RedirectResponse
from mcp.server.transport_security import TransportSecuritySettings
from pydantic import BaseModel, Field
from starlette.routing import Route

from mcp_server.server import create_mcp_server
from serving.audiences import list_audiences
from serving.engine import (
    EngineOverloadedError,
    ReadoutEngine,
    UpstreamRateLimitError,
    get_default_engine,
)
from serving.fidelity import check_pair
from serving.gdocs_api import (
    build_google_auth_url,
    exchange_google_code,
    export_html_to_google_docs,
    is_google_oauth_configured,
)
from serving.registry import (
    DraftStore,
    get_draft_store,
    get_global_rpm,
    get_registry_status,
    get_rpm,
    is_dev_mode,
    load_app_html,
    load_sample_document,
)
from serving.request_context import (
    derive_voice_scope,
    get_request_api_key,
    get_request_client_ip,
    reset_request_context,
    set_request_context,
)
from serving.router import inspect_document
from serving.scorecard import compute_scorecard
from serving.voice_memory import (
    get_voice_profile,
    record_voice_preference,
    save_voice_markdown,
)


class SlidingWindowRateLimiter:
    """Thread-safe in-memory per-IP + optional shared-pool global sliding-window rate limiter."""

    def __init__(self, rpm: int | None = None, global_rpm: int | None = None) -> None:
        self._explicit_rpm = rpm
        self._explicit_global_rpm = global_rpm
        self._lock = threading.Lock()
        self._buckets: dict[str, collections.deque[float]] = collections.defaultdict(collections.deque)
        self._global_bucket: collections.deque[float] = collections.deque()

    @property
    def rpm(self) -> int:
        if self._explicit_rpm is not None:
            return self._explicit_rpm
        return get_rpm(default=30)

    @property
    def global_rpm(self) -> int:
        if self._explicit_global_rpm is not None:
            return self._explicit_global_rpm
        return get_global_rpm(default=0)

    def check(self, client_key: str) -> tuple[bool, int]:
        """Backwards-compatible per-IP check returning ``(allowed, retry_after_seconds)``."""
        allowed, retry_after, _scope = self.check_request(client_key, bypass_global=True)
        return allowed, retry_after

    def check_request(
        self,
        client_key: str,
        *,
        bypass_global: bool = False,
    ) -> tuple[bool, int, str]:
        """Check per-IP and optional global shared-pool caps; returns ``(allowed, retry_after, scope)``."""
        per_ip_limit = self.rpm
        shared_limit = 0 if bypass_global else self.global_rpm
        if per_ip_limit <= 0 and shared_limit <= 0:
            return True, 0, "ok"

        now = time.monotonic()
        cutoff = now - 60.0
        with self._lock:
            if per_ip_limit > 0:
                q = self._buckets[client_key]
                while q and q[0] <= cutoff:
                    q.popleft()
                if len(q) >= per_ip_limit:
                    retry_after = max(1, int(60.0 - (now - q[0])) + 1)
                    return False, retry_after, "ip"

            if shared_limit > 0:
                gq = self._global_bucket
                while gq and gq[0] <= cutoff:
                    gq.popleft()
                if len(gq) >= shared_limit:
                    retry_after = max(1, int(60.0 - (now - gq[0])) + 1)
                    return False, retry_after, "global"

            if per_ip_limit > 0:
                self._buckets[client_key].append(now)
            if shared_limit > 0:
                self._global_bucket.append(now)
            return True, 0, "ok"


class InspectRequest(BaseModel):
    markdown: str
    origin: str = "unknown"


class CheckFidelityRequest(BaseModel):
    source_markdown: str
    candidate_markdown: str
    doc_id: str = ""


class ScorecardRequest(BaseModel):
    before_markdown: str
    after_markdown: str
    edits_accepted: int = 0
    crisp_picks: int = 0
    steady_picks: int = 0


class PolishSelectionRequest(BaseModel):
    selection: str = Field(..., min_length=1)
    surrounding_before: str = ""
    surrounding_after: str = ""
    doc_title: str = ""
    user_guidance: str = ""
    taste_presets: list[str] | None = None
    audience: str = "peer software engineers"
    mode: str = "best_of_2"
    det_retry: bool = True
    tiebreak_threshold: float = 0.96
    use_voice_profile: bool = True
    remember_preference: bool = False


class PolishDocumentRequest(BaseModel):
    markdown: str = Field(..., min_length=1)
    origin: str = "unknown"
    mode: str = "best_of_2"
    user_guidance: str = ""
    taste_presets: list[str] | None = None
    audience: str = "peer software engineers"
    det_retry: bool = True
    tiebreak_threshold: float = 0.96
    use_voice_profile: bool = True
    remember_preference: bool = False


class VoiceUpdateRequest(BaseModel):
    note: str = ""
    category: str = "preference"
    taste_presets: list[str] | None = None
    audience: str = ""
    custom_audience: str = ""
    chosen_take: str = ""
    raw_markdown: str = ""
    platform: str = ""


class SaveDraftRequest(BaseModel):
    markdown: str
    title: str = "Untitled Draft"
    draft_id: str = ""
    metadata: dict[str, Any] | None = None


class GoogleDocsExportRequest(BaseModel):
    title: str = "Untitled Draft"
    html: str = Field(..., min_length=1)
    markdown: str = ""


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "").strip()
    if forwarded:
        return forwarded.split(",")[0].strip()
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def _extract_request_api_key_from_headers(headers: dict[str, str]) -> str | None:
    explicit = headers.get("x-tinker-api-key", "").strip()
    if explicit:
        return explicit
    auth = headers.get("authorization", "").strip()
    if auth.lower().startswith("bearer "):
        token = auth[7:].strip()
        if token:
            return token
    return None


def _client_ip_from_scope(scope: dict[str, Any], headers: dict[str, str]) -> str:
    forwarded = headers.get("x-forwarded-for", "").strip()
    if forwarded:
        return forwarded.split(",")[0].strip()
    client = scope.get("client")
    if client and len(client) >= 1 and client[0]:
        return str(client[0])
    return "unknown"


class RequestContextMiddleware:
    """Pure ASGI middleware binding per-request BYOK key, client IP, and voice scope."""

    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        raw_headers = scope.get("headers") or []
        headers: dict[str, str] = {}
        for k, v in raw_headers:
            try:
                headers[k.decode("latin1").lower()] = v.decode("latin1")
            except Exception:
                continue

        client_ip = _client_ip_from_scope(scope, headers)
        req_api_key = _extract_request_api_key_from_headers(headers)
        # Never key voice_scope on ephemeral `mcp-session-id` (changes on every reconnect/redeploy);
        # use stable user/client/API-key/IP identity so My Voice persists across sessions.
        user_hint = (
            headers.get("x-readout-user", "").strip()
            or headers.get("x-client-id", "").strip()
        )
        voice_scope = derive_voice_scope(
            user_id=user_hint or None,
            api_key=req_api_key,
            client_ip=client_ip,
        )
        tokens = set_request_context(
            api_key=req_api_key,
            client_ip=client_ip,
            voice_scope=voice_scope,
        )
        try:
            await self.app(scope, receive, send)
        finally:
            reset_request_context(tokens)


PRIVACY_POLICY_HTML = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Privacy Policy — readout</title>
    <style>
      :root {
        --bg: #ffffff;
        --surface: #f5f7fb;
        --ink: #111318;
        --muted: #4e5668;
        --blue: #0038ff;
        --border: rgba(15, 23, 42, 0.08);
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        background: var(--bg);
        color: var(--ink);
        line-height: 1.65;
      }
      main {
        max-width: 740px;
        margin: 0 auto;
        padding: 56px 24px 80px;
      }
      .brand {
        display: inline-flex;
        align-items: center;
        gap: 9px;
        font-weight: 800;
        font-size: 20px;
        color: var(--blue);
        text-decoration: none;
        margin-bottom: 28px;
      }
      h1 { font-size: 36px; line-height: 1.1; letter-spacing: -0.03em; margin: 0 0 8px; }
      .updated { color: var(--muted); font-size: 14px; margin: 0 0 32px; }
      h2 { font-size: 20px; letter-spacing: -0.02em; margin: 30px 0 10px; }
      p, li { color: #2b3242; font-size: 15.5px; }
      ul { padding-left: 20px; }
      li { margin-bottom: 8px; }
      code {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 13.5px;
        background: var(--surface);
        padding: 2px 6px;
        border-radius: 6px;
      }
      .card {
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: 16px;
        padding: 18px 20px;
        margin: 24px 0;
      }
      a { color: var(--blue); }
    </style>
  </head>
  <body>
    <main>
      <a class="brand" href="https://pranavc28.github.io/readout/">readout</a>
      <h1>Privacy Policy</h1>
      <p class="updated">Last updated: December 29, 2026</p>

      <div class="card">
        <strong>Summary:</strong> Readout processes only the Markdown text and optional style preferences you explicitly submit. We do not sell your data, show ads, or train models on your private documents.
      </div>

      <h2>1. Data Processed</h2>
      <ul>
        <li><strong>Document content:</strong> Markdown drafts, passages, titles, and optional revision notes you send through MCP tools (<code>open_readout</code>, <code>polish_document</code>, <code>polish_selection</code>, <code>inspect_routing</code>, <code>check_fidelity</code>, <code>compute_scorecard</code>) or the web API.</li>
        <li><strong>Style preferences (<code>voice.md</code>):</strong> Short, distilled, reusable writing preferences (for example, default audience or tone rules). Readout is designed never to store raw document excerpts, credentials, secrets, or clinical PHI in <code>voice.md</code>.</li>
        <li><strong>Operational telemetry:</strong> Standard HTTP request headers (such as IP address for per-IP rate limiting) processed transiently in memory.</li>
      </ul>

      <h2>2. How Your Text Is Processed</h2>
      <ul>
        <li><strong>Offline analysis tools:</strong> <code>inspect_routing</code>, <code>check_fidelity</code>, <code>compute_scorecard</code>, and <code>list_audiences</code> run deterministically without sending your text to any external model provider.</li>
        <li><strong>Rewriting &amp; tightening tools:</strong> <code>polish_document</code> and <code>polish_selection</code> mask Markdown pipe tables and Mermaid diagrams locally before sending prose sections over HTTPS to Tinker's OpenAI-compatible inference API (<code>thinkingmachines/Inkling-2-Mini</code> public LoRA adapters).</li>
        <li><strong>Optional BYOK keys:</strong> If you supply your own <code>X-Tinker-API-Key</code> header, it is used solely for the active request and is never logged or persisted to disk.</li>
        <li><strong>Optional Google Docs export:</strong> Runs only when you explicitly click <strong>Google Docs</strong> and exports only the active draft you chose to export.</li>
      </ul>

      <h2>3. Retention &amp; Deletion</h2>
      <p>
        On the hosted multi-tenant MCP server (<code>readout-mcp.onrender.com</code>), active session drafts and scoped voice state are held ephemerally in temporary container storage (<code>/tmp/readout-data</code>) and cleared whenever the service restarts. Your local <code>voice.md</code> file lives on your own machine and can be viewed, edited, or deleted at any time.
      </p>

      <h2>4. Open Source &amp; Self-Hosting</h2>
      <p>
        Readout is MIT-licensed open source (<a href="https://github.com/pranavc28/readout">github.com/pranavc28/readout</a>). Teams with strict data-residency requirements can self-host the Docker container on their own infrastructure.
      </p>

      <h2>5. Contact</h2>
      <p>
        For privacy questions or removal requests, open an issue at <a href="https://github.com/pranavc28/readout/issues">github.com/pranavc28/readout/issues</a> or email <a href="mailto:pranavc@umich.edu">pranavc@umich.edu</a>.
      </p>
    </main>
  </body>
</html>
"""


def create_app(
    *,
    engine: ReadoutEngine | None = None,
    draft_store: DraftStore | None = None,
    rpm: int | None = None,
    global_rpm: int | None = None,
) -> FastAPI:
    """Build the FastAPI application serving Readout UI, REST APIs, and Streamable HTTP MCP."""
    resolved_engine = engine if engine is not None else get_default_engine()
    resolved_drafts = draft_store if draft_store is not None else get_draft_store()
    rate_limiter = SlidingWindowRateLimiter(rpm=rpm, global_rpm=global_rpm)

    def _check_mcp_rate_limit() -> None:
        client_key = get_request_client_ip() or "unknown"
        has_byok = bool(get_request_api_key())
        allowed, retry_after, scope = rate_limiter.check_request(
            client_key, bypass_global=has_byok
        )
        if not allowed:
            if scope == "global":
                raise RuntimeError(
                    f"Shared Readout server capacity reached ({rate_limiter.global_rpm} requests/minute). "
                    f"Retry after {retry_after}s, or supply your own Tinker API key (X-Tinker-API-Key) for dedicated capacity."
                )
            raise RuntimeError(
                f"Rate limit exceeded ({rate_limiter.rpm} requests/minute). Retry after {retry_after}s."
            )

    mcp_server = create_mcp_server(
        engine=resolved_engine,
        draft_store=resolved_drafts,
        allow_local_files=False,
        rate_limit_check=_check_mcp_rate_limit,
    )
    mcp_http_app = mcp_server.streamable_http_app(
        streamable_http_path="/mcp",
        stateless_http=True,
        json_response=True,
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
    )

    cached_html: dict[str, str | None] = {"value": None}

    def _get_app_html() -> str:
        dev_mode = is_dev_mode()
        if dev_mode or cached_html["value"] is None or "has not been built yet" in (cached_html["value"] or ""):
            html = load_app_html()
            if not dev_mode:
                cached_html["value"] = html
            return html
        return cached_html["value"] or load_app_html()

    @contextlib.asynccontextmanager
    async def lifespan(_app: FastAPI):
        async with mcp_server.session_manager.run():
            yield

    app = FastAPI(
        title="Readout — Document Polishing & MCP Server",
        description="Readout document polishing web app, REST API, and Streamable HTTP MCP server powered by Full Rewrite and Light Edit.",
        version="1.2.0",
        lifespan=lifespan,
    )

    app.add_middleware(RequestContextMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Mcp-Session-Id"],
    )

    def _enforce_rate_limit(request: Request, *, is_byok: bool = False) -> None:
        allowed, retry_after, scope = rate_limiter.check_request(
            _client_ip(request), bypass_global=is_byok
        )
        if not allowed:
            detail = (
                f"Shared Readout capacity reached ({rate_limiter.global_rpm} req/min). "
                f"Retry after {retry_after}s, or add your own Tinker API key in Settings (BYOK)."
                if scope == "global"
                else f"Rate limit exceeded ({rate_limiter.rpm} requests/minute). Retry after {retry_after}s."
            )
            raise HTTPException(
                status_code=429,
                detail=detail,
                headers={"Retry-After": str(retry_after)},
            )

    @app.get("/", response_class=HTMLResponse)
    def serve_app() -> HTMLResponse:
        return HTMLResponse(content=_get_app_html())

    @app.get("/privacy", response_class=HTMLResponse)
    def serve_privacy() -> HTMLResponse:
        return HTMLResponse(content=PRIVACY_POLICY_HTML)

    @app.get("/healthz")
    def healthz() -> dict[str, Any]:
        metrics = resolved_engine.get_runtime_metrics()
        return {
            "ok": True,
            "upstream_active": metrics["upstream_active"],
            "upstream_waiting": metrics["upstream_waiting"],
            "upstream_limit": metrics["upstream_limit"],
            "cache_entries": metrics["cache_entries"],
        }

    @app.get("/api/status")
    def api_status(
        x_tinker_api_key: str | None = Header(default=None, alias="X-Tinker-API-Key"),
    ) -> dict[str, Any]:
        payload = get_registry_status(api_key=x_tinker_api_key)
        metrics = resolved_engine.get_runtime_metrics()
        payload["runtime"] = metrics
        payload["recommended_prefetch_limit"] = metrics["recommended_prefetch_limit"]
        return payload

    @app.get("/api/sample")
    def api_sample() -> dict[str, Any]:
        return load_sample_document()

    @app.get("/api/audiences")
    def api_audiences() -> dict[str, Any]:
        voice_profile = get_voice_profile()
        return {
            "audiences": list_audiences(),
            "custom_audiences": list(voice_profile.get("custom_audiences") or []),
            "default_audience": str(voice_profile.get("default_audience") or "peer software engineers"),
        }

    @app.post("/api/inspect")
    def api_inspect(req: InspectRequest) -> dict[str, Any]:
        return inspect_document(req.markdown, origin=req.origin)

    @app.post("/api/check-fidelity")
    def api_check_fidelity(req: CheckFidelityRequest) -> dict[str, Any]:
        return check_pair(req.source_markdown, req.candidate_markdown, doc_id=req.doc_id)

    @app.post("/api/scorecard")
    def api_scorecard(req: ScorecardRequest) -> dict[str, Any]:
        return compute_scorecard(
            req.before_markdown,
            req.after_markdown,
            edits_accepted=req.edits_accepted,
            crisp_picks=req.crisp_picks,
            steady_picks=req.steady_picks,
        )

    @app.post("/api/polish-selection")
    def api_polish_selection(
        req: PolishSelectionRequest,
        request: Request,
        x_tinker_api_key: str | None = Header(default=None, alias="X-Tinker-API-Key"),
    ) -> dict[str, Any]:
        _enforce_rate_limit(request, is_byok=bool(x_tinker_api_key or get_request_api_key()))
        try:
            return resolved_engine.polish_selection(
                req.selection,
                surrounding_before=req.surrounding_before,
                surrounding_after=req.surrounding_after,
                doc_title=req.doc_title,
                user_guidance=req.user_guidance,
                taste_presets=req.taste_presets,
                audience=req.audience,
                mode=req.mode,
                det_retry=req.det_retry,
                tiebreak_threshold=req.tiebreak_threshold,
                use_voice_profile=req.use_voice_profile,
                remember_preference=req.remember_preference,
                api_key=x_tinker_api_key,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except UpstreamRateLimitError as exc:
            raise HTTPException(
                status_code=429,
                detail=str(exc),
                headers={"Retry-After": str(exc.retry_after_s)},
            ) from exc
        except EngineOverloadedError as exc:
            raise HTTPException(
                status_code=503,
                detail=str(exc),
                headers={"Retry-After": str(exc.retry_after_s)},
            ) from exc
        except RuntimeError as exc:
            msg = str(exc)
            code = 401 if "Missing Tinker API key" in msg else 502
            raise HTTPException(status_code=code, detail=msg) from exc

    @app.post("/api/polish-document")
    def api_polish_document(
        req: PolishDocumentRequest,
        request: Request,
        x_tinker_api_key: str | None = Header(default=None, alias="X-Tinker-API-Key"),
    ) -> dict[str, Any]:
        _enforce_rate_limit(request, is_byok=bool(x_tinker_api_key or get_request_api_key()))
        try:
            return resolved_engine.polish_document(
                req.markdown,
                origin=req.origin,
                mode=req.mode,
                user_guidance=req.user_guidance,
                taste_presets=req.taste_presets,
                audience=req.audience,
                det_retry=req.det_retry,
                tiebreak_threshold=req.tiebreak_threshold,
                use_voice_profile=req.use_voice_profile,
                remember_preference=req.remember_preference,
                api_key=x_tinker_api_key,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except UpstreamRateLimitError as exc:
            raise HTTPException(
                status_code=429,
                detail=str(exc),
                headers={"Retry-After": str(exc.retry_after_s)},
            ) from exc
        except EngineOverloadedError as exc:
            raise HTTPException(
                status_code=503,
                detail=str(exc),
                headers={"Retry-After": str(exc.retry_after_s)},
            ) from exc
        except RuntimeError as exc:
            msg = str(exc)
            code = 401 if "Missing Tinker API key" in msg else 502
            raise HTTPException(status_code=code, detail=msg) from exc

    @app.get("/api/voice")
    def api_get_voice(platform: str = "") -> dict[str, Any]:
        return get_voice_profile(platform=platform or None)

    @app.post("/api/voice")
    def api_update_voice(req: VoiceUpdateRequest) -> dict[str, Any]:
        plat = req.platform or None
        if (req.raw_markdown or "").strip():
            return save_voice_markdown(req.raw_markdown, platform=plat)
        return record_voice_preference(
            note=req.note,
            category=req.category,
            taste_presets=req.taste_presets,
            audience=req.audience or None,
            custom_audience=req.custom_audience or None,
            chosen_take=req.chosen_take or None,
            platform=plat,
        )

    @app.post("/api/draft")
    def api_save_draft(req: SaveDraftRequest) -> dict[str, Any]:
        return resolved_drafts.save(
            req.markdown,
            title=req.title,
            draft_id=req.draft_id,
            metadata=req.metadata,
        )

    @app.get("/api/draft/{draft_id}")
    def api_get_draft(draft_id: str) -> dict[str, Any]:
        rec = resolved_drafts.get(draft_id)
        if rec is None:
            raise HTTPException(status_code=404, detail=f"Draft {draft_id!r} not found")
        return rec

    @app.get("/auth/google")
    def auth_google_start(request: Request) -> Any:
        if not is_google_oauth_configured():
            return HTMLResponse(
                "<html><body style='font-family:system-ui;padding:32px;max-width:520px;margin:auto'>"
                "<h2>Google Docs Direct Export Not Configured</h2>"
                "<p>Set <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> in your Readout server environment, "
                "with redirect URI <code>/auth/google/callback</code>.</p></body></html>",
                status_code=501,
            )
        base_url = str(request.base_url).rstrip("/")
        if request.headers.get("x-forwarded-proto") == "https" and base_url.startswith("http://"):
            base_url = "https://" + base_url[len("http://") :]
        redirect_uri = f"{base_url}/auth/google/callback"
        return RedirectResponse(url=build_google_auth_url(redirect_uri=redirect_uri))

    @app.get("/auth/google/callback")
    def auth_google_callback(request: Request, code: str = "", state: str = "", error: str = "") -> HTMLResponse:
        if error:
            return HTMLResponse(
                f"<html><body style='font-family:system-ui;padding:32px'><h2>Google Sign-In Cancelled</h2><p>{error}</p></body></html>",
                status_code=400,
            )
        if not code:
            return HTMLResponse(
                "<html><body style='font-family:system-ui;padding:32px'><h2>Missing authorization code</h2></body></html>",
                status_code=400,
            )
        base_url = str(request.base_url).rstrip("/")
        if request.headers.get("x-forwarded-proto") == "https" and base_url.startswith("http://"):
            base_url = "https://" + base_url[len("http://") :]
        redirect_uri = f"{base_url}/auth/google/callback"
        try:
            exchange_google_code(code=code, state=state, fallback_redirect_uri=redirect_uri)
        except Exception as exc:
            return HTMLResponse(
                f"<html><body style='font-family:system-ui;padding:32px'><h2>Google Connection Failed</h2><p>{exc}</p></body></html>",
                status_code=500,
            )
        return HTMLResponse(
            "<html><body style='font-family:system-ui;padding:36px;text-align:center'>"
            "<h2>Connected to Google Docs!</h2>"
            "<p>You can close this tab and click <strong>Google Docs</strong> in readout to export directly.</p>"
            "<script>setTimeout(() => { try { window.close(); } catch(e) {} }, 1200);</script>"
            "</body></html>"
        )

    @app.post("/api/export/google-docs")
    def api_export_google_docs(req: GoogleDocsExportRequest, request: Request) -> dict[str, Any]:
        base_url = str(request.base_url).rstrip("/")
        if request.headers.get("x-forwarded-proto") == "https" and base_url.startswith("http://"):
            base_url = "https://" + base_url[len("http://") :]
        try:
            return export_html_to_google_docs(
                title=req.title,
                html=req.html,
                public_base_url=base_url,
            )
        except Exception as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc

    # Attach Streamable HTTP MCP routes directly at /mcp and /mcp/ without 307 redirect
    for route in mcp_http_app.routes:
        app.router.routes.append(route)
        if getattr(route, "path", "") == "/mcp" and hasattr(route, "endpoint"):
            app.router.routes.append(Route("/mcp/", endpoint=route.endpoint, name="StreamableHTTPASGIAppSlash"))

    return app


app = create_app()
