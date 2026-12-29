"""Slop & Voice Improvement Scorecard for Readout."""
from __future__ import annotations

import re
from typing import Any

from serving.fidelity import (
    BANNED_BUZZWORDS,
    BOLD_LEADIN_BULLET_RE,
    BOLD_PSEUDO_HEADING_RE,
    GENERIC_RECAP_HEADING_RE,
    QUESTION_HEADING_RE,
    SUBTLE_AI_HEDGES_RE,
    check_pair,
    count_bold_bullet_soup,
    extract_fences,
    find_bold_pseudo_headings,
    mask_structured_blocks,
    normalize_code,
    strip_fences,
    strip_inline_code,
)
from serving.signals import (
    analyze_prose_craft,
    build_tightening_suggestions,
    compute_prose_slop,
    compute_voice_directness,
)

_BUZZWORD_SET = frozenset(BANNED_BUZZWORDS)


def _measure_prose_signals(raw_text: str, masked_text: str) -> dict[str, Any]:
    """Extract clean prose-only metrics after structured blocks are masked."""
    prose = strip_fences(masked_text)
    prose_no_code = strip_inline_code(prose)
    words_tokens = re.findall(r"[a-z-]+", prose_no_code.lower())

    craft = analyze_prose_craft(raw_text, masked_text=masked_text)
    voice_directness = compute_voice_directness(
        raw_text,
        masked_text=masked_text,
        prose_craft=craft,
    )
    prose_slop = compute_prose_slop(raw_text, masked_text=masked_text)

    bold_bullets = count_bold_bullet_soup(prose)
    bold_pseudo = len(find_bold_pseudo_headings(prose))
    subtle_hedges = len(SUBTLE_AI_HEDGES_RE.findall(prose_no_code))
    buzzwords = sum(1 for w in words_tokens if w in _BUZZWORD_SET)
    question_headings = len(QUESTION_HEADING_RE.findall(prose))
    generic_recaps = len(GENERIC_RECAP_HEADING_RE.findall(prose))
    word_count = len(raw_text.split())

    return {
        "voice_directness": voice_directness,
        "prose_slop_score": prose_slop,
        "bold_bullets": bold_bullets,
        "bold_pseudo_headings": bold_pseudo,
        "subtle_hedges": subtle_hedges,
        "buzzwords": buzzwords,
        "long_sentences": int(craft["long_sentences"]["count"]),
        "wordy_phrases": int(craft["wordy_phrases"]["count"]),
        "dense_paragraphs": int(craft["dense_paragraphs"]["count"]),
        "vague_qualifiers": int(craft["vague_qualifiers"]["count"]),
        "passive_voice": int(craft["passive_voice"]["count"]),
        "question_headings": question_headings,
        "generic_recaps": generic_recaps,
        "word_count": word_count,
    }


def _count_preserved_structured_blocks(masked_before: str, masked_after: str) -> tuple[int, int]:
    """Count fenced code blocks, Mermaid diagrams, and pipe tables preserved verbatim."""
    src_blocks = [normalize_code(b) for b in extract_fences(masked_before) if normalize_code(b)]
    cand_blocks = [normalize_code(b) for b in extract_fences(masked_after) if normalize_code(b)]
    cand_pool = list(cand_blocks)
    preserved = 0
    for sb in src_blocks:
        if sb in cand_pool:
            cand_pool.remove(sb)
            preserved += 1
    return preserved, len(src_blocks)


def _lower_is_better_metric(
    *,
    metric_id: str,
    category: str,
    label: str,
    before: float | int,
    after: float | int,
    is_float: bool = False,
) -> dict[str, Any]:
    display_before = f"{before:.2f}" if is_float else str(before)
    display_after = f"{after:.2f}" if is_float else str(after)

    if before > 0 and after == 0:
        improvement_pct = 100.0
        display_boost = "-100% (eliminated)"
        status = "improved"
    elif before > 0 and after < before:
        improvement_pct = round(((before - after) / before) * 100.0, 1)
        display_boost = f"-{improvement_pct:.1f}%"
        status = "improved"
    elif before > 0 and after == before:
        improvement_pct = 0.0
        display_boost = "0.0%"
        status = "unchanged"
    elif before > 0 and after > before:
        improvement_pct = round(((before - after) / before) * 100.0, 1)
        display_boost = f"+{abs(improvement_pct):.1f}% (regression)"
        status = "regressed"
    elif before == 0 and after == 0:
        improvement_pct = 0.0
        display_boost = "Already clean (0)"
        status = "clean"
    else:
        improvement_pct = -100.0
        added_str = f"{after:.2f}" if is_float else str(after)
        display_boost = f"+{added_str} (added)"
        status = "regressed"

    return {
        "id": metric_id,
        "category": category,
        "label": label,
        "direction": "lower_is_better",
        "before": before,
        "after": after,
        "display_before": display_before,
        "display_after": display_after,
        "improvement_pct": improvement_pct,
        "display_boost": display_boost,
        "status": status,
    }


