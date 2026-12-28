"""Command-line interface for Readout (`polish`, `inspect`, `scorecard`, `voice`, `audiences`, `serve`)."""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from serving.audiences import list_audiences, resolve_audience
from serving.engine import ReadoutEngine
from serving.router import inspect_document
from serving.scorecard import compute_scorecard
from serving.voice_memory import get_voice_profile, record_voice_preference, resolve_voice_path


def _read_input_text(file_arg: str) -> str:
    if file_arg == "-":
        return sys.stdin.read()
    path = Path(file_arg)
    if not path.is_file():
        raise FileNotFoundError(f"Input file not found: {path}")
    return path.read_text(encoding="utf8")


def _cmd_inspect(args: argparse.Namespace) -> int:
    text = _read_input_text(args.file)
    report = inspect_document(text, origin=args.origin)
    if args.json:
        print(json.dumps(report, indent=2))
        return 0

    print(
        f"Words: {report['total_words']} | Voice Directness: {report['voice_directness']:.1f}/100 | "
        f"Prose Slop: {report['prose_slop']:.2f} | Overall Slop: {report['overall_slop']:.2f}"
    )
    print(f"Recommended Mode: {report['recommended_mode']} ({report['reason']})")
    if report["sections"]:
        print("\nSections:")
        for sec in report["sections"]:
            flags = ", ".join(sec["flags"]) if sec["flags"] else "clean"
            label = "Crisp Rewrite" if sec["recommended_adapter"] == "ai_deslop" else "Steady Edit"
            print(
                f"  [{sec['sec_idx']}] {sec['heading']} ({sec['words']}w) -> "
                f"{label} ({sec['recommended_adapter']}) | voice={sec['voice_directness']:.1f}/100 "
                f"| prose_slop={sec['prose_slop']:.2f} [{flags}]"
            )
    if report.get("suggestions"):
        print("\nWhere to Tighten:")
        for sug in report["suggestions"]:
            print(f"  [{sug['severity'].upper()}] {sug['heading']}: {sug['title']} — {sug['detail']}")
    return 0


def _cmd_scorecard(args: argparse.Namespace) -> int:
    before_text = _read_input_text(args.before_file)
    after_text = _read_input_text(args.after_file)
    report = compute_scorecard(
        before_text,
        after_text,
        edits_accepted=args.edits_accepted,
        crisp_picks=args.crisp_picks,
        steady_picks=args.steady_picks,
    )
    if args.json:
        print(json.dumps(report, indent=2))
        return 0

    h = report["headline"]
    print(
        f"Voice Directness: {h['voice_directness_before']:.1f} -> {h['voice_directness_after']:.1f}/100 "
        f"({h['voice_boost_pct']:+.1f}%) | "
        f"Prose Slop: {h['prose_slop_before']:.2f} -> {h['prose_slop_after']:.2f} "
        f"(-{h['slop_reduction_pct']:.1f}%) | "
        f"Fidelity: {'PASS' if h['fidelity_pass'] else 'FAIL'} "
        f"({h['structured_blocks_preserved']} blocks preserved)"
    )
    print()
    print(report["markdown_table"])
    return 0


def _cmd_polish(args: argparse.Namespace) -> int:
    text = _read_input_text(args.file)
    taste_presets = [t.strip() for t in (args.taste or []) if t.strip()]
    with ReadoutEngine() as engine:
        result = engine.polish_document(
            text,
            origin=args.origin,
            mode=args.mode,
            user_guidance=args.guidance,
            taste_presets=taste_presets or None,
            audience=args.audience,
            det_retry=not args.no_det_retry,
            tiebreak_threshold=args.tiebreak_threshold,
            use_voice_profile=not args.no_voice_profile,
            remember_preference=bool(args.remember),
            api_key=args.api_key,
        )

    rewritten = result["rewritten_markdown"]
    if args.in_place:
        if args.file == "-":
            raise ValueError("--in-place cannot be used with stdin ('-')")
        Path(args.file).write_text(rewritten, encoding="utf8")
        print(
            f"Updated {args.file} ({result['mode']}, {result['wall_latency_s']:.2f}s, "
            f"masked_det_pass={result['verification']['masked_det_pass']})",
            file=sys.stderr,
        )
    elif args.output:
        out_path = Path(args.output)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(rewritten, encoding="utf8")
        print(
            f"Wrote {out_path} ({result['mode']}, {result['wall_latency_s']:.2f}s, "
            f"masked_det_pass={result['verification']['masked_det_pass']})",
            file=sys.stderr,
        )
    elif args.json:
        print(json.dumps(result, indent=2))
    else:
        sys.stdout.write(rewritten)
    return 0


