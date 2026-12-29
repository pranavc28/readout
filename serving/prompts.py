"""Grounded rewrite, selection, taste/guidance, and deterministic retry prompt builders."""
from __future__ import annotations

from typing import Iterable

from serving.audiences import format_audience_guidance, resolve_audience
from serving.fidelity import NUMBERED_HEADING_RE
from serving.signals import (
    DENSE_PARAGRAPH_WORD_LIMIT,
    LONG_SENTENCE_WORD_LIMIT,
    analyze_prose_craft,
)

GROUNDING_RULE = (
    "Treat the source material below as the sole technical ground truth. "
    "Do not invent APIs, flags, identifiers, URLs, guarantees, or verification results "
    "not supported by the source."
)

AIM_BOTH = "Prioritize clear technical reasoning and a natural engineering voice."
AIM_AUDIENCE_CALIBRATED = "Prioritize clear reasoning and a natural voice calibrated for the target audience."

AUDIENCE_PRECEDENCE_NOTE = (
    "If the Author Voice Profile or Author Taste Instructions conflict with "
    "Audience Defaults, follow the author's preferences."
)

SURGICAL_PREFIX = (
    "This is a standalone section-level rewrite. Preserve the `#` document title and "
    "rewrite ONLY the provided `##` section cleanly without inventing other sections."
)

TASTE_PRESETS: dict[str, str] = {
    "crisp_rfc": (
        "Keep sentences tight and direct; cut throat-clearing, filler transitions, and "
        "repetitive framing while preserving every technical detail."
    ),
    "preserve_voice": (
        "Make minimal, preserve-first edits; retain the author's phrasing, structure, "
        "and cadence wherever the prose is already clear."
    ),
    "deslop_aggressive": (
        "Actively strip AI scaffolding, hedging, buzzwords, bold-lead-in bullet soup, "
        "and generic recap framing; rewrite into cohesive peer engineering prose."
    ),
    "executive_clarity": (
        "Lead with the core decision, mechanism, and concrete trade-offs up front so a "
        "staff engineer can scan the proposal quickly."
    ),
    "spec_strict": (
        "Treat every API name, CLI flag, parameter type, status line, code block, and "
        "numeric threshold as immutable; prioritize technical precision over flourish."
    ),
    "conversational_staff": (
        "Write in a grounded staff-engineer peer voice—candid about constraints and "
        "trade-offs, avoiding corporate polish or marketing tone."
    ),
    # Convenient short aliases used in UI chips and CLI flags
    "tighter": "Tighten prose and cut redundancy without dropping facts or caveats.",
    "crisper": "Use sharper, shorter active-voice sentences with concrete technical nouns.",
    "less_hedgy": "Remove conversational hedging and meta-commentary while preserving genuine technical uncertainty.",
    "light_touch": "Apply only light copyediting; keep original structure and author phrasing intact.",
    "strip_ai_slop": "Strip AI buzzwords, bold-lead-in bullet soup, and filler transitions aggressively.",
    "decision_first": "State the decision and why it matters in the opening sentence.",
}


def format_taste_and_guidance(
    user_guidance: str = "",
    taste_presets: Iterable[str] | None = None,
) -> str:
    """Combine named taste presets and free-form author guidance into one grounded directive block."""
    directives: list[str] = []
    seen: set[str] = set()

    if taste_presets:
        for raw_preset in taste_presets:
            key = str(raw_preset).strip()
            if not key:
                continue
            norm = key.lower().replace("-", "_").replace(" ", "_")
            text = TASTE_PRESETS.get(norm, key)
            if text not in seen:
                seen.add(text)
                directives.append(f"- {text}")

    guidance_clean = (user_guidance or "").strip()
    if guidance_clean:
        directives.append(f"- Author instruction: {guidance_clean}")

    if not directives:
        return ""

    return (
        "## Author Taste & Revision Instructions\n\n"
        + "\n".join(directives)
        + "\n\nApply these style and revision instructions strictly without inventing "
        "unsupported facts, APIs, CLI flags, URLs, numbers, or guarantees."
    )


def format_voice_profile(voice_profile_text: str = "") -> str:
    """Wrap distilled persistent ``voice.md`` memory in a concise grounded prompt section."""
    cleaned = (voice_profile_text or "").strip()
    if not cleaned:
        return ""
    return (
        "## Author Voice Profile (Persistent Preferences)\n\n"
        + cleaned
        + "\n\nFollow these persistent author preferences whenever they do not conflict with "
        "explicit per-section instructions or source technical facts."
    )