def _voice_directness_metric(before: float, after: float) -> dict[str, Any]:
    pts = round(after - before, 1)
    if before > 0:
        pct = round(((after - before) / before) * 100.0, 1)
    else:
        pct = 100.0 if after > 0 else 0.0

    if after > before:
        display_boost = f"+{pts:.1f} pts (+{pct:.1f}%)"
        status = "improved"
    elif after < before:
        display_boost = f"{pts:.1f} pts ({pct:.1f}%)"
        status = "regressed"
    else:
        pct = 0.0
        display_boost = "0.0% (unchanged)"
        status = "clean" if before >= 99.9 else "unchanged"

    return {
        "id": "voice_directness",
        "category": "Voice",
        "label": "Voice Directness",
        "direction": "higher_is_better",
        "before": before,
        "after": after,
        "display_before": f"{before:.1f} / 100",
        "display_after": f"{after:.1f} / 100",
        "improvement_pct": pct,
        "display_boost": display_boost,
        "status": status,
    }


def _word_count_metric(before_words: int, after_words: int) -> tuple[dict[str, Any], float]:
    if before_words > 0:
        delta_pct = round(((after_words - before_words) / before_words) * 100.0, 1)
        if delta_pct > 0:
            display_boost = f"+{delta_pct:.1f}%"
        elif delta_pct < 0:
            display_boost = f"{delta_pct:.1f}%"
        else:
            display_boost = "0.0%"
    elif after_words > 0:
        delta_pct = 100.0
        display_boost = f"+{after_words} words"
    else:
        delta_pct = 0.0
        display_boost = "0.0%"

    metric = {
        "id": "word_count",
        "category": "Conciseness",
        "label": "Word Count",
        "direction": "info",
        "before": before_words,
        "after": after_words,
        "display_before": f"{before_words:,}",
        "display_after": f"{after_words:,}",
        "improvement_pct": None,
        "display_boost": display_boost,
        "status": "info",
    }
    return metric, delta_pct


def _fidelity_metric(
    *,
    fidelity_pass: bool,
    blocker_count: int,
    preserved_blocks: int,
    total_blocks: int,
) -> dict[str, Any]:
    blocks_ratio = f"{preserved_blocks}/{total_blocks}"
    if fidelity_pass:
        display_after = "PASS"
        display_boost = f"0 blockers · {blocks_ratio} blocks preserved"
        status = "clean"
    else:
        noun = "blocker" if blocker_count == 1 else "blockers"
        display_after = f"FAIL ({blocker_count} {noun})"
        display_boost = f"{blocker_count} {noun} · {blocks_ratio} blocks preserved"
        status = "regressed"

    return {
        "id": "fidelity_gate",
        "category": "Safety",
        "label": "Fidelity Gate",
        "direction": "pass_fail",
        "before": f"{total_blocks} block(s)" if total_blocks > 0 else "Source",
        "after": "PASS" if fidelity_pass else "FAIL",
        "display_before": f"{total_blocks} block(s)" if total_blocks > 0 else "—",
        "display_after": display_after,
        "improvement_pct": None,
        "display_boost": display_boost,
        "status": status,
    }


def _render_markdown_table(metrics: list[dict[str, Any]]) -> str:
    lines = [
        "| Metric | Category | Before | After | Improvement |",
        "|---|---|---|---|---|",
    ]
    for m in metrics:
        lines.append(
            f"| {m['label']} | {m['category']} | {m['display_before']} | "
            f"{m['display_after']} | {m['display_boost']} |"
        )
    return "\n".join(lines)