def _cmd_voice(args: argparse.Namespace) -> int:
    plat = args.platform or None
    if args.path:
        info = resolve_voice_path(platform=plat)
        if args.json:
            print(json.dumps(info, indent=2))
        else:
            print(info["path"])
        return 0

    if args.add or args.audience:
        profile = record_voice_preference(
            note=args.add or "",
            category=args.category,
            audience=args.audience or None,
            platform=plat,
        )
    else:
        profile = get_voice_profile(platform=plat)

    if args.json:
        print(json.dumps(profile, indent=2))
        return 0

    status_label = "active" if profile["exists"] else "not created yet"
    print(f"Voice Memory ({profile['platform']}, {status_label}): {profile['path']}")
    if profile.get("repo_override_path"):
        print(f"Repo Override: {profile['repo_override_path']}")
    print()
    sys.stdout.write(profile["markdown"].rstrip() + "\n")
    return 0


def _cmd_audiences(args: argparse.Namespace) -> int:
    if args.audience:
        profile = resolve_audience(args.audience)
        if args.json:
            print(json.dumps(profile, indent=2))
            return 0
        custom_tag = " [custom]" if profile.get("is_custom") else f" [{profile.get('group')}]"
        print(f"{profile['label']} (`{profile['value']}`){custom_tag}")
        print(f"  {profile['description']}")
        print("  Default preferences:")
        for item in profile.get("default_preferences") or []:
            print(f"    - {item}")
        print("  Always preserve:")
        for item in profile.get("always_preserve") or []:
            print(f"    - {item}")
        print("  Avoid:")
        for item in profile.get("avoid") or []:
            print(f"    - {item}")
        return 0

    audiences = list_audiences()
    voice_profile = get_voice_profile()
    custom_audiences = list(voice_profile.get("custom_audiences") or [])
    default_audience = str(voice_profile.get("default_audience") or "peer software engineers")

    if args.json:
        print(
            json.dumps(
                {
                    "audiences": audiences,
                    "custom_audiences": custom_audiences,
                    "default_audience": default_audience,
                },
                indent=2,
            )
        )
        return 0

    print(f"Readout Audience Defaults ({len(audiences)} built-in profiles | active default: {default_audience})")
    groups: dict[str, list[dict]] = {}
    for aud in audiences:
        groups.setdefault(str(aud.get("group") or "Other"), []).append(aud)

    for group_name, items in groups.items():
        print(f"\n== {group_name} ==")
        for aud in items:
            print(f"\n* {aud['label']} (`{aud['value']}`, id: {aud['id']})")
            print(f"  {aud['description']}")
            print("  Default preferences:")
            for pref in aud.get("default_preferences") or []:
                print(f"    - {pref}")
            print("  Always preserve:")
            for keep in aud.get("always_preserve") or []:
                print(f"    - {keep}")
            print("  Avoid:")
            for ban in aud.get("avoid") or []:
                print(f"    - {ban}")

    if custom_audiences:
        print("\n== Custom (from voice.md) ==")
        for ca in custom_audiences:
            print(f"  - {ca}")
    print("\nTip: Pass any built-in or custom audience with --audience '<audience>'.")
    return 0


