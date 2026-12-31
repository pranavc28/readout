"""Comprehensive offline unit tests for Readout serving core, scorecard, web API, CLI, and MCP server."""
from __future__ import annotations

import asyncio
import io
import json
import os
import re
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

import httpx
from fastapi.testclient import TestClient

from mcp_server.server import READOUT_UI_URI, STATUS_RESOURCE_URI, create_mcp_server
from serving.audiences import format_audience_guidance, list_audiences, resolve_audience
from serving.cli import main as cli_main
from serving.engine import ReadoutEngine, compute_pair_similarity, strip_context_echo
from serving.fidelity import (
    apply_det_verify_and_retry,
    check_pair,
    extract_proposal_status,
    mask_structured_blocks,
    normalize_h2_numbering,
    restore_structured_blocks,
    strip_html_comments_outside_fences,
)
from serving.prompts import (
    build_det_retry_prompt,
    build_grounded_prompt,
    build_selection_prompt,
)
from serving.registry import (
    BASE_MODEL,
    DEFAULT_REPO_URL,
    DraftStore,
    get_adapters,
    get_backend,
    get_extra_models,
    get_registry_status,
    get_repo_url,
    get_rpm,
    get_status,
    is_dev_mode,
    load_app_html,
    resolve_api_key,
)
from serving.router import inspect_document
from serving.changes import compute_changes
from serving.scorecard import compute_scorecard, format_scorecard_report
from serving.signals import (
    analyze_prose_craft,
    build_tightening_suggestions,
    compute_voice_directness,
    score_input_signals,
    split_document,
)
from serving.voice_memory import (
    extract_prompt_memory,
    get_voice_profile,
    record_voice_preference,
    resolve_voice_path,
    save_voice_markdown,
)
from serving.web_app import create_app


