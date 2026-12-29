"""Self-contained deterministic fidelity checker, retry loop, and structured-block masking.

Matches the hard fidelity and editorial hygiene checks in ``training/fidelity_checks.py``
with:
- Inline-backtick exclusion for ``INLINE_ICON_RE`` and ``HTML_COMMENT_RE``.
- Empty-output guard in ``apply_det_verify_and_retry`` so a 0-word retry never overwrites
  non-empty output.
- Mermaid diagram and Markdown pipe-table masking/restoration (using ``[ \\t:|-]+`` on the
  separator row so table boundaries never match across blank lines).
- Numbered ``##`` heading preservation (using safe string concatenation rather than regex
  backreference expansion).
"""
from __future__ import annotations

import hashlib
import re
from typing import Any, Callable

FENCE_RE = re.compile(r'^(`{3,}|~{3,})([^\n]*)\n(.*?)\n\1[ \t]*$', re.M | re.S)
KEP_SE_RE = re.compile(r'\b(?:KEP|SE)-\d{3,4}\b')
URL_RE = re.compile(r'https?://[^\s)>\]"\'`]+')
FLAG_RE = re.compile(r'(?<![\w-])(--[a-zA-Z0-9][a-zA-Z0-9._-]*)')
BACKTICK_RE = re.compile(r'`([^`\n]+)`')
INLINE_ICON_RE = re.compile(r'[✅❌🛑⚠️✔✘🔴🟢🟡]')
QUESTION_HEADING_RE = re.compile(r'^#{1,6}\s+(?:Why|How|Which|Where|When|What)\b', re.M)
PIPE_TABLE_RE = re.compile(r'^[ \t]*\|.*\|[ \t]*\n[ \t]*\|(?=[ \t:|-]*-)[ \t:|-]+\|[ \t]*$', re.M)
PIPE_TABLE_BLOCK_RE = re.compile(
    r'^[ \t]*\|[^\n]*\|[ \t]*\n'
    r'[ \t]*\|(?=[ \t:|-]*-)[ \t:|-]+\|[ \t]*'
    r'(?:\n[ \t]*\|[^\n]*\|[ \t]*)*',
    re.M,
)
MERMAID_FENCE_RE = re.compile(
    r'^(`{3,}|~{3,})[ \t]*mermaid(?:[ \t][^\n]*)?\n.*?\n\1[ \t]*$',
    re.M | re.S | re.I,
)
HTML_COMMENT_RE = re.compile(r'<!--.*?-->', re.S)
HEADING_LINE_RE = re.compile(r'^(#{1,6})\s+(.+?)\s*$', re.M)
BOLD_PSEUDO_HEADING_RE = re.compile(r'^\*\*[A-Z][^*\n]{1,50}:\*\*[ \t]+\S', re.M)
BOLD_LEADIN_BULLET_RE = re.compile(r'^[ \t]*[-*][ \t]+\*\*[^*\n]{2,50}[:.]?\*\*[ \t]*:?[ \t]*\S', re.M)
DOC_METADATA_LABEL_RE = re.compile(
    r'^\*\*(?:'
    r'Status|Date|Updated|Last\s+Updated|Created|Author(?:s|\(s\))?|Co-?[Aa]uthor(?:s|\(s\))?|'
    r'Owner(?:s|\(s\))?|Reviewers?|Approvers?|Sponsor|Team|Audience|Scope|Base\s+Model|Model|'
    r'Version|Target|Release|Link|Doc|Document|PR|Issue|Tracking(?:\s+Issue)?|Repo|Repository|'
    r'Summary|TL;DR'
    r'):\*\*[ \t]+\S',
    re.I,
)


def find_bold_pseudo_headings(prose: str) -> list[str]:
    """Return genuine bold pseudo-heading lines, excluding standard opening doc metadata lines."""
    if not prose:
        return []
    matches: list[str] = []
    seen_h2 = False
    for line in prose.splitlines():
        if re.match(r'^##\s+', line):
            seen_h2 = True
        if BOLD_PSEUDO_HEADING_RE.match(line):
            # Ignore standard front-matter metadata lines (**Date:**, **Base Model:**, **Scope:**, etc.)
            # appearing in the opening header before the first ## section.
            if not seen_h2 and DOC_METADATA_LABEL_RE.match(line):
                continue
            matches.append(line)
    return matches


