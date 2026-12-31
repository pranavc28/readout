"""MCP server + MCP App backend for Readout (`mcp==2.4.1` MCPServer)."""
from __future__ import annotations

import json
import logging
import os
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

from mcp import types
from mcp.server.mcpserver import MCPServer

from serving.audiences import list_audiences, resolve_audience
from serving.engine import ReadoutEngine, get_default_engine
from serving.fidelity import check_pair
from serving.gdocs_api import export_html_to_google_docs
from serving.registry import (
    DraftStore,
    get_draft_store,
    get_registry_status,
    is_multi_tenant,
    load_app_html,
)
from serving.router import inspect_document
from serving.scorecard import compute_scorecard, format_scorecard_report, without_composite_scores
from serving.voice_memory import (
    get_voice_profile,
    record_voice_preference,
    save_voice_markdown,
)

# Log strictly to stderr so stdio JSON-RPC frames on stdout are never corrupted.
logger = logging.getLogger("readout.mcp")
if not logger.handlers:
    _handler = logging.StreamHandler(sys.stderr)
    _handler.setFormatter(logging.Formatter("[readout-mcp] %(levelname)s %(message)s"))
    logger.addHandler(_handler)
logger.propagate = False
logger.setLevel(logging.INFO)

READOUT_UI_URI = "ui://readout/app.html"
STATUS_RESOURCE_URI = "readout://status"


def _tool_result(
    summary_text: str,
    payload: dict[str, Any],
    *,
    is_error: bool = False,
) -> types.CallToolResult:
    """Return an MCP CallToolResult carrying both human-readable text and structuredContent."""
    return types.CallToolResult(
        content=[types.TextContent(type="text", text=summary_text)],
        structured_content=payload,
        is_error=is_error,
    )


