"""3-tier hybrid deterministic router and document inspector for Readout."""
from __future__ import annotations

from typing import Any

from serving.registry import ROUTING_THRESHOLDS
from serving.signals import (
    _KIND_PRIORITY,
    _SEVERITY_RANK,
    build_unit_suggestions,
    compute_voice_directness,
    score_input_signals,
    split_document,
)

ORIGIN_PRIORS: dict[str, float] = {
    "ai_raw": 0.25,
    "ai_human_edited": 0.00,
    "human_raw": -0.25,
    "unknown": 0.00,
}


def compute_adjusted_ai_score(s_ai: float, s_rfc: float, *, origin: str = "unknown") -> float:
    """Apply bounded provenance prior and RFC restraint adjustment to raw ``S_ai``."""
    prior = ORIGIN_PRIORS.get((origin or "unknown").strip().lower(), 0.0)
    return round(max(0.0, s_ai + prior - 0.5 * s_rfc), 3)


def recommend_section_adapter(sec_sig: dict[str, Any], *, origin: str = "unknown") -> str:
    """Recommend the best single adapter (``ai_deslop`` vs ``v3_champion``) for a section."""
    s_ai = float(sec_sig.get("S_ai", 0.0))
    s_spec = float(sec_sig.get("S_spec", 0.0))
    s_rfc = float(sec_sig.get("S_rfc", 0.0))
    lex_hits = int(sec_sig.get("lex_hits", 0))
    prose_slop = float(sec_sig.get("prose_slop", 0.0))
    orig = (origin or "unknown").strip().lower()

    # Strong human RFC / spec-dense section without lexical AI slop -> v3_champion restraint
    if s_rfc >= 0.50 and lex_hits == 0 and prose_slop < 0.75:
        return "v3_champion"
    if s_spec >= ROUTING_THRESHOLDS["section_spec_restraint"] and lex_hits == 0 and prose_slop < 0.75:
        return "v3_champion"

    # Clear AI-slop section -> ai_deslop
    if s_ai >= ROUTING_THRESHOLDS["section_hot_ai"] or (lex_hits >= 1 and prose_slop >= 0.35):
        return "ai_deslop"

    # Caller explicitly tagged raw AI draft and section has moderate non-spec slop
    if orig == "ai_raw" and s_ai >= 0.45 and s_spec < ROUTING_THRESHOLDS["section_spec_restraint"]:
        return "ai_deslop"

    return "v3_champion"


def _choose_document_mode(
    doc_sig: dict[str, Any],
    s_ai_adj: float,
    section_reports: list[dict[str, Any]],
    *,
    origin: str = "unknown",
) -> tuple[str, str, str]:
    """Return ``(recommended_mode, recommended_adapter, reason)`` for a full document."""
    orig = (origin or "unknown").strip().lower()
    s_rfc = float(doc_sig["S_rfc"])
    lex_hits = int(doc_sig["lex_hits"])
    total_words = int(doc_sig["words"])

    ai_clear = ROUTING_THRESHOLDS["ai_clear"]
    ai_lex = ROUTING_THRESHOLDS["ai_lex_assisted"]
    human_clear = ROUTING_THRESHOLDS["human_clear"]

    sec_adapters = {s["recommended_adapter"] for s in section_reports}
    sec_s_ais = [float(s["S_ai"]) for s in section_reports]
    has_high_spread = (
        len(section_reports) >= 2
        and (max(sec_s_ais) >= 0.85 and min(sec_s_ais) <= 0.25)
    )
    has_mixed_sections = len(section_reports) >= 2 and len(sec_adapters) >= 2

    # Hybrid / human-edited multi-section document -> routed or best_of_2
    if has_mixed_sections and (orig == "ai_human_edited" or has_high_spread):
        mode = "best_of_2" if (0.45 <= s_ai_adj < 0.90) else "routed"
        rec_adapter = "ai_deslop" if s_ai_adj >= ai_lex else "v3_champion"
        return (
            mode,
            rec_adapter,
            f"Mixed section profile across {len(section_reports)} sections "
            f"(S_ai range {min(sec_s_ais):.2f}..{max(sec_s_ais):.2f}); section-aware routing recommended.",
        )

    # Tier 1 Clear AI
    if s_ai_adj >= ai_clear or (s_ai_adj >= ai_lex and lex_hits >= 1):
        if has_mixed_sections:
            return (
                "best_of_2",
                "ai_deslop",
                f"High overall AI signal (S_ai_adj={s_ai_adj:.2f}, lex_hits={lex_hits}) with mixed spec/prose sections.",
            )
        return (
            "ai_deslop",
            "ai_deslop",
            f"Clear AI-draft profile (S_ai_adj={s_ai_adj:.2f}, lex_hits={lex_hits}).",
        )

    # Tier 1 Clear Human / Already Clean
    if s_ai_adj < human_clear or (s_rfc >= 0.50 and lex_hits == 0):
        return (
            "v3_champion",
            "v3_champion",
            f"Clean or human-RFC profile (S_ai_adj={s_ai_adj:.2f}, S_rfc={s_rfc:.2f}, lex_hits={lex_hits}).",
        )

    # Gray zone (0.45 <= S_ai_adj < 0.90)
    if len(section_reports) >= 2 and (has_mixed_sections or total_words > 900):
        return (
            "best_of_2",
            "v3_champion",
            f"Gray-zone multi-section document (S_ai_adj={s_ai_adj:.2f}); Best-of-2 race recommended.",
        )
    if orig == "ai_raw":
        return (
            "ai_deslop",
            "ai_deslop",
            f"Gray-zone document (S_ai_adj={s_ai_adj:.2f}) with origin='ai_raw' hint.",
        )
    return (
        "v3_champion",
        "v3_champion",
        f"Gray-zone document (S_ai_adj={s_ai_adj:.2f}); defaulting safely to v3_champion.",
    )


