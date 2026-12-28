"""Standalone input signal extraction and Markdown document section splitter."""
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
    PIPE_TABLE_RE,
    SUBTLE_AI_HEDGES_RE,
    extract_fences,
    extract_proposal_status,
    mask_structured_blocks,
    strip_fences,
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


def compute_prose_slop(text: str) -> float:
    """Compute standalone prose slop score after masking structured tables/Mermaid blocks."""
    masked, _ = mask_structured_blocks(text)
    prose = strip_fences(masked)
    prose_no_code = strip_inline_code(prose)

    bold_pseudo = len(BOLD_PSEUDO_HEADING_RE.findall(prose))
    bold_bullets = len(BOLD_LEADIN_BULLET_RE.findall(prose))
    subtle_hedges = len(SUBTLE_AI_HEDGES_RE.findall(prose))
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


def score_input_signals(text: str) -> dict[str, Any]:
    """Compute standalone AI, RFC-restraint, and technical-spec signals on input Markdown."""
    prose = strip_fences(text)
    prose_no_code = strip_inline_code(prose)
    words_tokens = re.findall(r'[a-z-]+', prose_no_code.lower())
    total_words = len(text.split())
    prose_words = max(1, len(prose.split()))

    flags: list[str] = []

    # 1. Structural & lexical AI signals (S_ai)
    bold_pseudo = len(BOLD_PSEUDO_HEADING_RE.findall(prose))
    bold_bullets = len(BOLD_LEADIN_BULLET_RE.findall(prose))
    subtle_hedges = len(SUBTLE_AI_HEDGES_RE.findall(prose))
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
    prose_slop = compute_prose_slop(text)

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
        },
    }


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