def build_grounded_prompt(
    source_text: str,
    *,
    slice_name: str = "kep_full",
    audience: str = "peer software engineers",
    user_guidance: str = "",
    taste_presets: Iterable[str] | None = None,
    voice_profile_text: str = "",
) -> str:
    """Build the concise grounded rewrite prompt matching Inkling's training contract."""
    if not isinstance(source_text, str) or not source_text.strip():
        raise ValueError("Grounded prompt requires non-empty source_text")

    resolved_aud = resolve_audience(audience)
    aud = resolved_aud["value"]
    if resolved_aud["group"] == "Engineering":
        lead_line = (
            f"Rewrite the design proposal below for {aud} while preserving every technical fact, "
            "code block, identifier, constraint, modality, and open question from the source."
        )
        aim_line = AIM_BOTH
    else:
        lead_line = (
            f"Rewrite the document below for {aud} while preserving every fact, citation, metric, "
            "unit, equation, code block, constraint, qualifier, and open question from the source."
        )
        aim_line = AIM_AUDIENCE_CALIBRATED

    parts: list[str] = [
        lead_line,
        aim_line,
        GROUNDING_RULE,
    ]

    if not resolved_aud["is_custom"]:
        audience_block = format_audience_guidance(aud)
        if audience_block:
            parts.append(f"{audience_block}\n\n{AUDIENCE_PRECEDENCE_NOTE}")

    voice_compact = (voice_profile_text or "").strip()
    if len(voice_compact) > 360:
        voice_compact = voice_compact[:360].rstrip() + "..."
    voice_block = format_voice_profile(voice_compact)
    if voice_block:
        parts.append(voice_block)

    taste_block = format_taste_and_guidance(user_guidance=user_guidance, taste_presets=taste_presets)
    if taste_block:
        parts.append(taste_block)

    if NUMBERED_HEADING_RE.search(source_text):
        parts.append(
            "## Heading Style\n\n"
            "- Remove unnecessary leading numbers from section headings (e.g. `## 1. Overview` -> `## Overview`) "
            "unless author instructions explicitly ask to keep heading numbers."
        )

    parts.append(f"## Source Proposal\n\n{source_text.strip()}")
    prompt = "\n\n".join(parts)

    if slice_name == "kep_surgical":
        prompt = SURGICAL_PREFIX + "\n\n" + prompt

    return prompt


def _clip_before(text: str, max_chars: int = 140) -> str:
    s = (text or "").strip()
    if len(s) <= max_chars:
        return s
    return "..." + s[-max_chars:].lstrip()


def _clip_after(text: str, max_chars: int = 140) -> str:
    s = (text or "").strip()
    if len(s) <= max_chars:
        return s
    return s[:max_chars].rstrip() + "..."


def _is_preserve_only_presets(taste_presets: Iterable[str] | None) -> bool:
    if not taste_presets:
        return False
    norm = {str(p).strip().lower().replace("-", "_").replace(" ", "_") for p in taste_presets}
    return bool(norm & {"preserve_voice", "light_touch"})


def build_selection_craft_targets(
    selection_text: str,
    *,
    taste_presets: Iterable[str] | None = None,
) -> list[str]:
    """Derive concrete, measurable prose-craft targets from the actual selection text."""
    if _is_preserve_only_presets(taste_presets):
        return []

    craft = analyze_prose_craft(selection_text)
    targets: list[str] = []

    ls = craft["long_sentences"]
    if int(ls["count"]) > 0:
        n = int(ls["count"])
        max_w = int(ls["max_words"])
        targets.append(
            f"Split {n} long sentence{'s' if n != 1 else ''} (currently {max_w} words; "
            f"limit is {LONG_SENTENCE_WORD_LIMIT} words) into 2+ shorter sentences of <= 25 words "
            "each, separated by a period. Keep any leading list/bold prefix intact, and do not "
            "just trim 1-2 words — break long multi-clause sentences into separate sentences."
        )

    pv = craft["passive_voice"]
    if int(pv["count"]) > 0:
        phrases = ", ".join(f'"{m}"' for m in pv["matches"][:4])
        targets.append(
            f"Replace passive construction(s) ({phrases}) with active voice, explicitly naming "
            "the acting component, caller, or subject."
        )

    dp = craft["dense_paragraphs"]
    if int(dp["count"]) > 0:
        max_w = int(dp["max_words"])
        targets.append(
            f"Split this dense {max_w}-word paragraph (limit {DENSE_PARAGRAPH_WORD_LIMIT} words) "
            "into 2-3 focused paragraphs separated by blank lines (each <= 90 words)."
        )

    wp = craft["wordy_phrases"]
    if int(wp["count"]) > 0:
        phrases = ", ".join(f'"{m}"' for m in wp["matches"][:4])
        targets.append(f"Replace wordy phrase(s) ({phrases}) with concise, direct verbs.")

    vq = craft["vague_qualifiers"]
    if int(vq["count"]) > 0:
        phrases = ", ".join(f'"{m}"' for m in vq["matches"][:4])
        targets.append(
            f"Cut vague qualifier(s) ({phrases}) or replace them with concrete technical bounds."
        )

    nh = craft["numbered_headings"]
    if int(nh["count"]) > 0:
        examples = ", ".join(f'"{m}"' for m in nh["matches"][:3])
        targets.append(
            f"Remove unnecessary leading numbers from heading(s) ({examples}) — keep the Markdown "
            "heading level (`##`/`###`/`####`) and title wording, without numeric prefixes like `1. `."
        )

    return targets


