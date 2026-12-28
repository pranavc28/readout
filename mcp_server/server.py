"""MCP server + MCP App backend for Readout (`mcp==2.4.1` MCPServer)."""
from __future__ import annotations

import json
import logging
import sys
from pathlib import Path
from typing import Any

from mcp import types
from mcp.server.mcpserver import MCPServer

from serving.engine import ReadoutEngine, get_default_engine
from serving.fidelity import check_pair
from serving.registry import (
    DraftStore,
    get_draft_store,
    get_registry_status,
    load_app_html,
    load_sample_document,
)
from serving.router import inspect_document
from serving.scorecard import compute_scorecard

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


def _format_doc_summary(result: dict[str, Any]) -> str:
    ver = result.get("verification", {})
    sections = result.get("sections", [])
    tiebreaks = sum(1 for s in sections if s.get("mcp_decision") == "agent_tiebreak")
    headline = result.get("scorecard", {}).get("headline", {})
    vd_before = headline.get("voice_directness_before")
    vd_after = headline.get("voice_directness_after")
    slop_red = headline.get("slop_reduction_pct")

    lines = [
        f"Polished document with Readout ({result.get('mode')}) in {result.get('wall_latency_s', 0):.2f}s across {len(sections)} section(s).",
        f"Verification: masked_det_pass={ver.get('masked_det_pass')}, "
        f"prose_slop {ver.get('src_prose_slop', 0):.2f} -> {ver.get('out_prose_slop', 0):.2f}, "
        f"blockers={len(ver.get('blockers', []))}, tiebreaks={tiebreaks}.",
    ]
    if vd_before is not None and vd_after is not None:
        lines.append(
            f"Scorecard: Voice Directness {vd_before:.1f} -> {vd_after:.1f}/100 | "
            f"Slop reduction {slop_red:.1f}% | "
            f"Blocks preserved {headline.get('structured_blocks_preserved', '0/0')}."
        )
    lines.extend(["", result.get("rewritten_markdown", "")])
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
    return "\n".join(lines).strip()


