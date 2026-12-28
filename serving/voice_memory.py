"""Platform-aware personalized voice memory (`voice.md`) for Readout."""
from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any

from serving.audiences import resolve_audience
from serving.prompts import TASTE_PRESETS
from serving.registry import is_multi_tenant
from serving.request_context import get_request_voice_scope

DEFAULT_AUDIENCE = "peer software engineers"

DEFAULT_VOICE_TEMPLATE = """# Readout Voice & Style Memory

<!-- Human-editable preferences automatically applied by Readout. Edit freely. -->

## Core Voice Preferences

## Always Preserve

## Avoid

## Defaults
- Default audience: peer software engineers
- Preferred take: auto
- Recorded picks: crisp=0, steady=0

## Saved Taste Notes
"""

_PLATFORM_ALIASES: dict[str, str] = {
    "antigravity": "antigravity",
    "gemini": "antigravity",
    "claude": "claude",
    "claude_code": "claude",
    "claude-code": "claude",
    "cursor": "cursor",
    "codex": "codex",
    "generic": "generic",
    "default": "generic",
}

_CATEGORY_TO_HEADING: dict[str, str] = {
    "preference": "Core Voice Preferences",
    "preferences": "Core Voice Preferences",
    "core": "Core Voice Preferences",
    "voice": "Core Voice Preferences",
    "preserve": "Always Preserve",
    "always_preserve": "Always Preserve",
    "keep": "Always Preserve",
    "avoid": "Avoid",
    "ban": "Avoid",
    "never": "Avoid",
    "note": "Saved Taste Notes",
    "notes": "Saved Taste Notes",
    "taste": "Saved Taste Notes",
    "taste_note": "Saved Taste Notes",
    "taste_notes": "Saved Taste Notes",
}

_HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
_H2_RE = re.compile(r"^##\s+(.+?)\s*$", re.M)
_BULLET_RE = re.compile(r"^\s*[-*]\s+(.+?)\s*$")
_PICKS_RE = re.compile(r"crisp\s*=\s*(\d+)\s*,\s*steady\s*=\s*(\d+)", re.I)


def _norm_key(text: str) -> str:
    return " ".join(text.strip().lower().split())


def _platform_voice_path(platform: str, home: Path) -> Path:
    if platform == "antigravity":
        return home / ".gemini" / "antigravity" / "readout" / "voice.md"
    if platform == "claude":
        return home / ".claude" / "readout" / "voice.md"
    if platform == "cursor":
        return home / ".cursor" / "readout" / "voice.md"
    if platform == "codex":
        return home / ".codex" / "readout" / "voice.md"
    return home / ".config" / "readout" / "voice.md"


def _detect_platform(explicit: str | None, home: Path) -> str:
    if explicit:
        norm = _PLATFORM_ALIASES.get(explicit.strip().lower())
        if norm:
            return norm

    # 1. Active host environment hints
    if os.environ.get("ANTIGRAVITY_LS_ADDRESS", "").strip():
        return "antigravity"
    if os.environ.get("CLAUDE_CODE", "").strip():
        return "claude"
    if os.environ.get("CURSOR_TRACE_ID", "").strip():
        return "cursor"
    if os.environ.get("CODEX_HOME", "").strip():
        return "codex"

    # 2. Existing tool home directories
    if (home / ".gemini").exists():
        return "antigravity"
    if (home / ".claude").exists():
        return "claude"
    if (home / ".cursor").exists():
        return "cursor"
    if (home / ".codex").exists():
        return "codex"

    return "generic"


