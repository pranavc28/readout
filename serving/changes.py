"""Deterministic change list: what a polishing pass actually did, edit by edit.

The scorecard counts patterns. This module answers the question a reader asks first,
"what changed?", with a before/after list and a marked-up copy. Every number and
reason here is computed from the two documents, never supplied by a model.
"""
from __future__ import annotations

import re
from collections import Counter
from difflib import SequenceMatcher
from typing import Any

from serving.fidelity import BANNED_BUZZWORDS, SUBTLE_AI_HEDGES_RE, strip_inline_code
from serving.signals import (
    LONG_SENTENCE_WORD_LIMIT,
    PASSIVE_VOICE_RE,
    VAGUE_QUALIFIERS_RE,
    WORDY_PHRASES_RE,
    _count_prose_words,
    _split_sentences,
)

# At or below this share of words changed, a pass is reported as a light edit.
LIGHT_EDIT_MAX_PCT = 5.0
# At or below this many flagged patterns per 1,000 words, the source counts as already clean.
CLEAN_FLAGS_PER_1000_WORDS = 3.0
# Below this word overlap, two passages are a replacement rather than an edited sentence.
MIN_SIMILARITY = 0.3
# Rows shown in the Markdown change table. The structured `edits` list is never truncated.
MAX_TABLE_EDITS = 25

_FENCE_RE = re.compile(r"^\s*(`{3,}|~{3,})")
_HEADING_RE = re.compile(r"^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$")
_LINE_PREFIX_RE = re.compile(r"^(\s*(?:#{1,6}\s+|(?:>\s*)*(?:[-*+]|\d+[.)])\s+|(?:>\s*)+))(.*)$", re.S)
_TOKEN_RE = re.compile(
    r"`[^`\n]+`|!?\[[^\]\n]*\]\([^)\n]*\)|(?<!\\)\$[^$\n]+?\$|\s+|[A-Za-z0-9_]+(?:['’.,-][A-Za-z0-9_]+)*|[^\sA-Za-z0-9_]"
)
_WORD_RE = re.compile(r"[A-Za-z0-9]")
_BUZZWORD_RE = re.compile(
    r"\b(?:" + "|".join(re.escape(w) for w in sorted(BANNED_BUZZWORDS, key=len, reverse=True)) + r")\b",
    re.I,
)

_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("hedge phrase", SUBTLE_AI_HEDGES_RE),
    ("buzzword", _BUZZWORD_RE),
    ("wordy phrase", WORDY_PHRASES_RE),
    ("vague qualifier", VAGUE_QUALIFIERS_RE),
)


def _tokens(text: str) -> list[str]:
    return _TOKEN_RE.findall(text)


def _words(text: str) -> list[str]:
    return [t.lower() for t in _tokens(text) if _WORD_RE.search(t)]


def _make_unit(text: str, kind: str, heading: str, block: int) -> dict[str, Any]:
    prefix, body = "", text
    if kind == "prose":
        m = _LINE_PREFIX_RE.match(text)
        if m:
            prefix, body = m.group(1), m.group(2)
    return {
        "text": text,
        "prefix": prefix,
        "body": body,
        "kind": kind,
        "heading": heading,
        "block": block,
        "key": " ".join(text.split()),
        "bag": Counter(_words(text)),
    }


def _split_units(markdown: str) -> list[dict[str, Any]]:
    """Split Markdown into ordered units: sentences, headings, code fences and tables."""
    units: list[dict[str, Any]] = []
    heading = ""
    block = 0
    para: list[str] = []
    table: list[str] = []
    fence: list[str] = []
    fence_mark = ""

    def add_prose(text: str) -> None:
        m = _LINE_PREFIX_RE.match(text)
        prefix, body = (m.group(1), m.group(2)) if m else ("", text)
        for i, sentence in enumerate(_split_sentences(body) or [body]):
            units.append(_make_unit((prefix if i == 0 else "") + sentence, "prose", heading, block))

    def flush() -> None:
        nonlocal block
        if para:
            add_prose("\n".join(para))
            para.clear()
            block += 1
        if table:
            units.append(_make_unit("\n".join(table), "table", heading, block))
            table.clear()
            block += 1

    for line in (markdown or "").replace("\r\n", "\n").split("\n"):
        if fence:
            fence.append(line)
            if line.strip().startswith(fence_mark) and not line.strip().strip(fence_mark[0]):
                units.append(_make_unit("\n".join(fence), "code", heading, block))
                fence = []
                block += 1
            continue
        m_fence = _FENCE_RE.match(line)
        if m_fence:
            flush()
            fence, fence_mark = [line], m_fence.group(1)
            continue
        if not line.strip():
            flush()
            continue
        m_head = _HEADING_RE.match(line)
        if m_head:
            flush()
            heading = m_head.group(1)
            units.append(_make_unit(line.strip(), "heading", heading, block))
            block += 1
            continue
        if line.lstrip().startswith("|"):
            if para:
                flush()
            table.append(line)
            continue
        if table:
            flush()
        if para and re.match(r"^\s*(?:[-*+]|\d+[.)])\s+", line):
            flush()
        para.append(line)
    flush()
    if fence:
        units.append(_make_unit("\n".join(fence), "code", heading, block))
    return units