def create_mcp_server(
    engine: ReadoutEngine | None = None,
    draft_store: DraftStore | None = None,
) -> MCPServer:
    """Instantiate and wire all Readout MCP tools and MCP App UI resources."""
    srv = MCPServer(
        "readout",
        title="Readout",
        instructions=(
            "Use inspect_routing, check_fidelity, and compute_scorecard offline to analyze technical proposals; "
            "use polish_document or polish_selection to refine RFCs and design docs with Readout's "
            "Crisp Rewrite and Steady Edit modes; use open_readout to launch the interactive Readout app."
        ),
    )

    def _engine() -> ReadoutEngine:
        return engine if engine is not None else get_default_engine()

    def _drafts() -> DraftStore:
        return draft_store if draft_store is not None else get_draft_store()

    # ------------------------------------------------------------------
    # Resources
    # ------------------------------------------------------------------
    @srv.resource(
        READOUT_UI_URI,
        name="Readout UI",
        title="Readout",
        description=(
            "Interactive Readout MCP App editor for highlighting passages, setting taste instructions, "
            "comparing Crisp Rewrite vs Steady Edit, and reviewing the Slop & Voice Scorecard."
        ),
        mime_type="text/html;profile=mcp-app",
        meta={"ui": {"prefersBorder": False}},
    )
    def readout_ui_resource() -> str:
        return load_app_html()

    @srv.resource(
        STATUS_RESOURCE_URI,
        name="Readout Status",
        title="Readout Adapter Registry & Auth Status",
        description="Active Readout LoRA adapters (Crisp Rewrite / Steady Edit), routing thresholds, backend mode, and API key status.",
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
        description=(
            "Polish a technical design doc, RFC, KEP, or Swift proposal across ## sections with Readout using "
            "Best-of-2 (Crisp Rewrite + Steady Edit), routed 1x mode, or a specific mode (ai_deslop / v3_champion), "
            "with Mermaid/table masking, deterministic fidelity retry, and a Slop & Voice Scorecard."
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
    ) -> types.CallToolResult:
        try:
            result = _engine().polish_document(
                markdown,
                origin=origin,
                mode=mode,
                user_guidance=user_guidance,
                taste_presets=taste_presets,
                audience=audience,
                det_retry=det_retry,
                tiebreak_threshold=tiebreak_threshold,
            )
            return _tool_result(_format_doc_summary(result), result)
        except Exception as exc:
            logger.exception("polish_document failed")
            return _tool_result(f"polish_document failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="polish_selection",
        title="Polish Selection",
        description=(
            "Polish a highlighted passage (phrase, sentence, paragraph, or section) with Readout using "
            "Crisp Rewrite and/or Steady Edit, read-only surrounding context, taste presets, and custom revision guidance."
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
    ) -> types.CallToolResult:
        try:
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
            )
            return _tool_result(_format_selection_summary(result), result)
        except Exception as exc:
            logger.exception("polish_selection failed")
            return _tool_result(f"polish_selection failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="open_readout",
        title="Readout",
        description=(
            "Launch the interactive Readout MCP App to inspect slop signals, highlight passages, "
            "steer revision taste, compare Crisp Rewrite vs Steady Edit, and track your Slop & Voice Scorecard. "
            "All arguments are optional."
        ),
        meta={
            "ui": {"resourceUri": READOUT_UI_URI},
            "com.google.antigravity/ui": {
                "entrypoints": [
                    {
                        "type": "aux_pane",
                        "title": "Readout",
                        "hideFloatingComposer": True,
                    },
                    {
                        "type": "global",
                        "title": "Readout",
                    },
                ]
            },
        },
    )
    def open_readout_tool(
        markdown: str = "",
        file_path: str = "",
        title: str = "Untitled Draft",
    ) -> types.CallToolResult:
        try:
            doc_md = (markdown or "").strip()
            resolved_title = (title or "Untitled Draft").strip() or "Untitled Draft"
            resolved_path = (file_path or "").strip()

            if not doc_md and resolved_path:
                p = Path(resolved_path).expanduser()
                if p.is_file():
                    doc_md = p.read_text(encoding="utf8")
                    if resolved_title == "Untitled Draft":
                        h1 = next(
                            (ln.lstrip("#").strip() for ln in doc_md.splitlines() if ln.strip().startswith("# ")),
                            p.stem,
                        )
                        resolved_title = h1 or p.stem

            if not doc_md:
                sample = load_sample_document()
                doc_md = sample["markdown"]
                if resolved_title == "Untitled Draft":
                    resolved_title = str(sample.get("title") or "Sample Design Proposal")

            inspection = inspect_document(doc_md)
            saved = _drafts().save(
                doc_md,
                title=resolved_title,
                metadata={"file_path": resolved_path} if resolved_path else {},
            )
            status = get_registry_status()
            payload: dict[str, Any] = {
                "draft_id": saved["draft_id"],
                "title": resolved_title,
                "markdown": doc_md,
                "file_path": resolved_path,
                "inspection": inspection,
                "status": status,
            }
            summary = (
                f"Opened Readout with '{resolved_title}' "
                f"({inspection['total_words']} words, prose_slop={inspection['prose_slop']:.2f}, "
                f"recommended_mode={inspection['recommended_mode']})."
            )
            return _tool_result(summary, payload)
        except Exception as exc:
            logger.exception("open_readout failed")
            return _tool_result(f"open_readout failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="inspect_routing",
        title="Inspect Routing & Slop Signals",
        description=(
            "Offline zero-cost (<5 ms) Readout document inspection computing routing signals, "
            "prose slop, recommended mode, and per-section Crisp Rewrite vs Steady Edit routing."
        ),
    )
    def inspect_routing_tool(
        markdown: str,
        origin: str = "unknown",
    ) -> types.CallToolResult:
        try:
            report = inspect_document(markdown, origin=origin)
            summary = (
                f"Readout inspection: {report['total_words']} words | prose_slop={report['prose_slop']:.2f} | "
                f"recommended_mode={report['recommended_mode']} ({len(report['sections'])} section(s))."
            )
            return _tool_result(summary, report)
        except Exception as exc:
            logger.exception("inspect_routing failed")
            return _tool_result(f"inspect_routing failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="check_fidelity",
        title="Check Deterministic Fidelity",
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
        title="Compute Slop & Voice Scorecard",
        description=(
            "Offline zero-cost Readout scorecard comparing before_markdown and after_markdown across "
            "Voice Directness, Prose Slop Score, Bold-Leadin Bullet Soup, Bold Pseudo-Headings, "
            "AI Hedge Phrases, Buzzwords, Question Headings, Generic Recap Headings, Word Count, "
            "and the Deterministic Fidelity Gate."
        ),
    )
    def compute_scorecard_tool(
        before_markdown: str,
        after_markdown: str,
    ) -> types.CallToolResult:
        try:
            report = compute_scorecard(before_markdown, after_markdown)
            return _tool_result(report["markdown_table"], report)
        except Exception as exc:
            logger.exception("compute_scorecard failed")
            return _tool_result(f"compute_scorecard failed: {exc}", {"error": str(exc)}, is_error=True)

    # ------------------------------------------------------------------
    # App-only tools (hidden from model; callable by the Readout MCP App)
    # ------------------------------------------------------------------
    @srv.tool(
        name="app_polish_selection",
        title="App: Polish Selection",
        description="App-only selection polishing endpoint for Readout (Crisp Rewrite / Steady Edit).",
        meta={"ui": {"visibility": ["app"]}},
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
    ) -> types.CallToolResult:
        try:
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
            )
            return _tool_result(json.dumps(result), result)
        except Exception as exc:
            logger.exception("app_polish_selection failed")
            return _tool_result(f"app_polish_selection failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="app_polish_document",
        title="App: Polish Document",
        description="App-only full-document polishing endpoint for Readout (Crisp Rewrite / Steady Edit).",
        meta={"ui": {"visibility": ["app"]}},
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
    ) -> types.CallToolResult:
        try:
            result = _engine().polish_document(
                markdown,
                origin=origin,
                mode=mode,
                user_guidance=user_guidance,
                taste_presets=taste_presets,
                audience=audience,
                det_retry=det_retry,
                tiebreak_threshold=tiebreak_threshold,
            )
            return _tool_result(json.dumps(result), result)
        except Exception as exc:
            logger.exception("app_polish_document failed")
            return _tool_result(f"app_polish_document failed: {exc}", {"error": str(exc)}, is_error=True)

    @srv.tool(
        name="app_inspect_document",
        title="App: Inspect Document",
        description="App-only offline routing and slop signal inspection for Readout.",
        meta={"ui": {"visibility": ["app"]}},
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
        description="App-only draft persistence tool for Readout.",
        meta={"ui": {"visibility": ["app"]}},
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
        description="App-only Slop & Voice Scorecard computation for Readout.",
        meta={"ui": {"visibility": ["app"]}},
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

    return srv


mcp = create_mcp_server()