def resolve_voice_path(
    platform: str | None = None,
    cwd: str | Path | None = None,
) -> dict[str, Any]:
    """Resolve the active personal ``voice.md`` path, detected platform, and optional repo override."""
    home = Path.home()

    explicit_voice = os.environ.get("READOUT_VOICE_PATH", "").strip()
    data_dir = (
        os.environ.get("READOUT_DATA_DIR", "").strip()
        or os.environ.get("DOC_POLISH_DATA_DIR", "").strip()
    )

    if is_multi_tenant():
        base_dir = Path(data_dir).expanduser() if data_dir else Path("/tmp/readout-data")
        scope = get_request_voice_scope() or "anonymous"
        primary_path = base_dir / "profiles" / scope / "voice.md"
        return {
            "path": str(primary_path),
            "platform": "remote",
            "exists": primary_path.is_file(),
            "repo_override_path": None,
        }

    if explicit_voice:
        primary_path = Path(explicit_voice).expanduser()
        detected_platform = "custom"
    elif data_dir:
        dpath = Path(data_dir).expanduser()
        primary_path = dpath / "voice.md"
        detected_platform = "antigravity" if ".gemini" in str(dpath) else "plugin"
    else:
        detected_platform = _detect_platform(platform, home)
        primary_path = _platform_voice_path(detected_platform, home)

    base_cwd = Path(cwd).expanduser() if cwd is not None else Path.cwd()
    repo_candidate = base_cwd / ".readout" / "voice.md"
    repo_override_path: str | None = None
    if repo_candidate.is_file():
        try:
            same_file = repo_candidate.resolve() == primary_path.resolve()
        except Exception:
            same_file = str(repo_candidate) == str(primary_path)
        if not same_file:
            repo_override_path = str(repo_candidate)

    return {
        "path": str(primary_path),
        "platform": detected_platform,
        "exists": primary_path.is_file(),
        "repo_override_path": repo_override_path,
    }


def _classify_section(heading: str) -> str | None:
    low = heading.strip().lower()
    if "avoid" in low or "never" in low or "do not" in low:
        return "avoid"
    if "preserve" in low or "keep" in low:
        return "preserve"
    if "default" in low:
        return "defaults"
    if "taste" in low or "note" in low:
        return "taste_notes"
    if "voice" in low or "preference" in low or "style" in low:
        return "preferences"
    return None


def _parse_voice_markdown(markdown: str) -> dict[str, Any]:
    """Parse structured fields from a human-editable ``voice.md`` document."""
    cleaned = _HTML_COMMENT_RE.sub("", markdown or "")
    preferences: list[str] = []
    preserve: list[str] = []
    avoid: list[str] = []
    taste_notes: list[str] = []
    default_audience = DEFAULT_AUDIENCE
    preferred_take = "auto"
    take_stats = {"crisp": 0, "steady": 0}
    custom_audiences: list[str] = []
    seen_custom_audiences: set[str] = set()

    def _add_custom_audience(raw_name: str) -> None:
        cleaned_name = " ".join(raw_name.strip().split())
        if not cleaned_name or cleaned_name.lower() in ("none", "(none)", "n/a"):
            return
        resolved = resolve_audience(cleaned_name)
        if not resolved["is_custom"]:
            return
        nk = _norm_key(resolved["value"])
        if nk and nk not in seen_custom_audiences:
            seen_custom_audiences.add(nk)
            custom_audiences.append(resolved["value"])

    bucket_map: dict[str, list[str]] = {
        "preferences": preferences,
        "preserve": preserve,
        "avoid": avoid,
        "taste_notes": taste_notes,
    }
    seen_per_bucket: dict[str, set[str]] = {k: set() for k in bucket_map}

    cur_section: str | None = None
    for raw_line in cleaned.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("## ") and not line.startswith("### "):
            cur_section = _classify_section(line[3:].strip())
            continue
        if line.startswith("# "):
            continue

        m_bullet = _BULLET_RE.match(raw_line)
        if not m_bullet:
            continue
        item = m_bullet.group(1).strip()
        if not item:
            continue

        if cur_section == "defaults":
            low = item.lower()
            if low.startswith("default audience:"):
                val = item.split(":", 1)[1].strip()
                if val:
                    default_audience = val
            elif low.startswith("preferred take:"):
                val = item.split(":", 1)[1].strip()
                if val:
                    preferred_take = val
            elif low.startswith("recorded picks:"):
                m_picks = _PICKS_RE.search(item)
                if m_picks:
                    take_stats["crisp"] = int(m_picks.group(1))
                    take_stats["steady"] = int(m_picks.group(2))
            elif low.startswith("custom audiences:") or low.startswith("custom audience:"):
                val = item.split(":", 1)[1].strip()
                for part in re.split(r"[,;]+", val):
                    _add_custom_audience(part)
        elif cur_section in bucket_map:
            nk = _norm_key(item)
            if nk and nk not in seen_per_bucket[cur_section]:
                seen_per_bucket[cur_section].add(nk)
                bucket_map[cur_section].append(item)

    _add_custom_audience(default_audience)

    return {
        "preferences": preferences,
        "preserve": preserve,
        "avoid": avoid,
        "taste_notes": taste_notes,
        "default_audience": default_audience,
        "custom_audiences": custom_audiences,
        "preferred_take": preferred_take,
        "take_stats": take_stats,
    }