def count_bold_bullet_soup(prose: str) -> int:
    """Count bold-leadin bullets only in sections with >= 4 items (matches per-section suggestions)."""
    if not prose:
        return 0
    chunks = re.split(r'(?m)(?=^##\s+)', prose)
    total = 0
    for chunk in chunks:
        n = len(BOLD_LEADIN_BULLET_RE.findall(chunk))
        if n >= 4:
            total += n
    return total
GENERIC_RECAP_HEADING_RE = re.compile(
    r'^#{2,3}\s+(?:Conclusion|Final Thoughts|Key Takeaways|Executive Summary|Summary and Next Steps)\s*$',
    re.M | re.I,
)
HEADER_STATUS_RE = re.compile(
    r'^\s*(?:[\*\-]\s*)?\*{0,2}Status\*{0,2}\s*:\*{0,2}\s*(.+)$',
    re.M | re.I,
)
H2_NUMBERED_RE = re.compile(r'^(##[ \t]+)(\d+(?:\.\d+)*[.)][ \t]+)(.+?)[ \t]*$', re.M)
H2_FIRST_RE = re.compile(r'^(##[ \t]+)(.+?)[ \t]*$', re.M)
NUMBERED_HEADING_RE = re.compile(r'^(#{2,6}[ \t]+)((?:\d+(?:\.\d+)+[.)]?|\d+[.)])[ \t]+)(.+?)[ \t]*$', re.M)

BANNED_BUZZWORDS = [
    'delve', 'tapestry', 'seamless', 'seamlessly', 'leverage', 'leveraging',
    'robust', 'holistic', 'streamline', 'streamlined', 'game-changer',
    'cutting-edge', 'elevate', 'empower', 'synergy', 'paradigm',
]

SUBTLE_AI_HEDGES_RE = re.compile(
    r'\b(?:'
    r"it(?:'s| is)\s+worth\s+noting(?:\s+that)?|"
    r'worth\s+mentioning(?:\s+that)?|'
    r'important\s+to\s+note\s+that|'
    r'generally\s+speaking|'
    r'in\s+order\s+to\s+ensure|'
    r'to\s+understand\s+the\s+necessity|'
    r'building\s+on\s+(?:the\s+above|those\s+\w+|the\s+foundation)|'
    r'this\s+approach\s+ensures|'
    r'developer-friendly\s+manner|'
    r'smooth\s+and\s+seamless|'
    r'holistic\s+(?:proposal|transition|approach)|'
    r'thoughtfully\s+designed|'
    r'carefully\s+crafted'
    r')\b',
    re.I,
)

CERTAINTY_TRIGGERS = [
    (r'\bmust\b', 'must'),
    (r'\bguarantees?\b', 'guarantee(s)'),
    (r'\bunaffected\b', 'unaffected'),
    (r'\bis safe\b', 'is safe'),
    (r'\bvalid\s+(?:YAML|manifest|JSON|config)\b', 'valid YAML/manifest/config'),
    (r'\bonly\s+(?:two|one)\b', 'only one/two'),
    (r'\bno measurable\b', 'no measurable'),
    (r'\bin order\b', 'in order'),
    (r'\bwill differ\b', 'will differ'),
    (r'\bdoes not scale\b', 'does not scale'),
    (r'\bmust be completed before graduation\b', 'must be completed before graduation'),
]

TOP_LEVEL_RFC_SECTIONS = frozenset({
    'summary', 'overview', 'introduction', 'motivation', 'background', 'goals', 'non goals',
    'proposal', 'proposed solution', 'detailed design', 'design details', 'design',
    'alternatives', 'alternatives considered', 'drawbacks', 'compatibility',
    'source compatibility', 'effect on abi stability', 'effect on api resilience',
    'test plan', 'graduation criteria', 'production readiness', 'rollout',
    'upgrade downgrade strategy', 'risks and mitigations', 'open questions',
    'future directions', 'security considerations', 'implementation history',
})


def strip_fences(text: str) -> str:
    """Remove fenced code blocks from Markdown text."""
    return FENCE_RE.sub('\n', text)