def compute_scorecard(
    before_markdown: str,
    after_markdown: str,
    *,
    edits_accepted: int = 0,
    crisp_picks: int = 0,
    steady_picks: int = 0,
) -> dict[str, Any]:
    """Compute Readout's human-meaningful Slop & Voice Improvement Scorecard.

    Masks Mermaid diagrams and Markdown pipe tables prior to prose measurement so
    reference tables never distort prose slop or voice directness scores, while
    verifying verbatim preservation and factual fidelity on the masked pair.
    """
    before_text = before_markdown or ""
    after_text = after_markdown or ""

    masked_before, _ = mask_structured_blocks(before_text)
    masked_after, _ = mask_structured_blocks(after_text)

    before_sig = _measure_prose_signals(before_text, masked_before)
    after_sig = _measure_prose_signals(after_text, masked_after)

    det = check_pair(masked_before, masked_after, doc_id="scorecard")
    if before_text.strip() and len(after_text.split()) == 0:
        det["pass"] = False
        det["blockers"].append("empty_output_truncated_in_thinking")

    preserved_blocks, total_blocks = _count_preserved_structured_blocks(masked_before, masked_after)
    structured_blocks_preserved = f"{preserved_blocks}/{total_blocks}"
    fidelity_pass = bool(det["pass"])

    voice_metric = _voice_directness_metric(
        before_sig["voice_directness"],
        after_sig["voice_directness"],
    )
    slop_metric = _lower_is_better_metric(
        metric_id="prose_slop_score",
        category="Slop",
        label="Prose Slop Score",
        before=before_sig["prose_slop_score"],
        after=after_sig["prose_slop_score"],
        is_float=True,
    )
    bold_bullets_metric = _lower_is_better_metric(
        metric_id="bold_bullets",
        category="Slop",
        label="Bold-Leadin Bullet Soup",
        before=before_sig["bold_bullets"],
        after=after_sig["bold_bullets"],
    )
    bold_pseudo_metric = _lower_is_better_metric(
        metric_id="bold_pseudo_headings",
        category="Slop",
        label="Bold Pseudo-Headings",
        before=before_sig["bold_pseudo_headings"],
        after=after_sig["bold_pseudo_headings"],
    )
    hedges_metric = _lower_is_better_metric(
        metric_id="subtle_hedges",
        category="Voice",
        label="AI Hedge Phrases",
        before=before_sig["subtle_hedges"],
        after=after_sig["subtle_hedges"],
    )
    buzzwords_metric = _lower_is_better_metric(
        metric_id="buzzwords",
        category="Voice",
        label="Buzzwords",
        before=before_sig["buzzwords"],
        after=after_sig["buzzwords"],
    )
    passive_voice_metric = _lower_is_better_metric(
        metric_id="passive_voice",
        category="Voice",
        label="Passive Constructions",
        before=before_sig["passive_voice"],
        after=after_sig["passive_voice"],
    )
    long_sentences_metric = _lower_is_better_metric(
        metric_id="long_sentences",
        category="Clarity",
        label="Long Sentences (>32w)",
        before=before_sig["long_sentences"],
        after=after_sig["long_sentences"],
    )
    wordy_phrases_metric = _lower_is_better_metric(
        metric_id="wordy_phrases",
        category="Clarity",
        label="Wordy Phrases",
        before=before_sig["wordy_phrases"],
        after=after_sig["wordy_phrases"],
    )
    dense_paragraphs_metric = _lower_is_better_metric(
        metric_id="dense_paragraphs",
        category="Clarity",
        label="Dense Paragraphs (>110w)",
        before=before_sig["dense_paragraphs"],
        after=after_sig["dense_paragraphs"],
    )
    vague_qualifiers_metric = _lower_is_better_metric(
        metric_id="vague_qualifiers",
        category="Clarity",
        label="Vague Qualifiers",
        before=before_sig["vague_qualifiers"],
        after=after_sig["vague_qualifiers"],
    )
    question_headings_metric = _lower_is_better_metric(
        metric_id="question_headings",
        category="Structure",
        label="Question Headings",
        before=before_sig["question_headings"],
        after=after_sig["question_headings"],
    )
    recaps_metric = _lower_is_better_metric(
        metric_id="generic_recaps",
        category="Structure",
        label="Generic Recap Headings",
        before=before_sig["generic_recaps"],
        after=after_sig["generic_recaps"],
    )
    word_count_metric, word_delta_pct = _word_count_metric(
        before_sig["word_count"],
        after_sig["word_count"],
    )
    fidelity_metric = _fidelity_metric(
        fidelity_pass=fidelity_pass,
        blocker_count=len(det["blockers"]),
        preserved_blocks=preserved_blocks,
        total_blocks=total_blocks,
    )

    metrics = [
        voice_metric,
        slop_metric,
        bold_bullets_metric,
        bold_pseudo_metric,
        hedges_metric,
        buzzwords_metric,
        passive_voice_metric,
        long_sentences_metric,
        wordy_phrases_metric,
        dense_paragraphs_metric,
        vague_qualifiers_metric,
        question_headings_metric,
        recaps_metric,
        word_count_metric,
        fidelity_metric,
    ]
    remaining_suggestions = build_tightening_suggestions(after_text)

    return {
        "headline": {
            "voice_directness_before": before_sig["voice_directness"],
            "voice_directness_after": after_sig["voice_directness"],
            "voice_delta_pts": round(after_sig["voice_directness"] - before_sig["voice_directness"], 1),
            "voice_boost_pct": float(voice_metric["improvement_pct"] or 0.0),
            "prose_slop_before": before_sig["prose_slop_score"],
            "prose_slop_after": after_sig["prose_slop_score"],
            "slop_reduction_pct": float(slop_metric["improvement_pct"] or 0.0),
            "word_count_before": before_sig["word_count"],
            "word_count_after": after_sig["word_count"],
            "word_delta_pct": word_delta_pct,
            "fidelity_pass": fidelity_pass,
            "structured_blocks_preserved": structured_blocks_preserved,
            "edits_accepted": int(edits_accepted),
            "crisp_picks": int(crisp_picks),
            "steady_picks": int(steady_picks),
        },
        "metrics": metrics,
        "markdown_table": _render_markdown_table(metrics),
        "remaining_suggestions": remaining_suggestions,
        "fidelity": {
            "pass": fidelity_pass,
            "blockers": list(det["blockers"]),
            "warnings": list(det["warnings"]),
        },
    }