def build_selection_prompt(
    selection_text: str,
    *,
    surrounding_before: str = "",
    surrounding_after: str = "",
    doc_title: str = "",
    user_guidance: str = "",
    taste_presets: Iterable[str] | None = None,
    audience: str = "peer software engineers",
    voice_profile_text: str = "",
) -> str:
    """Build a grounded selection-rewrite prompt with read-only context and taste controls."""
    if not isinstance(selection_text, str) or not selection_text.strip():
        raise ValueError("Selection prompt requires non-empty selection_text")

    resolved_aud = resolve_audience(audience)
    aud = resolved_aud["value"]
    if resolved_aud["group"] == "Engineering":
        lead_line = (
            f"Rewrite ONLY the excerpt in `## Highlighted Selection to Rewrite` for {aud}. "
            "Preserve every technical fact, identifier, code block, CLI flag, and number."
        )
    else:
        lead_line = (
            f"Rewrite ONLY the excerpt in `## Highlighted Selection to Rewrite` for {aud}. "
            "Preserve every fact, citation, metric, unit, equation, code block, and qualifier."
        )

    parts: list[str] = [
        lead_line,
        (
            "Return ONLY the rewritten excerpt—do not repeat surrounding context, "
            "add commentary, or wrap the answer in outer code fences."
        ),
    ]

    title_clean = (doc_title or "").strip()
    if title_clean:
        parts.append(f"Document Title: {title_clean}")

    before_clean = _clip_before(surrounding_before)
    after_clean = _clip_after(surrounding_after)
    if before_clean or after_clean:
        ctx_lines = ["## Surrounding Context (Read-Only — Do Not Repeat)"]
        if before_clean:
            ctx_lines.append(f"Preceding: {before_clean}")
        if after_clean:
            ctx_lines.append(f"Following: {after_clean}")
        parts.append("\n".join(ctx_lines))

    if not resolved_aud["is_custom"]:
        audience_block = format_audience_guidance(aud, max_chars=260)
        if audience_block:
            parts.append(f"{audience_block}\n\n{AUDIENCE_PRECEDENCE_NOTE}")

    voice_compact = (voice_profile_text or "").strip()
    if len(voice_compact) > 360:
        voice_compact = voice_compact[:360].rstrip() + "..."
    voice_block = format_voice_profile(voice_compact)
    if voice_block:
        parts.append(voice_block)

    taste_block = format_taste_and_guidance(user_guidance=user_guidance, taste_presets=taste_presets)
    if taste_block:
        parts.append(taste_block)

    craft_targets = build_selection_craft_targets(selection_text, taste_presets=taste_presets)
    if craft_targets:
        parts.append(
            "## Concrete Tightening Targets (Must Satisfy)\n\n"
            + "\n".join(f"- {t}" for t in craft_targets)
        )

    parts.append(f"## Highlighted Selection to Rewrite\n\n{selection_text.strip()}")
    return "\n\n".join(parts)


def build_craft_retry_prompt(
    prompt_text: str,
    previous_candidate: str,
    defects: list[str],
    *,
    audience: str = "peer software engineers",
) -> str:
    """Build a focused, compact repair prompt editing ``previous_candidate`` directly."""
    _ = prompt_text  # Original prompt intentionally omitted to avoid re-anchoring to unfixed prose
    guidance = [
        f"Make a targeted final edit to the draft below for {audience}.",
        "Keep every existing improvement (such as paragraph breaks, code spans, identifiers, numbers, and LaTeX formulas), and fix EVERY remaining issue listed below:",
        *(f"- {d}" for d in defects),
        "- Do NOT invent new APIs, CLI flags, URLs, or facts.",
        "- Return ONLY the revised excerpt with no commentary or outer code fences.",
        "",
        "## Draft to Fix",
        "",
        previous_candidate.strip(),
    ]
    return "\n".join(guidance)


def build_det_retry_prompt(prompt_text: str, blockers: list[str]) -> str:
    """Prepend concise targeted repair directives for deterministic blockers."""
    guidance = [
        "IMPORTANT MECHANICAL FIXES REQUIRED ON THIS RETRY:",
        *(f"- {b}" for b in blockers),
        "- Copy EVERY fenced code block from the source verbatim without editing a single character inside the fence.",
        "- Convert any question-clause headings (`### What...`, `#### How...`) into concise declarative noun-phrase headings.",
        "- Remove ALL HTML comments (`<!-- ... -->`) outside code blocks.",
        "- Preserve the exact canonical `Status:` line if present in the source, and do NOT invent a `Status:` header if absent.",
        "- Preserve `###` subheadings under `##` sections (never flatten `###` into `##` peers).",
        "",
    ]
    return "\n".join(guidance) + "\n" + prompt_text