def _normalize_agent_suggestions(suggestions: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    if not suggestions:
        return []
    out: list[dict[str, Any]] = []
    for idx, raw in enumerate(suggestions):
        if not isinstance(raw, dict):
            continue
        sev = str(raw.get("severity") or "medium").strip().lower()
        if sev not in ("high", "medium", "low"):
            sev = "medium"
        sec_idx_raw = raw.get("sec_idx")
        sec_idx = sec_idx_raw if isinstance(sec_idx_raw, int) and not isinstance(sec_idx_raw, bool) else None
        heading = str(
            raw.get("heading")
            or raw.get("section_heading")
            or raw.get("section")
            or "Document"
        ).strip() or "Document"
        title = str(
            raw.get("title")
            or raw.get("category")
            or raw.get("summary")
            or "Tighten passage"
        ).strip() or "Tighten passage"
        detail = str(
            raw.get("detail")
            or raw.get("issue")
            or raw.get("reason")
            or raw.get("explanation")
            or ""
        ).strip()
        suggested_note = str(
            raw.get("suggested_note")
            or raw.get("suggested_instruction")
            or raw.get("instruction")
            or raw.get("note")
            or ""
        ).strip()
        out.append(
            {
                "id": str(raw.get("id") or f"agent_{idx}"),
                "sec_idx": sec_idx,
                "heading": heading,
                "severity": sev,
                "kind": str(raw.get("kind") or "agent"),
                "title": title,
                "detail": detail,
                "suggested_note": suggested_note,
                "excerpt": str(raw.get("excerpt") or "").strip(),
            }
        )
    return out


def _format_doc_summary(result: dict[str, Any]) -> str:
    ver = result.get("verification", {})
    sections = result.get("sections", [])
    tiebreaks = sum(1 for s in sections if s.get("mcp_decision") == "agent_tiebreak")

    lines = [
        f"Polished document with Readout ({result.get('mode')}) in {result.get('wall_latency_s', 0):.2f}s across {len(sections)} section(s).",
        f"Verification: masked_det_pass={ver.get('masked_det_pass')}, "
        f"blockers={len(ver.get('blockers', []))}, tiebreaks={tiebreaks}.",
    ]
    scorecard = result.get("scorecard")
    if scorecard:
        lines.extend(
            [
                "",
                "Show the user the change list and every row of the checks table along with the polished document. "
                "If you edit the document (for example, to resolve a tiebreak), call compute_scorecard on the final "
                "text and show that result instead.",
                "",
                format_scorecard_report(scorecard),
            ]
        )
    lines.extend(["", "## Polished document", "", result.get("rewritten_markdown", "").strip()])
    return "\n".join(lines).strip()


def _format_selection_summary(result: dict[str, Any]) -> str:
    winner = result.get("auto_winner")
    cands = result.get("candidates", {})
    win_cand = cands.get(winner, {}) if winner else {}
    win_label = win_cand.get("display_label", winner)
    win_md = win_cand.get("markdown", "")
    lines = [
        f"Polished selection with Readout ({result.get('mode')}) in {result.get('latency_s', 0):.2f}s | "
        f"auto_winner={winner} ({win_label}) | needs_tiebreak={result.get('needs_tiebreak')} | "
        f"similarity={result.get('pair_similarity', 1.0):.3f}.",
        f"Reason: {result.get('reason', '')}",
        "",
        win_md,
    ]
    if result.get("mode") == "all_models":
        others = [(cid, c) for cid, c in cands.items() if cid != winner]
        others += list((result.get("extra_candidates") or {}).items())
        lines.extend(["", "## Other suggestions (show these to the user as options)"])
        for cid, cand in others:
            check = "structure check passed" if cand.get("det_pass") else f"check first: {'; '.join(cand.get('blockers', []))}"
            lines.extend(
                ["", f"### {cand.get('display_label', cid)}", f"{cand.get('short_description', '')} ({check})", "", cand.get("markdown", "")]
            )
        skipped = result.get("skipped_models") or []
        if skipped:
            lines.extend(["", "Models with nothing to show:"])
            lines.extend(f"- {s['display_label']}: {s['reason']}" for s in skipped)
    return "\n".join(lines).strip()


def _format_voice_summary(profile: dict[str, Any]) -> str:
    status_word = "loaded" if profile.get("exists") else "not created yet (template ready)"
    prefs = profile.get("preferences") or []
    avoid = profile.get("avoid") or []
    preserve = profile.get("preserve") or []
    custom_auds = profile.get("custom_audiences") or []
    stats = profile.get("take_stats") or {"crisp": 0, "steady": 0}
    lines = [
        f"Readout voice profile ({profile.get('platform', 'generic')}): {profile.get('path')} [{status_word}]",
        f"Preferences: {len(prefs)} | Always Preserve: {len(preserve)} | Avoid: {len(avoid)} | "
        f"Default audience: {profile.get('default_audience')} | "
        f"Picks: crisp={stats.get('crisp', 0)}, steady={stats.get('steady', 0)}",
    ]
    if custom_auds:
        lines.append(f"Saved custom audiences: {', '.join(custom_auds)}")
    if profile.get("repo_override_path"):
        lines.append(f"Repo override active: {profile['repo_override_path']}")
    return "\n".join(lines)


def _format_audiences_summary(
    audiences: list[dict[str, Any]],
    custom_audiences: list[str],
    default_audience: str,
) -> str:
    lines = [f"Readout built-in audiences ({len(audiences)} profiles; active default: {default_audience}):"]
    groups: dict[str, list[dict[str, Any]]] = {}
    for aud in audiences:
        groups.setdefault(str(aud.get("group") or "Other"), []).append(aud)
    for group_name, items in groups.items():
        lines.append(f"\n{group_name}:")
        for item in items:
            lines.append(f"- {item['label']} (`{item['value']}`): {item['description']}")
    if custom_audiences:
        lines.append(f"\nCustom audiences (from voice.md): {', '.join(custom_audiences)}")
    lines.append("\nAny custom audience string (e.g., 'biotech investors') is also accepted.")
    return "\n".join(lines)


def create_mcp_server(
    engine: ReadoutEngine | None = None,
    draft_store: DraftStore | None = None,
    *,
    allow_local_files: bool = True,
    rate_limit_check: Callable[[], None] | None = None,
) -> MCPServer:
    """Instantiate and wire all Readout MCP tools and MCP App UI resources."""
    srv = MCPServer(
        "readout",
        title="Readout",
        instructions=(
            "Use inspect_routing, check_fidelity, compute_scorecard, and list_audiences offline to analyze "
            "documents and pick built-in or custom audience defaults; use polish_document or polish_selection "
            "to refine chat-generated or workspace drafts with Readout's Full Rewrite and Light Edit modes; "
            "use get_voice_profile and update_voice_profile to inspect or update persistent voice.md preferences "
            "(including custom audiences); use open_readout(markdown=...) to route chat-generated Markdown or "
            "workspace files directly into the interactive Readout app."
        ),
    )

    def _engine() -> ReadoutEngine:
        return engine if engine is not None else get_default_engine()

    def _drafts() -> DraftStore:
        return draft_store if draft_store is not None else get_draft_store()

    def _check_rate_limit() -> None:
        if rate_limit_check is not None:
            rate_limit_check()

    # ------------------------------------------------------------------
    # Resources
    # ------------------------------------------------------------------
    @srv.resource(
        READOUT_UI_URI,
        name="Readout UI",
        title="readout",
        description=(
            "Interactive Readout MCP App editor for highlighting passages, setting taste instructions, "
            "comparing Full Rewrite vs Light Edit, managing voice.md memory, and reviewing every change with the scorecard."
        ),
        mime_type="text/html;profile=mcp-app",
        meta={"ui": {"prefersBorder": False, "permissions": {"clipboardWrite": {}}}},
    )
    def readout_ui_resource() -> str:
        return load_app_html()

    @srv.resource(
        STATUS_RESOURCE_URI,
        name="Readout Status",
        title="Readout Adapter Registry & Auth Status",
        description="Active Readout LoRA adapters (Full Rewrite / Light Edit), routing thresholds, backend mode, and API key status.",
        mime_type="application/json",
    )
    def status_resource() -> str:
        return json.dumps(get_registry_status(), indent=2)

    # ------------------------------------------------------------------
    # Model-facing tools
    # ------------------------------------------------------------------
    @srv.tool(
        name="polish_document",
        title="Polish Document",
        annotations=types.ToolAnnotations(
            title="Polish Document",
            readOnlyHint=False,
            destructiveHint=False,
            idempotentHint=False,
            openWorldHint=True,
        ),
        description=(
            "Polish any Markdown document—whether generated directly in chat (no file on disk required) or read from "
            "the workspace—across ## sections with Readout using Best-of-2 (Full Rewrite + Light Edit), routed 1x "
            "mode, or a specific mode (ai_deslop / v3_champion). Supports all 7 built-in audiences (peer software "
            "engineers, staff & principal engineers, engineering leadership, external OSS contributors, students, "
            "PhD students in engineering, medical students) plus any custom audience string, with Mermaid/table "
            "masking, persistent voice.md preferences, deterministic fidelity retry, and a list of every edit made."
        ),
    )
    def polish_document_tool(
        markdown: str,
        origin: str = "unknown",
        mode: str = "best_of_2",
        user_guidance: str = "",
        taste_presets: list[str] | None = None,
        audience: str = "peer software engineers",
        det_retry: bool = True,
        tiebreak_threshold: float = 0.96,
        use_voice_profile: bool = True,
        remember_preference: bool = False,
    ) -> types.CallToolResult:
        try:
            _check_rate_limit()
            result = _engine().polish_document(
                markdown,
                origin=origin,
                mode=mode,
                user_guidance=user_guidance,
                taste_presets=taste_presets,
                audience=audience,
                det_retry=det_retry,
                tiebreak_threshold=tiebreak_threshold,
                use_voice_profile=use_voice_profile,
                remember_preference=remember_preference,
            )
            if result.get("scorecard"):
                ver = {k: v for k, v in result["verification"].items() if not k.endswith("_prose_slop")}
                result = {**result, "verification": ver, "scorecard": without_composite_scores(result["scorecard"])}
            return _tool_result(_format_doc_summary(result), result)
        except Exception as exc:
            logger.exception("polish_document failed")
            return _tool_result(f"polish_document failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="polish_selection",
        title="Polish Selection",
        annotations=types.ToolAnnotations(
            title="Polish Selection",
            readOnlyHint=False,
            destructiveHint=False,
            idempotentHint=False,
            openWorldHint=True,
        ),
        description=(
            "Polish a highlighted or chat-generated Markdown passage (phrase, sentence, paragraph, or section) with "
            "Readout using Full Rewrite and/or Light Edit, read-only surrounding context, persistent voice.md "
            "preferences, taste presets, and custom revision guidance. Supports all 7 built-in audiences (peer "
            "software engineers, staff & principal engineers, engineering leadership, external OSS contributors, "
            "students, PhD students in engineering, medical students) plus any custom audience string. "
            "Set mode='all_models' when the user wants more suggestions: it adds one option from each extra "
            "Inkling model enabled on the server (READOUT_EXTRA_MODELS)."
        ),
    )
    def polish_selection_tool(
        selection: str,
        surrounding_before: str = "",
        surrounding_after: str = "",
        doc_title: str = "",
        user_guidance: str = "",
        taste_presets: list[str] | None = None,
        audience: str = "peer software engineers",
        mode: str = "best_of_2",
        det_retry: bool = True,
        use_voice_profile: bool = True,
        remember_preference: bool = False,
    ) -> types.CallToolResult:
        try:
            _check_rate_limit()
            result = _engine().polish_selection(
                selection,
                surrounding_before=surrounding_before,
                surrounding_after=surrounding_after,
                doc_title=doc_title,
                user_guidance=user_guidance,
                taste_presets=taste_presets,
                audience=audience,
                mode=mode,
                det_retry=det_retry,
                use_voice_profile=use_voice_profile,
                remember_preference=remember_preference,
            )
            return _tool_result(_format_selection_summary(result), result)
        except Exception as exc:
            logger.exception("polish_selection failed")
            return _tool_result(f"polish_selection failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="open_readout",
        title="readout",
        annotations=types.ToolAnnotations(
            title="Open Readout",
            readOnlyHint=False,
            destructiveHint=False,
            idempotentHint=True,
            openWorldHint=False,
        ),
        description=(
            "Open Readout in the side pane. Pass `markdown` directly to route a draft generated in chat into Readout "
            "(no file on disk required), pass `file_path` for a workspace file, or omit both for a clean blank "
            "canvas. Optionally pass `audience` (e.g., 'peer software engineers', 'PhD students in engineering', "
            "'medical students', 'students', or any custom audience), `voice_markdown` (contents of the user's local "
            "platform voice.md so remote sessions stay synced), and 3-5 concrete tightening `suggestions`."
        ),
        meta={
            "ui": {"resourceUri": READOUT_UI_URI},
            "ui/resourceUri": READOUT_UI_URI,
            "openai/outputTemplate": READOUT_UI_URI,
            "openai/widgetAccessible": True,
            "openai/toolInvocation/invoking": "Opening readout…",
            "openai/toolInvocation/invoked": "readout ready",
            "com.google.antigravity/ui": {
                "entrypoints": [
                    {
                        "type": "aux_pane",
                        "title": "readout",
                        "hideFloatingComposer": True,
                    },
                    {
                        "type": "global",
                        "title": "readout",
                    },
                ]
            },
        },
    )
    def open_readout_tool(
        markdown: str = "",
        file_path: str = "",
        title: str = "Untitled Draft",
        audience: str = "",
        suggestions: list[dict[str, Any]] | None = None,
        source_kind: str = "auto",
        voice_markdown: str = "",
    ) -> types.CallToolResult:
        try:
            doc_md = (markdown or "").strip()
            resolved_title = (title or "Untitled Draft").strip() or "Untitled Draft"
            resolved_path = (file_path or "").strip()
            loaded_from_file = False
            remote_file_blocked = False

            if not doc_md and resolved_path:
                if allow_local_files and not is_multi_tenant():
                    p = Path(resolved_path).expanduser()
                    if p.is_file():
                        doc_md = p.read_text(encoding="utf8")
                        loaded_from_file = True
                        if resolved_title == "Untitled Draft":
                            h1 = next(
                                (ln.lstrip("#").strip() for ln in doc_md.splitlines() if ln.strip().startswith("# ")),
                                p.stem,
                            )
                            resolved_title = h1 or p.stem
                else:
                    remote_file_blocked = True
            elif doc_md and resolved_title == "Untitled Draft":
                h1 = next(
                    (ln.lstrip("#").strip() for ln in doc_md.splitlines() if ln.strip().startswith("# ")),
                    "",
                )
                if h1:
                    resolved_title = h1

            raw_source_kind = (source_kind or "auto").strip().lower()
            if raw_source_kind in ("file", "chat", "empty"):
                resolved_source_kind = raw_source_kind
            elif loaded_from_file or (resolved_path and doc_md):
                resolved_source_kind = "file"
            elif doc_md:
                resolved_source_kind = "chat"
            else:
                resolved_source_kind = "empty"

            if (voice_markdown or "").strip():
                voice_profile = save_voice_markdown(voice_markdown)
            else:
                voice_profile = get_voice_profile()
            explicit_aud = (audience or "").strip()
            resolved_audience = resolve_audience(
                explicit_aud if explicit_aud else voice_profile.get("default_audience")
            )
            builtin_audiences = list_audiences()

            inspection = inspect_document(doc_md)
            draft_meta: dict[str, Any] = {
                "source_kind": resolved_source_kind,
                "audience": resolved_audience["value"],
            }
            if resolved_path:
                draft_meta["file_path"] = resolved_path
            saved = _drafts().save(
                doc_md,
                title=resolved_title,
                metadata=draft_meta,
            )
            status = get_registry_status()
            agent_suggestions = _normalize_agent_suggestions(suggestions)

            payload: dict[str, Any] = {
                "draft_id": saved["draft_id"],
                "title": resolved_title,
                "markdown": doc_md,
                "file_path": resolved_path,
                "source_kind": resolved_source_kind,
                "audience": resolved_audience["value"],
                "audience_profile": resolved_audience,
                "audiences": builtin_audiences,
                "inspection": inspection,
                "status": status,
                "voice_profile": voice_profile,
                "agent_suggestions": agent_suggestions,
            }
            if doc_md:
                summary = (
                    f"Opened Readout with '{resolved_title}' "
                    f"(source={resolved_source_kind}, audience={resolved_audience['label']}, "
                    f"{inspection['total_words']} words, voice_directness={inspection['voice_directness']:.1f}/100, "
                    f"suggestions={len(inspection['suggestions'])}, recommended_mode={inspection['recommended_mode']})."
                )
            else:
                summary = (
                    f"Opened Readout with an empty workspace ('{resolved_title}', "
                    f"audience={resolved_audience['label']})."
                )
                if remote_file_blocked:
                    summary += (
                        " Note: this Readout MCP server runs remotely and cannot read local filesystem paths; "
                        "read the file locally and pass its contents directly via the `markdown` argument."
                    )
            return _tool_result(summary, payload)
        except Exception as exc:
            logger.exception("open_readout failed")
            return _tool_result(f"open_readout failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="list_audiences",
        title="List Audiences",
        annotations=types.ToolAnnotations(
            title="List Audiences",
            readOnlyHint=True,
            destructiveHint=False,
            idempotentHint=True,
            openWorldHint=False,
        ),
        description=(
            "List Readout's 7 built-in audience profiles grouped into Engineering (peer software engineers, "
            "staff & principal engineers, engineering leadership, external OSS contributors) and Academic & Clinical "
            "(students, PhD students in engineering, medical students), including default preferences, preserve "
            "invariants, avoid rules, and any custom audiences saved in voice.md."
        ),
    )
    def list_audiences_tool() -> types.CallToolResult:
        try:
            audiences = list_audiences()
            voice_profile = get_voice_profile()
            custom_audiences = list(voice_profile.get("custom_audiences") or [])
            default_audience = str(voice_profile.get("default_audience") or "peer software engineers")
            payload = {
                "audiences": audiences,
                "custom_audiences": custom_audiences,
                "default_audience": default_audience,
            }
            return _tool_result(
                _format_audiences_summary(audiences, custom_audiences, default_audience),
                payload,
            )
        except Exception as exc:
            logger.exception("list_audiences failed")
            return _tool_result(f"list_audiences failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="inspect_routing",
        title="Inspect Routing & Tightening Diagnostics",
        annotations=types.ToolAnnotations(
            title="Inspect Routing & Tightening Diagnostics",
            readOnlyHint=True,
            destructiveHint=False,
            idempotentHint=True,
            openWorldHint=False,
        ),
        description=(
            "Offline zero-cost (<5 ms) Readout document inspection computing routing signals, "
            "prose slop, Voice Directness, actionable 'Where to Tighten' suggestions, and per-section "
            "Full Rewrite vs Light Edit routing."
        ),
    )
    def inspect_routing_tool(
        markdown: str,
        origin: str = "unknown",
    ) -> types.CallToolResult:
        try:
            report = inspect_document(markdown, origin=origin)
            summary = (
                f"Readout inspection: {report['total_words']} words | "
                f"voice_directness={report['voice_directness']:.1f}/100 | "
                f"prose_slop={report['prose_slop']:.2f} | "
                f"suggestions={len(report['suggestions'])} | "
                f"recommended_mode={report['recommended_mode']} ({len(report['sections'])} section(s))."
            )
            return _tool_result(summary, report)
        except Exception as exc:
            logger.exception("inspect_routing failed")
            return _tool_result(f"inspect_routing failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="check_fidelity",
        title="Check Deterministic Fidelity",
        annotations=types.ToolAnnotations(
            title="Check Deterministic Fidelity",
            readOnlyHint=True,
            destructiveHint=False,
            idempotentHint=True,
            openWorldHint=False,
        ),
        description=(
            "Offline zero-cost Readout deterministic fidelity and editorial hygiene check comparing "
            "candidate_markdown against source_markdown."
        ),
    )
    def check_fidelity_tool(
        source_markdown: str,
        candidate_markdown: str,
        doc_id: str = "",
    ) -> types.CallToolResult:
        try:
            report = check_pair(source_markdown, candidate_markdown, doc_id=doc_id)
            summary = (
                f"Readout fidelity check: pass={report['pass']}, blockers={len(report['blockers'])}, "
                f"warnings={len(report['warnings'])}, ai_slop_score={report['ai_slop_score']:.2f}."
            )
            return _tool_result(summary, report)
        except Exception as exc:
            logger.exception("check_fidelity failed")
            return _tool_result(f"check_fidelity failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="compute_scorecard",
        title="Show Changes & Scorecard",
        annotations=types.ToolAnnotations(
            title="Show Changes & Scorecard",
            readOnlyHint=True,
            destructiveHint=False,
            idempotentHint=True,
            openWorldHint=False,
        ),
        description=(
            "Offline zero-cost comparison of before_markdown and after_markdown. Returns the list of every edit "
            "(before, after, what changed), a marked-up copy, and the full table of pattern counts, including "
            "rows that did not change or got worse. Show the user the edit list first, then the whole table."
        ),
    )
    def compute_scorecard_tool(
        before_markdown: str,
        after_markdown: str,
    ) -> types.CallToolResult:
        try:
            report = compute_scorecard(before_markdown, after_markdown)
            return _tool_result(format_scorecard_report(report), without_composite_scores(report))
        except Exception as exc:
            logger.exception("compute_scorecard failed")
            return _tool_result(f"compute_scorecard failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="get_voice_profile",
        title="Get Voice Profile",
        annotations=types.ToolAnnotations(
            title="Get Voice Profile",
            readOnlyHint=True,
            destructiveHint=False,
            idempotentHint=True,
            openWorldHint=False,
        ),
        description=(
            "Read the author's persistent platform-aware voice.md memory file (reporting exact file path, "
            "detected platform, parsed preferences, and distilled prompt summary)."
        ),
    )
    def get_voice_profile_tool(
        platform: str = "",
    ) -> types.CallToolResult:
        try:
            profile = get_voice_profile(platform=platform or None)
            return _tool_result(_format_voice_summary(profile), profile)
        except Exception as exc:
            logger.exception("get_voice_profile failed")
            return _tool_result(f"get_voice_profile failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="update_voice_profile",
        title="Update Voice Profile",
        annotations=types.ToolAnnotations(
            title="Update Voice Profile",
            readOnlyHint=False,
            destructiveHint=False,
            idempotentHint=True,
            openWorldHint=False,
        ),
        description=(
            "Append a deduplicated writing preference, avoid rule, preserve rule, taste note, default or custom "
            "audience, or take pick to the persistent voice.md file—or save full edited raw_markdown directly. "
            "Creates voice.md automatically if missing."
        ),
    )
    def update_voice_profile_tool(
        note: str = "",
        category: str = "preference",
        taste_presets: list[str] | None = None,
        audience: str = "",
        custom_audience: str = "",
        chosen_take: str = "",
        raw_markdown: str = "",
        platform: str = "",
    ) -> types.CallToolResult:
        try:
            plat = platform or None
            if (raw_markdown or "").strip():
                profile = save_voice_markdown(raw_markdown, platform=plat)
            else:
                profile = record_voice_preference(
                    note=note,
                    category=category,
                    taste_presets=taste_presets,
                    audience=audience or None,
                    custom_audience=custom_audience or None,
                    chosen_take=chosen_take or None,
                    platform=plat,
                )
            return _tool_result(_format_voice_summary(profile), profile)
        except Exception as exc:
            logger.exception("update_voice_profile failed")
            return _tool_result(f"update_voice_profile failed: {exc}", {"error": str(exc)}, is_error=True)

    # ------------------------------------------------------------------
    # App-only tools (hidden from model; callable by the Readout MCP App)
    # ------------------------------------------------------------------
    @srv.tool(
        name="app_polish_selection",
        title="App: Polish Selection",
        annotations=types.ToolAnnotations(
            title="App: Polish Selection",
            readOnlyHint=False,
            destructiveHint=False,
            idempotentHint=False,
            openWorldHint=True,
        ),
        description="App-only selection polishing endpoint for Readout (Full Rewrite / Light Edit).",
        meta={"ui": {"visibility": ["app"]}, "openai/widgetAccessible": True},
    )
    def app_polish_selection_tool(
        selection: str,
        surrounding_before: str = "",
        surrounding_after: str = "",
        doc_title: str = "",
        user_guidance: str = "",
        taste_presets: list[str] | None = None,
        audience: str = "peer software engineers",
        mode: str = "best_of_2",
        det_retry: bool = True,
        use_voice_profile: bool = True,
        remember_preference: bool = False,
    ) -> types.CallToolResult:
        try:
            _check_rate_limit()
            result = _engine().polish_selection(
                selection,
                surrounding_before=surrounding_before,
                surrounding_after=surrounding_after,
                doc_title=doc_title,
                user_guidance=user_guidance,
                taste_presets=taste_presets,
                audience=audience,
                mode=mode,
                det_retry=det_retry,
                use_voice_profile=use_voice_profile,
                remember_preference=remember_preference,
            )
            return _tool_result(json.dumps(result), result)
        except Exception as exc:
            logger.exception("app_polish_selection failed")
            return _tool_result(f"app_polish_selection failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="app_polish_document",
        title="App: Polish Document",
        annotations=types.ToolAnnotations(
            title="App: Polish Document",
            readOnlyHint=False,
            destructiveHint=False,
            idempotentHint=False,
            openWorldHint=True,
        ),
        description="App-only full-document polishing endpoint for Readout (Full Rewrite / Light Edit).",
        meta={"ui": {"visibility": ["app"]}, "openai/widgetAccessible": True},
    )
    def app_polish_document_tool(
        markdown: str,
        origin: str = "unknown",
        mode: str = "best_of_2",
        user_guidance: str = "",
        taste_presets: list[str] | None = None,
        audience: str = "peer software engineers",
        det_retry: bool = True,
        tiebreak_threshold: float = 0.96,
        use_voice_profile: bool = True,
        remember_preference: bool = False,
    ) -> types.CallToolResult:
        try:
            _check_rate_limit()
            result = _engine().polish_document(
                markdown,
                origin=origin,
                mode=mode,
                user_guidance=user_guidance,
                taste_presets=taste_presets,
                audience=audience,
                det_retry=det_retry,
                tiebreak_threshold=tiebreak_threshold,
                use_voice_profile=use_voice_profile,
                remember_preference=remember_preference,
            )
            return _tool_result(json.dumps(result), result)
        except Exception as exc:
            logger.exception("app_polish_document failed")
            return _tool_result(f"app_polish_document failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="app_inspect_document",
        title="App: Inspect Document",
        annotations=types.ToolAnnotations(
            title="App: Inspect Document",
            readOnlyHint=True,
            destructiveHint=False,
            idempotentHint=True,
            openWorldHint=False,
        ),
        description="App-only offline routing, prose-craft, and tightening suggestion inspection for Readout.",
        meta={"ui": {"visibility": ["app"]}, "openai/widgetAccessible": True},
    )
    def app_inspect_document_tool(
        markdown: str,
        origin: str = "unknown",
    ) -> types.CallToolResult:
        try:
            report = inspect_document(markdown, origin=origin)
            return _tool_result(json.dumps(report), report)
        except Exception as exc:
            logger.exception("app_inspect_document failed")
            return _tool_result(f"app_inspect_document failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="app_save_draft",
        title="App: Save Draft",
        annotations=types.ToolAnnotations(
            title="App: Save Draft",
            readOnlyHint=False,
            destructiveHint=False,
            idempotentHint=True,
            openWorldHint=False,
        ),
        description="App-only draft persistence tool for Readout.",
        meta={"ui": {"visibility": ["app"]}, "openai/widgetAccessible": True},
    )
    def app_save_draft_tool(
        markdown: str,
        title: str = "Untitled Draft",
        draft_id: str = "",
        metadata: dict[str, Any] | None = None,
    ) -> types.CallToolResult:
        try:
            saved = _drafts().save(
                markdown,
                title=title,
                draft_id=draft_id,
                metadata=metadata,
            )
            return _tool_result(json.dumps(saved), saved)
        except Exception as exc:
            logger.exception("app_save_draft failed")
            return _tool_result(f"app_save_draft failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="app_scorecard",
        title="App: Compute Scorecard",
        annotations=types.ToolAnnotations(
            title="App: Compute Scorecard",
            readOnlyHint=True,
            destructiveHint=False,
            idempotentHint=True,
            openWorldHint=False,
        ),
        description="App-only change list and scorecard for Readout.",
        meta={"ui": {"visibility": ["app"]}, "openai/widgetAccessible": True},
    )
    def app_scorecard_tool(
        before_markdown: str,
        after_markdown: str,
        edits_accepted: int = 0,
        crisp_picks: int = 0,
        steady_picks: int = 0,
    ) -> types.CallToolResult:
        try:
            report = compute_scorecard(
                before_markdown,
                after_markdown,
                edits_accepted=edits_accepted,
                crisp_picks=crisp_picks,
                steady_picks=steady_picks,
            )
            return _tool_result(json.dumps(report), report)
        except Exception as exc:
            logger.exception("app_scorecard failed")
            return _tool_result(f"app_scorecard failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="app_get_voice_profile",
        title="App: Get Voice Profile",
        annotations=types.ToolAnnotations(
            title="App: Get Voice Profile",
            readOnlyHint=True,
            destructiveHint=False,
            idempotentHint=True,
            openWorldHint=False,
        ),
        description="App-only reader for the persistent voice.md memory file.",
        meta={"ui": {"visibility": ["app"]}, "openai/widgetAccessible": True},
    )
    def app_get_voice_profile_tool() -> types.CallToolResult:
        try:
            profile = get_voice_profile()
            return _tool_result(json.dumps(profile), profile)
        except Exception as exc:
            logger.exception("app_get_voice_profile failed")
            return _tool_result(f"app_get_voice_profile failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="app_update_voice_profile",
        title="App: Update Voice Profile",
        annotations=types.ToolAnnotations(
            title="App: Update Voice Profile",
            readOnlyHint=False,
            destructiveHint=False,
            idempotentHint=True,
            openWorldHint=False,
        ),
        description="App-only writer for updating or saving the persistent voice.md memory file.",
        meta={"ui": {"visibility": ["app"]}, "openai/widgetAccessible": True},
    )
    def app_update_voice_profile_tool(
        note: str = "",
        category: str = "preference",
        taste_presets: list[str] | None = None,
        audience: str = "",
        custom_audience: str = "",
        chosen_take: str = "",
        raw_markdown: str = "",
    ) -> types.CallToolResult:
        try:
            if (raw_markdown or "").strip():
                profile = save_voice_markdown(raw_markdown)
            else:
                profile = record_voice_preference(
                    note=note,
                    category=category,
                    taste_presets=taste_presets,
                    audience=audience or None,
                    custom_audience=custom_audience or None,
                    chosen_take=chosen_take or None,
                )
            return _tool_result(json.dumps(profile), profile)
        except Exception as exc:
            logger.exception("app_update_voice_profile failed")
            return _tool_result(f"app_update_voice_profile failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="app_list_audiences",
        title="App: List Audiences",
        annotations=types.ToolAnnotations(
            title="App: List Audiences",
            readOnlyHint=True,
            destructiveHint=False,
            idempotentHint=True,
            openWorldHint=False,
        ),
        description="App-only reader returning Readout's built-in audience profiles and saved custom audiences.",
        meta={"ui": {"visibility": ["app"]}, "openai/widgetAccessible": True},
    )
    def app_list_audiences_tool() -> types.CallToolResult:
        try:
            audiences = list_audiences()
            voice_profile = get_voice_profile()
            payload = {
                "audiences": audiences,
                "custom_audiences": list(voice_profile.get("custom_audiences") or []),
                "default_audience": str(voice_profile.get("default_audience") or "peer software engineers"),
            }
            return _tool_result(json.dumps(payload), payload)
        except Exception as exc:
            logger.exception("app_list_audiences failed")
            return _tool_result(f"app_list_audiences failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="app_export_google_docs",
        title="App: Export Directly to Google Docs",
        annotations=types.ToolAnnotations(
            title="App: Export Directly to Google Docs",
            readOnlyHint=False,
            destructiveHint=False,
            idempotentHint=False,
            openWorldHint=True,
        ),
        description="App-only direct Google Drive export converting styled HTML to a native Google Doc with Readout co-author title.",
        meta={"ui": {"visibility": ["app"]}, "openai/widgetAccessible": True},
    )
    def app_export_google_docs_tool(
        title: str = "Untitled Draft",
        html: str = "",
        markdown: str = "",
    ) -> types.CallToolResult:
        try:
            public_url = os.environ.get("READOUT_PUBLIC_URL", "").strip() or "https://readout-mcp.onrender.com"
            result = export_html_to_google_docs(
                title=title,
                html=html,
                public_base_url=public_url,
            )
            return _tool_result(json.dumps(result), result)
        except Exception as exc:
            logger.exception("app_export_google_docs failed")
            return _tool_result(f"app_export_google_docs failed: {exc}", {"error": str(exc)}, is_error=True)

    return srv


mcp = create_mcp_server()