class TestRegistryAndCredentials(unittest.TestCase):
    def test_published_adapter_uris_and_human_labels(self) -> None:
        adapters = get_adapters()
        self.assertIn("ai_deslop", adapters)
        self.assertIn("v3_champion", adapters)
        self.assertEqual(
            adapters["ai_deslop"]["uri"],
            "tinker://2f7714a8-6223-5bf6-838e-303c35a6d4f5:train:0/sampler_weights/ai_deslop_rpo-final-sampler",
        )
        self.assertEqual(
            adapters["v3_champion"]["uri"],
            "tinker://76d23482-dc8f-52d8-bd0b-8501b84cf4d1:train:0/sampler_weights/v3_champion_rpo-final-sampler",
        )
        self.assertEqual(adapters["ai_deslop"]["base_model"], BASE_MODEL)
        self.assertEqual(adapters["ai_deslop"]["display_label"], "Full Rewrite")
        self.assertIn("cut filler", adapters["ai_deslop"]["short_description"])
        self.assertEqual(adapters["v3_champion"]["display_label"], "Light Edit")
        self.assertIn("keeping your phrasing intact", adapters["v3_champion"]["short_description"])

    def test_readout_env_vars_with_legacy_fallback(self) -> None:
        with mock.patch.dict(
            os.environ,
            {
                "READOUT_BACKEND": "",
                "DOC_POLISH_BACKEND": "sdk",
                "READOUT_RPM": "",
                "DOC_POLISH_RPM": "12",
                "READOUT_DEV": "",
                "DOC_POLISH_DEV": "1",
                "READOUT_REPO": "",
                "DOC_POLISH_REPO": "https://example.com/legacy",
            },
            clear=False,
        ):
            self.assertEqual(get_backend(), "sdk")
            self.assertEqual(get_rpm(), 12)
            self.assertTrue(is_dev_mode())
            self.assertEqual(get_repo_url(), "https://example.com/legacy")

        with mock.patch.dict(
            os.environ,
            {
                "READOUT_BACKEND": "oai",
                "DOC_POLISH_BACKEND": "sdk",
                "READOUT_RPM": "45",
                "DOC_POLISH_RPM": "12",
                "READOUT_DEV": "0",
                "DOC_POLISH_DEV": "1",
                "READOUT_REPO": "https://github.com/pranavc28/readout",
                "DOC_POLISH_REPO": "https://example.com/legacy",
            },
            clear=False,
        ):
            self.assertEqual(get_backend(), "oai")
            self.assertEqual(get_rpm(), 45)
            self.assertFalse(is_dev_mode())
            self.assertEqual(get_repo_url(), DEFAULT_REPO_URL)

    def test_load_app_html_prefers_readout_env_over_legacy(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p_readout = Path(tmp) / "readout.html"
            p_legacy = Path(tmp) / "legacy.html"
            p_readout.write_text("<html><body>READOUT_NEW</body></html>", encoding="utf8")
            p_legacy.write_text("<html><body>LEGACY_OLD</body></html>", encoding="utf8")

            with mock.patch.dict(
                os.environ,
                {"READOUT_APP_HTML": str(p_readout), "DOC_POLISH_APP_HTML": str(p_legacy)},
                clear=False,
            ):
                self.assertIn("READOUT_NEW", load_app_html())

            with mock.patch.dict(
                os.environ,
                {"READOUT_APP_HTML": "", "DOC_POLISH_APP_HTML": str(p_legacy)},
                clear=False,
            ):
                self.assertIn("LEGACY_OLD", load_app_html())

    def test_api_key_resolution_priority_and_sandbox_safety(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cred_file = Path(tmp) / "credentials.json"
            cred_file.write_text(
                json.dumps(
                    {
                        "version": 1,
                        "default": "k1",
                        "keys": {"k1": {"type": "manual", "key": "file-secret-key", "name": "local"}},
                    }
                ),
                encoding="utf8",
            )
            env_patch = {
                "TINKER_API_KEY": "env-secret-key",
                "TINKER_CREDENTIALS_PATH": str(cred_file),
            }
            with mock.patch.dict(os.environ, env_patch, clear=False):
                # 1. Explicit argument wins over env and file
                key, src = resolve_api_key("explicit-byok-key")
                self.assertEqual(key, "explicit-byok-key")
                self.assertEqual(src, "explicit")

                # 2. Env var wins over file
                key, src = resolve_api_key(None)
                self.assertEqual(key, "env-secret-key")
                self.assertEqual(src, "env")

            # 3. Local credentials file fallback when env unset
            with mock.patch.dict(
                os.environ,
                {"TINKER_API_KEY": "", "TINKER_CREDENTIALS_PATH": str(cred_file)},
                clear=False,
            ):
                key, src = resolve_api_key(None)
                self.assertEqual(key, "file-secret-key")
                self.assertIn("tinker_credentials", src)

            # 4. Non-existent credentials file does not crash
            missing = Path(tmp) / "does_not_exist.json"
            with mock.patch.dict(
                os.environ,
                {"TINKER_API_KEY": "", "TINKER_CREDENTIALS_PATH": str(missing)},
                clear=False,
            ):
                key, src = resolve_api_key(None)
                self.assertIsNone(key)
                self.assertEqual(src, "none")

    def test_status_metadata_and_never_leaks_secret_key(self) -> None:
        secret = "tml-super-secret-value-12345"
        status = get_status(api_key=secret)
        self.assertEqual(status, get_registry_status(api_key=secret))
        serialized = json.dumps(status)
        self.assertNotIn(secret, serialized)
        self.assertTrue(status["ready"])
        self.assertTrue(status["byok_active"])
        self.assertEqual(status["app_name"], "Readout")
        self.assertEqual(status["repo_url"], "https://github.com/pranavc28/readout")

    def test_draft_store_persistence_and_sanitization(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            store = DraftStore(data_dir=tmp)
            saved = store.save("# Title\n\nBody text.", title="My RFC", draft_id="../evil/id")
            self.assertNotIn("/", saved["draft_id"])
            self.assertNotIn("..", saved["draft_id"])

            # Fresh DraftStore pointed at same directory should reload persisted JSON
            store2 = DraftStore(data_dir=tmp)
            loaded = store2.get(saved["draft_id"])
            self.assertIsNotNone(loaded)
            assert loaded is not None
            self.assertEqual(loaded["title"], "My RFC")
            self.assertEqual(loaded["markdown"], "# Title\n\nBody text.")


class TestFidelity(unittest.TestCase):
    def test_inline_backtick_exclusion_for_icons_and_html_comments(self) -> None:
        source = (
            "# Spec\n\n"
            "Do not put `✅` or `⚠️` icons in prose, and strip `<!-- toc -->` markers.\n"
        )
        candidate_ok = (
            "# Spec\n\n"
            "Avoid `✅` and `⚠️` icons in prose, and remove `<!-- toc -->` template markers.\n"
        )
        res_ok = check_pair(source, candidate_ok, doc_id="backtick_ok")
        self.assertTrue(res_ok["pass"], res_ok["blockers"])

        candidate_bad_icon = "# Spec\n\nEverything works ✅ now.\n"
        res_icon = check_pair(source, candidate_bad_icon, doc_id="bare_icon")
        self.assertFalse(res_icon["pass"])
        self.assertTrue(any("inline_status_icons_in_prose" in b for b in res_icon["blockers"]))

        candidate_bad_comment = "# Spec\n\n<!-- leftover template -->\nBody.\n"
        res_comment = check_pair(source, candidate_bad_comment, doc_id="bare_comment")
        self.assertFalse(res_comment["pass"])
        self.assertTrue(any("leftover_html_comments" in b for b in res_comment["blockers"]))

    def test_strip_html_comments_preserves_fences_and_inline_code(self) -> None:
        text = (
            "Intro <!-- remove me --> keeps `<!-- keep inline -->`.\n\n"
            "```html\n<!-- keep inside fence -->\n<div>hi</div>\n```\n"
        )
        cleaned = strip_html_comments_outside_fences(text)
        self.assertNotIn("remove me", cleaned)
        self.assertIn("`<!-- keep inline -->`", cleaned)
        self.assertIn("<!-- keep inside fence -->", cleaned)

    def test_empty_retry_guard_never_overwrites_nonempty_output(self) -> None:
        source = "# Proposal\n\n## Motivation\n\nFix scheduling latency.\n"
        initial_cand = "# Proposal\n\n### Why fix it\n\nFix scheduling latency.\n"
        retry_calls = 0

        def empty_retry(_prompt: str) -> str:
            nonlocal retry_calls
            retry_calls += 1
            return "   \n  "

        final_md, final_det, meta = apply_det_verify_and_retry(
            source_text=source,
            candidate_md=initial_cand,
            doc_id="empty_guard",
            prompt_text="prompt",
            retry_fn=empty_retry,
        )
        self.assertEqual(retry_calls, 1)
        self.assertTrue(meta["det_retry_triggered"])
        self.assertFalse(meta["det_retry_helped"])
        self.assertEqual(final_md, initial_cand)
        self.assertFalse(final_det["pass"])

    def test_mechanical_html_comment_strip_avoids_model_retry(self) -> None:
        source = "# Proposal\n\nClean body.\n"
        initial_cand = "# Proposal\n\n<!-- stale comment -->\nClean body.\n"
        retry_calls = 0

        def should_not_run(_prompt: str) -> str:
            nonlocal retry_calls
            retry_calls += 1
            return ""

        final_md, final_det, meta = apply_det_verify_and_retry(
            source_text=source,
            candidate_md=initial_cand,
            doc_id="html_fast",
            prompt_text="prompt",
            retry_fn=should_not_run,
        )
        self.assertEqual(retry_calls, 0)
        self.assertTrue(final_det["pass"])
        self.assertEqual(meta["det_retry_mode"], "mechanical_html_strip")
        self.assertNotIn("stale comment", final_md)

    def test_mask_and_restore_mermaid_and_pipe_tables(self) -> None:
        doc = (
            "# Architecture\n\n"
            "```mermaid\n"
            "flowchart LR\n"
            '    A["Coding Agents\\n(Antigravity)"] --> B["MCP Server"]\n'
            "```\n\n"
            "| Adapter | Score |\n"
            "|---|---:|\n"
            "| `ai_deslop` | 0.407 |\n"
            "| `v3_champion` | 31/40 |\n\n"
            "```markdown\n"
            "| Inside Code | Not Masked |\n"
            "|---|---|\n"
            "| a | b |\n"
            "```\n"
        )
        masked, store = mask_structured_blocks(doc)
        self.assertEqual(len(store), 2)
        self.assertTrue(all(tok.startswith("__READOUT_BLOCK_") for tok in store))
        self.assertNotIn("flowchart LR", masked)
        self.assertNotIn("| `ai_deslop` |", masked)
        self.assertIn("| Inside Code | Not Masked |", masked)

        det = check_pair(masked, masked, doc_id="masked_check")
        self.assertTrue(det["pass"], det["blockers"])

        restored = restore_structured_blocks(masked, store)
        self.assertEqual(restored, doc)

    def test_pipe_table_separator_does_not_span_newlines(self) -> None:
        non_table = (
            "Line with | pipes | here.\n"
            "\n"
            "| --- |\n"
            "Not a table.\n"
        )
        masked, store = mask_structured_blocks(non_table)
        self.assertEqual(store, {})
        self.assertEqual(masked, non_table)

    def test_normalize_h2_numbering_digit_prefix_safe(self) -> None:
        src1 = "## 1. Context & Problem Statement\n\nDetails here."
        cand1 = "## Context and Problem\n\nDetails here."
        self.assertEqual(
            normalize_h2_numbering(src1, cand1),
            "## 1. Context and Problem\n\nDetails here.",
        )

        src10 = "## 10.2) Rollout Plan\n\nSteps."
        cand10 = "## 3. Rollout Strategy\n\nSteps."
        self.assertEqual(
            normalize_h2_numbering(src10, cand10),
            "## 10.2) Rollout Strategy\n\nSteps.",
        )

        src_unnum = "## Motivation\n\nDetails."
        cand_unnum = "## Motivation\n\nTighter details."
        self.assertEqual(normalize_h2_numbering(src_unnum, cand_unnum), cand_unnum)

    def test_extract_proposal_status(self) -> None:
        swift_doc = "# SE-0300\n\n* Proposal: SE-0300\n* Status: **Implemented (Swift 5.4)**\n\n## Intro\nHi.\n"
        info = extract_proposal_status(swift_doc)
        self.assertIsNotNone(info)
        assert info is not None
        self.assertEqual(info["kind"], "implemented_version")
        self.assertEqual(info["token"], "Swift 5.4")


class TestSignalsAndRouter(unittest.TestCase):
    def test_ai_draft_vs_human_rfc_and_spec_density(self) -> None:
        ai_draft = (
            "# RFC: Cache Layer\n\n"
            "## Motivation\n\n"
            "It's worth noting that this holistic proposal leverages a seamless and robust paradigm. "
            "In order to ensure smooth and seamless performance, this approach ensures stability.\n\n"
            "- **Speed:** Fast responses.\n"
            "- **Reliability:** Better uptime.\n"
            "- **Scalability:** Handles load.\n"
            "- **Observability:** Full metrics.\n\n"
            "## Key Takeaways\n\n"
            "This thoughtfully designed architecture streamlines operations.\n"
        )
        sig_ai = score_input_signals(ai_draft)
        self.assertGreater(sig_ai["S_ai"], 1.5)
        self.assertGreaterEqual(sig_ai["lex_hits"], 2)
        self.assertGreater(sig_ai["standalone_slop_score"], 1.0)
        self.assertTrue(any("generic_recap_heading" == f for f in sig_ai["flags"]))

        human_rfc = (
            "# KEP-1234: Pod Scheduling Gate\n\n"
            "<!-- toc -->\n\n"
            "## Release Signoff Checklist\n\n"
            "Confirmed by SIG Scheduling.\n\n"
            "## Motivation\n\n"
            "Schedulers currently retry unschedulable pods too eagerly when external controllers "
            "have not finished binding storage volumes.\n"
        )
        sig_rfc = score_input_signals(human_rfc)
        self.assertGreaterEqual(sig_rfc["S_rfc"], 0.9)
        self.assertEqual(sig_rfc["S_ai"], 0.0)
        insp_rfc = inspect_document(human_rfc)
        self.assertEqual(insp_rfc["recommended_mode"], "v3_champion")

        spec_section = (
            "## 6. MCP Server API Specification\n\n"
            "Expose `POST /api/polish-selection` with `selection: str`, `mode: Literal['best_of_2']`, "
            "`--det-retry`, `user_guidance: str`, `taste_presets: list[str]`, and `api_key: str`.\n\n"
            "```json\n{\"mode\": \"best_of_2\"}\n```\n\n"
            "```python\ndef polish(selection: str) -> dict:\n    return {}\n```\n"
        )
        sig_spec = score_input_signals(spec_section)
        self.assertGreaterEqual(sig_spec["S_spec"], 0.85)
        self.assertIn("high_spec_density", sig_spec["flags"])

    def test_split_document_preserves_inline_code_and_ignores_fenced_h2(self) -> None:
        doc = (
            "# My `CoreEngine` Design\n\n"
            "Status: Implemented (Swift 5.8)\n\n"
            "Short preamble note.\n\n"
            "## 1. Handling `##` Headings\n\n"
            "Example markdown:\n\n"
            "```markdown\n"
            "## Not A Real Section Split\n"
            "Body inside fence.\n"
            "```\n\n"
            "## 2. Rollout with `--dry-run`\n\n"
            "Second section body.\n"
        )
        title, preamble, status, sections = split_document(doc)
        self.assertEqual(title, "# My `CoreEngine` Design")
        self.assertEqual(status, "Status: Implemented (Swift 5.8)")
        self.assertIn("Short preamble note.", preamble)
        self.assertEqual(len(sections), 2)
        self.assertEqual(sections[0][0], "1. Handling `##` Headings")
        self.assertIn("## Not A Real Section Split", sections[0][1])
        self.assertEqual(sections[1][0], "2. Rollout with `--dry-run`")

    def test_inspect_document_schema_and_mixed_sections(self) -> None:
        hybrid = (
            "# Hybrid Design Doc\n\n"
            "## 1. Motivation\n\n"
            "It's worth noting that this holistic proposal leverages seamless synergy to empower teams.\n\n"
            "**Primary Pain:** Latency spikes happen during cold starts.\n\n"
            "## 2. API Specification & Parameters\n\n"
            "Call `POST /v1/jobs` with `job_id: str`, `timeout_ms: int`, and `--strict-mode`.\n\n"
            "```json\n{\"job_id\": \"abc\", \"timeout_ms\": 500}\n```\n\n"
            "```yaml\nretries: 2\n```\n"
        )
        report = inspect_document(hybrid, origin="ai_human_edited")
        for key in ("total_words", "overall_slop", "S_ai", "S_rfc", "S_ai_adj", "recommended_mode", "sections"):
            self.assertIn(key, report)
        self.assertEqual(len(report["sections"]), 2)
        sec0, sec1 = report["sections"]
        for sk in ("sec_idx", "heading", "words", "S_ai", "S_spec", "prose_slop", "flags", "recommended_adapter"):
            self.assertIn(sk, sec0)
        self.assertEqual(sec0["recommended_adapter"], "ai_deslop")
        self.assertEqual(sec1["recommended_adapter"], "v3_champion")
        self.assertIn(report["recommended_mode"], ("routed", "best_of_2"))


class TestScorecard(unittest.TestCase):
    def test_scorecard_eliminates_slop_and_preserves_structured_blocks(self) -> None:
        before = (
            "# RFC: Adaptive Edge Cache\n\n"
            "## Why Change Caching\n\n"
            "It's worth noting that delivering a seamless and robust paradigm at scale matters. "
            "This approach ensures teams leverage synergy cleanly.\n\n"
            "**Core Constraint:** Static 300s TTLs cause stale reads.\n\n"
            "- **Stale Reads:** Edge nodes serve stale routing policies.\n"
            "- **Cold Purge:** Clearing namespaces hits origin DBs.\n"
            "- **Debugging:** Operators lack version headers.\n"
            "- **Failover:** Partitions need predictable fallback.\n\n"
            "| Mode | Trigger |\n"
            "|---|---|\n"
            "| Broker outage | `lag > 20s` |\n\n"
            "```mermaid\n"
            "flowchart LR\n"
            "    A --> B\n"
            "```\n\n"
            "```yaml\n"
            "fallback_ttl_seconds: 300\n"
            "```\n\n"
            "## Key Takeaways\n\n"
            "This thoughtfully designed proposal streamlines operations.\n"
        )
        after = (
            "# RFC: Adaptive Edge Cache\n\n"
            "## Motivation\n\n"
            "Static 300-second TTLs create stale routing reads across regions, trigger origin spikes on cold "
            "namespace purges, and hide version mismatches during incidents. Emit monotonic `config_version` "
            "events per region and fall back to the 300s TTL during broker partitions.\n\n"
            "| Mode | Trigger |\n"
            "|---|---|\n"
            "| Broker outage | `lag > 20s` |\n\n"
            "```mermaid\n"
            "flowchart LR\n"
            "    A --> B\n"
            "```\n\n"
            "```yaml\n"
            "fallback_ttl_seconds: 300\n"
            "```\n"
        )
        sc = compute_scorecard(before, after, edits_accepted=3, crisp_picks=2, steady_picks=1)

        # Verify no cryptic internal router signals leak into user-facing scorecard
        serialized = json.dumps(sc)
        for forbidden in ("S_ai", "S_rfc", "S_adj", "ai_signal"):
            self.assertNotIn(forbidden, serialized)

        # Verify the exact 13 count-based checks; composite scores stay out of the table
        metric_ids = [m["id"] for m in sc["metrics"]]
        self.assertEqual(
            metric_ids,
            [
                "bold_bullets",
                "bold_pseudo_headings",
                "subtle_hedges",
                "buzzwords",
                "passive_voice",
                "long_sentences",
                "wordy_phrases",
                "dense_paragraphs",
                "vague_qualifiers",
                "question_headings",
                "generic_recaps",
                "word_count",
                "fidelity_gate",
            ],
        )
        by_id = {m["id"]: m for m in sc["metrics"]}
        self.assertEqual(by_id["passive_voice"]["label"], "Passive Constructions")
        self.assertEqual(by_id["passive_voice"]["category"], "Voice")
        self.assertEqual(by_id["long_sentences"]["label"], "Long Sentences (>32w)")
        self.assertEqual(by_id["long_sentences"]["category"], "Clarity")
        self.assertEqual(by_id["wordy_phrases"]["label"], "Wordy Phrases")
        self.assertEqual(by_id["wordy_phrases"]["category"], "Clarity")
        self.assertEqual(by_id["dense_paragraphs"]["label"], "Dense Paragraphs (>110w)")
        self.assertEqual(by_id["dense_paragraphs"]["category"], "Clarity")
        self.assertEqual(by_id["vague_qualifiers"]["label"], "Vague Qualifiers")
        self.assertEqual(by_id["vague_qualifiers"]["category"], "Clarity")
        self.assertIn("remaining_suggestions", sc)
        self.assertIsInstance(sc["remaining_suggestions"], list)

        # All slop dimensions eliminated
        for mid in (
            "bold_bullets",
            "bold_pseudo_headings",
            "subtle_hedges",
            "buzzwords",
            "question_headings",
            "generic_recaps",
        ):
            self.assertGreater(by_id[mid]["before"], 0, mid)
            self.assertEqual(by_id[mid]["after"], 0, mid)
            self.assertEqual(by_id[mid]["display_boost"], f"-{by_id[mid]['before']}", mid)
            self.assertEqual(by_id[mid]["status"], "improved", mid)

        # Word count informational delta
        self.assertEqual(by_id["word_count"]["status"], "info")
        self.assertNotIn("%", sc["markdown_table"])

        # Fidelity gate passed and preserved all 3 structured blocks (pipe table + mermaid + yaml)
        self.assertTrue(sc["fidelity"]["pass"])
        self.assertEqual(sc["headline"]["structured_blocks_preserved"], "3/3")
        self.assertEqual(by_id["fidelity_gate"]["after"], "PASS")
        self.assertEqual(by_id["fidelity_gate"]["status"], "clean")
        self.assertEqual(sc["headline"]["edits_accepted"], 3)
        self.assertEqual(sc["headline"]["crisp_picks"], 2)
        self.assertEqual(sc["headline"]["steady_picks"], 1)

        # Markdown GFM table has exact header & 13 rows
        table_lines = sc["markdown_table"].splitlines()
        self.assertEqual(table_lines[0], "| Check | Category | Before | After | Change |")
        self.assertEqual(len(table_lines), 15)

    def test_scorecard_clean_document_and_table_masking(self) -> None:
        clean_with_table = (
            "# Architecture\n\n"
            "The worker drains pending events in bounded batches.\n\n"
            "| Parameter | Default |\n"
            "|---|---|\n"
            "| `batch_size` | 128 |\n"
        )
        sc = compute_scorecard(clean_with_table, clean_with_table)
        by_id = {m["id"]: m for m in sc["metrics"]}

        # Table is masked, so clean prose stays clean, and every row is still listed
        self.assertEqual(sc["headline"]["voice_directness_after"], 100.0)
        self.assertEqual(by_id["buzzwords"]["display_boost"], "No change")
        self.assertEqual(by_id["buzzwords"]["status"], "clean")
        self.assertIn("| Buzzwords | Voice | 0 | 0 | No change |", sc["markdown_table"])
        self.assertEqual(sc["changes"]["summary"], "No changes.")
        self.assertEqual(sc["headline"]["structured_blocks_preserved"], "1/1")
        self.assertTrue(sc["headline"]["fidelity_pass"])

    def test_scorecard_detects_regressions_and_dropped_blocks(self) -> None:
        before = (
            "# Spec\n\n"
            "Gateways enforce a 300s fallback TTL.\n\n"
            "```yaml\n"
            "fallback_ttl_seconds: 300\n"
            "```\n"
        )
        # Regresses by dropping code block and adding buzzwords + hedge + question heading
        after = (
            "# Spec\n\n"
            "## Why Use Fallbacks\n\n"
            "It's worth noting that this seamless paradigm leverages synergy.\n"
        )
        sc = compute_scorecard(before, after)
        by_id = {m["id"]: m for m in sc["metrics"]}

        self.assertEqual(by_id["buzzwords"]["status"], "regressed")
        self.assertIn("(worse)", by_id["buzzwords"]["display_boost"])
        self.assertEqual(by_id["question_headings"]["status"], "regressed")
        self.assertFalse(sc["headline"]["fidelity_pass"])
        self.assertEqual(sc["headline"]["structured_blocks_preserved"], "0/1")
        self.assertEqual(by_id["fidelity_gate"]["after"], "FAIL")
        self.assertEqual(by_id["fidelity_gate"]["status"], "regressed")


class TestChanges(unittest.TestCase):
    FILLER = "The team met with store managers on Monday and collected the weekly sales figures from each region. "

    def _memo(self, *lines: str) -> str:
        return "# Memo\n\n" + "\n\n".join([self.FILLER * 5] * 20 + list(lines)) + "\n"

    def test_light_edit_reads_as_light_and_never_as_a_percentage_gain(self) -> None:
        before = self._memo("It's worth noting that sales rose.", "Because costs fell, profit rose.")
        after = self._memo("Sales rose.", "Profit rose because costs fell.")
        report = compute_scorecard(before, after)
        changes = report["changes"]
        self.assertEqual(changes["edit_count"], 2)
        self.assertEqual(
            changes["summary"], "2 edits, under 1% of words changed. Light edit: your draft was already clean."
        )
        self.assertEqual(changes["edits"][0]["reason"], 'Cut hedge phrase "it\'s worth noting that"')
        self.assertEqual(changes["edits"][1]["reason"], "Reordered, same words")
        for edit in changes["edits"]:
            self.assertEqual("".join(s["text"] for s in edit["diff"] if s["type"] != "ins"), edit["before"])
            self.assertEqual("".join(s["text"] for s in edit["diff"] if s["type"] != "del"), edit["after"])

        text = format_scorecard_report(report)
        self.assertLess(text.index("## What changed"), text.index("## Checks"))
        self.assertIn("Marked-up copy", text)
        self.assertIn("| AI Hedge Phrases | Voice | 1 | 0 | -1 |", text)
        self.assertNotIn("100%", text)
        self.assertNotIn("Directness", text)

    def test_light_edit_of_a_flagged_draft_is_not_called_clean(self) -> None:
        flagged = ["It's worth noting that we leverage a robust, seamless plan."] * 4
        report = compute_scorecard(self._memo(*flagged, "Sales rose."), self._memo(*flagged, "Sales grew."))
        self.assertTrue(report["changes"]["is_light_edit"])
        self.assertNotIn("already clean", report["changes"]["summary"])

    def test_splits_moves_and_block_changes_are_each_one_edit(self) -> None:
        split = compute_changes(
            "The cache expires entries after five minutes and the worker reloads them from the primary store.",
            "The cache expires entries after five minutes. The worker reloads them from the primary store.",
        )
        self.assertEqual([e["reason"] for e in split["edits"]], ["Split sentence"])

        moved = compute_changes("# T\n\nAlpha one.\n\nBeta two.\n\nGamma six.\n", "# T\n\nBeta two.\n\nGamma six.\n\nAlpha one.\n")
        self.assertEqual([e["reason"] for e in moved["edits"]], ["Moved, same text"])

        code = compute_changes("```yaml\nttl: 300\n```\n", "```yaml\nttl: 60\n```\n")
        self.assertEqual([e["reason"] for e in code["edits"]], ["Code block changed: check this one"])

    def test_no_edits_spacing_only_and_empty_inputs(self) -> None:
        self.assertEqual(compute_changes("", "")["summary"], "No changes.")
        self.assertEqual(
            compute_changes("One. Two.\n", "One.\n\nTwo.\n")["summary"], "Only spacing or paragraph breaks changed."
        )
        self.assertEqual(compute_changes("One two.\n", "")["changed_pct"], 100.0)

    def test_change_table_escapes_pipes_and_says_when_it_is_cut(self) -> None:
        before = "\n\n".join(f"Item {i} uses the old a|b value." for i in range(40))
        changes = compute_changes(before, before.replace("old", "new"))
        self.assertEqual(changes["edit_count"], 40)
        self.assertEqual(len(changes["edits"]), 40)
        self.assertIn("a\\|b", changes["markdown_table"])
        self.assertIn("Showing the first 25 of 40 edits.", changes["markdown_table"])


class TestPrompts(unittest.TestCase):
    def test_grounded_prompt_concise_and_surgical_and_taste(self) -> None:
        base = build_grounded_prompt("# Title\n\n## Sec\n\nText.", slice_name="kep_full")
        self.assertIn("## Source Proposal", base)
        self.assertNotIn("standalone section-level rewrite", base)
        self.assertNotIn("## Author Taste & Revision Instructions", base)

        surg = build_grounded_prompt(
            "# Title\n\n## Sec\n\nText.",
            slice_name="kep_surgical",
            user_guidance="Keep numbers exact and cut filler.",
            taste_presets=["crisp_rfc"],
        )
        self.assertTrue(surg.startswith("This is a standalone section-level rewrite."))
        self.assertIn("## Author Taste & Revision Instructions", surg)
        self.assertIn("Keep numbers exact and cut filler.", surg)
        self.assertIn("Keep sentences tight and direct", surg)

    def test_selection_prompt_context_and_taste_injection(self) -> None:
        prompt = build_selection_prompt(
            "It's worth noting that this seamless cache improves p99 latency.",
            surrounding_before="Gateways currently use static 300s TTLs.",
            surrounding_after="Fallback behavior is covered in Section 4.",
            doc_title="Edge Cache RFC",
            user_guidance="Keep under 18 words.",
            taste_presets=["less_hedgy", "Custom crisp voice"],
        )
        self.assertIn("Document Title: Edge Cache RFC", prompt)
        self.assertIn("## Surrounding Context (Read-Only — Do Not Repeat)", prompt)
        self.assertIn("Gateways currently use static 300s TTLs.", prompt)
        self.assertIn("Fallback behavior is covered in Section 4.", prompt)
        self.assertIn("## Author Taste & Revision Instructions", prompt)
        self.assertIn("Keep under 18 words.", prompt)
        self.assertIn("Custom crisp voice", prompt)
        self.assertIn("## Highlighted Selection to Rewrite", prompt)

    def test_det_retry_prompt(self) -> None:
        rp = build_det_retry_prompt("BASE PROMPT", ["question_clause_headings: ['### Why']"])
        self.assertIn("IMPORTANT MECHANICAL FIXES REQUIRED ON THIS RETRY:", rp)
        self.assertIn("question_clause_headings", rp)
        self.assertTrue(rp.endswith("BASE PROMPT"))


class TestEngineMockedHTTP(unittest.TestCase):
    def _make_mock_engine(self, handler) -> ReadoutEngine:
        transport = httpx.MockTransport(handler)
        client = httpx.Client(transport=transport)
        return ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.test/v1",
            http_client=client,
        )

    def test_polish_selection_best_of_2_racing_and_display_labels(self) -> None:
        calls: list[dict] = []

        def handler(request: httpx.Request) -> httpx.Response:
            self.assertEqual(request.url.path, "/v1/chat/completions")
            self.assertEqual(request.headers.get("Authorization"), "Bearer test-byok-key")
            body = json.loads(request.content.decode("utf8"))
            calls.append(body)
            self.assertEqual(body["reasoning_effort"], "low")
            model = body["model"]
            if "ai_deslop" in model:
                text = "Event-driven invalidation cuts stale edge reads from 300s to under 1s."
            else:
                text = "Gateways subscribe to invalidation events so stale reads drop below one second while keeping origin load bounded."
            return httpx.Response(200, json={"choices": [{"message": {"content": text}}]})

        engine = ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.test/v1",
            http_client=httpx.Client(transport=httpx.MockTransport(handler)),
        )
        res = engine.polish_selection(
            "It's worth noting that this seamless approach reduces stale reads.",
            surrounding_before="Static 300s TTLs cause stale reads.",
            user_guidance="Be crisp.",
            taste_presets=["crisp_rfc"],
            mode="best_of_2",
            api_key="test-byok-key",
        )
        self.assertEqual(len(calls), 2)
        self.assertEqual(res["mode"], "best_of_2")
        self.assertIn("ai_deslop", res["candidates"])
        self.assertIn("v3_champion", res["candidates"])
        self.assertEqual(res["candidates"]["ai_deslop"]["display_label"], "Full Rewrite")
        self.assertEqual(res["candidates"]["v3_champion"]["display_label"], "Light Edit")
        self.assertTrue(res["candidates"]["ai_deslop"]["short_description"])
        self.assertTrue(res["candidates"]["v3_champion"]["short_description"])
        self.assertTrue(res["needs_tiebreak"])
        self.assertLess(res["pair_similarity"], 0.96)
        self.assertIn(res["auto_winner"], ("ai_deslop", "v3_champion"))

    def test_polish_selection_convergent_auto_select_and_echo_strip(self) -> None:
        before = "Previous context paragraph that should not be repeated."

        def handler(request: httpx.Request) -> httpx.Response:
            text = f"{before}\n\nEvent-driven invalidation removes 300s TTL lag."
            return httpx.Response(200, json={"choices": [{"message": {"content": text}}]})

        engine = ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.test/v1",
            http_client=httpx.Client(transport=httpx.MockTransport(handler)),
        )
        res = engine.polish_selection(
            "This approach ensures seamless invalidation.",
            surrounding_before=before,
            mode="best_of_2",
            api_key="k",
        )
        self.assertFalse(res["needs_tiebreak"])
        self.assertGreaterEqual(res["pair_similarity"], 0.96)
        out = res["candidates"]["ai_deslop"]["markdown"]
        self.assertEqual(out, "Event-driven invalidation removes 300s TTL lag.")

    def _extra_model_engine(self, fail: str = "") -> ReadoutEngine:
        def handler(request: httpx.Request) -> httpx.Response:
            model = json.loads(request.content.decode("utf8"))["model"]
            if fail and fail in model:
                return httpx.Response(404, json={"error": "model not found"})
            if model == "thinkingmachines/Inkling-2-Small":
                text = "Caching cuts stale reads across regions."
            else:
                text = "Caching reduces stale reads."
            return httpx.Response(200, json={"choices": [{"message": {"content": text}}]})

        return ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.test/v1",
            http_client=httpx.Client(transport=httpx.MockTransport(handler)),
        )

    def test_all_models_adds_options_and_survives_an_unavailable_model(self) -> None:
        with mock.patch.dict(os.environ, {"READOUT_EXTRA_MODELS": "inkling_2_small, v3_champion_gspo, human_rfc"}):
            res = self._extra_model_engine(fail="human_rfc").polish_selection(
                "It's worth noting that caching reduces stale reads.",
                mode="all_models",
                use_voice_profile=False,
                api_key="k",
            )
        self.assertEqual(set(res["candidates"]), {"ai_deslop", "v3_champion"})
        self.assertIn(res["auto_winner"], res["candidates"])
        self.assertEqual(list(res["extra_candidates"]), ["inkling_2_small"])
        self.assertEqual(res["extra_candidates"]["inkling_2_small"]["display_label"], "Inkling 2 Small")
        skipped = {s["id"]: s["reason"] for s in res["skipped_models"]}
        self.assertEqual(skipped["v3_champion_gspo"], "No new suggestion for this passage.")
        self.assertIn("404", skipped["human_rfc"])

    def test_extra_models_stay_off_until_enabled(self) -> None:
        with mock.patch.dict(os.environ, {"READOUT_EXTRA_MODELS": ""}):
            self.assertEqual(get_extra_models(), {})
            res = self._extra_model_engine().polish_selection(
                "It's worth noting that caching reduces stale reads.",
                mode="all_models",
                use_voice_profile=False,
                api_key="k",
            )
            self.assertEqual(res["extra_candidates"], {})
        with mock.patch.dict(os.environ, {"READOUT_EXTRA_MODELS": "all"}):
            self.assertEqual(len(get_extra_models()), 6)
        with mock.patch.dict(os.environ, {"READOUT_EXTRA_MODELS": "inkling_9"}):
            with self.assertRaises(ValueError):
                get_extra_models()

    def test_polish_selection_det_retry_recovers_from_blocker(self) -> None:
        attempt = {"count": 0}

        def handler(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content.decode("utf8"))
            attempt["count"] += 1
            if attempt["count"] == 1:
                self.assertAlmostEqual(body["temperature"], 0.2)
                text = "Run with --invented-flag to refresh cache entries."
            else:
                self.assertAlmostEqual(body["temperature"], 0.1)
                self.assertIn("IMPORTANT MECHANICAL FIXES REQUIRED ON THIS RETRY:", body["messages"][0]["content"])
                text = "Refresh cache entries on version mismatch."
            return httpx.Response(200, json={"choices": [{"message": {"content": text}}]})

        engine = ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.test/v1",
            http_client=httpx.Client(transport=httpx.MockTransport(handler)),
        )
        res = engine.polish_selection(
            "It's worth noting that cache entries refresh on version mismatch.",
            mode="ai_deslop",
            det_retry=True,
            api_key="k",
        )
        self.assertEqual(attempt["count"], 2)
        cand = res["candidates"]["ai_deslop"]
        self.assertTrue(cand["retry_triggered"])
        self.assertTrue(cand["det_pass"])
        self.assertEqual(cand["markdown"], "Refresh cache entries on version mismatch.")

    def test_polish_document_best_of_2_sections_masking_numbering_and_scorecard(self) -> None:
        seen_prompts: list[tuple[str, str]] = []

        def handler(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content.decode("utf8"))
            model = body["model"]
            prompt = body["messages"][0]["content"]
            seen_prompts.append((model, prompt))
            tokens = re.findall(r"```preserved\n__READOUT_BLOCK_[a-f0-9]+__\n```", prompt)
            block_str = ("\n\n" + "\n\n".join(tokens)) if tokens else ""

            if "Context" in prompt:
                if "v3_champion" in model:
                    text = f"# Design Doc\n\n## Context\n\nTwo checkpoints cover distinct writing regimes.{block_str}"
                else:
                    text = f"## Context\n\nTwo LoRA checkpoints handle AI drafts and human RFCs.{block_str}"
            else:
                if "v3_champion" in model:
                    text = f"# Design Doc\n\n## Architecture\n\nThe serving core runs behind one MCP endpoint.{block_str}"
                else:
                    text = f"## Architecture\n\nOne serving core powers both the CLI and MCP server.{block_str}"

            return httpx.Response(200, json={"choices": [{"message": {"content": text}}]})

        doc = (
            "# Design Doc\n\n"
            "Status: Draft\n\n"
            "## 1. Context\n\n"
            "It's worth noting that this holistic system leverages two checkpoints.\n\n"
            "| Adapter | Role |\n"
            "|---|---|\n"
            "| `ai_deslop` | AI drafts |\n\n"
            "## 2. Architecture\n\n"
            "This approach ensures smooth and seamless execution.\n\n"
            "```mermaid\n"
            "flowchart LR\n"
            '    A["Client\\nIDE"] --> B["Server"]\n'
            "```\n"
        )
        engine = ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.test/v1",
            http_client=httpx.Client(transport=httpx.MockTransport(handler)),
        )
        res = engine.polish_document(doc, mode="best_of_2", use_voice_profile=False, api_key="k")

        self.assertEqual(len(seen_prompts), 4)
        v3_prompts = [p for m, p in seen_prompts if "v3_champion" in m]
        ai_prompts = [p for m, p in seen_prompts if "ai_deslop" in m]
        self.assertTrue(all(p.startswith("This is a standalone section-level rewrite.") for p in v3_prompts))
        self.assertTrue(all(not p.startswith("This is a standalone section-level rewrite.") for p in ai_prompts))

        rewritten = res["rewritten_markdown"]
        self.assertIn("# Design Doc", rewritten)
        self.assertIn("## Context", rewritten)
        self.assertIn("## Architecture", rewritten)
        self.assertNotIn("## 1. Context", rewritten)
        self.assertNotIn("## 2. Architecture", rewritten)
        self.assertIn('A["Client\\nIDE"] --> B["Server"]', rewritten)
        self.assertIn("| `ai_deslop` | AI drafts |", rewritten)
        self.assertTrue(res["verification"]["masked_det_pass"], res["verification"]["blockers"])
        self.assertGreater(res["verification"]["src_prose_slop"], res["verification"]["out_prose_slop"])
        self.assertEqual(len(res["sections"]), 2)

        # Verify human-friendly display labels on section candidates
        sec0_cands = res["sections"][0]["candidates"]
        self.assertEqual(sec0_cands["ai_deslop"]["display_label"], "Full Rewrite")
        self.assertEqual(sec0_cands["v3_champion"]["display_label"], "Light Edit")

        # Verify scorecard attached to polish_document result
        self.assertIn("scorecard", res)
        sc = res["scorecard"]
        self.assertTrue(sc["headline"]["fidelity_pass"])
        self.assertEqual(sc["headline"]["structured_blocks_preserved"], "2/2")
        self.assertGreater(sc["headline"]["voice_boost_pct"], 0.0)
        self.assertEqual(sc["headline"]["slop_reduction_pct"], 100.0)
        self.assertEqual(
            sc["headline"]["crisp_picks"] + sc["headline"]["steady_picks"],
            len(res["sections"]),
        )
        self.assertNotIn("Voice Directness", sc["markdown_table"])
        self.assertGreater(sc["changes"]["edit_count"], 0)

    def test_polish_document_routed_mode_1x_and_cross_adapter_fallback(self) -> None:
        calls: list[str] = []

        def handler(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content.decode("utf8"))
            model = body["model"]
            calls.append(model)
            if "ai_deslop" in model:
                text = "### Why this matters\n\nBad question heading."
            else:
                text = "# Title\n\n## Motivation\n\nClean fallback prose."
            return httpx.Response(200, json={"choices": [{"message": {"content": text}}]})

        doc = (
            "# Title\n\n"
            "## Motivation\n\n"
            "It's worth noting that this holistic proposal leverages seamless synergy.\n"
        )
        engine = ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.test/v1",
            http_client=httpx.Client(transport=httpx.MockTransport(handler)),
        )
        res = engine.polish_document(doc, mode="routed", det_retry=True, api_key="k")
        self.assertEqual(len(calls), 3)
        sec0 = res["sections"][0]
        self.assertEqual(sec0["winner"], "v3_champion")
        self.assertTrue(sec0["candidates"]["v3_champion"]["det_pass"])

    def test_polish_document_whole_doc_without_h2_preserves_status(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            text = "# SE-0999: Fast Indexing\n\nThis proposal speeds up lookups by 2x."
            return httpx.Response(200, json={"choices": [{"message": {"content": text}}]})

        doc = (
            "# SE-0999: Fast Indexing\n\n"
            "* Status: **Implemented (Swift 6.0)**\n\n"
            "It's worth noting that this proposal speeds up lookups by 2x.\n"
        )
        engine = ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.test/v1",
            http_client=httpx.Client(transport=httpx.MockTransport(handler)),
        )
        res = engine.polish_document(doc, mode="v3_champion", api_key="k")
        self.assertEqual(len(res["sections"]), 1)
        self.assertIn("Implemented (Swift 6.0)", res["rewritten_markdown"])
        self.assertTrue(res["verification"]["masked_det_pass"], res["verification"]["blockers"])

    def test_strip_context_echo_and_similarity_helpers(self) -> None:
        self.assertEqual(compute_pair_similarity("hello world", "hello world"), 1.0)
        self.assertLess(compute_pair_similarity("alpha beta gamma", "delta epsilon zeta"), 0.2)
        cleaned = strip_context_echo(
            "Leading read-only sentence.\n\nRewritten target.\n\nTrailing read-only sentence.",
            surrounding_before="Leading read-only sentence.",
            surrounding_after="Trailing read-only sentence.",
            original_selection="Original target.",
        )
        self.assertEqual(cleaned, "Rewritten target.")