def inspect_document(markdown: str, origin: str = "unknown") -> dict[str, Any]:
    """Perform zero-cost offline signal extraction, tightening diagnostics, and routing inspection."""
    doc_sig = score_input_signals(markdown)
    s_ai = float(doc_sig["S_ai"])
    s_rfc = float(doc_sig["S_rfc"])
    s_spec = float(doc_sig["S_spec"])
    s_ai_adj = compute_adjusted_ai_score(s_ai, s_rfc, origin=origin)
    doc_voice_directness = compute_voice_directness(markdown, prose_craft=doc_sig["prose_craft"])

    title_line, preamble, _status_line, raw_sections = split_document(markdown)
    units: list[tuple[str, str]]
    if raw_sections:
        units = raw_sections
    elif markdown.strip():
        fallback_heading = title_line.lstrip("#").strip() or "Document"
        units = [(fallback_heading, markdown.strip())]
    else:
        units = []

    all_suggestions: list[dict[str, Any]] = []
    if raw_sections and preamble and len(preamble.split()) >= 12:
        all_suggestions.extend(
            build_unit_suggestions(
                preamble,
                sec_idx=None,
                heading=title_line.lstrip("#").strip() or "Document",
                id_prefix="doc",
            )
        )

    section_reports: list[dict[str, Any]] = []
    for idx, (heading, sec_text) in enumerate(units):
        sec_sig = score_input_signals(sec_text)
        rec_adapter = recommend_section_adapter(sec_sig, origin=origin)
        sec_suggestions = build_unit_suggestions(
            sec_text,
            sec_idx=idx,
            heading=heading,
            id_prefix=f"sec_{idx}",
            prose_craft=sec_sig["prose_craft"],
            prose_slop=float(sec_sig["prose_slop"]),
        )
        all_suggestions.extend(sec_suggestions)
        section_reports.append(
            {
                "sec_idx": idx,
                "heading": heading,
                "words": int(sec_sig["words"]),
                "S_ai": float(sec_sig["S_ai"]),
                "S_spec": float(sec_sig["S_spec"]),
                "prose_slop": float(sec_sig["prose_slop"]),
                "voice_directness": compute_voice_directness(sec_text, prose_craft=sec_sig["prose_craft"]),
                "flags": list(sec_sig["flags"]),
                "prose_craft": sec_sig["prose_craft"],
                "suggestions": sec_suggestions,
                "recommended_adapter": rec_adapter,
            }
        )

    all_suggestions.sort(
        key=lambda item: (
            _SEVERITY_RANK.get(item["severity"], 9),
            _KIND_PRIORITY.get(item["kind"], 99),
            item["sec_idx"] if item["sec_idx"] is not None else -1,
        )
    )

    recommended_mode, recommended_adapter, reason = _choose_document_mode(
        doc_sig,
        s_ai_adj,
        section_reports,
        origin=origin,
    )

    return {
        "total_words": int(doc_sig["words"]),
        "overall_slop": float(doc_sig["standalone_slop_score"]),
        "prose_slop": float(doc_sig["prose_slop"]),
        "voice_directness": doc_voice_directness,
        "S_ai": s_ai,
        "S_rfc": s_rfc,
        "S_spec": s_spec,
        "S_ai_adj": s_ai_adj,
        "lex_hits": int(doc_sig["lex_hits"]),
        "flags": list(doc_sig["flags"]),
        "prose_craft": doc_sig["prose_craft"],
        "suggestions": all_suggestions,
        "origin": origin,
        "recommended_mode": recommended_mode,
        "recommended_adapter": recommended_adapter,
        "reason": reason,
        "sections": section_reports,
    }