def strip_inline_code(text: str) -> str:
    """Remove inline backtick-delimited code spans from prose."""
    return BACKTICK_RE.sub('', text)


def extract_fences(text: str) -> list[str]:
    """Return raw bodies of all fenced code blocks."""
    return [m.group(3) for m in FENCE_RE.finditer(text)]


def normalize_code(code: str) -> str:
    """Normalize a code block body by stripping surrounding whitespace on non-empty lines."""
    lines = [ln.strip() for ln in code.splitlines() if ln.strip()]
    return '\n'.join(lines)


def clean_url(url: str) -> str:
    return url.rstrip('.,;:')


def strip_outer_markdown_fence(text: str) -> str:
    """Unwrap a single outer ```markdown ... ``` fence if the model wrapped its entire answer."""
    s = text.strip()
    m = re.match(r'^(`{3,}|~{3,})(?:markdown|md)?[ \t]*\n(.*?)\n\1[ \t]*$', s, flags=re.S | re.I)
    if m:
        return m.group(2).strip()
    return s


def strip_html_comments_outside_fences(text: str) -> str:
    """Remove HTML comments (``<!-- ... -->``) outside fenced code blocks and inline code."""
    out: list[str] = []
    pos = 0
    for m in FENCE_RE.finditer(text):
        prose_chunk = text[pos:m.start()]
        out.append(_strip_html_comments_preserving_inline_code(prose_chunk))
        out.append(m.group(0))
        pos = m.end()
    out.append(_strip_html_comments_preserving_inline_code(text[pos:]))
    result = ''.join(out).strip()
    return (result + '\n') if result else ''


def _strip_html_comments_preserving_inline_code(chunk: str) -> str:
    """Strip bare HTML comments while preserving backticked ``<!-- ... -->`` examples."""
    parts = re.split(r'(`[^`\n]+`)', chunk)
    for i in range(0, len(parts), 2):
        cleaned = HTML_COMMENT_RE.sub('', parts[i])
        cleaned = re.sub(r'\n{3,}', '\n\n', cleaned)
        parts[i] = cleaned
    return ''.join(parts)


def mask_structured_blocks(text: str) -> tuple[str, dict[str, str]]:
    """Mask Mermaid fenced diagrams and Markdown pipe tables with verbatim fence placeholders.

    Using a fenced placeholder ensures Inkling preserves the marker verbatim (and triggers
    ``code_blocks_altered_or_missing`` if dropped) while keeping pipe tables out of prose checks.
    """
    store: dict[str, str] = {}

    def _new_placeholder(original: str) -> str:
        digest = hashlib.sha256(original.encode('utf8')).hexdigest()[:10]
        token = f"__READOUT_BLOCK_{digest}__"
        store[token] = original
        return f"```preserved\n{token}\n```"

    def _mask_tables_in_prose(segment: str) -> str:
        return PIPE_TABLE_BLOCK_RE.sub(lambda m: _new_placeholder(m.group(0)), segment)

    out: list[str] = []
    pos = 0
    for m in FENCE_RE.finditer(text):
        prose_chunk = text[pos:m.start()]
        out.append(_mask_tables_in_prose(prose_chunk))
        fence_text = m.group(0)
        info = m.group(2).strip().lower()
        if info == 'mermaid' or info.startswith('mermaid ') or info.startswith('mermaid\t'):
            out.append(_new_placeholder(fence_text))
        else:
            out.append(fence_text)
        pos = m.end()

    out.append(_mask_tables_in_prose(text[pos:]))
    return ''.join(out), store


def restore_structured_blocks(text: str, store: dict[str, str]) -> str:
    """Restore masked Mermaid blocks and pipe tables verbatim (safe against backslashes)."""
    if not store:
        return text

    restored = text
    for token, original in store.items():
        escaped = re.escape(token)
        # Primary: fenced placeholder block (any language label or fence char)
        fenced_pat = re.compile(
            rf'^(`{{3,}}|~{{3,}})[^\n]*\n[ \t]*{escaped}[ \t]*\n\1[ \t]*$',
            re.M,
        )
        new_text, count = fenced_pat.subn(lambda _m, orig=original: orig, restored)
        if count > 0:
            restored = new_text
            continue
        # Fallback: inline backticked or bare placeholder token
        inline_pat = re.compile(rf'`?{escaped}`?')
        restored = inline_pat.sub(lambda _m, orig=original: orig, restored)
    return restored


