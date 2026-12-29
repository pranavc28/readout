"""Standalone input signal extraction, prose-craft diagnostics, and Markdown section splitter."""
from __future__ import annotations

import re
from typing import Any

from serving.fidelity import (
    BACKTICK_RE,
    BANNED_BUZZWORDS,
    BOLD_LEADIN_BULLET_RE,
    BOLD_PSEUDO_HEADING_RE,
    GENERIC_RECAP_HEADING_RE,
    HEADING_LINE_RE,
    HTML_COMMENT_RE,
    INLINE_ICON_RE,
    NUMBERED_HEADING_RE,
    PIPE_TABLE_RE,
    QUESTION_HEADING_RE,
    SUBTLE_AI_HEDGES_RE,
    URL_RE,
    count_bold_bullet_soup,
    extract_fences,
    extract_proposal_status,
    find_bold_pseudo_headings,
    mask_structured_blocks,
    strip_fences,
    strip_html_comments_outside_fences,
    strip_inline_code,
)

RFC_ADMIN_HEADINGS_RE = re.compile(
    r'^#{1,4}\s+(?:Release Signoff Checklist|Production Readiness Review(?: Questionnaire)?|'
    r'Implementation History|Table of Contents)\b',
    re.M | re.I,
)
RFC_METADATA_HEADER_RE = re.compile(
    r'^\s*[\*\-]\s+(?:Proposal|Authors?|Review\s+Manager)\s*:',
    re.M | re.I,
)
SPEC_HEADING_RE = re.compile(
    r'^#{1,4}\s+.*?\b(?:'
    r'specification|interface|schema|api|parameters?|inputs?|outputs?|endpoints?|'
    r'tools?|resources?|configuration|protocol|reference|types?|flags?|cli|contract|'
    r'payload|request|response|architecture|data\s+model'
    r')\b',
    re.M | re.I,
)
PARAM_SIG_RE = re.compile(
    r'(?:'
    r'`[a-zA-Z_][a-zA-Z0-9_]*\s*:\s*[^`\n]+`|'
    r'\bLiteral\[|'
    r'(?<![\w-])--[a-zA-Z0-9][a-zA-Z0-9._-]+|'
    r'\b(?:GET|POST|PUT|PATCH|DELETE)\s+/[^\s`]+|'
    r'\b[a-zA-Z_][a-zA-Z0-9_]*\([^)\n]{0,60}\)\s*->'
    r')'
)
FENCE_OPEN_RE = re.compile(r'^([ \t]*)(`{3,}|~{3,})(.*)$')
BUZZWORD_SET = frozenset(BANNED_BUZZWORDS)

# Prose-craft & clarity diagnostics constants
LONG_SENTENCE_WORD_LIMIT = 32
DENSE_PARAGRAPH_WORD_LIMIT = 110

WORDY_PHRASES: tuple[str, ...] = (
    "in order to",
    "make use of",
    "makes use of",
    "making use of",
    "has the ability to",
    "have the ability to",
    "provides the ability to",
    "for the purpose of",
    "with respect to",
    "in terms of",
    "due to the fact that",
    "at this point in time",
    "a large number of",
    "a number of",
    "on the other hand",
    "as a matter of fact",
    "in the event that",
    "prior to",
    "subsequent to",
    "is able to",
    "are able to",
    "it is important to",
    "it should be noted",
)

# Sort longest-first so multi-word phrases match before shorter substrings (e.g. "a large number of" before "a number of")
_WORDY_PHRASES_SORTED = sorted(WORDY_PHRASES, key=len, reverse=True)
WORDY_PHRASES_RE = re.compile(
    r"\b(?:"
    + "|".join(r"\s+".join(re.escape(w) for w in phrase.split()) for phrase in _WORDY_PHRASES_SORTED)
    + r")\b",
    re.I,
)

PASSIVE_VOICE_RE = re.compile(
    r"\b(?:is|are|was|were|be|been|being)\s+(?:being\s+)?"
    r"(?:handled|managed|processed|executed|performed|created|generated|stored|passed|"
    r"returned|checked|verified|validated|enforced|applied|used|utilized|called|invoked|"
    r"designed|implemented|triggered|evaluated|computed|routed|rewritten|updated|"
    r"configured|supported|required|expected|considered|determined|maintained)\b(?:\s+by\b)?",
    re.I,
)

VAGUE_QUALIFIERS_RE = re.compile(
    r"\b(?:simply|easily|basically|actually|really|very|quite|somewhat|fairly|rather|"
    r"various|certain|effectively|essentially|virtually)\b",
    re.I,
)

_ABBREV_RE = re.compile(
    r"(?i)\b(?:e\.g\.|i\.e\.|et\s+al\.|"
    r"(?:etc|vs|cf|fig|eq|no|dr|mr|mrs|ms|prof|inc|ltd|corp|approx|est|min|max|ref|sec|vol|st|jr|sr)\.)"
)
_SENTENCE_SPLIT_RE = re.compile(r'(?<=[.!?])(?:["\')\]”’*_`]*)\s+')
_INLINE_MATH_RE = re.compile(r"(?<!\\)\$[^$\n]+?\$")
_MD_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]+\)")
_BULLET_ITEM_RE = re.compile(r"^\s*[-*+]\s+(\S.*)$")
_ORDERED_ITEM_RE = re.compile(r"^\s*\d+[.)]\s+(\S.*)$")
_HR_LINE_RE = re.compile(r"^\s*(?:[-*_]\s*){3,}$")
_BLOCKQUOTE_PREFIX_RE = re.compile(r"^(?:>\s*)+")
_WORD_CHAR_RE = re.compile(r"[A-Za-z0-9]")