def _find_section_span(markdown: str, target_heading: str) -> tuple[int, int, int] | None:
    """Return ``(heading_line_start, body_start, section_end)`` for an H2 heading, or None."""
    target_norm = target_heading.strip().lower()
    matches = list(_H2_RE.finditer(markdown))
    for i, m in enumerate(matches):
        if m.group(1).strip().lower() == target_norm:
            body_start = m.end()
            if body_start < len(markdown) and markdown[body_start] == "\n":
                body_start += 1
            section_end = matches[i + 1].start() if i + 1 < len(matches) else len(markdown)
            return m.start(), body_start, section_end
    return None


def _upsert_section_bullet(markdown: str, heading: str, text: str) -> str:
    """Append ``- <text>`` to ``## <heading>`` if not already present (case-insensitive)."""
    clean_item = " ".join(text.strip().splitlines()).strip()
    if not clean_item:
        return markdown
    norm_new = _norm_key(clean_item)

    span = _find_section_span(markdown, heading)
    if span is None:
        base = markdown.rstrip()
        sep = "\n\n" if base else ""
        return f"{base}{sep}## {heading}\n- {clean_item}\n"

    _h_start, body_start, section_end = span
    body = markdown[body_start:section_end]
    body_no_comments = _HTML_COMMENT_RE.sub("", body)

    for ln in body_no_comments.splitlines():
        m = _BULLET_RE.match(ln)
        if m and _norm_key(m.group(1)) == norm_new:
            return markdown

    # Insert cleanly after existing content in the section while preserving spacing before next H2
    trimmed_body = body.rstrip()
    trailing = "\n\n" if section_end < len(markdown) else "\n"
    if trimmed_body:
        new_body = f"{trimmed_body}\n- {clean_item}{trailing}"
    else:
        new_body = f"- {clean_item}{trailing}"

    return markdown[:body_start] + new_body + markdown[section_end:]


def _update_defaults_section(
    markdown: str,
    *,
    audience: str | None = None,
    chosen_take: str | None = None,
    custom_audience: str | None = None,
    custom_audiences: list[str] | None = None,
) -> str:
    """Update default audience, custom audiences, preferred take, and recorded pick counters in ``## Defaults``."""
    parsed = _parse_voice_markdown(markdown)
    cur_audience = parsed["default_audience"]
    cur_preferred = parsed["preferred_take"]
    cur_custom_audiences = list(parsed["custom_audiences"])
    seen_custom = {_norm_key(a) for a in cur_custom_audiences}
    crisp = int(parsed["take_stats"]["crisp"])
    steady = int(parsed["take_stats"]["steady"])

    def _add_custom(raw_val: str) -> bool:
        cleaned_val = " ".join(raw_val.strip().split())
        if not cleaned_val:
            return False
        res = resolve_audience(cleaned_val)
        if not res["is_custom"]:
            return False
        nk = _norm_key(res["value"])
        if nk and nk not in seen_custom:
            seen_custom.add(nk)
            cur_custom_audiences.append(res["value"])
            return True
        return False

    changed = False
    if audience and audience.strip():
        resolved_aud = resolve_audience(audience)
        cur_audience = resolved_aud["value"]
        changed = True
        if resolved_aud["is_custom"]:
            _add_custom(resolved_aud["value"])

    if custom_audience and custom_audience.strip():
        if _add_custom(custom_audience):
            changed = True

    if custom_audiences:
        for raw_ca in custom_audiences:
            if raw_ca and str(raw_ca).strip() and _add_custom(str(raw_ca)):
                changed = True

    if chosen_take and chosen_take.strip():
        norm_take = chosen_take.strip().lower().replace("-", "_").replace(" ", "_")
        if norm_take in ("crisp", "ai_deslop", "crisp_rewrite", "full_rewrite", "rewrite", "full"):
            crisp += 1
            changed = True
        elif norm_take in ("steady", "v3_champion", "steady_edit", "light_edit", "light", "edit"):
            steady += 1
            changed = True

        if crisp >= 3 and crisp >= steady * 1.5:
            cur_preferred = "Full Rewrite"
        elif steady >= 3 and steady >= crisp * 1.5:
            cur_preferred = "Light Edit"

    if not changed:
        return markdown

    default_lines = [
        f"- Default audience: {cur_audience}",
        f"- Preferred take: {cur_preferred}",
        f"- Recorded picks: crisp={crisp}, steady={steady}",
    ]
    if cur_custom_audiences:
        default_lines.append(f"- Custom audiences: {', '.join(cur_custom_audiences)}")

    span = _find_section_span(markdown, "Defaults")
    if span is None:
        base = markdown.rstrip()
        sep = "\n\n" if base else ""
        return f"{base}{sep}## Defaults\n" + "\n".join(default_lines) + "\n"

    _h_start, body_start, section_end = span
    body = markdown[body_start:section_end]

    # Preserve any custom non-managed lines inside ## Defaults
    extra_lines: list[str] = []
    for ln in body.splitlines():
        m = _BULLET_RE.match(ln)
        if m:
            low = m.group(1).strip().lower()
            if (
                low.startswith("default audience:")
                or low.startswith("preferred take:")
                or low.startswith("recorded picks:")
                or low.startswith("custom audiences:")
                or low.startswith("custom audience:")
            ):
                continue
        if ln.strip():
            extra_lines.append(ln)

    combined = default_lines + extra_lines
    trailing = "\n\n" if section_end < len(markdown) else "\n"
    new_body = "\n".join(combined) + trailing
    return markdown[:body_start] + new_body + markdown[section_end:]