def strip_heading_numbers(text: str) -> str:
    """Remove unnecessary leading numeric prefixes from ``##``-``######`` headings outside code fences."""
    if not text:
        return text
    out: list[str] = []
    pos = 0
    for m in FENCE_RE.finditer(text):
        prose_chunk = text[pos:m.start()]
        out.append(NUMBERED_HEADING_RE.sub(lambda hm: f"{hm.group(1)}{hm.group(3)}", prose_chunk))
        out.append(m.group(0))
        pos = m.end()
    out.append(NUMBERED_HEADING_RE.sub(lambda hm: f"{hm.group(1)}{hm.group(3)}", text[pos:]))
    return ''.join(out)


def normalize_h2_numbering(source_sec: str, cand_sec: str) -> str:
    """Preserve a source section's numbered ``## N.`` prefix on the candidate's first ``##`` heading.

    Constructs the replacement using Python string concatenation (``f"## {num_prefix}"``)
    instead of regex backreference expansion so digit prefixes never collide with ``\\1``.
    """
    m_src = H2_NUMBERED_RE.search(source_sec)
    if not m_src:
        return cand_sec

    num_prefix = m_src.group(2)  # e.g. "1. " or "3.2) "

    def _replace_first_h2(m_cand: re.Match[str]) -> str:
        raw_title = m_cand.group(2).strip()
        # Strip any mismatched existing numeric prefix on candidate heading
        stripped_title = re.sub(r'^\d+(?:\.\d+)*[.)][ \t]+', '', raw_title)
        return f"## {num_prefix}{stripped_title}"

    return H2_FIRST_RE.sub(_replace_first_h2, cand_sec, count=1)


def _norm_heading(title: str) -> str:
    s = re.sub(r'`([^`]+)`', r'\1', title)
    s = re.sub(r'\[([^\]]+)\]\([^)]+\)', r'\1', s)
    s = re.sub(r'[^a-z0-9]+', ' ', s.lower()).strip()
    return s


def _extract_h3_with_parents(prose: str) -> dict[str, tuple[str, str]]:
    """Map normalized ``###`` heading -> ``(raw_title, normalized_parent_h2)``."""
    out: dict[str, tuple[str, str]] = {}
    cur_h2 = ''
    for m in HEADING_LINE_RE.finditer(prose):
        lvl = len(m.group(1))
        raw = m.group(2).strip()
        norm = _norm_heading(raw)
        if lvl == 2:
            cur_h2 = norm
        elif lvl == 3 and len(norm) >= 4 and cur_h2:
            out.setdefault(norm, (raw, cur_h2))
    return out


def extract_proposal_status(source: str) -> dict[str, str] | None:
    """Extract canonical proposal status from top metadata block (before first ``##``)."""
    head = source.split('\n## ', 1)[0]
    head_lines = '\n'.join(head.splitlines()[:35])
    m = HEADER_STATUS_RE.search(head_lines)
    if not m:
        return None
    val = m.group(1).strip()
    val = re.sub(r'\[([^\]]+)\]\([^)]+\)', r'\1', val)
    val = val.replace('**', '').replace('__', '').strip().rstrip('.')
    if not val:
        return None
    impl = re.search(r'implemented\s*\(([^)]+)\)', val, flags=re.I)
    if impl:
        return {'raw': val, 'kind': 'implemented_version', 'token': impl.group(1).strip()}
    for phrase in (
        'returned for revision',
        'active review',
        'scheduled for review',
        'awaiting review',
        'rejected',
        'withdrawn',
        'deferred',
        'accepted with modifications',
        'accepted',
        'previewing',
        'implemented',
    ):
        if phrase in val.lower():
            return {'raw': val, 'kind': 'status_phrase', 'token': phrase}
    return None