_SEVERITY_RANK: dict[str, int] = {"high": 0, "medium": 1, "low": 2}
_KIND_PRIORITY: dict[str, int] = {
    "slop": 0,
    "question_heading": 1,
    "long_sentences": 2,
    "wordy_phrases": 3,
    "dense_paragraphs": 4,
    "passive_voice": 5,
    "vague_qualifiers": 6,
    "bullet_heavy": 7,
    "numbered_heading": 8,
    "agent": 9,
}


def _clip_excerpt(text: str, max_len: int = 1200) -> str:
    s = " ".join((text or "").strip().split())
    if len(s) <= max_len:
        return s
    cut = s[:max_len].rsplit(" ", 1)[0].rstrip(" ,;:")
    return (cut if len(cut) >= 40 else s[:max_len].rstrip()) + "..."


def _count_prose_words(text: str) -> int:
    cleaned = _MD_LINK_RE.sub(r"\1", text)
    cleaned = _INLINE_MATH_RE.sub("MATH", cleaned)
    return sum(1 for tok in cleaned.split() if _WORD_CHAR_RE.search(tok))


def _split_sentences(block: str) -> list[str]:
    """Split a prose block into sentences without breaking on abbreviations, versions, decimals, or paths."""
    raw = " ".join((block or "").strip().split())
    if not raw:
        return []

    placeholders: dict[str, str] = {}

    def _stash(match: re.Match[str]) -> str:
        tok = f"__READOUT_SENTTOK_{len(placeholders)}__"
        placeholders[tok] = match.group(0)
        return tok

    # Protect inline code spans, URLs, and abbreviations before splitting on sentence punctuation
    protected = BACKTICK_RE.sub(_stash, raw)
    protected = URL_RE.sub(_stash, protected)
    protected = _ABBREV_RE.sub(_stash, protected)

    pieces = _SENTENCE_SPLIT_RE.split(protected)
    sentences: list[str] = []
    for piece in pieces:
        restored = piece
        # Restore in reverse order in case of nested matches
        for tok, orig in reversed(list(placeholders.items())):
            if tok in restored:
                restored = restored.replace(tok, orig)
        restored = restored.strip()
        if restored:
            sentences.append(restored)
    return sentences


def _extract_prose_blocks(text: str, *, masked_text: str | None = None) -> dict[str, Any]:
    """Extract table-masked, fence-stripped paragraphs, list items, sentences, and line stats."""
    masked = masked_text if masked_text is not None else mask_structured_blocks(text or "")[0]
    prose = strip_html_comments_outside_fences(strip_fences(masked))

    paragraphs: list[str] = []
    list_items: list[str] = []
    non_heading_lines: list[str] = []
    bullet_lines = 0
    cur_para: list[str] = []

    def _flush_para() -> None:
        if cur_para:
            paragraphs.append(" ".join(cur_para).strip())
            cur_para.clear()

    for raw_line in prose.splitlines():
        stripped = raw_line.strip()
        if not stripped:
            _flush_para()
            continue
        if HEADING_LINE_RE.match(raw_line) or _HR_LINE_RE.match(raw_line):
            _flush_para()
            continue

        # Strip optional blockquote prefix for prose analysis
        line_unquoted = _BLOCKQUOTE_PREFIX_RE.sub("", raw_line) if stripped.startswith(">") else raw_line
        stripped_unquoted = line_unquoted.strip()
        if not stripped_unquoted:
            _flush_para()
            continue

        non_heading_lines.append(stripped_unquoted)

        m_bullet = _BULLET_ITEM_RE.match(line_unquoted)
        if m_bullet:
            _flush_para()
            bullet_lines += 1
            list_items.append(m_bullet.group(1).strip())
            continue

        m_ord = _ORDERED_ITEM_RE.match(line_unquoted)
        if m_ord:
            _flush_para()
            list_items.append(m_ord.group(1).strip())
            continue

        cur_para.append(stripped_unquoted)

    _flush_para()

    sentences: list[str] = []
    for blk in paragraphs:
        sentences.extend(_split_sentences(blk))
    for item in list_items:
        sentences.extend(_split_sentences(item))

    prose_lines = len(non_heading_lines)
    bullet_ratio = round(bullet_lines / prose_lines, 3) if prose_lines > 0 else 0.0
    body_prose = "\n".join(non_heading_lines)
    body_prose_no_code = _MD_LINK_RE.sub(r"\1", strip_inline_code(body_prose))

    return {
        "prose": prose,
        "body_prose": body_prose,
        "body_prose_no_code": body_prose_no_code,
        "paragraphs": paragraphs,
        "list_items": list_items,
        "sentences": sentences,
        "bullet_lines": bullet_lines,
        "prose_lines": prose_lines,
        "bullet_ratio": bullet_ratio,
    }


def _find_sentence_excerpt(sentences: list[str], pattern: re.Pattern[str]) -> str:
    for sent in sentences:
        clean = _MD_LINK_RE.sub(r"\1", strip_inline_code(sent))
        if pattern.search(clean):
            return _clip_excerpt(sent)
    return ""


