"""Grounded rewrite, selection, taste/guidance, and deterministic retry prompt builders."""
from __future__ import annotations

from typing import Iterable

from serving.audiences import format_audience_guidance, resolve_audience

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

    voice_block = format_voice_profile(voice_profile_text)
    if voice_block:
        parts.append(voice_block)

    taste_block = format_taste_and_guidance(user_guidance=user_guidance, taste_presets=taste_presets)
    if taste_block:
        parts.append(taste_block)

    parts.append(f"## Source Proposal\n\n{source_text.strip()}")
    prompt = "\n\n".join(parts)

    if slice_name == "kep_surgical":
        prompt = SURGICAL_PREFIX + "\n\n" + prompt

    return prompt


def _clip_before(text: str, max_chars: int = 1200) -> str:
    s = (text or "").strip()
    if len(s) <= max_chars:
        return s
    return "..." + s[-max_chars:].lstrip()


def _clip_after(text: str, max_chars: int = 1200) -> str:
    s = (text or "").strip()
    if len(s) <= max_chars:
        return s
    return s[:max_chars].rstrip() + "..."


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
            f"Rewrite ONLY the highlighted excerpt in `## Highlighted Selection to Rewrite` for {aud}. "
            "Preserve every technical fact, identifier, code block, CLI flag, number, constraint, "
            "and modality from the highlighted selection."
        )
        aim_line = AIM_BOTH
    else:
        lead_line = (
            f"Rewrite ONLY the highlighted excerpt in `## Highlighted Selection to Rewrite` for {aud}. "
            "Preserve every fact, citation, metric, unit, equation, identifier, code block, "
            "constraint, and qualifier from the highlighted selection."
        )
        aim_line = AIM_AUDIENCE_CALIBRATED

    parts: list[str] = [
        lead_line,
        aim_line,
        GROUNDING_RULE,
        (
            "Output Contract: Return ONLY the rewritten text for the highlighted selection. "
            "Do NOT repeat any text from the surrounding context, do NOT add commentary or "
            "explanations before or after your rewrite, and do NOT wrap the entire answer "
            "in outer markdown code fences."
        ),
    ]

    title_clean = (doc_title or "").strip()
    if title_clean:
        parts.append(f"Document Title: {title_clean}")

    before_clean = _clip_before(surrounding_before)
    after_clean = _clip_after(surrounding_after)
    if before_clean or after_clean:
        ctx_lines = [
            "## Surrounding Context (Read-Only — Do Not Repeat)",
            "",
            "Use this surrounding text ONLY to match terminology, voice, and sentence transitions. "
            "Do not copy or repeat it in your output.",
        ]
        if before_clean:
            ctx_lines.extend(["", "### Preceding Text (Read-Only)", before_clean])
        if after_clean:
            ctx_lines.extend(["", "### Following Text (Read-Only)", after_clean])
        parts.append("\n".join(ctx_lines))

    if not resolved_aud["is_custom"]:
        audience_block = format_audience_guidance(aud)
        if audience_block:
            parts.append(f"{audience_block}\n\n{AUDIENCE_PRECEDENCE_NOTE}")

    voice_block = format_voice_profile(voice_profile_text)
    if voice_block:
        parts.append(voice_block)

    taste_block = format_taste_and_guidance(user_guidance=user_guidance, taste_presets=taste_presets)
    if taste_block:
        parts.append(taste_block)

    parts.append(f"## Highlighted Selection to Rewrite\n\n{selection_text.strip()}")
    return "\n\n".join(parts)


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