class TestWebAppAndMountedMCP(unittest.TestCase):
    def _build_test_app(self, rpm: int = 30):
        def handler(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content.decode("utf8"))
            auth = request.headers.get("Authorization", "")
            model = body["model"]
            tag = "ai" if "ai_deslop" in model else "v3"
            text = f"Clean {tag} rewrite (auth={auth == 'Bearer byok-xyz'})."
            return httpx.Response(200, json={"choices": [{"message": {"content": text}}]})

        engine = ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.test/v1",
            http_client=httpx.Client(transport=httpx.MockTransport(handler)),
        )
        drafts = DraftStore()
        return create_app(engine=engine, draft_store=drafts, rpm=rpm)

    def test_rest_endpoints_scorecard_byok_and_drafts(self) -> None:
        app = self._build_test_app()
        self.assertEqual(app.title, "Readout — Document Polishing & MCP Server")
        self.assertNotIn("studio", app.title.lower())

        with TestClient(app, follow_redirects=False) as client:
            r_root = client.get("/")
            self.assertEqual(r_root.status_code, 200)
            self.assertIn("text/html", r_root.headers["content-type"])

            r_health = client.get("/healthz")
            self.assertEqual(r_health.status_code, 200)
            health_body = r_health.json()
            self.assertTrue(health_body.get("ok"))
            self.assertIn("upstream_limit", health_body)

            r_status = client.get("/api/status", headers={"X-Tinker-API-Key": "byok-xyz"})
            self.assertEqual(r_status.status_code, 200)
            st = r_status.json()
            self.assertTrue(st["ready"])
            self.assertTrue(st["byok_active"])
            self.assertEqual(st["app_name"], "Readout")
            self.assertEqual(st["repo_url"], "https://github.com/pranavc28/readout")
            self.assertNotIn("byok-xyz", r_status.text)

            # /api/sample returns empty workspace (no auto-loaded sample RFC)
            r_sample = client.get("/api/sample")
            self.assertEqual(r_sample.status_code, 200)
            sample = r_sample.json()
            self.assertEqual(sample["title"], "Untitled Draft")
            self.assertEqual(sample["markdown"], "")

            draft_md = (
                "# Edge Cache RFC\n\n"
                "## 1. Motivation\n\n"
                "In order to prevent stale reads, the gateway makes use of static TTLs that are handled by workers.\n"
            )
            r_insp = client.post("/api/inspect", json={"markdown": draft_md, "origin": "unknown"})
            self.assertEqual(r_insp.status_code, 200)
            insp = r_insp.json()
            self.assertIn("recommended_mode", insp)
            self.assertIn("sections", insp)
            self.assertIn("suggestions", insp)
            self.assertIn("voice_directness", insp)
            self.assertGreater(len(insp["suggestions"]), 0)

            r_fid = client.post(
                "/api/check-fidelity",
                json={"source_markdown": "# A\n\nHi.", "candidate_markdown": "# A\n\nHi."},
            )
            self.assertEqual(r_fid.status_code, 200)
            self.assertTrue(r_fid.json()["pass"])

            r_sc = client.post(
                "/api/scorecard",
                json={
                    "before_markdown": "# A\n\nIt's worth noting that this seamless cache leverages synergy.\n",
                    "after_markdown": "# A\n\nThe cache reduces stale reads.\n",
                    "edits_accepted": 2,
                    "crisp_picks": 1,
                    "steady_picks": 1,
                },
            )
            self.assertEqual(r_sc.status_code, 200)
            sc = r_sc.json()
            self.assertIn("headline", sc)
            self.assertIn("metrics", sc)
            self.assertIn("markdown_table", sc)
            self.assertEqual(sc["headline"]["edits_accepted"], 2)
            self.assertEqual(sc["headline"]["crisp_picks"], 1)
            self.assertEqual(sc["headline"]["steady_picks"], 1)
            self.assertEqual(sc["headline"]["slop_reduction_pct"], 100.0)
            self.assertNotIn("S_ai", json.dumps(sc))

            r_sel = client.post(
                "/api/polish-selection",
                json={"selection": "It's worth noting that caching helps.", "mode": "best_of_2"},
                headers={"X-Tinker-API-Key": "byok-xyz"},
            )
            self.assertEqual(r_sel.status_code, 200)
            sel = r_sel.json()
            self.assertIn("ai_deslop", sel["candidates"])
            self.assertIn("v3_champion", sel["candidates"])
            self.assertEqual(sel["candidates"]["ai_deslop"]["display_label"], "Full Rewrite")
            self.assertEqual(sel["candidates"]["v3_champion"]["display_label"], "Light Edit")
            self.assertIn("auth=True", sel["candidates"]["ai_deslop"]["markdown"])

            # Draft save + fetch + 404
            r_save = client.post("/api/draft", json={"title": "Test Draft", "markdown": "# Test\n\nBody."})
            self.assertEqual(r_save.status_code, 200)
            draft_id = r_save.json()["draft_id"]
            r_get = client.get(f"/api/draft/{draft_id}")
            self.assertEqual(r_get.status_code, 200)
            self.assertEqual(r_get.json()["title"], "Test Draft")
            self.assertEqual(client.get("/api/draft/nonexistent-id").status_code, 404)

            # Full document polish endpoint includes scorecard
            r_doc = client.post(
                "/api/polish-document",
                json={
                    "markdown": "# Doc\n\n## Motivation\n\nIt's worth noting that this is slow.\n",
                    "mode": "best_of_2",
                },
                headers={"X-Tinker-API-Key": "byok-xyz"},
            )
            self.assertEqual(r_doc.status_code, 200)
            doc_res = r_doc.json()
            self.assertIn("rewritten_markdown", doc_res)
            self.assertIn("scorecard", doc_res)
            self.assertEqual(len(doc_res["sections"]), 1)

    def test_missing_api_key_returns_401_and_dev_mode_reloads_html(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            html_path = Path(tmp) / "readout.html"
            html_path.write_text("<html><body>v1</body></html>", encoding="utf8")
            missing_cred = Path(tmp) / "no_creds.json"
            env = {
                "TINKER_API_KEY": "",
                "TINKER_CREDENTIALS_PATH": str(missing_cred),
                "READOUT_APP_HTML": str(html_path),
                "READOUT_DEV": "1",
            }
            with mock.patch.dict(os.environ, env, clear=False):
                app = self._build_test_app()
                with TestClient(app) as client:
                    self.assertIn("v1", client.get("/").text)
                    html_path.write_text("<html><body>v2</body></html>", encoding="utf8")
                    self.assertIn("v2", client.get("/").text)

                    r_unauth = client.post("/api/polish-selection", json={"selection": "Hello world."})
                    self.assertEqual(r_unauth.status_code, 401)
                    self.assertIn("Missing Tinker API key", r_unauth.json()["detail"])

    def test_rate_limiter_enforces_rpm(self) -> None:
        app = self._build_test_app(rpm=2)
        with TestClient(app) as client:
            payload = {"selection": "Simple text.", "mode": "ai_deslop"}
            hdr = {"X-Tinker-API-Key": "byok-xyz"}
            self.assertEqual(client.post("/api/polish-selection", json=payload, headers=hdr).status_code, 200)
            self.assertEqual(client.post("/api/polish-selection", json=payload, headers=hdr).status_code, 200)
            r3 = client.post("/api/polish-selection", json=payload, headers=hdr)
            self.assertEqual(r3.status_code, 429)
            self.assertIn("retry-after", {k.lower() for k in r3.headers})

    def test_mounted_streamable_http_mcp_endpoint(self) -> None:
        app = self._build_test_app()
        with TestClient(app, follow_redirects=False) as client:
            headers = {"Accept": "application/json, text/event-stream"}
            r_init = client.post(
                "/mcp",
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "initialize",
                    "params": {
                        "protocolVersion": "2025-03-26",
                        "capabilities": {},
                        "clientInfo": {"name": "unittest", "version": "1.0"},
                    },
                },
                headers=headers,
            )
            self.assertEqual(r_init.status_code, 200, r_init.text)
            init_data = r_init.json()
            self.assertEqual(init_data["result"]["serverInfo"]["name"], "readout")

            r_call = client.post(
                "/mcp",
                json={
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "tools/call",
                    "params": {
                        "name": "compute_scorecard",
                        "arguments": {
                            "before_markdown": "# Doc\n\nIt's worth noting that this seamless cache helps.\n",
                            "after_markdown": "# Doc\n\nThis cache helps.\n",
                        },
                    },
                },
                headers=headers,
            )
            self.assertEqual(r_call.status_code, 200, r_call.text)
            call_data = r_call.json()
            self.assertFalse(call_data["result"]["isError"])
            self.assertIn("## What changed", call_data["result"]["content"][0]["text"])
            self.assertNotIn("slop_reduction_pct", call_data["result"]["structuredContent"]["headline"])

    def test_remote_mcp_security_rate_limit_byok_and_multi_tenant_voice(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            secret_file = Path(tmp) / "secret.txt"
            secret_file.write_text("TOP_SECRET_SHOULD_NOT_LEAK", encoding="utf8")
            missing_cred = Path(tmp) / "no_creds.json"
            env = {
                "TINKER_API_KEY": "",
                "TINKER_CREDENTIALS_PATH": str(missing_cred),
                "READOUT_MULTI_TENANT": "1",
                "READOUT_DATA_DIR": str(Path(tmp) / "data"),
            }
            with mock.patch.dict(os.environ, env, clear=False):
                app = self._build_test_app(rpm=1)
                with TestClient(app, follow_redirects=False) as client:
                    base_headers = {"Accept": "application/json, text/event-stream"}

                    # 1. Remote MCP blocks server filesystem reads via open_readout(file_path=...)
                    r_open = client.post(
                        "/mcp",
                        json={
                            "jsonrpc": "2.0",
                            "id": 10,
                            "method": "tools/call",
                            "params": {
                                "name": "open_readout",
                                "arguments": {"file_path": str(secret_file)},
                            },
                        },
                        headers=base_headers,
                    )
                    self.assertEqual(r_open.status_code, 200, r_open.text)
                    self.assertNotIn("TOP_SECRET_SHOULD_NOT_LEAK", r_open.text)
                    self.assertEqual(r_open.json()["result"]["structuredContent"]["markdown"], "")

                    # 2. Remote MCP forwards X-Tinker-API-Key header & enforces RPM on inference tools
                    r_pol1 = client.post(
                        "/mcp",
                        json={
                            "jsonrpc": "2.0",
                            "id": 11,
                            "method": "tools/call",
                            "params": {
                                "name": "polish_selection",
                                "arguments": {"selection": "It's worth noting this is slow.", "mode": "ai_deslop"},
                            },
                        },
                        headers={**base_headers, "X-Tinker-API-Key": "byok-xyz", "X-Forwarded-For": "198.51.100.1"},
                    )
                    self.assertEqual(r_pol1.status_code, 200, r_pol1.text)
                    self.assertFalse(r_pol1.json()["result"]["isError"])
                    self.assertIn("auth=True", r_pol1.text)

                    # Second inference call from same IP hits RPM=1
                    r_pol2 = client.post(
                        "/mcp",
                        json={
                            "jsonrpc": "2.0",
                            "id": 12,
                            "method": "tools/call",
                            "params": {
                                "name": "polish_selection",
                                "arguments": {"selection": "Another sentence.", "mode": "ai_deslop"},
                            },
                        },
                        headers={**base_headers, "X-Tinker-API-Key": "byok-xyz", "X-Forwarded-For": "198.51.100.1"},
                    )
                    self.assertEqual(r_pol2.status_code, 200, r_pol2.text)
                    self.assertTrue(r_pol2.json()["result"]["isError"])
                    self.assertIn("Rate limit exceeded", r_pol2.text)

                    # Offline tools remain unaffected by inference RPM
                    r_off = client.post(
                        "/mcp",
                        json={
                            "jsonrpc": "2.0",
                            "id": 13,
                            "method": "tools/call",
                            "params": {"name": "list_audiences", "arguments": {}},
                        },
                        headers={**base_headers, "X-Forwarded-For": "198.51.100.1"},
                    )
                    self.assertEqual(r_off.status_code, 200)
                    self.assertFalse(r_off.json()["result"]["isError"])

                    # 3. Multi-tenant voice.md isolates User A from User B
                    r_va_set = client.post(
                        "/mcp",
                        json={
                            "jsonrpc": "2.0",
                            "id": 14,
                            "method": "tools/call",
                            "params": {
                                "name": "update_voice_profile",
                                "arguments": {"note": "Prefer terse kernel-style RFC prose."},
                            },
                        },
                        headers={**base_headers, "X-Readout-User": "alice-123"},
                    )
                    self.assertEqual(r_va_set.status_code, 200)
                    self.assertEqual(r_va_set.json()["result"]["structuredContent"]["platform"], "remote")

                    r_vb_get = client.post(
                        "/mcp",
                        json={
                            "jsonrpc": "2.0",
                            "id": 15,
                            "method": "tools/call",
                            "params": {"name": "get_voice_profile", "arguments": {}},
                        },
                        headers={**base_headers, "X-Readout-User": "bob-456"},
                    )
                    self.assertEqual(r_vb_get.status_code, 200)
                    self.assertEqual(r_vb_get.json()["result"]["structuredContent"]["preferences"], [])
                    self.assertNotIn("kernel-style", r_vb_get.text)

                    # 4. CORS preflight + actual POST response exposes Mcp-Session-Id
                    r_opt = client.options(
                        "/mcp",
                        headers={
                            "Origin": "https://example.com",
                            "Access-Control-Request-Method": "POST",
                        },
                    )
                    self.assertEqual(r_opt.status_code, 200)
                    r_cors = client.post(
                        "/mcp",
                        json={
                            "jsonrpc": "2.0",
                            "id": 16,
                            "method": "tools/call",
                            "params": {"name": "list_audiences", "arguments": {}},
                        },
                        headers={**base_headers, "Origin": "https://example.com"},
                    )
                    self.assertEqual(r_cors.status_code, 200)
                    self.assertIn(
                        "mcp-session-id",
                        r_cors.headers.get("access-control-expose-headers", "").lower(),
                    )


class TestMCPServerMetadataAndTools(unittest.TestCase):
    def test_mcp_tool_registrations_ui_resources_scorecard_and_no_studio(self) -> None:
        def handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(200, json={"choices": [{"message": {"content": "Polished text."}}]})

        engine = ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.test/v1",
            http_client=httpx.Client(transport=httpx.MockTransport(handler)),
        )
        srv = create_mcp_server(engine=engine, draft_store=DraftStore())

        async def _verify() -> None:
            self.assertEqual(READOUT_UI_URI, "ui://readout/app.html")
            self.assertEqual(STATUS_RESOURCE_URI, "readout://status")

            tools = {t.name: t for t in await srv.list_tools()}
            expected_model_tools = {
                "polish_document",
                "polish_selection",
                "open_readout",
                "list_audiences",
                "inspect_routing",
                "check_fidelity",
                "compute_scorecard",
                "get_voice_profile",
                "update_voice_profile",
            }
            expected_app_tools = {
                "app_polish_selection",
                "app_polish_document",
                "app_inspect_document",
                "app_save_draft",
                "app_scorecard",
                "app_get_voice_profile",
                "app_update_voice_profile",
                "app_list_audiences",
            }
            self.assertTrue(expected_model_tools.issubset(tools.keys()))
            self.assertTrue(expected_app_tools.issubset(tools.keys()))
            self.assertNotIn("open_polish_studio", tools)
            self.assertNotIn("open_readout_studio", tools)

            # Verify zero occurrences of "studio" in any MCP tool name/title/description/meta
            for t in tools.values():
                self.assertNotIn("studio", t.name.lower())
                self.assertNotIn("studio", (t.title or "").lower())
                self.assertNotIn("studio", (t.description or "").lower())
                self.assertNotIn("studio", json.dumps(t.meta or {}).lower())

            # Check open_readout metadata & optional schema
            readout_tool = tools["open_readout"]
            self.assertEqual(readout_tool.title, "readout")
            assert readout_tool.meta is not None
            self.assertEqual(readout_tool.meta["ui"]["resourceUri"], "ui://readout/app.html")
            entrypoints = readout_tool.meta["com.google.antigravity/ui"]["entrypoints"]
            ep_types = {ep["type"]: ep for ep in entrypoints}
            self.assertIn("aux_pane", ep_types)
            self.assertEqual(ep_types["aux_pane"]["title"], "readout")
            self.assertTrue(ep_types["aux_pane"]["hideFloatingComposer"])
            self.assertIn("global", ep_types)
            self.assertEqual(ep_types["global"]["title"], "readout")
            self.assertFalse(readout_tool.input_schema.get("required"))

            # Check app-only visibility metadata on all app_* tools
            for app_name in expected_app_tools:
                meta = tools[app_name].meta
                assert meta is not None
                self.assertEqual(meta["ui"]["visibility"], ["app"])

            # Check UI and status resources & zero "studio" in resources
            resources = {str(r.uri): r for r in await srv.list_resources()}
            self.assertIn("ui://readout/app.html", resources)
            self.assertIn("readout://status", resources)
            for uri, res in resources.items():
                self.assertNotIn("studio", uri.lower())
                self.assertNotIn("studio", (res.name or "").lower())
                self.assertNotIn("studio", (res.title or "").lower())
                self.assertNotIn("studio", (res.description or "").lower())

            ui_res = resources["ui://readout/app.html"]
            self.assertEqual(ui_res.mime_type, "text/html;profile=mcp-app")
            self.assertEqual(
                ui_res.meta,
                {"ui": {"prefersBorder": False, "permissions": {"clipboardWrite": {}}}},
            )

            status_contents = await srv.read_resource("readout://status")
            status_json = json.loads(status_contents[0].content)
            self.assertIn("adapters", status_json)
            self.assertEqual(status_json["app_name"], "Readout")
            self.assertEqual(status_json["repo_url"], "https://github.com/pranavc28/readout")

            # Call open_readout with empty {} -> returns empty workspace (no sample RFC!) + voice_profile + agent_suggestions
            with tempfile.TemporaryDirectory() as tmp_voice:
                voice_file = Path(tmp_voice) / "voice.md"
                with mock.patch.dict(os.environ, {"READOUT_VOICE_PATH": str(voice_file)}, clear=False):
                    open_res = await srv.call_tool("open_readout", {})
                    self.assertFalse(open_res.is_error)
                    self.assertIsNotNone(open_res.structured_content)
                    self.assertEqual(open_res.structured_content["markdown"], "")
                    self.assertEqual(open_res.structured_content["title"], "Untitled Draft")
                    self.assertIn("inspection", open_res.structured_content)
                    self.assertEqual(open_res.structured_content["inspection"]["total_words"], 0)
                    self.assertIn("draft_id", open_res.structured_content)
                    self.assertIn("voice_profile", open_res.structured_content)
                    self.assertEqual(open_res.structured_content["voice_profile"]["path"], str(voice_file))
                    self.assertEqual(open_res.structured_content["agent_suggestions"], [])

                    # Passing optional agent suggestions attaches them cleanly in structuredContent
                    open_with_sug = await srv.call_tool(
                        "open_readout",
                        {
                            "markdown": "# Draft\n\n## Goals\n\nCut tail latency.\n",
                            "title": "Latency RFC",
                            "suggestions": [
                                {
                                    "sec_idx": 0,
                                    "heading": "Goals",
                                    "severity": "medium",
                                    "title": "Add p99 target",
                                    "detail": "Specify numeric millisecond target.",
                                    "suggested_note": "State the p99 latency bound explicitly.",
                                    "excerpt": "Cut tail latency.",
                                }
                            ],
                        },
                    )
                    self.assertFalse(open_with_sug.is_error)
                    self.assertEqual(open_with_sug.structured_content["title"], "Latency RFC")
                    self.assertEqual(len(open_with_sug.structured_content["agent_suggestions"]), 1)
                    self.assertEqual(open_with_sug.structured_content["agent_suggestions"][0]["kind"], "agent")

                    # Model-facing and app-only voice profile MCP tools
                    vp_get = await srv.call_tool("get_voice_profile", {})
                    self.assertFalse(vp_get.is_error)
                    self.assertFalse(vp_get.structured_content["exists"])
                    self.assertIn(str(voice_file), vp_get.content[0].text)

                    vp_upd = await srv.call_tool(
                        "update_voice_profile",
                        {
                            "note": "Prefer active voice and concrete latency bounds.",
                            "category": "preference",
                            "chosen_take": "crisp",
                        },
                    )
                    self.assertFalse(vp_upd.is_error)
                    self.assertTrue(vp_upd.structured_content["exists"])
                    self.assertIn(
                        "Prefer active voice and concrete latency bounds.",
                        vp_upd.structured_content["preferences"],
                    )
                    self.assertEqual(vp_upd.structured_content["take_stats"]["crisp"], 1)

                    app_vp_get = await srv.call_tool("app_get_voice_profile", {})
                    self.assertFalse(app_vp_get.is_error)
                    self.assertTrue(app_vp_get.structured_content["exists"])

                    app_vp_upd = await srv.call_tool(
                        "app_update_voice_profile",
                        {
                            "note": "Never use corporate buzzwords.",
                            "category": "avoid",
                            "chosen_take": "steady",
                        },
                    )
                    self.assertFalse(app_vp_upd.is_error)
                    self.assertIn("Never use corporate buzzwords.", app_vp_upd.structured_content["avoid"])
                    self.assertEqual(app_vp_upd.structured_content["take_stats"]["steady"], 1)

            # Call compute_scorecard (model-facing)
            sc_res = await srv.call_tool(
                "compute_scorecard",
                {
                    "before_markdown": "# RFC\n\nIt's worth noting that this seamless paradigm leverages synergy.\n",
                    "after_markdown": "# RFC\n\nUse event-driven invalidation.\n",
                },
            )
            self.assertFalse(sc_res.is_error)
            self.assertIn("| Check | Category | Before | After | Change |", sc_res.content[0].text)
            self.assertEqual(sc_res.structured_content["changes"]["edit_count"], 1)
            self.assertNotIn("S_ai", json.dumps(sc_res.structured_content))

            # Call app_scorecard (app-only)
            app_sc_res = await srv.call_tool(
                "app_scorecard",
                {
                    "before_markdown": "# RFC\n\nIt's worth noting that this seamless paradigm leverages synergy.\n",
                    "after_markdown": "# RFC\n\nUse event-driven invalidation.\n",
                    "edits_accepted": 4,
                    "crisp_picks": 3,
                    "steady_picks": 1,
                },
            )
            self.assertFalse(app_sc_res.is_error)
            self.assertEqual(app_sc_res.structured_content["headline"]["edits_accepted"], 4)
            self.assertEqual(app_sc_res.structured_content["headline"]["crisp_picks"], 3)
            self.assertEqual(app_sc_res.structured_content["headline"]["steady_picks"], 1)

            # Call app_save_draft and check structured_content
            save_res = await srv.call_tool("app_save_draft", {"markdown": "# Hi\n\nTest.", "title": "Hi"})
            self.assertFalse(save_res.is_error)
            self.assertEqual(save_res.structured_content["title"], "Hi")

            # Call app_polish_selection with mocked engine (env key patched)
            with mock.patch.dict(os.environ, {"TINKER_API_KEY": "mock-key"}, clear=False):
                pol_res = await srv.call_tool(
                    "app_polish_selection",
                    {"selection": "Rough text.", "mode": "ai_deslop"},
                )
            self.assertFalse(pol_res.is_error)
            cand = pol_res.structured_content["candidates"]["ai_deslop"]
            self.assertEqual(cand["markdown"], "Polished text.")
            self.assertEqual(cand["display_label"], "Full Rewrite")

            # Cross-platform interoperability checks (SEP-1865 MCP Apps + Claude + OpenAI Apps SDK)
            self.assertEqual(readout_tool.meta["ui/resourceUri"], "ui://readout/app.html")
            self.assertEqual(readout_tool.meta["openai/outputTemplate"], "ui://readout/app.html")
            self.assertTrue(readout_tool.meta["openai/widgetAccessible"])
            for app_name in expected_app_tools:
                meta = tools[app_name].meta
                assert meta is not None
                self.assertTrue(meta.get("openai/widgetAccessible"))

        asyncio.run(_verify())

    def test_readout_bundle_is_zero_cdn_and_cross_platform(self) -> None:
        repo_root = Path(__file__).resolve().parent.parent
        bundle_path = repo_root / "studio_ui" / "dist" / "readout.html"
        self.assertTrue(bundle_path.is_file(), "studio_ui/dist/readout.html must be built")
        html = bundle_path.read_text(encoding="utf8")

        # Strict CSP interoperability across Antigravity, Claude, and OpenAI iframes: zero external CDNs
        for forbidden in (
            "fonts.googleapis.com",
            "fonts.gstatic.com",
            "cdn.tailwindcss.com",
            "unpkg.com",
            "cdn.jsdelivr.net",
        ):
            self.assertNotIn(forbidden, html, f"Found external CDN reference {forbidden} in readout.html")

        # Verify both SEP-1865 MCP Apps bridge and OpenAI Apps SDK fallback are bundled
        self.assertIn("openai:set_globals", html)
        self.assertIn("sendFollowUpMessage", html)
        self.assertIn("Protected · Verbatim", html)
        self.assertIn("Where to Tighten", html)
        self.assertIn("Full Rewrite", html)
        self.assertIn("Light Edit", html)
        self.assertIn("doc-inline-diff-frame", html)
        self.assertIn("doc-inline-sentence-diff", html)
        self.assertIn("doc-inline-action-bar", html)
        self.assertIn("post-batch-banner", html)
        self.assertIn("batch-progress-panel", html)
        self.assertIn("stop-batch-apply", html)
        self.assertIn("doc-after-clean", html)
        self.assertIn("Undo batch", html)
        self.assertIn("Try Full Rewrite", html)
        self.assertIn("Re-suggest Edit", html)
        self.assertIn("diff-para-break", html)
        self.assertIn("btn-accept", html)
        self.assertIn("ready-pill", html)
        self.assertIn("#0038FF", html)
        self.assertIn('<span class="brand-name">readout</span>', html)
        self.assertIn("Export to Google Docs", html)
        self.assertIn("app_export_google_docs", html)
        self.assertIn(", Readout", html)
        self.assertIn("Download .docx", html)
        self.assertIn("word/document.xml", html)
        self.assertIn("readout-cue-mark", html)
        self.assertIn("Style Guide", html)
        self.assertIn("Apply All", html)
        self.assertIn("Apply Selected", html)
        self.assertIn("Click to locate in doc", html)
        self.assertNotIn("Learned Take Tendency", html)
        self.assertNotIn("Audience defaults", html)
        self.assertNotIn("Crisp Rewrite", html)
        self.assertNotIn("Steady Edit", html)
        self.assertNotIn("Send to Chat", html)

        plugin_bundle = repo_root / "plugins" / "readout" / "assets" / "readout.html"
        if plugin_bundle.is_file():
            self.assertEqual(
                plugin_bundle.read_text(encoding="utf8"),
                html,
                "plugins/readout/assets/readout.html should stay synced with studio_ui/dist/readout.html",
            )