def extract_prompt_memory(profile: dict[str, Any], max_chars: int = 900) -> str:
    """Distill active ``voice.md`` (plus optional repo override) into a concise Inkling prompt block."""
    if not isinstance(profile, dict):
        return ""

    exists = bool(profile.get("exists"))
    repo_override_path = profile.get("repo_override_path")
    preferences = list(profile.get("preferences") or [])
    preserve = list(profile.get("preserve") or [])
    avoid = list(profile.get("avoid") or [])
    taste_notes = list(profile.get("taste_notes") or [])
    default_audience = str(profile.get("default_audience") or DEFAULT_AUDIENCE).strip()
    preferred_take = str(profile.get("preferred_take") or "auto").strip()
    take_stats = profile.get("take_stats") or {"crisp": 0, "steady": 0}
    crisp = int(take_stats.get("crisp", 0))
    steady = int(take_stats.get("steady", 0))

    has_any_primary = bool(
        preferences
        or preserve
        or avoid
        or taste_notes
        or (default_audience.lower() != DEFAULT_AUDIENCE)
        or (preferred_take.lower() != "auto")
    )

    if not exists and not repo_override_path and not has_any_primary:
        return ""

    bullets: list[str] = []
    seen: set[str] = set()

    def _add(line: str) -> None:
        nk = _norm_key(line)
        if nk and nk not in seen:
            seen.add(nk)
            bullets.append(line)

    for item in preferences:
        _add(f"- {item}")
    for item in preserve:
        _add(f"- Preserve: {item}")
    for item in avoid:
        _add(f"- Avoid: {item}")
    for item in taste_notes:
        _add(f"- {item}")

    if default_audience and default_audience.lower() != DEFAULT_AUDIENCE:
        _add(f"- Default audience: {default_audience}")
    if preferred_take and preferred_take.lower() != "auto":
        _add(f"- Editorial lean: {preferred_take} (recorded picks: crisp={crisp}, steady={steady})")

    # Merge optional repository-local .readout/voice.md overrides
    if repo_override_path:
        try:
            repo_path = Path(str(repo_override_path))
            if repo_path.is_file():
                repo_parsed = _parse_voice_markdown(repo_path.read_text(encoding="utf8"))
                for item in repo_parsed["preferences"]:
                    _add(f"- Repo rule: {item}")
                for item in repo_parsed["preserve"]:
                    _add(f"- Repo preserve: {item}")
                for item in repo_parsed["avoid"]:
                    _add(f"- Repo avoid: {item}")
                for item in repo_parsed["taste_notes"]:
                    _add(f"- Repo note: {item}")
        except Exception:
            pass

    if not bullets:
        return ""

    out_lines: list[str] = []
    used_chars = 0
    for b in bullets:
        extra = len(b) + (1 if out_lines else 0)
        if max_chars > 0 and used_chars + extra > max_chars:
            if not out_lines:
                clipped = b[: max(20, max_chars - 3)].rstrip() + "..."
                out_lines.append(clipped)
            break
        out_lines.append(b)
        used_chars += extra

    return "\n".join(out_lines)