def check_pair(
    source: str,
    candidate: str,
    doc_id: str = '',
    *,
    is_selection: bool = False,
    grounding_context: str = '',
) -> dict[str, Any]:
    """Run deterministic factual/code fidelity and editorial hygiene checks on ``(source, candidate)``."""
    blockers: list[str] = []
    warnings: list[str] = []
    ai_slop_flags: list[str] = []

    grounding_src = f"{source}\n{grounding_context}" if grounding_context else source
    src_prose = strip_fences(source)
    cand_prose = strip_fences(candidate)

    # 1. Code block preservation (normalized line-strip equality, order-insensitive multiset match)
    src_blocks = [normalize_code(b) for b in extract_fences(source) if normalize_code(b)]
    cand_blocks = [normalize_code(b) for b in extract_fences(candidate) if normalize_code(b)]
    missing_blocks = []
    cand_pool = list(cand_blocks)
    for idx, sb in enumerate(src_blocks):
        if sb in cand_pool:
            cand_pool.remove(sb)
        elif sb.startswith("__READOUT_BLOCK_") and sb in candidate:
            # Bare placeholder token preserved outside fence will still restore verbatim
            continue
        else:
            missing_blocks.append(idx)
    if missing_blocks:
        blockers.append(
            f'code_blocks_altered_or_missing: {len(missing_blocks)}/{len(src_blocks)} '
            f'source code blocks not matched verbatim (normalized) in candidate (indices {missing_blocks[:5]})'
        )
    if cand_pool:
        warnings.append(f'extra_code_blocks: {len(cand_pool)} candidate code block(s) not matched verbatim to source')

    # 2. Ungrounded KEP-NNNN / SE-NNNN identifiers
    src_ids = set(KEP_SE_RE.findall(grounding_src))
    cand_ids = set(KEP_SE_RE.findall(candidate))
    invented_ids = sorted(cand_ids - src_ids)
    if invented_ids:
        blockers.append(f'ungrounded_proposal_ids: {invented_ids} present in candidate but absent from pinned source text')

    # 3. Ungrounded URLs
    src_urls = {clean_url(u) for u in URL_RE.findall(grounding_src)}
    cand_urls = {clean_url(u) for u in URL_RE.findall(candidate)}
    invented_urls = sorted(cand_urls - src_urls)
    if invented_urls:
        blockers.append(f'ungrounded_urls: {invented_urls[:5]}')

    # 4. Ungrounded CLI flags (--flag-name)
    src_flags = set(FLAG_RE.findall(grounding_src))
    cand_flags = set(FLAG_RE.findall(candidate))
    invented_flags = sorted(cand_flags - src_flags)
    if invented_flags:
        blockers.append(f'ungrounded_cli_flags: {invented_flags[:8]}')

    # 5. Backticked code/API identifiers not appearing anywhere in source text
    invented_bt = []
    for tok in sorted(set(BACKTICK_RE.findall(cand_prose))):
        tok_s = tok.strip()
        if not tok_s or len(tok_s) <= 2:
            continue
        if tok_s not in source and tok_s.strip('()') not in source:
            parts = [p for p in re.findall(r'[A-Za-z_][A-Za-z0-9_.-]*', tok_s) if len(p) > 2]
            if not parts or any(p not in source for p in parts):
                invented_bt.append(tok_s)
    if invented_bt:
        warnings.append(f'unmatched_backtick_tokens: {invented_bt[:10]}')

    # 6. Mechanical editorial hygiene
    q_headings = QUESTION_HEADING_RE.findall(cand_prose)
    if is_selection:
        src_q_set = {h.strip().lower() for h in QUESTION_HEADING_RE.findall(src_prose)}
        q_headings = [h for h in q_headings if h.strip().lower() not in src_q_set]
    if q_headings:
        blockers.append(f'question_clause_headings: {q_headings[:5]}')

    if PIPE_TABLE_RE.search(cand_prose):
        if not (is_selection and PIPE_TABLE_RE.search(src_prose)):
            blockers.append('markdown_pipe_table_present')
        ai_slop_flags.append('pipe_table')

    # Inline-backtick exclusion for INLINE_ICON_RE and HTML_COMMENT_RE
    cand_prose_no_code = strip_inline_code(cand_prose)
    if INLINE_ICON_RE.search(cand_prose_no_code):
        icons = sorted(set(INLINE_ICON_RE.findall(cand_prose_no_code)))
        if is_selection:
            src_icons = set(INLINE_ICON_RE.findall(strip_inline_code(src_prose)))
            icons = [ic for ic in icons if ic not in src_icons]
        if icons:
            blockers.append(f'inline_status_icons_in_prose: {icons}')

    html_comments = HTML_COMMENT_RE.findall(cand_prose_no_code)
    if html_comments:
        blockers.append(f'leftover_html_comments: {len(html_comments)} HTML comment(s) left in prose')

    # Heading-hierarchy flattening check
    src_h2 = {_norm_heading(m.group(2)) for m in HEADING_LINE_RE.finditer(src_prose) if len(m.group(1)) == 2}
    src_h3_parents = _extract_h3_with_parents(src_prose)
    cand_h2_list = [m.group(2).strip() for m in HEADING_LINE_RE.finditer(cand_prose) if len(m.group(1)) == 2]
    cand_h2_norms = {_norm_heading(t) for t in cand_h2_list}
    if len(cand_h2_list) >= 2:
        flattened = []
        for title in cand_h2_list:
            nt = _norm_heading(title)
            if nt in TOP_LEVEL_RFC_SECTIONS or nt in src_h2:
                continue
            if nt in src_h3_parents:
                _, parent_h2 = src_h3_parents[nt]
                if parent_h2 in cand_h2_norms or re.match(r'^(?:option|alternative|case|variant|approach|step)\s+\d+\b', nt):
                    flattened.append(title)
        if flattened:
            blockers.append(f'heading_hierarchy_flattened: source ### promoted to ## ({flattened[:4]})')

    if re.search(r'\bI propose\b', cand_prose) and not re.search(r'\bI propose\b', src_prose):
        blockers.append('inserted_I_propose_absent_from_source')

    cand_words = set(re.findall(r'[a-z-]+', cand_prose.lower()))
    src_words = set(re.findall(r'[a-z-]+', src_prose.lower()))
    added_buzz = sorted(
        w
        for w in BANNED_BUZZWORDS
        if w in cand_words
        and w not in src_words
        and not (
            is_selection
            and len(w) >= 5
            and any(sw.startswith(w[:5]) or w.startswith(sw[:5]) for sw in src_words if len(sw) >= 5)
        )
    )
    if added_buzz:
        if is_selection and len(added_buzz) == 1:
            warnings.append(f'added_slop_buzzwords: {added_buzz}')
        else:
            blockers.append(f'added_slop_buzzwords: {added_buzz}')
        ai_slop_flags.append(f'buzzwords:{len(added_buzz)}')

    src_recaps = {m.group(0).strip().lower() for m in GENERIC_RECAP_HEADING_RE.finditer(src_prose)}
    added_recaps = [
        m.group(0).strip() for m in GENERIC_RECAP_HEADING_RE.finditer(cand_prose)
        if m.group(0).strip().lower() not in src_recaps
    ]
    if added_recaps:
        blockers.append(f'added_generic_recap_headings: {added_recaps[:3]}')
        ai_slop_flags.append('generic_recap_heading')

    # 7. Implementation / review status preservation (whole-doc / RFC metadata only)
    if not is_selection:
        status_info = extract_proposal_status(source)
        if status_info is not None:
            h2_matches = list(re.finditer(r'(?m)^##\s+', candidate))
            opening_end = h2_matches[1].start() if len(h2_matches) >= 2 else len(candidate)
            opening_low = candidate[:max(opening_end, 1500)].lower()
            tok_low = status_info['token'].lower()
            if status_info['kind'] == 'implemented_version':
                has_ver = tok_low in opening_low
                has_impl = any(w in opening_low for w in ('implemented', 'shipped', 'released'))
                if not (has_ver and has_impl):
                    blockers.append(f"dropped_proposal_status: source specifies Status: {status_info['raw']}")
            else:
                if tok_low not in opening_low:
                    blockers.append(f"dropped_proposal_status: source specifies Status: {status_info['raw']}")
        else:
            src_head = source.split('\n## ', 1)[0]
            src_head_lines = '\n'.join(src_head.splitlines()[:35])
            cand_head = candidate.split('\n## ', 1)[0]
            cand_head_lines = '\n'.join(cand_head.splitlines()[:25])
            if not HEADER_STATUS_RE.search(src_head_lines):
                m_inv = HEADER_STATUS_RE.search(cand_head_lines)
                if m_inv:
                    blockers.append(
                        f"invented_status_header: candidate added 'Status: {m_inv.group(1).strip()[:60]}' absent from source header"
                    )

    # 8. AI-slop structural & subtle-hedge diagnostics
    bold_pseudo = find_bold_pseudo_headings(cand_prose)
    if bold_pseudo:
        warnings.append(f'bold_pseudo_headings: {len(bold_pseudo)} paragraph(s) start with **Label:** instead of ### heading')
        ai_slop_flags.append(f'bold_pseudo_headings:{len(bold_pseudo)}')

    bold_bullets_count = count_bold_bullet_soup(cand_prose)
    if bold_bullets_count >= 4:
        warnings.append(f'bold_leadin_bullet_soup: {bold_bullets_count} bullets use `- **Label:**` pattern')
        ai_slop_flags.append(f'bold_bullets:{bold_bullets_count}')

    src_bold_bullet_lines = [
        ln for ln in src_prose.splitlines()
        if re.match(r'^\s*[-*]\s+\*\*[^*\n]{2,60}[:.]?\*\*', ln)
    ]
    dropped_bullet_ids = []
    for ln in src_bold_bullet_lines:
        for bt in BACKTICK_RE.findall(ln):
            bt_s = bt.strip()
            if len(bt_s) >= 3 and bt_s not in candidate:
                dropped_bullet_ids.append(bt_s)
    if dropped_bullet_ids:
        uniq_drop = sorted(set(dropped_bullet_ids))
        warnings.append(f'dropped_bullet_identifiers: {uniq_drop[:6]} from source bold bullets missing in candidate')
        ai_slop_flags.append(f'dropped_bullet_ids:{len(uniq_drop)}')

    subtle_hedges = SUBTLE_AI_HEDGES_RE.findall(cand_prose)
    if subtle_hedges:
        warnings.append(f'subtle_ai_hedges: {len(subtle_hedges)} phrase(s) ({subtle_hedges[:4]})')
        ai_slop_flags.append(f'subtle_hedges:{len(subtle_hedges)}')

    ai_slop_score = round(
        0.35 * min(len(bold_pseudo), 4)
        + 0.15 * max(0, bold_bullets_count - 3)
        + 0.18 * min(len(subtle_hedges), 6)
        + (0.5 if 'pipe_table' in ai_slop_flags else 0.0)
        + (0.5 if 'generic_recap_heading' in ai_slop_flags else 0.0)
        + 0.25 * len(added_buzz),
        3,
    )

    # 9. Advisory modality / certainty-inflation checks
    for pat, label in CERTAINTY_TRIGGERS:
        c_cnt = len(re.findall(pat, cand_prose, flags=re.I))
        s_cnt = len(re.findall(pat, src_prose, flags=re.I))
        if c_cnt > s_cnt:
            warnings.append(f'modality_increase({label}): source={s_cnt} -> candidate={c_cnt}')

    return {
        'id': doc_id,
        'pass': len(blockers) == 0,
        'blockers': blockers,
        'warnings': warnings,
        'ai_slop_flags': ai_slop_flags,
        'ai_slop_score': ai_slop_score,
        'src_code_blocks': len(src_blocks),
        'cand_code_blocks': len(cand_blocks),
    }