def _similarity(a: Counter[str], b: Counter[str]) -> float:
    total = sum(a.values()) + sum(b.values())
    return 2.0 * sum((a & b).values()) / total if total else 0.0


def _pair_leftovers(
    a: list[dict[str, Any]], b: list[dict[str, Any]], i1: int, i2: int, j1: int, j2: int
) -> list[tuple[int, int, int, int]]:
    """Pair units that replaced each other in the same spot but share few words, in order."""
    out: list[tuple[int, int, int, int]] = []
    while i1 < i2 and j1 < j2 and a[i1]["kind"] == b[j1]["kind"]:
        out.append((i1, i1 + 1, j1, j1 + 1))
        i1, j1 = i1 + 1, j1 + 1
    out.extend((x, x + 1, j1, j1) for x in range(i1, i2))
    out.extend((i2, i2, y, y + 1) for y in range(j1, j2))
    return out


def _pair_region(a: list[dict[str, Any]], b: list[dict[str, Any]]) -> list[tuple[int, int, int, int]]:
    """Align a replaced region into ordered (i1, i2, j1, j2) edits, absorbing splits and merges."""
    if not a or not b:
        return _pair_leftovers(a, b, 0, len(a), 0, len(b))
    if len(a) * len(b) > 40_000:
        return [(0, len(a), 0, len(b))]

    n, m = len(a), len(b)
    sim = [[_similarity(x["bag"], y["bag"]) if x["kind"] == y["kind"] else 0.0 for y in b] for x in a]
    best = [[0.0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        for j in range(m - 1, -1, -1):
            hit = sim[i][j] + best[i + 1][j + 1] if sim[i][j] >= MIN_SIMILARITY else 0.0
            best[i][j] = max(hit, best[i + 1][j], best[i][j + 1])

    pairs: list[tuple[int, int]] = []
    i = j = 0
    while i < n and j < m:
        if sim[i][j] >= MIN_SIMILARITY and abs(best[i][j] - (sim[i][j] + best[i + 1][j + 1])) < 1e-9:
            pairs.append((i, j))
            i, j = i + 1, j + 1
        elif best[i + 1][j] >= best[i][j + 1]:
            i += 1
        else:
            j += 1

    edits: list[tuple[int, int, int, int]] = []
    pi = pj = 0
    for k, (i, j) in enumerate(pairs):
        next_i, next_j = pairs[k + 1] if k + 1 < len(pairs) else (n, m)
        i1, i2, j1, j2 = i, i + 1, j, j + 1
        score = sim[i][j]
        bag_a, bag_b = Counter(a[i]["bag"]), Counter(b[j]["bag"])
        # Grow the pair while neighbours make it match better: one sentence split in two, or two merged.
        while a[i]["kind"] == "prose":
            options: list[tuple[float, str]] = []
            if i1 > pi and a[i1 - 1]["kind"] == "prose":
                options.append((_similarity(bag_a + a[i1 - 1]["bag"], bag_b), "a-"))
            if i2 < next_i and a[i2]["kind"] == "prose":
                options.append((_similarity(bag_a + a[i2]["bag"], bag_b), "a+"))
            if j1 > pj and b[j1 - 1]["kind"] == "prose":
                options.append((_similarity(bag_a, bag_b + b[j1 - 1]["bag"]), "b-"))
            if j2 < next_j and b[j2]["kind"] == "prose":
                options.append((_similarity(bag_a, bag_b + b[j2]["bag"]), "b+"))
            if not options or max(options)[0] <= score:
                break
            score, side = max(options)
            if side == "a-":
                i1 -= 1
                bag_a += a[i1]["bag"]
            elif side == "a+":
                bag_a += a[i2]["bag"]
                i2 += 1
            elif side == "b-":
                j1 -= 1
                bag_b += b[j1]["bag"]
            else:
                bag_b += b[j2]["bag"]
                j2 += 1
        edits.extend(_pair_leftovers(a, b, pi, i1, pj, j1))
        edits.append((i1, i2, j1, j2))
        pi, pj = i2, j2
    edits.extend(_pair_leftovers(a, b, pi, n, pj, m))
    return edits


def _word_ops(before: str, after: str) -> list[tuple[str, str, str]]:
    a, b = _tokens(before), _tokens(after)
    ops: list[tuple[str, str, str]] = []
    for tag, i1, i2, j1, j2 in SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        old, new = "".join(a[i1:i2]), "".join(b[j1:j2])
        # Fold a lone space between two edits into them, so the markup reads as one phrase.
        if tag == "equal" and not old.strip() and ops and ops[-1][0] == "change":
            ops.append(("space", old, new))
            continue
        if tag == "equal":
            ops.append(("equal", old, new))
            continue
        if len(ops) >= 2 and ops[-1][0] == "space":
            _, so, sn = ops.pop()
            _, po, pn = ops.pop()
            old, new = po + so + old, pn + sn + new
        ops.append(("change", old, new))
    return ops


def _count_changed_words(before: str, after: str) -> int:
    changed = 0
    for tag, old, new in _word_ops(before, after):
        if tag == "change":
            changed += max(len(_words(old)), len(_words(new)))
    return changed


def _diff_segments(before: str, after: str) -> list[dict[str, str]]:
    """Word-level diff as ordered eq/del/ins segments, for clients that render their own markup."""
    if _similarity(Counter(_words(before)), Counter(_words(after))) < MIN_SIMILARITY:
        ops = [("change", before, after)]
    else:
        ops = _word_ops(before, after)
    out: list[dict[str, str]] = []
    for tag, old, new in ops:
        if tag != "change":
            out.append({"type": "eq", "text": new})
            continue
        if old:
            out.append({"type": "del", "text": old})
        if new:
            out.append({"type": "ins", "text": new})
    return out


def _wrap(text: str, mark: str) -> str:
    core = text.strip()
    if not core:
        return text if mark == "**" else ""
    if mark == "**":
        core = core.replace("**", "")
    lead = text[: len(text) - len(text.lstrip())]
    trail = text[len(text.rstrip()):]
    return f"{lead}{mark}{core}{mark}{trail}"


def _mark_inline(before: str, after: str) -> str:
    if _similarity(Counter(_words(before)), Counter(_words(after))) < MIN_SIMILARITY:
        return f"{_wrap(before, '~~')} {_wrap(after, '**')}".strip()
    out: list[str] = []
    for tag, old, new in _word_ops(before, after):
        if tag != "change":
            out.append(new)
            continue
        struck, added = _wrap(old, "~~"), _wrap(new, "**")
        if struck and added.strip():
            out.append(struck.rstrip() + " " + added.lstrip())
        else:
            out.append(struck or added)
    return "".join(out)


def _plural(count: int, noun: str) -> str:
    return f"{count:,} {noun}{'' if count == 1 else 's'}"


def _describe(before: str, after: str, kind: str) -> str:
    """State what the edit did, using only checks computed on this edit."""
    if kind == "code":
        return "Code block changed: check this one"
    if kind == "table":
        return "Table changed: check this one"
    if not before:
        return "Added"
    if not after:
        return "Removed"
    if kind == "heading":
        return "Heading reworded"

    old, new = strip_inline_code(before), strip_inline_code(after)
    reasons: list[str] = []
    for noun, pattern in _PATTERNS:
        lost = Counter(" ".join(m.group(0).lower().split()) for m in pattern.finditer(old))
        lost -= Counter(" ".join(m.group(0).lower().split()) for m in pattern.finditer(new))
        if lost:
            quoted = ", ".join(f'"{p}"' for p in list(lost)[:3])
            reasons.append(f"Cut {noun}{'' if len(lost) == 1 else 's'} {quoted}")
    if len(PASSIVE_VOICE_RE.findall(old)) > len(PASSIVE_VOICE_RE.findall(new)):
        reasons.append("Removed passive phrasing")
    old_sents, new_sents = _split_sentences(before), _split_sentences(after)
    longest_old = max((_count_prose_words(s) for s in old_sents), default=0)
    longest_new = max((_count_prose_words(s) for s in new_sents), default=0)
    if len(new_sents) > len(old_sents):
        reasons.append("Split long sentence" if longest_old > LONG_SENTENCE_WORD_LIMIT >= longest_new else "Split sentence")
    elif len(new_sents) < len(old_sents):
        reasons.append("Merged sentences")
    if reasons:
        return "; ".join(reasons)

    old_words, new_words = _words(before), _words(after)
    if _similarity(Counter(old_words), Counter(new_words)) < MIN_SIMILARITY:
        return "Rewritten"
    if old_words == new_words:
        return "Punctuation or formatting"
    if Counter(old_words) == Counter(new_words):
        return "Reordered, same words"
    if len(new_words) <= 0.85 * len(old_words):
        return "Shortened"
    return "Reworded"


def _join(units: list[dict[str, Any]]) -> str:
    return " ".join(u["text"].strip() for u in units)


def _table_cell(text: str) -> str:
    # Escaping only bare pipes keeps `a \| b` from becoming `a \\| b`.
    flat = re.sub(r"(?<!\\)\|", r"\\|", " ".join(text.split()))
    return flat or "—"


def _render_changes_table(edits: list[dict[str, Any]]) -> str:
    if not edits:
        return ""
    lines = ["| # | Before | After | What changed |", "|---:|---|---|---|"]
    for e in edits[:MAX_TABLE_EDITS]:
        lines.append(
            f"| {e['index']} | {_table_cell(e['before'])} | {_table_cell(e['after'])} | {_table_cell(e['reason'])} |"
        )
    if len(edits) > MAX_TABLE_EDITS:
        lines.append("")
        lines.append(f"Showing the first {MAX_TABLE_EDITS} of {len(edits)} edits.")
    return "\n".join(lines)


def compute_changes(before_markdown: str, after_markdown: str) -> dict[str, Any]:
    """List every edit between two Markdown documents, in document order.

    Returns the edit count, the share of words changed, a before/after list with a
    computed reason for each edit, and a marked-up copy (~~removed~~ **added**).
    """
    a, b = _split_units(before_markdown), _split_units(after_markdown)
    regions: list[tuple[int, int, int, int]] = []
    matched_b: set[int] = set()
    for tag, i1, i2, j1, j2 in SequenceMatcher(
        None, [u["key"] for u in a], [u["key"] for u in b], autojunk=False
    ).get_opcodes():
        if tag == "equal":
            matched_b.update(range(j1, j2))
            continue
        for p1, p2, q1, q2 in _pair_region(a[i1:i2], b[j1:j2]):
            regions.append((i1 + p1, i1 + p2, j1 + q1, j1 + q2))

    # A unit deleted in one place and inserted verbatim in another was moved, not rewritten.
    removed_at: dict[str, list[tuple[int, int, int, int]]] = {}
    for r in regions:
        if r[2] == r[3]:
            removed_at.setdefault(a[r[0]]["key"], []).append(r)
    moved: set[tuple[int, int, int, int]] = set()
    dropped: set[tuple[int, int, int, int]] = set()
    for r in regions:
        if r[0] == r[1] and removed_at.get(b[r[2]]["key"]):
            dropped.add(removed_at[b[r[2]]["key"]].pop(0))
            moved.add(r)

    edits: list[dict[str, Any]] = []
    words_changed = 0
    marked: list[tuple[int, str]] = []  # (block in the after document, text)
    region_at = {r[2]: [] for r in regions}
    for r in regions:
        region_at[r[2]].append(r)

    j = 0
    while j <= len(b):
        advanced = False
        for r in region_at.get(j, []):
            i1, i2, j1, j2 = r
            ua, ub = a[i1:i2], b[j1:j2]
            kind = (ub or ua)[0]["kind"]
            block = (ub[0] if ub else b[min(j, len(b) - 1)] if b else {"block": 0})["block"]
            old, new = _join(ua), _join(ub)
            if r in dropped:
                marked.append((-1 - i1, _wrap(old, "~~") if kind in ("prose", "heading") else f"*(moved {kind} block)*"))
                continue
            if r in moved:
                reason = "Moved, same text"
                old = new
            else:
                reason = _describe(old, new, kind)
            changed = len(_words(new)) if r in moved else _count_changed_words(old, new)
            words_changed += changed
            edits.append(
                {
                    "index": len(edits) + 1,
                    "heading": (ub or ua)[0]["heading"],
                    "kind": kind,
                    "before": old,
                    "after": new,
                    "reason": reason,
                    "words_changed": changed,
                    "diff": [{"type": "eq", "text": new}] if r in moved else _diff_segments(old, new),
                }
            )
            if kind in ("code", "table"):
                note = f"*({kind} block {'changed' if ua and ub else 'added' if ub else 'removed'})*"
                marked.append((block if ub else -1 - i1, note + ("\n\n" + ub[0]["text"] if ub else "")))
            elif not ub:
                marked.append((-1 - i1, ua[0]["prefix"] + _wrap(" ".join(u["body"] for u in ua), "~~")))
            else:
                # Keep heading and list markers outside the markup so they still render.
                prefix = ub[0]["prefix"]
                head = re.match(r"^#{1,6}\s+", ub[0]["text"]) if kind == "heading" else None
                if head:
                    prefix = head.group(0)
                new_body = " ".join([ub[0]["body"], *(u["text"] for u in ub[1:])])
                old_body = " ".join([ua[0]["body"], *(u["text"] for u in ua[1:])]) if ua else ""
                if head:
                    new_body = new_body[len(prefix):]
                    old_body = re.sub(r"^#{1,6}\s+", "", old_body)
                body = _wrap(new_body, "**") if not ua or r in moved else _mark_inline(old_body, new_body)
                marked.append((block, prefix + body))
            if j2 > j:
                j = j2
                advanced = True
        if advanced:
            continue
        if j < len(b) and j in matched_b:
            marked.append((b[j]["block"], b[j]["text"]))
        j += 1

    marked_up = ""
    last_block: int | None = None
    last_is_item = False
    for block, text in marked:
        is_item = bool(re.match(r"^\s*(?:[-*+]|\d+[.)])\s+", text))
        if last_block is None:
            marked_up = text
        elif block == last_block:
            marked_up += " " + text
        else:
            marked_up += ("\n" if is_item and last_is_item else "\n\n") + text
        last_block, last_is_item = block, is_item

    words_before = len(_words(before_markdown or ""))
    words_after = len(_words(after_markdown or ""))
    changed_pct = round(min(100.0, 100.0 * words_changed / max(1, words_before)), 1)
    prose_before = " ".join(u["text"] for u in a if u["kind"] in ("prose", "heading"))
    prose_no_code = strip_inline_code(prose_before)
    flags_before = sum(len(p.findall(prose_no_code)) for _, p in _PATTERNS)
    flags_before += len(PASSIVE_VOICE_RE.findall(prose_no_code))
    was_clean = flags_before * 1000.0 / max(1, len(_words(prose_before))) <= CLEAN_FLAGS_PER_1000_WORDS
    is_light = changed_pct <= LIGHT_EDIT_MAX_PCT

    if not edits:
        same = (before_markdown or "").strip() == (after_markdown or "").strip()
        summary = "No changes." if same else "Only spacing or paragraph breaks changed."
    else:
        pct = "under 1%" if changed_pct < 1 else f"about {changed_pct:.0f}%"
        summary = f"{_plural(len(edits), 'edit')}, {pct} of words changed."
        if is_light:
            summary += (
                " Light edit: your draft was already clean."
                if was_clean
                else " Light edit: most of your draft is unchanged."
            )

    return {
        "summary": summary,
        "edit_count": len(edits),
        "words_changed": words_changed,
        "words_before": words_before,
        "words_after": words_after,
        "changed_pct": changed_pct,
        "is_light_edit": is_light,
        "edits": edits,
        "markdown_table": _render_changes_table(edits),
        "marked_up_markdown": marked_up.strip() + "\n" if marked_up.strip() else "",
    }