def _cmd_serve(args: argparse.Namespace) -> int:
    import uvicorn

    if args.dev:
        os.environ["READOUT_DEV"] = "1"
    uvicorn.run(
        "serving.web_app:app",
        host=args.host,
        port=args.port,
        reload=bool(args.reload),
        log_level="info",
    )
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="readout",
        description="CLI for inspecting, scoring, polishing, and serving Readout.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_inspect = sub.add_parser("inspect", help="Inspect routing and slop signals offline (<5 ms).")
    p_inspect.add_argument("file", help="Path to Markdown file, or '-' for stdin.")
    p_inspect.add_argument(
        "--origin",
        choices=("unknown", "ai_raw", "ai_human_edited", "human_raw"),
        default="unknown",
        help="Optional provenance hint.",
    )
    p_inspect.add_argument("--json", action="store_true", help="Emit JSON output.")
    p_inspect.set_defaults(func=_cmd_inspect)

    p_score = sub.add_parser("scorecard", help="Compute the Slop & Voice Improvement Scorecard between two files.")
    p_score.add_argument("before_file", help="Path to original Markdown file (or '-' for stdin).")
    p_score.add_argument("after_file", help="Path to revised Markdown file (or '-' for stdin).")
    p_score.add_argument("--edits-accepted", type=int, default=0, help="Count of accepted edits for headline summary.")
    p_score.add_argument("--crisp-picks", type=int, default=0, help="Count of Crisp Rewrite picks for headline summary.")
    p_score.add_argument("--steady-picks", type=int, default=0, help="Count of Steady Edit picks for headline summary.")
    p_score.add_argument("--json", action="store_true", help="Emit full JSON scorecard.")
    p_score.set_defaults(func=_cmd_scorecard)

    p_polish = sub.add_parser("polish", help="Polish a technical Markdown document with Readout.")
    p_polish.add_argument("file", help="Path to Markdown file, or '-' for stdin.")
    p_polish.add_argument(
        "--mode",
        choices=("best_of_2", "routed", "ai_deslop", "v3_champion"),
        default="best_of_2",
        help="Execution mode: best_of_2, routed, ai_deslop (Crisp Rewrite), or v3_champion (Steady Edit).",
    )
    p_polish.add_argument(
        "--origin",
        choices=("unknown", "ai_raw", "ai_human_edited", "human_raw"),
        default="unknown",
        help="Optional provenance hint.",
    )
    p_polish.add_argument("--guidance", default="", help="Free-form revision taste instructions.")
    p_polish.add_argument(
        "--taste",
        action="append",
        default=[],
        help="Named taste preset (repeatable, e.g. --taste crisp_rfc --taste spec_strict).",
    )
    p_polish.add_argument(
        "--audience",
        default="peer software engineers",
        help="Target audience (built-in profile, alias, or any custom audience; run 'readout audiences').",
    )
    p_polish.add_argument("--no-det-retry", action="store_true", help="Disable deterministic verify & retry.")
    p_polish.add_argument("--no-voice-profile", action="store_true", help="Skip persistent voice.md memory.")
    p_polish.add_argument("--remember", action="store_true", help="Save --guidance / --taste to voice.md.")
    p_polish.add_argument("--tiebreak-threshold", type=float, default=0.96, help="Best-of-2 similarity threshold.")
    p_polish.add_argument("--api-key", default=None, help="Explicit Tinker API key override.")
    p_polish.add_argument("-o", "--output", default=None, help="Write polished Markdown to file.")
    p_polish.add_argument("--in-place", action="store_true", help="Overwrite input file in place.")
    p_polish.add_argument("--json", action="store_true", help="Emit full JSON result to stdout.")
    p_polish.set_defaults(func=_cmd_polish)

    p_voice = sub.add_parser("voice", help="View or update persistent platform-aware voice.md preferences.")
    p_voice.add_argument("--show", action="store_true", help="Display current voice.md profile (default).")
    p_voice.add_argument("--add", default="", help="Append a deduplicated preference note to voice.md.")
    p_voice.add_argument(
        "--category",
        choices=("preference", "avoid", "preserve", "note"),
        default="preference",
        help="Section category for --add (default: preference).",
    )
    p_voice.add_argument("--audience", default="", help="Update default target audience in voice.md.")
    p_voice.add_argument("--path", action="store_true", help="Print the resolved voice.md file path.")
    p_voice.add_argument(
        "--platform",
        choices=("antigravity", "claude", "cursor", "codex", "generic"),
        default="",
        help="Optional explicit platform override.",
    )
    p_voice.add_argument("--json", action="store_true", help="Emit JSON output.")
    p_voice.set_defaults(func=_cmd_voice)

    p_aud = sub.add_parser(
        "audiences",
        help="List built-in audience profiles, default writing preferences, and saved custom audiences.",
    )
    p_aud.add_argument(
        "audience",
        nargs="?",
        default="",
        help="Optional audience name, alias, or custom label to inspect in detail.",
    )
    p_aud.add_argument("--json", action="store_true", help="Emit JSON output.")
    p_aud.set_defaults(func=_cmd_audiences)

    p_serve = sub.add_parser("serve", help="Run the Readout web server + /mcp endpoint.")
    p_serve.add_argument("--host", default="0.0.0.0", help="Bind host (default: 0.0.0.0).")
    p_serve.add_argument("--port", type=int, default=8765, help="Bind port (default: 8765).")
    p_serve.add_argument("--dev", action="store_true", help="Re-read the Readout UI bundle on every request.")
    p_serve.add_argument("--reload", action="store_true", help="Enable uvicorn auto-reload.")
    p_serve.set_defaults(func=_cmd_serve)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