def _default_det_retry_prompt(prompt_text: str, blockers: list[str]) -> str:
    guidance = [
        'IMPORTANT MECHANICAL FIXES REQUIRED ON THIS RETRY:',
        *(f'- {b}' for b in blockers),
        '- Copy EVERY fenced code block from the source verbatim without editing a single character inside the fence.',
        '- Convert any question-clause headings (`### What...`, `#### How...`) into concise declarative noun-phrase headings.',
        '- Remove ALL HTML comments (`<!-- ... -->`) outside code blocks.',
        '- Preserve the exact canonical `Status:` line if present in the source, and do NOT invent a `Status:` header if absent.',
        '- Preserve `###` subheadings under `##` sections (never flatten `###` into `##` peers).',
        '',
    ]
    return '\n'.join(guidance) + '\n' + prompt_text


def apply_det_verify_and_retry(
    *,
    source_text: str,
    candidate_md: str,
    doc_id: str,
    prompt_text: str,
    retry_fn: Callable[[str], str] | None = None,
    build_retry_prompt_fn: Callable[[str, list[str]], str] | None = None,
    is_selection: bool = False,
    grounding_context: str = '',
) -> tuple[str, dict[str, Any], dict[str, Any]]:
    """Run deterministic check + zero-cost HTML comment cleanup + at most 1 targeted retry.

    Includes an explicit empty-output guard so a 0-word retry can never overwrite non-empty output.
    Returns ``(final_md, final_det, retry_meta)``.
    """
    det = check_pair(
        source_text,
        candidate_md,
        doc_id=doc_id,
        is_selection=is_selection,
        grounding_context=grounding_context,
    )
    if len(candidate_md.split()) == 0:
        det['pass'] = False
        det['blockers'].append('empty_output_truncated_in_thinking')

    meta: dict[str, Any] = {
        'det_retry_triggered': False,
        'det_retry_mode': 'none',
        'det_retry_helped': False,
        'initial_det_blockers': list(det['blockers']),
    }
    if det['pass']:
        return candidate_md, det, meta

    # Fast zero-cost mechanical pass when ONLY leftover_html_comments tripped
    if det['blockers'] and all(b.startswith('leftover_html_comments') for b in det['blockers']):
        cleaned = strip_html_comments_outside_fences(candidate_md)
        det_clean = check_pair(
            source_text,
            cleaned,
            doc_id=doc_id,
            is_selection=is_selection,
            grounding_context=grounding_context,
        )
        if len(cleaned.split()) > 0 and det_clean['pass']:
            meta['det_retry_triggered'] = True
            meta['det_retry_mode'] = 'mechanical_html_strip'
            meta['det_retry_helped'] = True
            return cleaned, det_clean, meta

    if retry_fn is None:
        return candidate_md, det, meta

    meta['det_retry_triggered'] = True
    meta['det_retry_mode'] = 'targeted_model_retry'
    prompt_builder = build_retry_prompt_fn or _default_det_retry_prompt
    retry_prompt = prompt_builder(prompt_text, det['blockers'])
    cand2 = retry_fn(retry_prompt)
    det2 = check_pair(
        source_text,
        cand2,
        doc_id=doc_id,
        is_selection=is_selection,
        grounding_context=grounding_context,
    )
    if len(cand2.split()) == 0:
        det2['pass'] = False
        det2['blockers'].append('empty_output_truncated_in_thinking')

    if not det2['pass'] and det2['blockers'] and all(b.startswith('leftover_html_comments') for b in det2['blockers']):
        cand2_clean = strip_html_comments_outside_fences(cand2)
        det2_clean = check_pair(
            source_text,
            cand2_clean,
            doc_id=doc_id,
            is_selection=is_selection,
            grounding_context=grounding_context,
        )
        if len(cand2_clean.split()) > 0 and det2_clean['pass']:
            cand2, det2 = cand2_clean, det2_clean
            meta['det_retry_mode'] = 'targeted_model_retry+html_strip'

    # Empty-output guard: never let a 0-word retry overwrite non-empty output
    if len(cand2.split()) > 0 and (
        det2['pass'] or len(det2['blockers']) < len(det['blockers']) or len(candidate_md.split()) == 0
    ):
        meta['det_retry_helped'] = True
        return cand2, det2, meta

    # Fallback HTML strip on initial candidate if helpful
    if any(b.startswith('leftover_html_comments') for b in det['blockers']):
        cleaned = strip_html_comments_outside_fences(candidate_md)
        det_clean = check_pair(
            source_text,
            cleaned,
            doc_id=doc_id,
            is_selection=is_selection,
            grounding_context=grounding_context,
        )
        if len(cleaned.split()) > 0 and (det_clean['pass'] or len(det_clean['blockers']) < len(det['blockers'])):
            meta['det_retry_helped'] = True
            meta['det_retry_mode'] = 'fallback_html_strip'
            return cleaned, det_clean, meta

    return candidate_md, det, meta