def get_voice_profile(
    platform: str | None = None,
    cwd: str | Path | None = None,
    create_if_missing: bool = False,
) -> dict[str, Any]:
    """Read and parse the active personalized ``voice.md`` profile."""
    resolved = resolve_voice_path(platform=platform, cwd=cwd)
    path = Path(resolved["path"])
    exists = bool(resolved["exists"])

    if not exists and create_if_missing:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(DEFAULT_VOICE_TEMPLATE, encoding="utf8")
        exists = True

    if exists:
        try:
            markdown = path.read_text(encoding="utf8")
        except Exception:
            markdown = DEFAULT_VOICE_TEMPLATE
            exists = False
    else:
        markdown = DEFAULT_VOICE_TEMPLATE

    parsed = _parse_voice_markdown(markdown if exists else "")
    profile: dict[str, Any] = {
        "path": str(path),
        "platform": resolved["platform"],
        "exists": exists,
        "repo_override_path": resolved["repo_override_path"],
        "markdown": markdown,
        "preferences": parsed["preferences"],
        "avoid": parsed["avoid"],
        "preserve": parsed["preserve"],
        "taste_notes": parsed["taste_notes"],
        "default_audience": parsed["default_audience"],
        "custom_audiences": parsed["custom_audiences"],
        "preferred_take": parsed["preferred_take"],
        "take_stats": parsed["take_stats"],
    }
    profile["prompt_summary"] = extract_prompt_memory(profile)
    return profile


def save_voice_markdown(
    markdown: str,
    *,
    platform: str | None = None,
    cwd: str | Path | None = None,
) -> dict[str, Any]:
    """Write human-edited ``voice.md`` content to disk and return the refreshed profile."""
    resolved = resolve_voice_path(platform=platform, cwd=cwd)
    path = Path(resolved["path"])
    path.parent.mkdir(parents=True, exist_ok=True)
    text = (markdown or "").rstrip() + "\n"
    path.write_text(text, encoding="utf8")
    return get_voice_profile(platform=platform, cwd=cwd)


def record_voice_preference(
    *,
    note: str = "",
    category: str = "preference",
    taste_presets: list[str] | None = None,
    audience: str | None = None,
    custom_audience: str | None = None,
    custom_audiences: list[str] | None = None,
    chosen_take: str | None = None,
    platform: str | None = None,
    cwd: str | Path | None = None,
) -> dict[str, Any]:
    """Append deduplicated preferences/notes and update defaults/stats in ``voice.md``."""
    resolved = resolve_voice_path(platform=platform, cwd=cwd)
    path = Path(resolved["path"])

    if path.is_file():
        markdown = path.read_text(encoding="utf8")
        if not markdown.strip():
            markdown = DEFAULT_VOICE_TEMPLATE
    else:
        markdown = DEFAULT_VOICE_TEMPLATE

    cat_key = (category or "preference").strip().lower().replace("-", "_").replace(" ", "_")
    target_heading = _CATEGORY_TO_HEADING.get(cat_key, "Core Voice Preferences")

    clean_note = (note or "").strip()
    if clean_note:
        markdown = _upsert_section_bullet(markdown, target_heading, clean_note)

    if taste_presets:
        for raw_preset in taste_presets:
            key = str(raw_preset).strip()
            if not key:
                continue
            norm = key.lower().replace("-", "_").replace(" ", "_")
            preset_desc = TASTE_PRESETS.get(norm)
            bullet = f"Preset `{norm}`: {preset_desc}" if preset_desc else key
            preset_heading = target_heading if not clean_note else "Saved Taste Notes"
            markdown = _upsert_section_bullet(markdown, preset_heading, bullet)

    markdown = _update_defaults_section(
        markdown,
        audience=audience,
        custom_audience=custom_audience,
        custom_audiences=custom_audiences,
        chosen_take=chosen_take,
    )

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(markdown.rstrip() + "\n", encoding="utf8")
    return get_voice_profile(platform=platform, cwd=cwd)