class TestCLI(unittest.TestCase):
    def test_cli_inspect_json(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            doc_path = Path(tmp) / "draft.md"
            doc_path.write_text(
                "# Proposal\n\n## Motivation\n\nIt's worth noting that this robust system leverages synergy.\n",
                encoding="utf8",
            )
            buf = io.StringIO()
            with redirect_stdout(buf):
                rc = cli_main(["inspect", str(doc_path), "--json"])
            self.assertEqual(rc, 0)
            data = json.loads(buf.getvalue())
            self.assertIn("recommended_mode", data)
            self.assertEqual(len(data["sections"]), 1)

    def test_cli_scorecard_table_and_json(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            before_path = Path(tmp) / "before.md"
            after_path = Path(tmp) / "after.md"
            before_path.write_text(
                "# Proposal\n\nIt's worth noting that this seamless approach leverages synergy.\n",
                encoding="utf8",
            )
            after_path.write_text(
                "# Proposal\n\nThis approach cuts latency by 40%.\n",
                encoding="utf8",
            )

            buf_md = io.StringIO()
            with redirect_stdout(buf_md):
                rc1 = cli_main(["scorecard", str(before_path), str(after_path)])
            self.assertEqual(rc1, 0)
            out_md = buf_md.getvalue()
            self.assertIn("| Check | Category | Before | After | Change |", out_md)
            self.assertIn("## What changed", out_md)
            self.assertNotIn("Voice Directness", out_md)

            buf_json = io.StringIO()
            with redirect_stdout(buf_json):
                rc2 = cli_main([
                    "scorecard",
                    str(before_path),
                    str(after_path),
                    "--edits-accepted",
                    "2",
                    "--crisp-picks",
                    "2",
                    "--json",
                ])
            self.assertEqual(rc2, 0)
            data = json.loads(buf_json.getvalue())
            self.assertEqual(data["headline"]["edits_accepted"], 2)
            self.assertEqual(data["headline"]["crisp_picks"], 2)
            self.assertEqual(data["headline"]["slop_reduction_pct"], 100.0)


class TestTighteningDiagnostics(unittest.TestCase):
    def test_slop_free_prose_surfaces_actionable_tightening_suggestions(self) -> None:
        # Zero AI slop (no hedges, no buzzwords, no bold bullets, no recap headings),
        # yet genuinely wordy, passive, long-sentenced, vague, and dense.
        dense_para = " ".join(
            [
                "The scheduler reads shard metadata from the primary control plane before assigning work.",
                "Workers pull queue leases every ten seconds and extend active leases until completion.",
                "If a lease expires while a task still runs, another worker claims the shard safely.",
                "Operators inspect shard ownership metrics in Grafana to spot unbalanced partition counts.",
                "During regional failover, backup controllers replay journal entries from persistent disks.",
                "Each controller verifies checksum digests before marking any recovered shard ready for traffic.",
                "Clients retry idempotent writes with bounded exponential backoff when shard leaders move.",
                "Rate limits bound burst retries so recovery traffic stays within origin database capacity.",
                "Telemetry exporters emit queue depth histograms for every active region and tenant tier.",
            ]
        )
        doc = (
            "# Shard Lease Protocol\n\n"
            "## 1. Execution Flow\n\n"
            "In order to prevent split-brain writes across regions, the control plane makes use of monotonic "
            "fencing tokens (e.g., v1.0 epochs stored in serving/signals.py with threshold 0.95) before any "
            "mutating request is handled by storage nodes or validated by replicas during failover.\n\n"
            "At this point in time, leases are updated by background timers and basically simply wait until "
            "various checks are executed.\n\n"
            "```python\n"
            "# Code fence must be ignored even if it says in order to simply make use of things is handled\n"
            "def renew_lease(token: int) -> bool:\n"
            "    return token > 0\n"
            "```\n\n"
            "| Field | Notes |\n"
            "|---|---|\n"
            "| `epoch` | In order to avoid stale writes, simply monotonic |\n\n"
            "## 2. Recovery Details\n\n"
            f"{dense_para}\n\n"
            "## 3. Bullet Checklist\n\n"
            "- Check shard lease expiry.\n"
            "- Verify epoch monotonicity.\n"
            "- Confirm leader election quorum.\n"
            "- Measure replay lag.\n"
            "- Validate checksum digests.\n"
            "- Audit retry budgets.\n"
        )

        # Confirm truly zero AI slop
        sig = score_input_signals(doc)
        self.assertEqual(sig["prose_slop"], 0.0)

        craft = analyze_prose_craft(doc)
        self.assertGreaterEqual(craft["long_sentences"]["count"], 1)
        self.assertGreaterEqual(craft["wordy_phrases"]["count"], 3)
        self.assertIn("in order to", craft["wordy_phrases"]["matches"])
        self.assertIn("makes use of", craft["wordy_phrases"]["matches"])
        self.assertIn("at this point in time", craft["wordy_phrases"]["matches"])
        self.assertGreaterEqual(craft["passive_voice"]["count"], 3)
        self.assertGreaterEqual(craft["dense_paragraphs"]["count"], 1)
        self.assertGreaterEqual(craft["vague_qualifiers"]["count"], 3)
        self.assertIn("basically", craft["vague_qualifiers"]["matches"])
        self.assertIn("simply", craft["vague_qualifiers"]["matches"])
        self.assertIn("various", craft["vague_qualifiers"]["matches"])

        # Table and fenced code must NOT inflate wordy_phrases count
        code_only = (
            "```python\n"
            "# in order to make use of simply basically is handled by\n"
            "x = 1\n"
            "```\n\n"
            "| A | B |\n"
            "|---|---|\n"
            "| in order to | is handled by |\n"
        )
        craft_code = analyze_prose_craft(code_only)
        self.assertEqual(craft_code["wordy_phrases"]["count"], 0)
        self.assertEqual(craft_code["passive_voice"]["count"], 0)
        self.assertEqual(craft_code["vague_qualifiers"]["count"], 0)

        # Verify build_tightening_suggestions catches all clarity/craft kinds with exact schema
        suggestions = build_tightening_suggestions(doc)
        kinds = {s["kind"] for s in suggestions}
        for expected_kind in (
            "long_sentences",
            "wordy_phrases",
            "passive_voice",
            "dense_paragraphs",
            "vague_qualifiers",
            "bullet_heavy",
        ):
            self.assertIn(expected_kind, kinds)

        req_keys = {
            "id",
            "sec_idx",
            "heading",
            "severity",
            "kind",
            "title",
            "detail",
            "suggested_note",
            "excerpt",
        }
        sev_rank = {"high": 0, "medium": 1, "low": 2}
        ranks = []
        for s in suggestions:
            self.assertTrue(req_keys.issubset(s.keys()), s)
            self.assertIn(s["severity"], sev_rank)
            self.assertTrue(s["suggested_note"])
            ranks.append(sev_rank[s["severity"]])
        self.assertEqual(ranks, sorted(ranks))

        # inspect_document attaches doc-level and per-section suggestions + non-100 voice directness
        insp = inspect_document(doc)
        self.assertIn("suggestions", insp)
        self.assertGreater(len(insp["suggestions"]), 0)
        self.assertLess(insp["voice_directness"], 95.0)
        self.assertEqual(len(insp["sections"]), 3)
        self.assertTrue(any(s["kind"] == "long_sentences" for s in insp["sections"][0]["suggestions"]))
        self.assertTrue(any(s["kind"] == "dense_paragraphs" for s in insp["sections"][1]["suggestions"]))
        self.assertTrue(any(s["kind"] == "bullet_heavy" for s in insp["sections"][2]["suggestions"]))

    def test_sentence_splitter_handles_abbreviations_versions_decimals_and_paths(self) -> None:
        # 37-word single sentence containing e.g. (with space), i.e. (with comma), v1.0, 0.95, and serving/signals.py
        text = (
            "The router loads config from serving/signals.py using e.g. v1.0 thresholds at 0.95 (i.e., "
            "strict verification mode with regional fallback rules) and validates every section payload "
            "carefully before routing requests across regional worker pools during sustained peak traffic windows."
        )
        craft = analyze_prose_craft(text)
        self.assertEqual(craft["long_sentences"]["count"], 1)
        self.assertGreater(craft["long_sentences"]["max_words"], 32)

    def test_scorecard_tightening_slop_free_doc_boosts_voice_directness(self) -> None:
        # 0 slop, but 8 long sentences (>32w) & 5 wordy phrases -> scores ~77/100 before tightening
        long_sent = (
            "When regional gateways detect stale routing metadata during sustained traffic spikes, workers pause "
            "local cache evictions while background synchronization loops fetch fresh policy versions from the "
            "primary control plane before safely resuming normal tenant request traffic."
        )
        before = (
            "# Cache Sync\n\n"
            + "\n\n".join([long_sent] * 8)
            + "\n\n"
            "In order to avoid overload, the worker makes use of backoff. "
            "At this point in time, requests are handled by the edge proxy due to the fact that "
            "local caches have the ability to replay snapshots.\n"
        )
        after = (
            "# Cache Sync\n\n"
            "Gateways pause local evictions during stale-metadata spikes while background sync fetches fresh policies.\n\n"
            "The worker uses backoff to prevent overload. The edge proxy handles requests because local caches replay snapshots.\n"
        )
        sc = compute_scorecard(before, after)
        by_id = {m["id"]: m for m in sc["metrics"]}
        # Before: 0 slop, yet Voice Directness reflects tightness (~70-82, not flat 100!)
        self.assertEqual(sc["headline"]["prose_slop_before"], 0.0)
        self.assertGreater(sc["headline"]["voice_directness_before"], 65.0)
        self.assertLess(sc["headline"]["voice_directness_before"], 85.0)
        self.assertEqual(sc["headline"]["voice_directness_after"], 100.0)
        self.assertEqual(by_id["long_sentences"]["before"], 8)
        self.assertEqual(by_id["long_sentences"]["after"], 0)
        self.assertEqual(by_id["wordy_phrases"]["before"], 5)
        self.assertEqual(by_id["wordy_phrases"]["after"], 0)
        self.assertEqual(by_id["passive_voice"]["before"], 1)
        self.assertEqual(by_id["passive_voice"]["after"], 0)
        self.assertEqual(sc["remaining_suggestions"], [])
        self.assertNotIn("S_ai", json.dumps(sc))


class TestVoiceMemoryAndInjection(unittest.TestCase):
    def test_resolve_voice_path_all_platforms_env_and_repo_override(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            fake_home = Path(tmp) / "home"
            fake_home.mkdir()
            fake_repo = Path(tmp) / "repo"
            fake_repo.mkdir()

            base_env = {
                "READOUT_VOICE_PATH": "",
                "READOUT_DATA_DIR": "",
                "DOC_POLISH_DATA_DIR": "",
                "ANTIGRAVITY_LS_ADDRESS": "",
                "CLAUDE_CODE": "",
                "CURSOR_TRACE_ID": "",
                "CODEX_HOME": "",
            }

            with mock.patch("serving.voice_memory.Path.home", return_value=fake_home):
                with mock.patch.dict(os.environ, base_env, clear=False):
                    # Explicit platforms
                    r_ag = resolve_voice_path(platform="antigravity", cwd=fake_repo)
                    self.assertEqual(r_ag["platform"], "antigravity")
                    self.assertEqual(r_ag["path"], str(fake_home / ".gemini" / "antigravity" / "readout" / "voice.md"))

                    r_cl = resolve_voice_path(platform="claude", cwd=fake_repo)
                    self.assertEqual(r_cl["platform"], "claude")
                    self.assertEqual(r_cl["path"], str(fake_home / ".claude" / "readout" / "voice.md"))

                    r_cu = resolve_voice_path(platform="cursor", cwd=fake_repo)
                    self.assertEqual(r_cu["platform"], "cursor")
                    self.assertEqual(r_cu["path"], str(fake_home / ".cursor" / "readout" / "voice.md"))

                    r_cx = resolve_voice_path(platform="codex", cwd=fake_repo)
                    self.assertEqual(r_cx["platform"], "codex")
                    self.assertEqual(r_cx["path"], str(fake_home / ".codex" / "readout" / "voice.md"))

                    # Fallback when no platform home dir exists
                    r_fb = resolve_voice_path(cwd=fake_repo)
                    self.assertEqual(r_fb["platform"], "generic")
                    self.assertEqual(r_fb["path"], str(fake_home / ".config" / "readout" / "voice.md"))

                # Env auto-detection
                with mock.patch.dict(os.environ, {**base_env, "CLAUDE_CODE": "1"}, clear=False):
                    self.assertEqual(resolve_voice_path(cwd=fake_repo)["platform"], "claude")
                with mock.patch.dict(os.environ, {**base_env, "CURSOR_TRACE_ID": "abc"}, clear=False):
                    self.assertEqual(resolve_voice_path(cwd=fake_repo)["platform"], "cursor")
                with mock.patch.dict(os.environ, {**base_env, "CODEX_HOME": "/tmp/cx"}, clear=False):
                    self.assertEqual(resolve_voice_path(cwd=fake_repo)["platform"], "codex")
                with mock.patch.dict(os.environ, {**base_env, "ANTIGRAVITY_LS_ADDRESS": "127.0.0.1:9"}, clear=False):
                    self.assertEqual(resolve_voice_path(cwd=fake_repo)["platform"], "antigravity")

                # READOUT_DATA_DIR priority (gemini vs generic plugin)
                ag_data = Path(tmp) / ".gemini" / "antigravity" / "readout"
                with mock.patch.dict(os.environ, {**base_env, "READOUT_DATA_DIR": str(ag_data)}, clear=False):
                    r_dd_ag = resolve_voice_path(cwd=fake_repo)
                    self.assertEqual(r_dd_ag["platform"], "antigravity")
                    self.assertEqual(r_dd_ag["path"], str(ag_data / "voice.md"))

                plug_data = Path(tmp) / "plugin_data"
                with mock.patch.dict(os.environ, {**base_env, "READOUT_DATA_DIR": str(plug_data)}, clear=False):
                    r_dd_pl = resolve_voice_path(cwd=fake_repo)
                    self.assertEqual(r_dd_pl["platform"], "plugin")
                    self.assertEqual(r_dd_pl["path"], str(plug_data / "voice.md"))

                # READOUT_VOICE_PATH highest priority
                custom_voice = Path(tmp) / "custom" / "my_voice.md"
                with mock.patch.dict(
                    os.environ,
                    {**base_env, "READOUT_DATA_DIR": str(plug_data), "READOUT_VOICE_PATH": str(custom_voice)},
                    clear=False,
                ):
                    r_custom = resolve_voice_path(cwd=fake_repo)
                    self.assertEqual(r_custom["platform"], "custom")
                    self.assertEqual(r_custom["path"], str(custom_voice))

                    # Optional repo-local .readout/voice.md override detection
                    repo_voice = fake_repo / ".readout" / "voice.md"
                    repo_voice.parent.mkdir(parents=True, exist_ok=True)
                    repo_voice.write_text(
                        "# Repo Voice\n\n## Core Voice Preferences\n- Use RFC 2119 verbs sparingly.\n",
                        encoding="utf8",
                    )
                    r_with_repo = resolve_voice_path(cwd=fake_repo)
                    self.assertEqual(r_with_repo["repo_override_path"], str(repo_voice))
                    prof = get_voice_profile(cwd=fake_repo)
                    self.assertIn("Use RFC 2119 verbs sparingly.", prof["prompt_summary"])

    def test_record_dedup_save_markdown_and_prompt_injection(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            voice_file = Path(tmp) / "voice.md"
            with mock.patch.dict(os.environ, {"READOUT_VOICE_PATH": str(voice_file)}, clear=False):
                # Initially missing -> empty prompt summary
                initial = get_voice_profile()
                self.assertFalse(initial["exists"])
                self.assertEqual(initial["prompt_summary"], "")

                # Record preferences + deduplicate case-insensitively
                p1 = record_voice_preference(
                    note="Lead every section with the engineering decision.",
                    category="preference",
                    chosen_take="crisp",
                )
                self.assertTrue(p1["exists"])
                self.assertTrue(voice_file.is_file())
                self.assertEqual(p1["preferences"], ["Lead every section with the engineering decision."])
                self.assertEqual(p1["take_stats"], {"crisp": 1, "steady": 0})

                p2 = record_voice_preference(
                    note="  lead EVERY section with the engineering decision. ",
                    category="preference",
                    chosen_take="crisp",
                )
                self.assertEqual(len(p2["preferences"]), 1)
                self.assertEqual(p2["take_stats"], {"crisp": 2, "steady": 0})

                p3 = record_voice_preference(
                    note="Avoid passive voice in API specs.",
                    category="avoid",
                    audience="staff infrastructure engineers",
                    chosen_take="crisp",
                )
                self.assertIn("Avoid passive voice in API specs.", p3["avoid"])
                self.assertEqual(p3["default_audience"], "staff infrastructure engineers")
                self.assertEqual(p3["take_stats"], {"crisp": 3, "steady": 0})
                self.assertEqual(p3["preferred_take"], "Full Rewrite")

                summary = extract_prompt_memory(p3)
                self.assertIn("Lead every section with the engineering decision.", summary)
                self.assertIn("Avoid: Avoid passive voice in API specs.", summary)
                self.assertIn("staff infrastructure engineers", summary)

                # Prompt builders inject ## Author Voice Profile cleanly
                sel_prompt = build_selection_prompt(
                    "Rough sentence.",
                    voice_profile_text=summary,
                )
                self.assertIn("## Author Voice Profile (Persistent Preferences)", sel_prompt)
                self.assertIn("Lead every section with the engineering decision.", sel_prompt)

                doc_prompt = build_grounded_prompt(
                    "# RFC\n\n## Goals\n\nRough text.",
                    voice_profile_text=summary,
                )
                self.assertIn("## Author Voice Profile (Persistent Preferences)", doc_prompt)

                # Engine automatically injects voice.md into polish_selection unless disabled,
                # and persists new guidance when remember_preference=True
                captured_prompts: list[str] = []

                def handler(request: httpx.Request) -> httpx.Response:
                    body = json.loads(request.content.decode("utf8"))
                    captured_prompts.append(body["messages"][0]["content"])
                    return httpx.Response(200, json={"choices": [{"message": {"content": "Tight rewrite."}}]})

                engine = ReadoutEngine(
                    backend="oai",
                    oai_base_url="https://mock.tinker.test/v1",
                    http_client=httpx.Client(transport=httpx.MockTransport(handler)),
                )
                engine.polish_selection(
                    "In order to test memory, run this.",
                    user_guidance="Keep numbers exact.",
                    mode="ai_deslop",
                    use_voice_profile=True,
                    remember_preference=True,
                    api_key="k",
                )
                self.assertEqual(len(captured_prompts), 1)
                self.assertIn("## Author Voice Profile (Persistent Preferences)", captured_prompts[0])
                self.assertIn("Lead every section with the engineering decision.", captured_prompts[0])

                # Newly remembered preference is saved in voice.md for future sessions
                reloaded = get_voice_profile()
                self.assertIn("Keep numbers exact.", reloaded["preferences"])

                # Disabling use_voice_profile omits the profile block
                engine.polish_selection(
                    "In order to test memory, run this.",
                    mode="ai_deslop",
                    use_voice_profile=False,
                    api_key="k",
                )
                self.assertNotIn("## Author Voice Profile (Persistent Preferences)", captured_prompts[1])

                # save_voice_markdown writes human-edited raw markdown directly
                edited = save_voice_markdown(
                    "# Readout Voice & Style Memory\n\n"
                    "## Core Voice Preferences\n- Crisp, direct prose.\n\n"
                    "## Always Preserve\n- Exact metric names.\n\n"
                    "## Avoid\n- Marketing superlatives.\n"
                )
                self.assertEqual(edited["preferences"], ["Crisp, direct prose."])
                self.assertEqual(edited["preserve"], ["Exact metric names."])
                self.assertEqual(edited["avoid"], ["Marketing superlatives."])

    def test_rest_voice_endpoints_and_cli_voice_command(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            voice_file = Path(tmp) / "voice.md"
            with mock.patch.dict(os.environ, {"READOUT_VOICE_PATH": str(voice_file)}, clear=False):
                # REST GET/POST /api/voice
                app = create_app(draft_store=DraftStore())
                with TestClient(app) as client:
                    r_get0 = client.get("/api/voice")
                    self.assertEqual(r_get0.status_code, 200)
                    self.assertFalse(r_get0.json()["exists"])
                    self.assertEqual(r_get0.json()["path"], str(voice_file))

                    r_post1 = client.post(
                        "/api/voice",
                        json={"note": "State trade-offs bluntly.", "category": "preference", "chosen_take": "crisp"},
                    )
                    self.assertEqual(r_post1.status_code, 200)
                    p1 = r_post1.json()
                    self.assertTrue(p1["exists"])
                    self.assertIn("State trade-offs bluntly.", p1["preferences"])
                    self.assertEqual(p1["take_stats"]["crisp"], 1)

                    r_post2 = client.post(
                        "/api/voice",
                        json={
                            "raw_markdown": (
                                "# Readout Voice & Style Memory\n\n"
                                "## Core Voice Preferences\n- Short active sentences.\n"
                            )
                        },
                    )
                    self.assertEqual(r_post2.status_code, 200)
                    self.assertEqual(r_post2.json()["preferences"], ["Short active sentences."])

                # CLI `readout voice --path`, `--add`, `--show --json`
                buf_path = io.StringIO()
                with redirect_stdout(buf_path):
                    rc_path = cli_main(["voice", "--path"])
                self.assertEqual(rc_path, 0)
                self.assertEqual(buf_path.getvalue().strip(), str(voice_file))

                buf_add = io.StringIO()
                with redirect_stdout(buf_add):
                    rc_add = cli_main(["voice", "--add", "Keep tables untouched.", "--category", "preserve", "--json"])
                self.assertEqual(rc_add, 0)
                added = json.loads(buf_add.getvalue())
                self.assertIn("Keep tables untouched.", added["preserve"])

                buf_show = io.StringIO()
                with redirect_stdout(buf_show):
                    rc_show = cli_main(["voice", "--show"])
                self.assertEqual(rc_show, 0)
                self.assertIn("Keep tables untouched.", buf_show.getvalue())


class TestAudiencesAndChatRouting(unittest.TestCase):
    def test_builtin_audiences_registry_groups_and_researched_rules(self) -> None:
        audiences = list_audiences()
        self.assertEqual(len(audiences), 7)

        ids = [a["id"] for a in audiences]
        self.assertEqual(
            ids,
            [
                "peer_software_engineers",
                "staff_principal_engineers",
                "engineering_leadership",
                "oss_contributors",
                "students",
                "phd_engineering",
                "medical_students",
            ],
        )

        by_id = {a["id"]: a for a in audiences}
        req_keys = {
            "id",
            "value",
            "label",
            "group",
            "is_custom",
            "description",
            "recommended_tone",
            "default_preferences",
            "always_preserve",
            "avoid",
        }
        for aud in audiences:
            self.assertTrue(req_keys.issubset(aud.keys()), aud["id"])
            self.assertFalse(aud["is_custom"])
            self.assertTrue(aud["default_preferences"])
            self.assertTrue(aud["always_preserve"])
            self.assertTrue(aud["avoid"])

        eng_groups = [a["id"] for a in audiences if a["group"] == "Engineering"]
        acad_groups = [a["id"] for a in audiences if a["group"] == "Academic & Clinical"]
        self.assertEqual(len(eng_groups), 4)
        self.assertEqual(len(acad_groups), 3)

        # Spot-check researched domain invariants
        med = by_id["medical_students"]
        self.assertEqual(med["value"], "medical students")
        self.assertEqual(med["label"], "Medical students & clinical trainees")
        med_blob = json.dumps(med).lower()
        self.assertIn("epistemic inflation", med_blob)
        self.assertIn("pertinent negative", med_blob)
        self.assertIn("joint commission", med_blob)
        self.assertIn("patient with diabetes", med_blob)

        phd = by_id["phd_engineering"]
        self.assertEqual(phd["value"], "PhD students in engineering")
        phd_blob = json.dumps(phd).lower()
        self.assertIn("latex", phd_blob)
        self.assertIn("double-blind", phd_blob)
        self.assertIn("delve", phd_blob)
        self.assertIn("theorem", phd_blob)

        stu = by_id["students"]
        self.assertEqual(stu["value"], "students")
        self.assertEqual(stu["label"], "Students (undergrad / grad)")
        stu_blob = json.dumps(stu).lower()
        self.assertIn("claim-first", stu_blob)
        self.assertIn("si units", stu_blob)
        self.assertIn("throughout history", stu_blob)

        # Deep-copy safety
        audiences[0]["default_preferences"].append("MUTATED")
        self.assertNotIn("MUTATED", list_audiences()[0]["default_preferences"])

    def test_resolve_audience_aliases_and_custom_fallback(self) -> None:
        alias_cases = [
            (None, "peer_software_engineers", "peer software engineers"),
            ("", "peer_software_engineers", "peer software engineers"),
            ("swe", "peer_software_engineers", "peer software engineers"),
            ("Peer software engineers", "peer_software_engineers", "peer software engineers"),
            ("staff", "staff_principal_engineers", "staff & principal engineers"),
            ("Staff & principal engineers", "staff_principal_engineers", "staff & principal engineers"),
            ("exec", "engineering_leadership", "engineering leadership"),
            ("leadership", "engineering_leadership", "engineering leadership"),
            ("oss", "oss_contributors", "external OSS contributors"),
            ("student", "students", "students"),
            ("Students (undergrad / grad)", "students", "students"),
            ("phd", "phd_engineering", "PhD students in engineering"),
            ("PhD Engineering", "phd_engineering", "PhD students in engineering"),
            ("med", "medical_students", "medical students"),
            ("med students", "medical_students", "medical students"),
            ("medical", "medical_students", "medical students"),
            ("medical_students", "medical_students", "medical students"),
        ]
        for raw, expected_id, expected_value in alias_cases:
            res = resolve_audience(raw)
            self.assertEqual(res["id"], expected_id, f"alias={raw!r}")
            self.assertEqual(res["value"], expected_value, f"alias={raw!r}")
            self.assertFalse(res["is_custom"], f"alias={raw!r}")

        custom = resolve_audience("  biotech   investors ")
        self.assertTrue(custom["is_custom"])
        self.assertEqual(custom["value"], "biotech investors")
        self.assertEqual(custom["label"], "biotech investors")
        self.assertEqual(custom["group"], "Custom")
        self.assertEqual(custom["id"], "custom_biotech_investors")
        self.assertTrue(custom["default_preferences"])

    def test_format_audience_guidance_and_prompt_precedence_order(self) -> None:
        for aud in list_audiences():
            block = format_audience_guidance(aud["value"], max_chars=800)
            self.assertLessEqual(len(block), 800, aud["id"])
            self.assertTrue(block.startswith(f"## Audience Writing Defaults ({aud['label']})"))
            self.assertIn("- Preferences:", block)
            self.assertIn("- Always preserve:", block)
            self.assertIn("- Avoid:", block)

        # Tight cap keeps all three bullets within budget
        tight = format_audience_guidance("medical students", max_chars=360)
        self.assertLessEqual(len(tight), 360)
        self.assertIn("- Preferences:", tight)
        self.assertIn("- Always preserve:", tight)
        self.assertIn("- Avoid:", tight)

        # Prompt injection order: Audience Defaults BEFORE Author Voice Profile & Author Taste
        precedence_note = (
            "If the Author Voice Profile or Author Taste Instructions conflict with "
            "Audience Defaults, follow the author's preferences."
        )
        voice_summary = "- Keep sentences under 20 words.\n- Prefer active verbs."

        doc_prompt = build_grounded_prompt(
            "# Clinical Case\n\n## Assessment\n\nFindings consistent with pneumonia.",
            audience="med students",
            voice_profile_text=voice_summary,
            user_guidance="Use bulleted A&P format.",
        )
        self.assertIn("## Audience Writing Defaults (Medical students & clinical trainees)", doc_prompt)
        self.assertIn(precedence_note, doc_prompt)
        self.assertIn("## Author Voice Profile (Persistent Preferences)", doc_prompt)
        self.assertIn("## Author Taste & Revision Instructions", doc_prompt)
        idx_aud = doc_prompt.index("## Audience Writing Defaults")
        idx_prec = doc_prompt.index(precedence_note)
        idx_voice = doc_prompt.index("## Author Voice Profile (Persistent Preferences)")
        idx_taste = doc_prompt.index("## Author Taste & Revision Instructions")
        self.assertLess(idx_aud, idx_prec)
        self.assertLess(idx_prec, idx_voice)
        self.assertLess(idx_voice, idx_taste)

        sel_prompt = build_selection_prompt(
            "Our method significantly outperforms prior baselines.",
            audience="phd",
            voice_profile_text=voice_summary,
            user_guidance="Cite p < 0.01 explicitly.",
        )
        self.assertIn("## Audience Writing Defaults (PhD students in engineering)", sel_prompt)
        self.assertIn(precedence_note, sel_prompt)
        self.assertLess(
            sel_prompt.index("## Audience Writing Defaults"),
            sel_prompt.index("## Author Voice Profile (Persistent Preferences)"),
        )
        self.assertLess(
            sel_prompt.index("## Author Voice Profile (Persistent Preferences)"),
            sel_prompt.index("## Author Taste & Revision Instructions"),
        )

        # Custom audience does NOT inject built-in Audience Writing Defaults block
        custom_doc_prompt = build_grounded_prompt(
            "# Series B Memo\n\n## Pipeline\n\nPhase 2 data arrives in Q3.",
            audience="biotech investors",
            voice_profile_text=voice_summary,
        )
        self.assertIn("for biotech investors", custom_doc_prompt)
        self.assertNotIn("## Audience Writing Defaults", custom_doc_prompt)
        self.assertIn("## Author Voice Profile (Persistent Preferences)", custom_doc_prompt)

    def test_custom_audience_persistence_in_voice_md(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            voice_file = Path(tmp) / "voice.md"
            with mock.patch.dict(os.environ, {"READOUT_VOICE_PATH": str(voice_file)}, clear=False):
                p0 = get_voice_profile()
                self.assertEqual(p0["custom_audiences"], [])

                p1 = record_voice_preference(audience="biotech investors")
                self.assertEqual(p1["default_audience"], "biotech investors")
                self.assertEqual(p1["custom_audiences"], ["biotech investors"])
                self.assertIn("- Custom audiences: biotech investors", voice_file.read_text(encoding="utf8"))

                # Switching back to a built-in default preserves saved custom audiences
                p2 = record_voice_preference(audience="phd", custom_audience="patent attorneys")
                self.assertEqual(p2["default_audience"], "PhD students in engineering")
                self.assertEqual(p2["custom_audiences"], ["biotech investors", "patent attorneys"])

                # Case-insensitive deduplication
                p3 = record_voice_preference(custom_audience="BIOTECH INVESTORS")
                self.assertEqual(p3["custom_audiences"], ["biotech investors", "patent attorneys"])

                # Manual raw_markdown edit with Custom audiences parses cleanly
                p4 = save_voice_markdown(
                    "# Readout Voice & Style Memory\n\n"
                    "## Defaults\n"
                    "- Default audience: medical students\n"
                    "- Custom audiences: clinical reviewers, biotech investors\n"
                )
                self.assertEqual(p4["default_audience"], "medical students")
                self.assertEqual(p4["custom_audiences"], ["clinical reviewers", "biotech investors"])

    def test_engine_audiences_builtin_and_custom_in_selection_and_document(self) -> None:
        captured_prompts: list[str] = []

        def handler(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content.decode("utf8"))
            captured_prompts.append(body["messages"][0]["content"])
            return httpx.Response(200, json={"choices": [{"message": {"content": "## Assessment\n\nClean text."}}]})

        engine = ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.test/v1",
            http_client=httpx.Client(transport=httpx.MockTransport(handler)),
        )
        with tempfile.TemporaryDirectory() as tmp:
            voice_file = Path(tmp) / "voice.md"
            with mock.patch.dict(os.environ, {"READOUT_VOICE_PATH": str(voice_file)}, clear=False):
                sel_res = engine.polish_selection(
                    "Patient failed metformin therapy.",
                    audience="med students",
                    mode="ai_deslop",
                    api_key="k",
                )
                self.assertEqual(sel_res["audience"], "medical students")
                self.assertEqual(sel_res["audience_id"], "medical_students")
                self.assertEqual(sel_res["audience_label"], "Medical students & clinical trainees")
                self.assertFalse(sel_res["audience_is_custom"])
                self.assertIn("Audience Writing Defaults (Medical students & clinical trainees)", captured_prompts[0])

                doc_res = engine.polish_document(
                    "# Trial Summary\n\n## Assessment\n\nPhase 2 endpoint met.",
                    audience="biotech investors",
                    mode="ai_deslop",
                    remember_preference=True,
                    api_key="k",
                )
                self.assertEqual(doc_res["audience"], "biotech investors")
                self.assertEqual(doc_res["audience_label"], "biotech investors")
                self.assertTrue(doc_res["audience_is_custom"])
                self.assertIn("for biotech investors", captured_prompts[1])
                self.assertNotIn("## Audience Writing Defaults", captured_prompts[1])

                # Custom audience remembered in voice.md
                reloaded = get_voice_profile()
                self.assertEqual(reloaded["default_audience"], "biotech investors")
                self.assertIn("biotech investors", reloaded["custom_audiences"])

    def test_mcp_open_readout_chat_routing_and_list_audiences_tools(self) -> None:
        srv = create_mcp_server(draft_store=DraftStore())

        async def _verify() -> None:
            tools = {t.name: t for t in await srv.list_tools()}
            self.assertIn("list_audiences", tools)
            self.assertIn("app_list_audiences", tools)
            self.assertEqual(tools["app_list_audiences"].meta["ui"]["visibility"], ["app"])
            self.assertIn("chat", (tools["open_readout"].description or "").lower())
            self.assertIn("custom audience", (tools["polish_document"].description or "").lower())
            self.assertIn("custom audience", (tools["polish_selection"].description or "").lower())

            with tempfile.TemporaryDirectory() as tmp:
                voice_file = Path(tmp) / "voice.md"
                disk_file = Path(tmp) / "paper.md"
                disk_file.write_text("# Disk Paper\n\n## Method\n\nRun ablation.\n", encoding="utf8")

                with mock.patch.dict(os.environ, {"READOUT_VOICE_PATH": str(voice_file)}, clear=False):
                    # 1. Chat-generated Markdown routed directly (no file on disk)
                    chat_res = await srv.call_tool(
                        "open_readout",
                        {
                            "markdown": "# Sparse Attention Ablation\n\n## Method\n\nWe evaluate 3 seeds.\n",
                            "audience": "phd",
                            "suggestions": [
                                {
                                    "heading": "Method",
                                    "severity": "medium",
                                    "title": "Report variance",
                                    "detail": "Include standard deviation across the 3 seeds.",
                                    "suggested_note": "Add ± std across seeds.",
                                }
                            ],
                        },
                    )
                    self.assertFalse(chat_res.is_error)
                    sc_chat = chat_res.structured_content
                    self.assertEqual(sc_chat["source_kind"], "chat")
                    self.assertEqual(sc_chat["title"], "Sparse Attention Ablation")
                    self.assertEqual(sc_chat["audience"], "PhD students in engineering")
                    self.assertEqual(len(sc_chat["audiences"]), 7)
                    self.assertIn("voice_profile", sc_chat)
                    self.assertEqual(len(sc_chat["agent_suggestions"]), 1)

                    # 2. File loaded from disk -> source_kind == "file"
                    file_res = await srv.call_tool(
                        "open_readout",
                        {"file_path": str(disk_file), "audience": "students"},
                    )
                    self.assertFalse(file_res.is_error)
                    sc_file = file_res.structured_content
                    self.assertEqual(sc_file["source_kind"], "file")
                    self.assertEqual(sc_file["title"], "Disk Paper")
                    self.assertEqual(sc_file["audience"], "students")
                    self.assertIn("Run ablation.", sc_file["markdown"])

                    # 3. Empty workspace -> source_kind == "empty"
                    empty_res = await srv.call_tool("open_readout", {})
                    self.assertFalse(empty_res.is_error)
                    self.assertEqual(empty_res.structured_content["source_kind"], "empty")
                    self.assertEqual(empty_res.structured_content["audience"], "peer software engineers")
                    self.assertEqual(len(empty_res.structured_content["audiences"]), 7)

                    # 4. Save a custom audience and verify list_audiences & app_list_audiences
                    await srv.call_tool(
                        "update_voice_profile",
                        {"audience": "biotech investors"},
                    )
                    la_res = await srv.call_tool("list_audiences", {})
                    self.assertFalse(la_res.is_error)
                    self.assertEqual(len(la_res.structured_content["audiences"]), 7)
                    self.assertEqual(la_res.structured_content["custom_audiences"], ["biotech investors"])
                    self.assertEqual(la_res.structured_content["default_audience"], "biotech investors")
                    self.assertIn("Medical students & clinical trainees", la_res.content[0].text)

                    app_la_res = await srv.call_tool("app_list_audiences", {})
                    self.assertFalse(app_la_res.is_error)
                    self.assertEqual(len(app_la_res.structured_content["audiences"]), 7)
                    self.assertEqual(app_la_res.structured_content["custom_audiences"], ["biotech investors"])

                    # 5. open_readout without explicit audience inherits saved default_audience
                    inherited_res = await srv.call_tool("open_readout", {"markdown": "# Memo\n\nBody.\n"})
                    self.assertFalse(inherited_res.is_error)
                    self.assertEqual(inherited_res.structured_content["audience"], "biotech investors")
                    self.assertEqual(inherited_res.structured_content["source_kind"], "chat")

        asyncio.run(_verify())

    def test_rest_api_audiences_and_cli_audiences(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            voice_file = Path(tmp) / "voice.md"
            with mock.patch.dict(os.environ, {"READOUT_VOICE_PATH": str(voice_file)}, clear=False):
                record_voice_preference(custom_audience="biotech investors")

                app = create_app(draft_store=DraftStore())
                with TestClient(app) as client:
                    r_aud = client.get("/api/audiences")
                    self.assertEqual(r_aud.status_code, 200)
                    data = r_aud.json()
                    self.assertEqual(len(data["audiences"]), 7)
                    self.assertEqual(data["custom_audiences"], ["biotech investors"])
                    self.assertEqual(data["default_audience"], "peer software engineers")

                # CLI: `readout audiences`
                buf_txt = io.StringIO()
                with redirect_stdout(buf_txt):
                    rc_txt = cli_main(["audiences"])
                self.assertEqual(rc_txt, 0)
                txt_out = buf_txt.getvalue()
                self.assertIn("== Engineering ==", txt_out)
                self.assertIn("== Academic & Clinical ==", txt_out)
                self.assertIn("PhD students in engineering", txt_out)
                self.assertIn("Medical students & clinical trainees", txt_out)
                self.assertIn("biotech investors", txt_out)

                # CLI: `readout audiences --json`
                buf_json = io.StringIO()
                with redirect_stdout(buf_json):
                    rc_json = cli_main(["audiences", "--json"])
                self.assertEqual(rc_json, 0)
                parsed = json.loads(buf_json.getvalue())
                self.assertEqual(len(parsed["audiences"]), 7)
                self.assertEqual(parsed["custom_audiences"], ["biotech investors"])

                # CLI: `readout audiences med`
                buf_one = io.StringIO()
                with redirect_stdout(buf_one):
                    rc_one = cli_main(["audiences", "med"])
                self.assertEqual(rc_one, 0)
                self.assertIn("Medical students & clinical trainees", buf_one.getvalue())


    def test_selection_fidelity_skips_false_positive_rfc_blockers(self) -> None:
        # Prose starting with "Status" (without colon) or echoing a CLI flag from surrounding context
        # must not trigger false-positive --det-retry blockers on short selections.
        src = "Status codes are returned when retries fail."
        cand = "Status codes return when --det-retry fails."
        det_sel = check_pair(
            src,
            cand,
            is_selection=True,
            grounding_context="Previous sentence mentions --det-retry behavior.",
        )
        self.assertTrue(det_sel["pass"], f"Unexpected selection blockers: {det_sel['blockers']}")

        # Pre-existing status icon in selection should not block when kept
        det_icon = check_pair("✅ Ready to ship.", "✅ Ready to launch.", is_selection=True)
        self.assertTrue(det_icon["pass"], f"Unexpected icon blockers: {det_icon['blockers']}")

    def test_opening_doc_metadata_not_flagged_as_bold_pseudo_headings(self) -> None:
        doc = (
            "# Design Doc: Routed Polishing\n\n"
            "Status: Draft\n"
            "**Date:** 2026-12-27\n"
            "**Base Model:** `Inkling-2-Mini`\n"
            "**Scope:** Production routing\n\n"
            "## 1. Context\n\n"
            "**Goals:**\n"
            "- Keep latency under 3 seconds.\n\n"
            "**Non-Goals:**\n"
            "- Rewrite code blocks.\n"
        )
        sig = score_input_signals(doc)
        self.assertEqual(sig["prose_slop"], 0.0)
        self.assertGreaterEqual(compute_voice_directness(doc), 95.0)
        sc = compute_scorecard(doc, doc)
        by_id = {m["id"]: m for m in sc["metrics"]}
        self.assertEqual(by_id["bold_pseudo_headings"]["before"], 0)
        self.assertEqual(by_id["bold_pseudo_headings"]["after"], 0)

    def test_bold_bullet_soup_per_section_parity_and_multi_excerpts(self) -> None:
        # Two separate sections with 3 bold bullets each should NOT trigger global bullet soup
        split_doc = (
            "# Spec\n\n"
            "## 1. Routing\n\n"
            "- **Hot chunk:** Route directly.\n"
            "- **Warm chunk:** Route carefully.\n"
            "- **Clean chunk:** Keep steady.\n\n"
            "## 2. Tests\n\n"
            "- **Unit tests:** Check routing rules.\n"
            "- **Offline eval:** Check accuracy.\n"
            "- **Hybrid test:** Check mixed edits.\n"
        )
        sig = score_input_signals(split_doc)
        self.assertEqual(sig["prose_slop"], 0.0)
        self.assertEqual(compute_voice_directness(split_doc), 100.0)
        sc = compute_scorecard(split_doc, split_doc)
        by_id = {m["id"]: m for m in sc["metrics"]}
        self.assertEqual(by_id["bold_bullets"]["before"], 0)

        # Single section with 4+ bold bullets MUST still trigger bullet soup + suggestion
        soup_doc = (
            "# Spec\n\n"
            "## 1. Routing\n\n"
            "- **Hot chunk:** Route directly.\n"
            "- **Warm chunk:** Route carefully.\n"
            "- **Clean chunk:** Keep steady.\n"
            "- **Fallback chunk:** Use default.\n"
        )
        self.assertGreater(score_input_signals(soup_doc)["prose_slop"], 0.0)
        soup_sugs = build_tightening_suggestions(soup_doc)
        self.assertTrue(any(s["kind"] == "slop" for s in soup_sugs))

        # Multi-hit long_sentences suggestion carries all matching excerpts
        long_a = (
            "When a distributed routing service processes incoming requests across several "
            "upstream worker pools under heavy production load, it validates every payload "
            "schema, enforces backpressure limits, and tracks latency budgets carefully before "
            "dispatching each shard to durable storage."
        )
        long_b = (
            "If an individual worker fails to respond before the configured deadline expires, "
            "the coordinator cancels the outstanding attempt and immediately retries the exact "
            "same request against a healthy standby replica in another availability zone without "
            "dropping ordering guarantees."
        )
        multi_doc = f"# Spec\n\n## 1. Architecture\n\n{long_a} {long_b}\n"
        sugs = build_tightening_suggestions(multi_doc)
        ls_sugs = [s for s in sugs if s["kind"] == "long_sentences"]
        self.assertEqual(len(ls_sugs), 1)
        self.assertEqual(len(ls_sugs[0].get("excerpts") or []), 2)

    def test_app_export_google_docs_mcp_tool_no_name_error(self) -> None:
        srv = create_mcp_server(draft_store=DraftStore())

        async def _run() -> Any:
            return await srv.call_tool(
                "app_export_google_docs",
                {
                    "title": "Architecture Spec",
                    "html": "<h1>Architecture Spec</h1><p>Direct prose.</p>",
                    "markdown": "# Architecture Spec\n\nDirect prose.\n",
                },
            )

        res = asyncio.run(_run())
        self.assertFalse(res.is_error, f"app_export_google_docs errored: {res.content}")
        payload = res.structured_content
        self.assertIsInstance(payload, dict)
        self.assertEqual(payload.get("title"), "Architecture Spec, Readout")
        self.assertIn("configured", payload)

    def test_sentence_splitter_emphasis_latex_word_count_and_inline_hedge_parity(self) -> None:
        # Closing emphasis delimiters (*, _) after sentence punctuation must split sentences cleanly
        doc_emphasis = (
            "# Spec\n\n"
            "## 1. Workflow\n\n"
            'A lightweight workspace rule can instruct coding agents: *"After drafting a design doc '
            'or RFC, call `polish_document` with `origin=\'ai_raw\'` before presenting the final draft."* '
            "Because all routing and inference live in `serving/`, a thin CLI (`doc-polish <file>`) "
            "can reuse the exact same code for manual terminal runs or PR checks.\n"
        )
        craft = analyze_prose_craft(doc_emphasis)
        self.assertEqual(craft["long_sentences"]["count"], 0)

        # Inline LaTeX math spans should count as 1 token, not inflate prose word counts
        doc_math = (
            "# Spec\n\n"
            "## 1. Routing\n\n"
            "Section-level routing triggers when the doc has $\\ge 2$ headings, falls in the gray zone, "
            "or shows high section spread ($\\max_i S_{\\text{ai}}(i) \\ge 0.85$ and "
            "$\\min_i S_{\\text{ai}}(i) \\le 0.25$).\n"
        )
        craft_math = analyze_prose_craft(doc_math)
        self.assertEqual(craft_math["long_sentences"]["count"], 0)

        # Backticked AI hedge example must NOT trigger phantom prose_slop or voice penalty
        doc_code_hedge = (
            "# Spec\n\n"
            "## 1. Rules\n\n"
            "Strip phrases like `it's worth noting` from drafts.\n"
        )
        self.assertEqual(score_input_signals(doc_code_hedge)["prose_slop"], 0.0)
        self.assertEqual(compute_voice_directness(doc_code_hedge), 100.0)

        # Scorecard includes dense_paragraphs + vague_qualifiers and voice_delta_pts
        dense_words = " ".join(["The service routes requests cleanly across worker pools."] * 16)
        before_dense = f"# Spec\n\n## 1. Overview\n\n{dense_words} This is basically very simple.\n"
        after_dense = (
            "# Spec\n\n## 1. Overview\n\n"
            "The service routes requests across worker pools.\n\n"
            "Each worker enforces strict timeout bounds.\n"
        )
        sc = compute_scorecard(before_dense, after_dense)
        by_id = {m["id"]: m for m in sc["metrics"]}
        self.assertEqual(by_id["dense_paragraphs"]["before"], 1)
        self.assertEqual(by_id["dense_paragraphs"]["after"], 0)
        self.assertGreaterEqual(by_id["vague_qualifiers"]["before"], 2)
        self.assertEqual(by_id["vague_qualifiers"]["after"], 0)
        self.assertEqual(
            sc["headline"]["voice_delta_pts"],
            round(sc["headline"]["voice_directness_after"] - sc["headline"]["voice_directness_before"], 1),
        )

    def test_selection_prompt_craft_targets_and_inherent_craft_repair_retry(self) -> None:
        from serving.prompts import build_selection_prompt

        long_passive = (
            "When a distributed routing service processes incoming requests across several "
            "upstream worker pools under heavy production load during peak regional traffic, "
            "every payload schema is validated and every latency budget is checked before each "
            "shard is passed to durable storage."
        )
        prompt = build_selection_prompt(long_passive)
        self.assertIn("## Concrete Tightening Targets (Must Satisfy)", prompt)
        self.assertIn("is passed", prompt)
        self.assertIn("<= 25 words", prompt)

        # Preserve-voice preset must NOT inject aggressive craft targets
        preserve_prompt = build_selection_prompt(long_passive, taste_presets=["preserve_voice"])
        self.assertNotIn("## Concrete Tightening Targets", preserve_prompt)

        # Inherent craft-verification retry escalates conservative v3_champion to ai_deslop
        calls: list[dict[str, Any]] = []

        def handler(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content.decode("utf8"))
            calls.append(body)
            if len(calls) == 1:
                # Attempt 1 leaves both long sentence (>32w) and passive ("is passed") unfixed
                text = (
                    "When a distributed routing service processes incoming requests across several "
                    "upstream worker pools under heavy production load during peak traffic, every "
                    "payload schema is validated and every latency budget is checked before each "
                    "shard is passed to durable storage."
                )
            else:
                # Attempt 2 (escalated to ai_deslop) splits sentence and uses active voice
                text = (
                    "During peak regional traffic, the distributed routing service validates every payload schema and checks latency budgets across upstream worker pools. "
                    "It then sends each shard to durable storage."
                )
            return httpx.Response(200, json={"choices": [{"message": {"content": text}}]})

        engine = ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.test/v1",
            http_client=httpx.Client(transport=httpx.MockTransport(handler)),
        )
        res = engine.polish_selection(
            long_passive,
            mode="v3_champion",
            det_retry=True,
            use_voice_profile=False,
            api_key="k",
        )
        self.assertEqual(len(calls), 2)
        self.assertIn("v3_champion", calls[0]["model"])
        self.assertIn("ai_deslop", calls[1]["model"])
        self.assertIn("Draft to Fix", calls[1]["messages"][0]["content"])
        cand = res["candidates"]["v3_champion"]
        self.assertTrue(cand["retry_triggered"])
        self.assertTrue(cand["det_pass"])
        self.assertEqual(cand["craft_defects"], 0)

    def test_numbered_headings_detection_and_stripping(self) -> None:
        from serving.fidelity import strip_heading_numbers

        doc = (
            "# Design Doc\n\n"
            "## 1. Context\n\n"
            "Direct prose.\n\n"
            "### 1.1 Subtopic\n\n"
            "```markdown\n## 2. Keep inside code\n```\n"
        )
        craft = analyze_prose_craft(doc)
        self.assertEqual(craft["numbered_headings"]["count"], 2)
        sugs = build_tightening_suggestions(doc)
        nh_sugs = [s for s in sugs if s["kind"] == "numbered_heading"]
        self.assertEqual(len(nh_sugs), 1)
        self.assertEqual(len(nh_sugs[0]["excerpts"]), 2)

        cleaned = strip_heading_numbers(doc)
        self.assertIn("## Context", cleaned)
        self.assertIn("### Subtopic", cleaned)
        self.assertNotIn("## 1. Context", cleaned)
        self.assertNotIn("### 1.1 Subtopic", cleaned)
        # Code fences stay untouched
        self.assertIn("## 2. Keep inside code", cleaned)

    def test_open_readout_syncs_voice_markdown_and_ignores_ephemeral_session_id(self) -> None:
        from serving.request_context import derive_voice_scope

        # Remote open_readout with voice_markdown syncs durable local voice.md immediately
        with tempfile.TemporaryDirectory() as tmpdir:
            voice_path = Path(tmpdir) / "voice.md"
            prev_env = os.environ.get("READOUT_VOICE_PATH")
            os.environ["READOUT_VOICE_PATH"] = str(voice_path)
            try:
                srv = create_mcp_server(draft_store=DraftStore())
                local_voice = (
                    "# Readout Voice & Style Memory\n\n"
                    "## Core Voice Preferences\n\n"
                    "## Always Preserve\n\n"
                    "## Avoid\n"
                    "- Numbered section headings — use clean unnumbered headings\n\n"
                    "## Defaults\n"
                    "- Default audience: peer software engineers\n"
                    "- Preferred take: auto\n"
                    "- Recorded picks: crisp=0, steady=0\n\n"
                    "## Saved Taste Notes\n"
                )

                async def _run() -> Any:
                    return await srv.call_tool(
                        "open_readout",
                        {
                            "markdown": "# Spec\n\nDirect prose.\n",
                            "title": "Spec",
                            "voice_markdown": local_voice,
                        },
                    )

                res = asyncio.run(_run())
                self.assertFalse(res.is_error)
                vp = res.structured_content["voice_profile"]
                self.assertTrue(vp["exists"])
                self.assertEqual(len(vp["avoid"]), 1)
                self.assertIn("Numbered section headings", vp["avoid"][0])
            finally:
                if prev_env is None:
                    os.environ.pop("READOUT_VOICE_PATH", None)
                else:
                    os.environ["READOUT_VOICE_PATH"] = prev_env

        # Same client IP with no explicit user header produces identical scope across requests
        self.assertEqual(
            derive_voice_scope(client_ip="1.2.3.4"),
            derive_voice_scope(client_ip="1.2.3.4"),
        )

    def test_engine_selection_cache_and_base_model_override(self) -> None:
        from serving.registry import get_adapters, get_base_model

        prev_model = os.environ.get("READOUT_BASE_MODEL")
        os.environ["READOUT_BASE_MODEL"] = "thinkingmachines/Inkling-2-Mini:peft:65536"
        try:
            self.assertEqual(get_base_model(), "thinkingmachines/Inkling-2-Mini:peft:65536")
            adapters = get_adapters()
            self.assertEqual(
                adapters["ai_deslop"]["base_model"],
                "thinkingmachines/Inkling-2-Mini:peft:65536",
            )
            self.assertEqual(
                adapters["v3_champion"]["base_model"],
                "thinkingmachines/Inkling-2-Mini:peft:65536",
            )
        finally:
            if prev_model is None:
                os.environ.pop("READOUT_BASE_MODEL", None)
            else:
                os.environ["READOUT_BASE_MODEL"] = prev_model

        call_count = 0

        def _handler(request: httpx.Request) -> httpx.Response:
            nonlocal call_count
            call_count += 1
            return httpx.Response(
                200,
                json={"choices": [{"message": {"content": "The gateway routes requests directly."}}]},
            )

        client = httpx.Client(transport=httpx.MockTransport(_handler))
        eng = ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.local/v1",
            http_client=client,
            cache_ttl_s=60.0,
            cache_max_entries=16,
        )
        try:
            res1 = eng.polish_selection(
                "The gateway is responsible for routing requests directly.",
                mode="v3_champion",
                api_key="tml-test-key",
                use_voice_profile=False,
            )
            res2 = eng.polish_selection(
                "The gateway is responsible for routing requests directly.",
                mode="v3_champion",
                api_key="tml-test-key",
                use_voice_profile=False,
            )
            self.assertEqual(call_count, 1)
            self.assertTrue(res2.get("cache_hit"))
            self.assertEqual(
                res1["candidates"]["v3_champion"]["markdown"],
                res2["candidates"]["v3_champion"]["markdown"],
            )
            metrics = eng.get_runtime_metrics()
            self.assertEqual(metrics["cache_hits"], 1)
            self.assertEqual(metrics["cache_entries"], 1)
        finally:
            eng.close()

    def test_engine_429_retry_and_web_app_global_rpm_with_byok_bypass(self) -> None:
        from serving.engine import UpstreamRateLimitError

        # 1. Transient HTTP 429 succeeds on retry
        attempts = {"n": 0}

        def _transient_429(_req: httpx.Request) -> httpx.Response:
            attempts["n"] += 1
            if attempts["n"] == 1:
                return httpx.Response(429, headers={"Retry-After": "0"}, text="rate limited")
            return httpx.Response(
                200,
                json={"choices": [{"message": {"content": "Concise rewrite."}}]},
            )

        client = httpx.Client(transport=httpx.MockTransport(_transient_429))
        eng = ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.local/v1",
            http_client=client,
            max_retries=2,
            cache_ttl_s=0.0,
        )
        try:
            res = eng.polish_selection(
                "In order to keep this concise.",
                mode="v3_champion",
                api_key="tml-test-key",
                use_voice_profile=False,
            )
            self.assertEqual(attempts["n"], 2)
            self.assertEqual(res["candidates"]["v3_champion"]["markdown"], "Concise rewrite.")
        finally:
            eng.close()

        # 2. Persistent HTTP 429 raises UpstreamRateLimitError and maps to HTTP 429 in FastAPI
        def _always_429(_req: httpx.Request) -> httpx.Response:
            return httpx.Response(429, headers={"Retry-After": "3"}, text="quota exhausted")

        client2 = httpx.Client(transport=httpx.MockTransport(_always_429))
        eng2 = ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.local/v1",
            http_client=client2,
            max_retries=0,
            cache_ttl_s=0.0,
        )
        try:
            with self.assertRaises(UpstreamRateLimitError):
                eng2.polish_selection(
                    "In order to keep this concise.",
                    mode="v3_champion",
                    api_key="tml-test-key",
                    use_voice_profile=False,
                )
            app_429 = create_app(engine=eng2, draft_store=DraftStore(), rpm=100, global_rpm=0)
            tc429 = TestClient(app_429)
            r = tc429.post(
                "/api/polish-selection",
                json={"selection": "Some sentence.", "mode": "v3_champion"},
                headers={"X-Tinker-API-Key": "tml-test-key"},
            )
            self.assertEqual(r.status_code, 429)
            self.assertIn("BYOK", r.json()["detail"])
        finally:
            eng2.close()

        # 3. Global RPM cap blocks shared-pool bursts across IPs, while BYOK bypasses global cap
        def _ok_handler(_req: httpx.Request) -> httpx.Response:
            return httpx.Response(
                200,
                json={"choices": [{"message": {"content": "Clean text."}}]},
            )

        client3 = httpx.Client(transport=httpx.MockTransport(_ok_handler))
        eng3 = ReadoutEngine(
            backend="oai",
            oai_base_url="https://mock.tinker.local/v1",
            http_client=client3,
            cache_ttl_s=0.0,
        )
        prev_key = os.environ.get("TINKER_API_KEY")
        os.environ["TINKER_API_KEY"] = "tml-server-shared-key"
        try:
            app_lim = create_app(engine=eng3, draft_store=DraftStore(), rpm=50, global_rpm=1)
            tc = TestClient(app_lim)
            hz = tc.get("/healthz").json()
            self.assertTrue(hz["ok"])
            self.assertIn("upstream_limit", hz)
            st = tc.get("/api/status").json()
            self.assertIn("recommended_prefetch_limit", st)

            # First shared-pool IP succeeds
            r1 = tc.post(
                "/api/polish-selection",
                json={"selection": "First user text.", "mode": "v3_champion"},
                headers={"X-Forwarded-For": "10.0.0.1"},
            )
            self.assertEqual(r1.status_code, 200)

            # Second shared-pool IP hits global cap (429)
            r2 = tc.post(
                "/api/polish-selection",
                json={"selection": "Second user text.", "mode": "v3_champion"},
                headers={"X-Forwarded-For": "10.0.0.2"},
            )
            self.assertEqual(r2.status_code, 429)
            self.assertIn("BYOK", r2.json()["detail"])

            # BYOK caller from a third IP bypasses the shared global cap!
            r3 = tc.post(
                "/api/polish-selection",
                json={"selection": "BYOK user text.", "mode": "v3_champion"},
                headers={
                    "X-Forwarded-For": "10.0.0.3",
                    "X-Tinker-API-Key": "tml-user-byok-key",
                },
            )
            self.assertEqual(r3.status_code, 200)
        finally:
            if prev_key is None:
                os.environ.pop("TINKER_API_KEY", None)
            else:
                os.environ["TINKER_API_KEY"] = prev_key
            eng3.close()

    def test_directory_readiness_tool_annotations_and_privacy_route(self) -> None:
        srv = create_mcp_server()
        tools = asyncio.run(srv.list_tools())
        self.assertGreaterEqual(len(tools), 18)
        for tool in tools:
            ann = tool.annotations
            self.assertIsNotNone(ann, f"Missing ToolAnnotations on MCP tool {tool.name!r}")
            dumped = ann.model_dump(by_alias=True, exclude_none=True)
            for key in ("title", "readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"):
                self.assertIn(key, dumped, f"Missing {key} on {tool.name!r}")
            self.assertFalse(dumped["destructiveHint"], f"Unexpected destructiveHint=True on {tool.name!r}")

        app = create_app()
        with TestClient(app) as client:
            r = client.get("/privacy")
            self.assertEqual(r.status_code, 200)
            self.assertIn("Privacy Policy", r.text)
            self.assertIn("voice.md", r.text)


if __name__ == "__main__":
    unittest.main()