def _find_all_sentence_excerpts(
    sentences: list[str],
    pattern: re.Pattern[str],
    limit: int = 8,
) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for sent in sentences:
        clean = _MD_LINK_RE.sub(r"\1", strip_inline_code(sent))
        if pattern.search(clean):
            clipped = _clip_excerpt(sent)
            if clipped and clipped not in seen:
                seen.add(clipped)
                out.append(clipped)
                if len(out) >= limit:
                    break
    return out


def _unique_ordered_matches(pattern: re.Pattern[str], text: str) -> tuple[int, list[str]]:
    count = 0
    seen: set[str] = set()
    unique: list[str] = []
    for m in pattern.finditer(text):
        count += 1
        norm = " ".join(m.group(0).strip().lower().split())
        if norm and norm not in seen:
            seen.add(norm)
            unique.append(norm)
    return count, unique


def analyze_prose_craft(
    text: str,
    *,
    masked_text: str | None = None,
    _blocks: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run fast (<5 ms), deterministic prose-craft and clarity analyzers on table-masked prose."""
    blocks = _blocks if _blocks is not None else _extract_prose_blocks(text, masked_text=masked_text)
    prose = blocks["prose"]
    body_no_code = blocks["body_prose_no_code"]
    paragraphs: list[str] = blocks["paragraphs"]
    sentences: list[str] = blocks["sentences"]

    # 1. Long sentences (> 32 words)
    long_sents: list[tuple[int, str]] = []
    for sent in sentences:
        wc = _count_prose_words(sent)
        if wc > LONG_SENTENCE_WORD_LIMIT:
            long_sents.append((wc, sent))
    long_sents.sort(key=lambda pair: pair[0], reverse=True)
    long_max_words = long_sents[0][0] if long_sents else 0
    long_excerpt = _clip_excerpt(long_sents[0][1]) if long_sents else ""
    long_samples = [_clip_excerpt(s) for _, s in long_sents[:3]]
    long_excerpts = [_clip_excerpt(s) for _, s in long_sents[:8]]

    # 2. Wordy phrases
    wordy_count, wordy_matches = _unique_ordered_matches(WORDY_PHRASES_RE, body_no_code)
    wordy_excerpts = _find_all_sentence_excerpts(sentences, WORDY_PHRASES_RE, limit=8) if wordy_count else []
    wordy_excerpt = wordy_excerpts[0] if wordy_excerpts else ""

    # 3. Passive voice
    passive_count, passive_matches = _unique_ordered_matches(PASSIVE_VOICE_RE, body_no_code)
    passive_excerpts = _find_all_sentence_excerpts(sentences, PASSIVE_VOICE_RE, limit=8) if passive_count else []
    passive_excerpt = passive_excerpts[0] if passive_excerpts else ""

    # 4. Dense paragraphs (> 110 words, non-heading, non-list, non-code)
    dense_paras: list[tuple[int, str]] = []
    for para in paragraphs:
        wc = _count_prose_words(para)
        if wc > DENSE_PARAGRAPH_WORD_LIMIT:
            dense_paras.append((wc, para))
    dense_paras.sort(key=lambda pair: pair[0], reverse=True)
    dense_max_words = dense_paras[0][0] if dense_paras else 0
    dense_excerpt = _clip_excerpt(dense_paras[0][1]) if dense_paras else ""
    dense_excerpts = [_clip_excerpt(p) for _, p in dense_paras[:8]]

    # 5. Vague qualifiers
    qual_count, qual_matches = _unique_ordered_matches(VAGUE_QUALIFIERS_RE, body_no_code)
    qual_excerpts = _find_all_sentence_excerpts(sentences, VAGUE_QUALIFIERS_RE, limit=8) if qual_count else []
    qual_excerpt = qual_excerpts[0] if qual_excerpts else ""

    # 6. Question headings & numbered headings
    q_headings = [m.group(0).strip() for m in QUESTION_HEADING_RE.finditer(prose)]
    num_headings = [m.group(0).strip() for m in NUMBERED_HEADING_RE.finditer(prose)]

    return {
        "long_sentences": {
            "count": len(long_sents),
            "max_words": long_max_words,
            "excerpt": long_excerpt,
            "samples": long_samples,
            "excerpts": long_excerpts,
        },
        "wordy_phrases": {
            "count": wordy_count,
            "matches": wordy_matches,
            "excerpt": wordy_excerpt,
            "excerpts": wordy_excerpts,
        },
        "passive_voice": {
            "count": passive_count,
            "matches": passive_matches,
            "excerpt": passive_excerpt,
            "excerpts": passive_excerpts,
        },
        "dense_paragraphs": {
            "count": len(dense_paras),
            "max_words": dense_max_words,
            "excerpt": dense_excerpt,
            "excerpts": dense_excerpts,
        },
        "vague_qualifiers": {
            "count": qual_count,
            "matches": qual_matches,
            "excerpt": qual_excerpt,
            "excerpts": qual_excerpts,
        },
        "bullet_ratio": blocks["bullet_ratio"],
        "bullet_lines": blocks["bullet_lines"],
        "prose_lines": blocks["prose_lines"],
        "question_headings": {
            "count": len(q_headings),
            "matches": q_headings,
        },
        "numbered_headings": {
            "count": len(num_headings),
            "matches": num_headings,
        },
    }


def compute_prose_slop(text: str, *, masked_text: str | None = None) -> float:
    """Compute standalone prose slop score after masking structured tables/Mermaid blocks."""
    masked = masked_text if masked_text is not None else mask_structured_blocks(text)[0]
    prose = strip_fences(masked)
    prose_no_code = strip_inline_code(prose)

    bold_pseudo = len(find_bold_pseudo_headings(prose))
    bold_bullets = count_bold_bullet_soup(prose)
    subtle_hedges = len(SUBTLE_AI_HEDGES_RE.findall(prose_no_code))
    recap_headings = len(GENERIC_RECAP_HEADING_RE.findall(prose))
    words_list = re.findall(r'[a-z-]+', prose_no_code.lower())
    buzz_unique = sorted({w for w in words_list if w in BUZZWORD_SET})
    buzz_density = (1000.0 * sum(1 for w in words_list if w in BUZZWORD_SET) / max(1, len(words_list))) if words_list else 0.0
    buzz_term = 0.25 * min(len(buzz_unique), 5) if buzz_density >= 1.0 else 0.0

    score = (
        0.35 * min(bold_pseudo, 4)
        + 0.15 * max(0, bold_bullets - 3)
        + 0.18 * min(subtle_hedges, 6)
        + (0.5 if recap_headings > 0 else 0.0)
        + buzz_term
    )
    return round(score, 3)


def _compute_s_ai_masked(masked_text: str) -> float:
    """Fast S_ai-only score on already-masked Markdown (avoids re-running prose craft)."""
    prose = strip_fences(masked_text)
    prose_no_code = strip_inline_code(prose)
    words_tokens = re.findall(r'[a-z-]+', prose_no_code.lower())

    bold_pseudo = len(find_bold_pseudo_headings(prose))
    bold_bullets = count_bold_bullet_soup(prose)
    subtle_hedges = len(SUBTLE_AI_HEDGES_RE.findall(prose_no_code))
    recap_headings = len(GENERIC_RECAP_HEADING_RE.findall(prose))
    has_pipe_table = bool(PIPE_TABLE_RE.search(prose))
    has_inline_icons = bool(INLINE_ICON_RE.search(prose_no_code))
    buzz_count = sum(1 for w in words_tokens if w in BUZZWORD_SET)
    buzz_density = (1000.0 * buzz_count / max(1, len(words_tokens))) if words_tokens else 0.0

    return round(
        0.35 * min(bold_pseudo, 4)
        + 0.15 * max(0, bold_bullets - 3)
        + 0.25 * min(subtle_hedges, 6)
        + (0.50 if recap_headings > 0 else 0.0)
        + (0.40 if has_pipe_table else 0.0)
        + (0.30 if has_inline_icons else 0.0)
        + (0.25 * min(buzz_count, 5) if buzz_density >= 1.0 else 0.0),
        3,
    )


def compute_voice_directness(
    raw_text: str,
    *,
    masked_text: str | None = None,
    prose_craft: dict[str, Any] | None = None,
) -> float:
    """Compute Readout's 0-100 Voice Directness score combining anti-slop and prose tightness."""
    if not (raw_text or "").strip():
        return 100.0

    masked = masked_text if masked_text is not None else mask_structured_blocks(raw_text)[0]
    s_ai_masked = _compute_s_ai_masked(masked)
    craft = prose_craft if prose_craft is not None else analyze_prose_craft(raw_text, masked_text=masked)

    s_tight_raw = (
        0.08 * int(craft["long_sentences"]["count"])
        + 0.10 * int(craft["wordy_phrases"]["count"])
        + 0.06 * int(craft["passive_voice"]["count"])
        + 0.12 * int(craft["dense_paragraphs"]["count"])
        + 0.05 * int(craft["vague_qualifiers"]["count"])
    )
    s_tight = min(3.5, round(s_tight_raw, 4))
    return round(100.0 / (1.0 + 0.55 * s_ai_masked + 0.25 * s_tight), 1)


def score_input_signals(text: str) -> dict[str, Any]:
    """Compute standalone AI, RFC-restraint, technical-spec, and prose-craft signals on input Markdown."""
    prose = strip_fences(text)
    prose_no_code = strip_inline_code(prose)
    words_tokens = re.findall(r'[a-z-]+', prose_no_code.lower())
    total_words = len(text.split())
    prose_words = max(1, len(prose.split()))

    flags: list[str] = []

    # 1. Structural & lexical AI signals (S_ai)
    bold_pseudo = len(find_bold_pseudo_headings(prose))
    bold_bullets = count_bold_bullet_soup(prose)
    subtle_hedges = len(SUBTLE_AI_HEDGES_RE.findall(prose_no_code))
    recap_headings = len(GENERIC_RECAP_HEADING_RE.findall(prose))
    has_pipe_table = bool(PIPE_TABLE_RE.search(prose))
    has_inline_icons = bool(INLINE_ICON_RE.search(prose_no_code))

    buzz_hits = [w for w in words_tokens if w in BUZZWORD_SET]
    buzz_count = len(buzz_hits)
    buzz_unique = sorted(set(buzz_hits))
    buzz_density = (1000.0 * buzz_count / max(1, len(words_tokens))) if words_tokens else 0.0

    bold_pseudo_score = 0.35 * min(bold_pseudo, 4)
    bold_bullet_score = 0.15 * max(0, bold_bullets - 3)
    hedge_score = 0.25 * min(subtle_hedges, 6)
    recap_score = 0.50 if recap_headings > 0 else 0.0
    table_score = 0.40 if has_pipe_table else 0.0
    icon_score = 0.30 if has_inline_icons else 0.0
    buzz_score = 0.25 * min(buzz_count, 5) if buzz_density >= 1.0 else 0.0

    lex_hits = subtle_hedges + recap_headings + (1 if (buzz_count > 0 and buzz_density >= 1.5) else 0)
    s_ai = round(
        bold_pseudo_score
        + bold_bullet_score
        + hedge_score
        + recap_score
        + table_score
        + icon_score
        + buzz_score,
        3,
    )

    standalone_slop_score = round(
        0.35 * min(bold_pseudo, 4)
        + 0.15 * max(0, bold_bullets - 3)
        + 0.18 * min(subtle_hedges, 6)
        + (0.5 if has_pipe_table else 0.0)
        + (0.5 if recap_headings > 0 else 0.0)
        + (0.25 * len(buzz_unique) if buzz_density >= 1.0 else 0.0),
        3,
    )
    masked_text, _ = mask_structured_blocks(text)
    prose_slop = compute_prose_slop(text, masked_text=masked_text)
    prose_craft = analyze_prose_craft(text, masked_text=masked_text)

    if bold_pseudo:
        flags.append(f'bold_pseudo_headings:{bold_pseudo}')
    if bold_bullets >= 4:
        flags.append(f'bold_bullets:{bold_bullets}')
    if subtle_hedges:
        flags.append(f'subtle_hedges:{subtle_hedges}')
    if recap_headings:
        flags.append('generic_recap_heading')
    if has_pipe_table:
        flags.append('pipe_table')
    if has_inline_icons:
        flags.append('inline_icons')
    if buzz_count and buzz_density >= 1.0:
        flags.append(f'buzzwords:{len(buzz_unique)}')

    # 2. Human-RFC restraint signals (S_rfc)
    has_html_comments = bool(HTML_COMMENT_RE.search(prose_no_code))
    has_admin_headings = bool(RFC_ADMIN_HEADINGS_RE.search(prose))
    opening_block = '\n'.join(prose.splitlines()[:35])
    has_rfc_metadata = bool(RFC_METADATA_HEADER_RE.search(opening_block))

    s_rfc = 0.0
    if has_html_comments:
        s_rfc += 0.50
        flags.append('rfc_html_comments')
    if has_admin_headings:
        s_rfc += 0.40
        flags.append('rfc_admin_headings')
    if has_rfc_metadata and lex_hits == 0:
        s_rfc += 0.30
        flags.append('rfc_metadata_header')
    s_rfc = round(s_rfc, 3)

    # 3. Technical specification / API density signals (S_spec)
    backtick_tokens = BACKTICK_RE.findall(prose)
    bt_per_100w = 100.0 * len(backtick_tokens) / prose_words
    bt_score = min(1.0, bt_per_100w / 8.0) * 0.40

    fence_count = len(extract_fences(text))
    fence_score = min(fence_count, 3) * 0.20

    param_sigs = PARAM_SIG_RE.findall(prose)
    param_score = min(len(param_sigs), 6) * 0.08

    has_spec_heading = bool(SPEC_HEADING_RE.search(prose))
    spec_heading_score = 0.30 if has_spec_heading else 0.0

    s_spec = round(bt_score + fence_score + param_score + spec_heading_score, 3)
    if s_spec >= 0.85:
        flags.append('high_spec_density')

    return {
        'words': total_words,
        'S_ai': s_ai,
        'S_rfc': s_rfc,
        'S_spec': s_spec,
        'lex_hits': lex_hits,
        'standalone_slop_score': standalone_slop_score,
        'prose_slop': prose_slop,
        'flags': flags,
        'prose_craft': prose_craft,
        'details': {
            'bold_pseudo_headings': bold_pseudo,
            'bold_leadin_bullets': bold_bullets,
            'subtle_ai_hedges': subtle_hedges,
            'generic_recap_headings': recap_headings,
            'has_pipe_table': has_pipe_table,
            'has_inline_icons': has_inline_icons,
            'buzzwords': buzz_unique,
            'buzz_density_per_1k': round(buzz_density, 2),
            'backtick_count': len(backtick_tokens),
            'backticks_per_100w': round(bt_per_100w, 2),
            'code_fence_count': fence_count,
            'param_sig_count': len(param_sigs),
            'has_spec_heading': has_spec_heading,
            'headings_count': len(HEADING_LINE_RE.findall(prose)),
            'long_sentences': prose_craft['long_sentences']['count'],
            'wordy_phrases': prose_craft['wordy_phrases']['count'],
            'passive_voice': prose_craft['passive_voice']['count'],
            'dense_paragraphs': prose_craft['dense_paragraphs']['count'],
            'vague_qualifiers': prose_craft['vague_qualifiers']['count'],
            'bullet_ratio': prose_craft['bullet_ratio'],
        },
    }


def _quote_examples(items: list[str], limit: int = 4) -> str:
    return ", ".join(f'"{x}"' for x in items[:limit])


def build_unit_suggestions(
    text: str,
    *,
    sec_idx: int | None = None,
    heading: str = "Document",
    id_prefix: str | None = None,
    prose_craft: dict[str, Any] | None = None,
    prose_slop: float | None = None,
) -> list[dict[str, Any]]:
    """Build deterministic tightening suggestions for a single section or prose unit."""
    if not (text or "").strip():
        return []

    prefix = id_prefix or (f"sec_{sec_idx}" if sec_idx is not None else "doc")
    masked, _ = mask_structured_blocks(text)
    blocks = _extract_prose_blocks(text, masked_text=masked)
    prose = blocks["prose"]
    prose_no_code = strip_inline_code(prose)
    craft = prose_craft if prose_craft is not None else analyze_prose_craft(text, masked_text=masked, _blocks=blocks)
    sentences: list[str] = blocks["sentences"]

    suggestions: list[dict[str, Any]] = []

    # 1. AI slop signals (hedges, buzzwords, bold-leadin bullet soup, bold pseudo-headings, recap headings)
    hedge_count, hedge_matches = _unique_ordered_matches(SUBTLE_AI_HEDGES_RE, prose_no_code)
    bold_pseudo_lines = find_bold_pseudo_headings(prose)
    bold_pseudo = len(bold_pseudo_lines)
    bold_bullets = len(BOLD_LEADIN_BULLET_RE.findall(prose))
    recap_matches = [m.group(0).strip() for m in GENERIC_RECAP_HEADING_RE.finditer(prose)]
    words_tokens = re.findall(r"[a-z-]+", prose_no_code.lower())
    buzz_unique = sorted({w for w in words_tokens if w in BUZZWORD_SET})
    unit_prose_slop = prose_slop if prose_slop is not None else compute_prose_slop(text, masked_text=masked)

    slop_parts: list[str] = []
    if hedge_count:
        slop_parts.append(f"AI hedges ({_quote_examples(hedge_matches, 3)})")
    if buzz_unique:
        slop_parts.append(f"buzzwords ({_quote_examples(buzz_unique, 4)})")
    if bold_bullets >= 4:
        slop_parts.append(f"{bold_bullets} bold-leadin bullets")
    if bold_pseudo:
        slop_parts.append(f"{bold_pseudo} bold pseudo-heading{'s' if bold_pseudo != 1 else ''}")
    if recap_matches:
        slop_parts.append(f'generic recap heading ({_quote_examples(recap_matches, 2)})')

    if slop_parts:
        slop_sev = (
            "high"
            if (unit_prose_slop >= 0.75 or hedge_count >= 2 or bold_bullets >= 4 or len(buzz_unique) >= 2 or recap_matches)
            else "medium"
        )
        slop_excerpt = ""
        if hedge_count:
            slop_excerpt = _find_sentence_excerpt(sentences, SUBTLE_AI_HEDGES_RE)
        if not slop_excerpt and buzz_unique:
            buzz_re = re.compile(r"\b(?:" + "|".join(re.escape(w) for w in buzz_unique) + r")\b", re.I)
            slop_excerpt = _find_sentence_excerpt(sentences, buzz_re)
        if not slop_excerpt and bold_pseudo_lines:
            slop_excerpt = _clip_excerpt(bold_pseudo_lines[0])
        if not slop_excerpt and bold_bullets >= 4:
            m_bb = BOLD_LEADIN_BULLET_RE.search(prose)
            if m_bb:
                line_start = prose.rfind("\n", 0, m_bb.start()) + 1
                line_end = prose.find("\n", m_bb.end())
                slop_excerpt = _clip_excerpt(prose[line_start : (line_end if line_end != -1 else len(prose))])
        if not slop_excerpt and recap_matches:
            slop_excerpt = recap_matches[0]

        if bold_bullets >= 4 and not hedge_count and not buzz_unique:
            slop_title = f"De-bullet {bold_bullets} bold-leadin items into prose"
        elif recap_matches and not hedge_count and not buzz_unique:
            slop_title = "Cut generic recap framing"
        else:
            slop_title = "Strip AI framing and filler"

        suggestions.append(
            {
                "id": f"{prefix}_slop",
                "sec_idx": sec_idx,
                "heading": heading,
                "severity": slop_sev,
                "kind": "slop",
                "title": slop_title,
                "detail": f"Found {', '.join(slop_parts)} — rewrite into direct peer engineering prose.",
                "suggested_note": (
                    "Strip AI hedges, buzzwords, bold-leadin bullet soup, and recap framing; "
                    "rewrite into direct, concrete engineering prose while preserving every technical fact."
                ),
                "excerpt": slop_excerpt,
            }
        )

    # 2. Question headings
    q_info = craft["question_headings"]
    if q_info["count"] > 0:
        n = int(q_info["count"])
        suggestions.append(
            {
                "id": f"{prefix}_question_heading",
                "sec_idx": sec_idx,
                "heading": heading,
                "severity": "high",
                "kind": "question_heading",
                "title": f"Rewrite {n} question heading{'s' if n != 1 else ''} as noun phrase{'s' if n != 1 else ''}",
                "detail": (
                    f"Found {_quote_examples(q_info['matches'], 3)} — convert question-clause headings "
                    "into concise declarative noun phrases."
                ),
                "suggested_note": (
                    "Convert question headings (Why/How/What...) into concise declarative noun-phrase headings."
                ),
                "excerpt": q_info["matches"][0],
                "excerpts": list(q_info["matches"][:8]),
            }
        )

    # 2b. Numbered headings (e.g. `## 1. Context` -> `## Context`)
    nh_info = craft["numbered_headings"]
    if nh_info["count"] > 0:
        n = int(nh_info["count"])
        suggestions.append(
            {
                "id": f"{prefix}_numbered_heading",
                "sec_idx": sec_idx,
                "heading": heading,
                "severity": "low",
                "kind": "numbered_heading",
                "title": f"Remove numbering from {n} heading{'s' if n != 1 else ''}",
                "detail": (
                    f"Found {_quote_examples(nh_info['matches'], 3)} — drop unnecessary leading numbers "
                    "so headings read cleanly."
                ),
                "suggested_note": (
                    "Remove the leading section number prefix (e.g. '1. ', '2.1 ') from the heading "
                    "while keeping the heading level (`##`/`###`/`####`) and wording intact."
                ),
                "excerpt": nh_info["matches"][0],
                "excerpts": list(nh_info["matches"][:8]),
            }
        )

    # 3. Long sentences (> 32 words)
    ls = craft["long_sentences"]
    if ls["count"] > 0:
        n = int(ls["count"])
        max_w = int(ls["max_words"])
        sev = "high" if (n >= 3 or max_w >= 48) else "medium"
        suggestions.append(
            {
                "id": f"{prefix}_long_sentences",
                "sec_idx": sec_idx,
                "heading": heading,
                "severity": sev,
                "kind": "long_sentences",
                "title": f"Split {n} long sentence{'s' if n != 1 else ''} (>{LONG_SENTENCE_WORD_LIMIT}w)",
                "detail": (
                    f"Longest sentence runs {max_w} words. Split multi-clause sentences into shorter, "
                    "single-idea statements for faster scanning."
                ),
                "suggested_note": (
                    f"Break every sentence over {LONG_SENTENCE_WORD_LIMIT} words into two shorter, "
                    "separate sentences (each strictly <= 26 words, separated by a period) without "
                    "dropping any technical constraints, identifiers, or numbers."
                ),
                "excerpt": ls["excerpt"],
                "excerpts": list(ls.get("excerpts") or ([ls["excerpt"]] if ls["excerpt"] else [])),
            }
        )

    # 4. Wordy phrases
    wp = craft["wordy_phrases"]
    if wp["count"] > 0:
        n = int(wp["count"])
        sev = "medium" if n >= 2 else "low"
        examples = _quote_examples(wp["matches"], 4)
        suggestions.append(
            {
                "id": f"{prefix}_wordy_phrases",
                "sec_idx": sec_idx,
                "heading": heading,
                "severity": sev,
                "kind": "wordy_phrases",
                "title": f"Trim {n} wordy phrase{'s' if n != 1 else ''}",
                "detail": f"Found {examples} — replace with direct verbs and tighter prepositions.",
                "suggested_note": (
                    f"Replace wordy filler phrases ({', '.join(wp['matches'][:4])}) with concise, direct verbs."
                ),
                "excerpt": wp["excerpt"],
                "excerpts": list(wp.get("excerpts") or ([wp["excerpt"]] if wp["excerpt"] else [])),
            }
        )

    # 5. Dense paragraphs (> 110 words)
    dp = craft["dense_paragraphs"]
    if dp["count"] > 0:
        n = int(dp["count"])
        max_w = int(dp["max_words"])
        sev = "medium" if (n >= 2 or max_w >= 150) else "low"
        suggestions.append(
            {
                "id": f"{prefix}_dense_paragraphs",
                "sec_idx": sec_idx,
                "heading": heading,
                "severity": sev,
                "kind": "dense_paragraphs",
                "title": f"Break up {n} dense paragraph{'s' if n != 1 else ''} (>{DENSE_PARAGRAPH_WORD_LIMIT}w)",
                "detail": (
                    f"Longest paragraph is {max_w} words. Split into focused paragraphs and lead each "
                    "with the core technical claim."
                ),
                "suggested_note": (
                    f"Split dense paragraphs (>{DENSE_PARAGRAPH_WORD_LIMIT} words) into tighter, "
                    "single-topic paragraphs that lead with the main technical point."
                ),
                "excerpt": dp["excerpt"],
                "excerpts": list(dp.get("excerpts") or ([dp["excerpt"]] if dp["excerpt"] else [])),
            }
        )

    # 6. Passive voice constructions
    pv = craft["passive_voice"]
    if pv["count"] > 0:
        n = int(pv["count"])
        sev = "medium" if n >= 3 else "low"
        examples = _quote_examples(pv["matches"], 4)
        suggestions.append(
            {
                "id": f"{prefix}_passive_voice",
                "sec_idx": sec_idx,
                "heading": heading,
                "severity": sev,
                "kind": "passive_voice",
                "title": f"Flip {n} passive construction{'s' if n != 1 else ''} to active voice",
                "detail": f"Found {examples} — name the acting component or caller explicitly.",
                "suggested_note": (
                    f"Rewrite passive constructions ({', '.join(pv['matches'][:4])}) in active voice, "
                    "explicitly naming the component or caller performing each action."
                ),
                "excerpt": pv["excerpt"],
                "excerpts": list(pv.get("excerpts") or ([pv["excerpt"]] if pv["excerpt"] else [])),
            }
        )

    # 7. Vague qualifiers
    vq = craft["vague_qualifiers"]
    if vq["count"] > 0:
        n = int(vq["count"])
        sev = "medium" if n >= 3 else "low"
        examples = _quote_examples(vq["matches"], 5)
        suggestions.append(
            {
                "id": f"{prefix}_vague_qualifiers",
                "sec_idx": sec_idx,
                "heading": heading,
                "severity": sev,
                "kind": "vague_qualifiers",
                "title": f"Cut {n} vague qualifier{'s' if n != 1 else ''}",
                "detail": f"Found softeners ({examples}) — drop filler adverbs or replace with concrete bounds.",
                "suggested_note": (
                    f"Remove vague qualifiers ({', '.join(vq['matches'][:5])}) and state the concrete "
                    "behavior or constraint directly."
                ),
                "excerpt": vq["excerpt"],
                "excerpts": list(vq.get("excerpts") or ([vq["excerpt"]] if vq["excerpt"] else [])),
            }
        )

    # 8. Bullet-heavy prose sections
    bullet_lines = int(craft["bullet_lines"])
    prose_lines = int(craft["prose_lines"])
    bullet_ratio = float(craft["bullet_ratio"])
    if bullet_lines >= 5 and bullet_ratio >= 0.65:
        pct = int(round(bullet_ratio * 100))
        sev = "medium" if (bullet_lines >= 8 and bullet_ratio >= 0.80) else "low"
        bullet_excerpt = _clip_excerpt(blocks["list_items"][0]) if blocks["list_items"] else ""
        suggestions.append(
            {
                "id": f"{prefix}_bullet_heavy",
                "sec_idx": sec_idx,
                "heading": heading,
                "severity": sev,
                "kind": "bullet_heavy",
                "title": f"Tighten bullet-heavy section ({pct}% bullets)",
                "detail": (
                    f"{bullet_lines} of {prose_lines} prose lines are bullets. Synthesize narrative items "
                    "into cohesive prose while keeping true enumerations compact."
                ),
                "suggested_note": (
                    "Convert narrative bullet lists into cohesive engineering prose while keeping genuine "
                    "parameter or failure-mode enumerations concise."
                ),
                "excerpt": bullet_excerpt,
            }
        )

    suggestions.sort(
        key=lambda item: (
            _SEVERITY_RANK.get(item["severity"], 9),
            _KIND_PRIORITY.get(item["kind"], 99),
            item["sec_idx"] if item["sec_idx"] is not None else -1,
        )
    )
    return suggestions


def build_tightening_suggestions(markdown: str) -> list[dict[str, Any]]:
    """Build prioritized per-section and document-wide tightening suggestions (<5 ms, zero LLM)."""
    if not (markdown or "").strip():
        return []

    title_line, preamble, _status_line, raw_sections = split_document(markdown)
    all_suggestions: list[dict[str, Any]] = []

    if raw_sections:
        if preamble and len(preamble.split()) >= 12:
            all_suggestions.extend(
                build_unit_suggestions(
                    preamble,
                    sec_idx=None,
                    heading=title_line.lstrip("#").strip() or "Document",
                    id_prefix="doc",
                )
            )
        for idx, (heading, sec_text) in enumerate(raw_sections):
            all_suggestions.extend(
                build_unit_suggestions(
                    sec_text,
                    sec_idx=idx,
                    heading=heading,
                    id_prefix=f"sec_{idx}",
                )
            )
    else:
        fallback_heading = title_line.lstrip("#").strip() or "Document"
        all_suggestions.extend(
            build_unit_suggestions(
                markdown.strip(),
                sec_idx=0,
                heading=fallback_heading,
                id_prefix="sec_0",
            )
        )

    all_suggestions.sort(
        key=lambda item: (
            _SEVERITY_RANK.get(item["severity"], 9),
            _KIND_PRIORITY.get(item["kind"], 99),
            item["sec_idx"] if item["sec_idx"] is not None else -1,
        )
    )
    return all_suggestions


def split_document(markdown: str) -> tuple[str, str, str | None, list[tuple[str, str]]]:
    """Split Markdown into ``(title_line, preamble, status_line, sections)``.

    - Preserves inline code in headings and section text verbatim.
    - Ignores ``#`` / ``##`` lines occurring inside fenced code blocks.
    - ``sections`` is a list of ``(heading_text, full_section_markdown)`` tuples for each
      top-level ``## `` section, or ``[]`` when the document has no ``## `` headings.
    """
    status_info = extract_proposal_status(markdown)
    status_line = f"Status: {status_info['raw']}" if status_info else None

    lines = markdown.splitlines()
    title_line = ''
    title_idx: int | None = None
    preamble_lines: list[str] = []
    sections: list[tuple[str, str]] = []

    in_fence = False
    fence_char = ''
    fence_len = 0

    cur_heading: str | None = None
    cur_sec_lines: list[str] = []

    for idx, line in enumerate(lines):
        stripped = line.strip()

        # Track fenced code blocks so `#` / `##` comments inside code never trigger splits
        if not in_fence:
            m_open = FENCE_OPEN_RE.match(line)
            if m_open:
                in_fence = True
                fence_char = m_open.group(2)[0]
                fence_len = len(m_open.group(2))
        else:
            if stripped and set(stripped) == {fence_char} and len(stripped) >= fence_len:
                in_fence = False
                fence_char = ''
                fence_len = 0

        if not in_fence:
            # Detect first H1 before any H2
            if cur_heading is None and title_idx is None and line.startswith('# ') and not line.startswith('## '):
                title_line = line.strip()
                title_idx = idx
                continue

            # Detect H2 boundary
            if line.startswith('## ') and not line.startswith('### '):
                if cur_heading is not None:
                    sections.append((cur_heading, '\n'.join(cur_sec_lines).strip()))
                cur_heading = line[3:].strip()
                cur_sec_lines = [line]
                continue

        if cur_heading is None:
            preamble_lines.append(line)
        else:
            cur_sec_lines.append(line)

    if cur_heading is not None:
        sections.append((cur_heading, '\n'.join(cur_sec_lines).strip()))

    preamble = '\n'.join(preamble_lines).strip()
    return title_line, preamble, status_line, sections
