# Design Doc: Readout — Dual-Take Document Polishing System, MCP Server & Interactive App

Status: Accepted (v5 — Readout Rebrand, Crisp Rewrite vs Steady Edit UX, Slop & Voice Scorecard, MCP App, Public Tinker Serving)
Date: 2026-12-28
Base Model: `thinkingmachines/Inkling-2-Mini:peft:65536:free` (`rank=16`, `effort=0.25`)
Repository: `https://github.com/pranavc28/readout`
Scope: Canonical Readout serving architecture, MCP server (`stdio` + Streamable HTTP), Slop & Voice Scorecard API, Interactive App integration, and downloadable plugin packaging

Readout adopts **Parallel Best-of-2 per `##` Section + Quiet Agent Tiebreak** as its default polishing pipeline over two permanent public Tinker LoRA checkpoints—presented to users in plain English as **Crisp Rewrite** and **Steady Edit**—served over Tinker's OpenAI-compatible HTTPS endpoint (`READOUT_BACKEND=oai`) with an optional native Tinker SDK backend (`READOUT_BACKEND=sdk`). The system exposes unified MCP tools over local `stdio` and remote Streamable HTTP (`/mcp`), pairs them with a single-file Interactive Markdown Highlighter & Taste-Context MCP App (`ui://readout/app.html` and browser web app `/`), computes before/after **Slop & Voice Improvement Scorecards** (`compute_scorecard` / `app_scorecard` / `POST /api/scorecard`), and ships as a portable Antigravity and multi-IDE plugin bundle (`plugins/readout/`).

## 1. Context, Editorial Labels & Published Checkpoints

Two promoted Tinker LoRA checkpoints trained on `thinkingmachines/Inkling-2-Mini:peft:65536:free` (`rank=16`, `effort=0.25`) cover complementary halves of the technical-writing distribution. Both checkpoints are published publicly (`public=True`, `expires_at=None`) so any engineer with a free `TINKER_API_KEY` can run Readout directly without private workspace permissions or local GPUs.

### User-Facing Editorial Labels

Across the interactive UI, scorecards, agent responses, and documentation, Readout presents the two checkpoints in plain English rather than exposing internal training names or raw router weights:

- **Crisp Rewrite** (internal adapter `ai_deslop`): cuts AI filler, hedging, buzzwords, bold-leadin bullet soup, and pitch framing for direct peer-engineer voice.
- **Steady Edit** (internal adapter `v3_champion`): polishes clarity and tightens phrasing while keeping author structure, cadence, and dense API/RFC precision intact.

### Published Public Tinker Checkpoints (Technical Reference)

| Editorial Take | Internal Adapter ID | Checkpoint Name | Public Tinker Sampler URI (`public=True`, `expires_at=None`) | Empirical Strength Profile |
|---|---|---|---|---|
| **Crisp Rewrite** | `ai_deslop` | `ai_deslop_rpo` | `tinker://2f7714a8-6223-5bf6-838e-303c35a6d4f5:train:0/sampler_weights/ai_deslop_rpo-final-sampler` | Peak AI-draft voice and de-slop ceiling. On 18 held-out AI drafts (`product_ai_drafts_eval`) with `--det-retry`: `18/18` det, `14/18` joint `det+fid`, `0.407` mean output slop (down from `2.13`), `13–4` fg Voice vs Base A, `10–4` vs `v2_champion_rpo`, `8–4` vs `v3_champion_rpo`. Eliminates `claude_style_hedge` passive copying. |
| **Steady Edit** | `v3_champion` | `v3_champion_rpo` | `tinker://76d23482-dc8f-52d8-bd0b-8501b84cf4d1:train:0/sampler_weights/v3_champion_rpo-final-sampler` | Peak reliability and restraint on human RFCs and dense API specs, plus strong generalist fallback. On 40 locked RFC/Swift docs (`rewrite_v1`) with `--det-retry`: `38/40` det, `32/40` fid, `31/40` joint `det+fid`, `10/10` Swift, `14–9` fg W and `12–7` fg V vs Base A. Also achieves `15/18` joint `det+fid` on AI drafts. |

Combined under offline routing with `--det-retry`, the two checkpoints reach `45/58` (`77.6%`) joint `det+fid` (`41/58` single-pass) and `0.407` mean AI output slop across all 58 held-out evaluation documents.

### Input Regimes

Production drafts arrive across four distinct regimes rather than clean benchmark buckets:

1. Raw AI-generated drafts produced by a coding agent or chat LLM and submitted immediately for de-slopping.
2. Human-edited AI drafts where an engineer rewrote selected sections in their own voice and later pasted new AI-generated subsections.
3. Hand-written human RFCs, KEPs, and Swift Evolution proposals that need light copyediting without stripping repo conventions or author phrasing.
4. Already-polished documents re-submitted after minor edits, where a second pass must remain idempotent and avoid over-compressing clean prose.

### Goals & Non-Goals

Readout pursues six concrete goals:

- Expose both public checkpoints behind one MCP server supporting local `stdio` (Antigravity, Claude Code, Cursor, Codex) and public Streamable HTTP (`/mcp`) plus a browser Web App (`/`).
- Default agentic full-document calls to Parallel Best-of-2 per `##` section (**Crisp Rewrite** + **Steady Edit**) with masked tables/Mermaid diagrams and Quiet Agent Tiebreak, while retaining deterministic `<5 ms` 3-tier hybrid routing (`mode="routed"`) for single-pass CLI and low-budget workflows.
- Serve inference over Tinker's public OpenAI-compatible HTTPS API by default (`READOUT_BACKEND=oai`) so users install and run Readout with zero local PyTorch, CUDA, or tokenizer dependencies.
- Support fine-grained highlighting and custom taste injection (`polish_selection` and `open_readout`) without mutating untouched surrounding text (specified in full in [interactive_studio_plan.md](file:///Users/pranavchaudhary/Documents/ChatGPT/doc%20writing/specs/interactive_studio_plan.md)).
- Quantify every revision pass and interactive feedback session with a deterministic, zero-cost **Slop & Voice Improvement Scorecard** (`compute_scorecard`, `app_scorecard`, `POST /api/scorecard`) showing plain-English metrics and `%` improvements.
- Package the complete stack—MCP launcher, Readout App bundle (`assets/readout.html`), Agent Skill, and Workspace Rule—inside one portable plugin directory (`plugins/readout/`).

Non-goals remain fixed from v1:

- Training a third router model or deploying a separate paid judge LLM in the hot path; the calling frontier coding agent already sees Best-of-2 split sections and resolves them at near-zero marginal latency.
- Silently overwriting workspace files on disk without explicit caller or user confirmation.
- Replacing the offline training and evaluation harness in `training/`.

## 2. Empirical Dogfooding Evolution (v1 to v5)

Dogfooding the v1 draft of this specification (`specs/routed_mcp_server.md`, 3,311 words, 9 `##` sections, 5 tables and Mermaid diagrams) exposed two concrete failure modes in grouped single-adapter passes and motivated the shift to isolated per-section Best-of-2.

| Revision | Pipeline Configuration | Wall Time | Chunk / Section Det-Pass | Prose Slop | Bold-Leadin Bullets | Observed Outcome |
|---|---|---:|---:|---:|---:|---|
| v1 (source) | Raw draft (`specs/routed_mcp_server.md`, 3,311 words) | — | — | `4.35` | `21` | Heavy pitch framing, `### Why` question headings, and bullet soup. |
| v2 | **Crisp Rewrite** (`ai_deslop_rpo`), `kep_full`, grouped chunks, masked tables/diagrams | `25.6 s` | `5/5` (`100%`) | `3.00` | — | Removed framing and pitch slop in §1–2; preserved §8 table verbatim. |
| v3 | **Steady Edit** (`v3_champion_rpo`), `kep_surgical`, grouped chunks, masked tables/diagrams | `21.7 s` | `3/5` (`60%`) | — | — | Cleanest RFC/API prose on §5–6, but kept a `### Why` heading in §2 and dropped §8–9 when three `##` sections were grouped into one `kep_surgical` call. |
| v4 / v5 | Parallel Best-of-2 per `##` section (1 `##` per call) + Quiet Agent Tiebreak, masked tables/diagrams | `26.4 s` (18 jobs) | `9/9` (`100%`) | `2.10` (`4.35 → 2.10`) | `6` (`21 → 6`) | `5/5` tables & Mermaid diagrams intact, `9/9` consistent headings; winning split was `4` **Crisp Rewrite** (§2, §3, §8, §9) + `5` **Steady Edit** (§1, §4, §5, §6, §7). |

Three design constraints follow directly from these measurements:

1. One `##` section per `kep_surgical` call is mandatory for multi-section rewrites. Grouping three `##` sections into one singular `kep_surgical` call caused `v3_champion_rpo` to truncate §8–9 in v3; isolating one `##` section per job raised section det-pass to `9/9` (`100%`) with zero dropped headings.
2. Pipe tables and fenced Mermaid diagrams must be masked before sampling and restored verbatim afterward. Unmasked sampling risks converting reference tables into prose or altering Mermaid node syntax; masking kept `5/5` tables and diagrams byte-for-byte intact across v2, v3, and v4.
3. Running both takes concurrently per section costs almost the same wall-clock latency as a single-adapter pass (`26.4 s` for 18 parallel jobs vs. `25.6 s` for 5 batched chunks) while capturing each take's real strength—**Crisp Rewrite** won `4/9` sections (§2, §3, §8, §9) and **Steady Edit** won `5/9` sections (§1, §4, §5, §6, §7).

The trade-off of `mode="best_of_2"` is `2×` inference token volume per section compared to single-adapter routing, borne by the caller's Tinker quota. Callers operating on strict token budgets or batch CI scripts can select `mode="routed"` to invoke one take per section.

## 3. System Architecture

All inference, masking, signal extraction, routing, scorecard computation, and deterministic verification live in a shared Python library (`serving/`). Both the MCP server (`mcp_server/`) and the terminal CLI (`serving/cli.py`) wrap `serving/` directly so local IDEs, MCP App hosts, browser users, and shell scripts share identical prompt contracts and verification guarantees.

```mermaid
flowchart LR
    subgraph Callers["Callers & Surfaces"]
        IDE["Coding Agents (Antigravity, Claude Code, Cursor, Codex, ChatGPT)"]
        APP["Readout MCP App (ui://readout/app.html)"]
        WEB["Readout Web App (Browser + BYOK)"]
        CLI["Terminal CLI (readout / serving.cli)"]
    end

    subgraph Server["MCP & HTTP Layer (mcp_server/ & serving/web_app.py)"]
        STDIO["stdio Transport (Local Plugin)"]
        HTTP["FastAPI + Streamable HTTP (/, /api/*, /mcp)"]
        TOOLS["Tools: open_readout, polish_document, polish_selection, compute_scorecard, inspect_routing, check_fidelity"]
    end

    subgraph Core["Shared Core (serving/)"]
        MASK["Table & Mermaid Masker + Section Splitter"]
        SIG["Signals & Scorecard Engine (signals.py, scorecard.py)"]
        RTR["Best-of-2 Race & 3-Tier Router (router.py)"]
        ENG["Dual-Backend Engine + --det-retry (engine.py)"]
    end

    subgraph Tinker["Published Public Tinker Checkpoints"]
        OAI["Tinker OAI HTTPS API (default, zero PyTorch)"]
        SDK["Native Tinker SDK (optional READOUT_BACKEND=sdk)"]
        C1["Crisp Rewrite (ai_deslop_rpo, public=True)"]
        C2["Steady Edit (v3_champion_rpo, public=True)"]
    end

    IDE --> STDIO
    IDE --> HTTP
    APP --> STDIO
    APP --> HTTP
    WEB --> HTTP
    CLI --> Core
    STDIO --> TOOLS
    HTTP --> TOOLS
    TOOLS --> Core
    MASK --> SIG --> RTR --> ENG
    ENG --> OAI
    ENG --> SDK
    OAI --> C1
    OAI --> C2
    SDK --> C1
    SDK --> C2
```

### Architectural Separation of Concerns

MCP fits agentic writing workflows for four operational reasons:

- The calling agent already knows document provenance (`origin="ai_raw"` when it just drafted the doc vs. `origin="human_raw"` when reading an existing repo RFC) and can inspect Best-of-2 split sections directly in its own context window.
- A persistent server process reuses HTTP connection pools (in `oai` mode) or a single warm `tinker.ServiceClient` with cached `SamplingClient` handles (in `sdk` mode), eliminating cold-start latency across calls.
- Every client inherits the exact grounded prompt contract, structural masking, `check_pair` verification, `--det-retry`, and Slop & Voice Scorecard computation without duplicating guardrails across editors.
- Hosting the same MCP server over Streamable HTTP alongside the static single-file Readout HTML app makes the exact same interactive experience available in Antigravity, ChatGPT, Claude, and any web browser.

## 4. Signal Analysis, Routing Modes & Slop & Voice Scorecard

### Standalone vs. Delta Slop Scoring

In `serving/fidelity.py:check_pair(source, candidate)`, two slop terms (`added_buzz` and `added_recaps`) measure deltas relative to `source`. Calling `check_pair(doc, doc)` on an input document zeroes out both terms (for example, `SE-0227` drops from `1.05` to `0.30`).

Readout therefore uses a standalone `score_input_signals(text)` extractor that evaluates lexical buzzwords, generic recap headings, subtle AI hedges, bold pseudo-headings, bold lead-in bullets, question-clause headings, pipe tables, and inline status icons against an empty baseline.

### Observed 58-Document Feature Separation

Measured across all 58 held-out evaluation documents (`40` human RFC/Swift docs in `rewrite_v1` and `18` AI drafts in `product_ai_drafts_eval`):

| Cohort | `n` | Standalone `ai_slop_score` (min / med / max) | `subtle_hedges > 0` | `generic_recap > 0` | `hedges + recaps >= 1` | KEP / HTML-Comment Markers |
|---|---:|---|---:|---:|---:|---|
| Human `swift_light_touch` | 10 | `0.00 / 0.00 / 0.00` | `0/10` | `0/10` | `0/10` | Swift metadata header |
| Human `kep_surgical` | 10 | `0.00 / 0.00 / 1.05` | `0/10` | `0/10` | `0/10` | HTML comments / KEP template |
| Human `kep_full` | 20 | `0.00 / 0.00 / 1.50` | `0/20` | `0/20` | `0/20` | All 6 docs with `slop >= 0.5` have `2–22` HTML comments + KEP boilerplate |
| AI `openai_gpt_slop` | 6 | `1.05 / 3.15 / 4.40` | `1/6` | `6/6` | `6/6` | `0/6` |
| AI `gemini_scaffold` | 6 | `1.55 / 2.15 / 2.55` | `6/6` | `5/6` | `6/6` | `0/6` |
| AI `claude_style_hedge` | 6 | `1.05 / 1.40 / 2.85` | `6/6` | `0/6` | `6/6` | `0/6` |

Raw `ai_slop_score` alone misclassifies roughly `6/30` human KEPs that legitimately contain bold-labeled paragraphs or bullet lists. Combining lexical/scaffolding AI signals with human-RFC structural markers cleanly separates the cohorts.

### Mode 1: Parallel Best-of-2 + Quiet Agent Tiebreak (`mode="best_of_2"`, Default)

`mode="best_of_2"` is the canonical execution path for coding agents and the interactive Readout app:

```mermaid
flowchart TD
    IN["Input Markdown + Optional Guidance"] --> SPLIT["Mask Tables & Mermaid Diagrams; Split into 1 ## Section per Job"]
    SPLIT --> RACE["Parallel Worker Pool (max_workers=8); Run Crisp Rewrite & Steady Edit + --det-retry"]
    RACE --> GATE{"Deterministic Gate per Section"}
    GATE -- "Only one take passes det" --> AUTO1["Auto-select passing take"]
    GATE -- "Both fail det" --> FALL["Keep lower-blocker candidate (or source if code block broken)"]
    GATE -- "Both pass det & near-identical (similarity >= 0.96)" --> AUTO2["Auto-select lower prose_slop (tie -> Steady Edit)"]
    GATE -- "Both pass det & distinct" --> TIE["Mark needs_agent_tiebreak; Return both candidates + metrics"]
    AUTO1 --> STITCH["Stitch Default Best-Effort Doc + Compute Scorecard"]
    AUTO2 --> STITCH
    FALL --> STITCH
    TIE --> STITCH
    STITCH --> AGENT["Calling Agent Resolves Split Sections & Presents Final Doc + Scorecard"]
```

For each `##` section, the server returns a `SectionRace` object containing `sec_idx`, `heading`, `mcp_decision`, `mcp_reason`, `winner`, `pair_similarity`, `src_prose_slop`, `source_markdown`, and both candidates (**Crisp Rewrite** / `ai_deslop` and **Steady Edit** / `v3_champion`), each with `markdown`, `det_pass`, `blockers`, `warnings`, `prose_slop`, `latency_s`, `words`, and `retry_triggered`.

The server populates `rewritten_markdown` with a deterministic best-effort stitched baseline and attaches an inline `scorecard` comparing the source document against `rewritten_markdown`. When a coding agent resolves `needs_agent_tiebreak` sections into a final stitched document, it calls `compute_scorecard(before_markdown, after_markdown)` on the exact final Markdown and delivers the resulting **Slop & Voice Improvement Scorecard** table to the user.

### Mode 2: Deterministic 3-Tier Hybrid Router (`mode="routed"`)

When callers request single-pass execution (`mode="routed"` or an explicit take override), the 3-tier hybrid router resolves assignments offline in `<5 ms`:

1. Tier 0 honors any explicit adapter override immediately while still computing signals for observability.
2. Tier 1 computes standalone structural/lexical AI score (`S_ai`), human-RFC restraint score (`S_rfc`), technical spec density (`S_spec`), and bounded provenance prior (`delta_origin`: `+0.25` for `ai_raw`, `0.00` for `ai_human_edited` and `unknown`, `-0.25` for `human_raw`). Clear AI drafts route to **Crisp Rewrite** (`ai_deslop`); clear human RFCs, already-clean inputs, and dense API specifications route to **Steady Edit** (`v3_champion`).
3. Tier 2 handles hybrid documents (`>= 2` `##` sections with `origin="ai_human_edited"`, gray-zone global score, or wide section spread) by routing each `##` section independently: hot AI sections go to **Crisp Rewrite**, warm or spec-dense sections go to **Steady Edit**, and clean sections pass through untouched when `preserve_clean_sections=True` or receive light copyediting via **Steady Edit** when `preserve_clean_sections=False`.

Short gray-zone documents with `origin="unknown"` default to **Steady Edit**, because its generalist profile (`15/18` joint `det+fid` on AI drafts and `31/40` on human RFCs) carries a smaller misrouting cost than running **Crisp Rewrite** on hand-written prose. Re-running a previously polished document shifts it out of the aggressive rewrite zone automatically (`0.407 < 0.45`), preserving idempotency.

### Mode 3: Highlighted Selection & Taste Context (`polish_selection`)

For targeted edits to a phrase, sentence, paragraph, or span inside an existing document, `polish_selection` injects bounded read-only surrounding context (`surrounding_before`, `surrounding_after`) plus explicit `taste_presets` and `user_guidance`, and runs Parallel Best-of-2 (**Crisp Rewrite** vs **Steady Edit**) by default. Prompt layout, context-leak guards, and Markdown offset mapping are specified in [interactive_studio_plan.md](file:///Users/pranavchaudhary/Documents/ChatGPT/doc%20writing/specs/interactive_studio_plan.md).

### Slop & Voice Improvement Scorecard (`compute_scorecard`)

To give authors immediate, objective feedback once any polishing pass or interactive highlighting session completes, `serving/scorecard.py` exposes a deterministic, `<5 ms`, zero-network `compute_scorecard(before_markdown, after_markdown, edits_accepted=0, crisp_picks=0, steady_picks=0)` function surfaced via:

- Model-facing MCP tool: `compute_scorecard(before_markdown, after_markdown)` (returns structured JSON plus pre-formatted `markdown_table`)
- App-scoped MCP tool: `app_scorecard(before_markdown, after_markdown, edits_accepted, crisp_picks, steady_picks)`
- Public REST endpoint: `POST /api/scorecard`
- Inline `scorecard` field embedded in `polish_document` responses

Every scorecard compares the session's original baseline Markdown against the finalized Markdown and reports plain-English editorial metrics with before value, after value, absolute delta, and `%` improvement/reduction:

| Scorecard Metric | Direction | Definition |
|---|---|---|
| **Voice Directness** (`0–100`) | Higher is better (`+X%`) | Composite readability and directness index derived inversely from prose slop density, hedge count, buzzword density, bold pseudo-headings, question headings, and recap boilerplate. |
| **Prose Slop Score** | Lower is better (`-X%`) | Masked standalone prose slop score (pipe tables and Mermaid blocks excluded). |
| **Bold-Leadin Bullets** | Lower is better (`-X%`) | Count of `- **Label:** ...` bullet-soup items outside fenced code blocks. |
| **Bold Pseudo-Headings** | Lower is better (`-X%`) | Count of standalone `**Heading:**` lines used in place of real Markdown headings. |
| **AI Hedges** | Lower is better (`-X%`) | Count of filler transition/hedging phrases (e.g., *"It's worth noting that..."*, *"It is important to note..."*). |
| **Buzzwords** | Lower is better (`-X%`) | Count of non-technical promotional/AI buzzwords outside code spans. |
| **Question Headings** | Lower is better (`-X%`) | Count of question-clause headings (`### Why...`, `### What...`). |
| **Generic Recaps** | Lower is better (`-X%`) | Count of generic summary/takeaway boilerplate headings (`## Key Takeaways`, `## Conclusion`). |
| **Word Count** | Informational (`±X%`) | Total document word count before vs. after (highlights tightness/compression). |
| **Deterministic Fidelity** | Gate (`Pass` / blockers) | Full `check_pair(before_markdown, after_markdown)` gate confirming verbatim code blocks, preserved identifiers/flags/URLs, and zero structural regressions. |

User-facing scorecard tables and UI banners strictly display these plain-English metrics—never internal router symbols (`S_ai`, `S_rfc`, `S_adj`) or raw checkpoint IDs.

## 5. Dual-Backend Serving, Masking & `--det-retry`

### Public Tinker OpenAI-Compatible HTTPS Backend (`READOUT_BACKEND=oai`, Default)

The default inference backend calls Tinker's public OpenAI-compatible HTTP endpoint directly over HTTPS:

- Endpoint: `https://tinker.thinkingmachines.dev/services/tinker-prod/oai/api/v1/chat/completions`
- Auth: `Authorization: Bearer <TINKER_API_KEY>` (resolved in priority order: per-request `X-Tinker-API-Key` BYOK header > `TINKER_API_KEY` env var > `~/.tinker/credentials.json` or `TINKER_CREDENTIALS_PATH`)
- Request parameters: `model` set directly to the public `tinker://...` sampler URI, `reasoning_effort="low"`, `temperature=0.2` (primary) or `0.1` (retry), `top_p=0.95`, `max_tokens=6000` (per-section) or `8192` (whole-doc)
- Response parsing: Tinker separates `choices[0].message.content` from `choices[0].message.reasoning_content` server-side, removing any need to strip thinking tokens locally

Because the `oai` backend requires only standard Python HTTP client libraries (`httpx`), local plugin installs and public cloud containers require zero PyTorch, CUDA, HuggingFace tokenizer, or `tml_renderers` dependencies.

### Native Tinker SDK Backend (`READOUT_BACKEND=sdk`, Optional)

When bit-exact parity with offline training and evaluation scripts (`training/sft.py`, `training/chunked_eval.py`) is needed, setting `READOUT_BACKEND=sdk` activates a single warm `tinker.ServiceClient` with lazily cached `SamplingClient` handles for both checkpoints, using `tml_renderers.renderers.Inkling2(effort=0.25)`. Expired Tinker sessions re-initialize transparently on error. (`DOC_POLISH_BACKEND` remains accepted as a fallback alias.)

### Structural Masking, `--det-retry`, and Safety Nets

Every document and section rewrite enforces four deterministic guardrails:

1. Structural masking replaces Markdown pipe tables and fenced `mermaid` blocks with deterministic opaque placeholders before sending prompts to Tinker, then restores them verbatim after verification (`mask_tables_and_diagrams=True` default). Fenced non-Mermaid code blocks remain visible to the model so prose accurately references them, while `check_pair` enforces normalized verbatim equality.
2. Zero-cost mechanical cleanup runs `strip_html_comments_outside_fences` immediately without a second model call if `leftover_html_comments` is the only deterministic blocker.
3. Targeted `--det-retry` (enabled by default, max 1 retry per job) prepends `build_det_retry_prompt(prompt_text, blockers)` and re-samples at `temperature=0.1` with `seed + 101`, keeping the retry if it passes or strictly reduces blocker count.
4. Hard safety fallbacks protect structural integrity: in `routed` mode, a **Crisp Rewrite** unit that still fails hard blockers (`dropped_proposal_status`, `heading_hierarchy_flattened`, or `code_blocks_altered_or_missing`) after retry automatically runs one fallback pass on **Steady Edit**. In any mode, if a section still fails `code_blocks_altered_or_missing` after retry, the engine retains the cleaned source section so code blocks are never silently corrupted.

Concurrent section jobs execute in a bounded `ThreadPoolExecutor(max_workers=8)` with a `120 s` per-call timeout and `300 s` overall request cap.

## 6. MCP Server, MCP App UI & Public Web API

### Transports & Endpoints

The `mcp_server` package supports two runtime transports from the same MCP tool registry:

- Local `stdio` (`readout-mcp --transport stdio` / `python3 -m mcp_server --transport stdio`) for desktop and IDE MCP clients. All logs write strictly to `stderr` or under `READOUT_DATA_DIR`; `stdout` carries only JSON-RPC frames.
- Public HTTP + Streamable HTTP MCP (`readout serve` / `python3 -m mcp_server --transport http --host 0.0.0.0 --port 8765`) via FastAPI/Uvicorn, exposing:
  - `GET /`: serves the compiled single-file Readout Web App (`readout.html`).
  - `/mcp`: Streamable HTTP MCP endpoint for remote IDE, ChatGPT, and Claude clients.
  - `GET /healthz`, `GET /api/status`, & `GET /api/sample`: health, active backend/checkpoint status, and sample RFC loader.
  - `POST /api/inspect`, `POST /api/check-fidelity`, `POST /api/scorecard`, `POST /api/polish-document`, `POST /api/polish-selection`, `POST /api/draft`, `GET /api/draft/{draft_id}`: JSON REST API consumed by the browser Readout Web App, honoring per-request `X-Tinker-API-Key` BYOK headers without persisting keys on disk.

### Exposed Model-Facing MCP Tools

1. `open_readout`: Opens Readout (`ui://readout/app.html`) inside MCP App-capable hosts (Antigravity side pane, ChatGPT, Claude), pre-seeded with optional `markdown`, `file_path`, `title`, and initial offline inspection.
2. `polish_document`: Rewrites a full Markdown document. Accepts `markdown`, `origin` (`"unknown" | "ai_raw" | "ai_human_edited" | "human_raw"`), `mode` (`"best_of_2" | "routed" | "ai_deslop" | "v3_champion"`, default `"best_of_2"`), `user_guidance`, `taste_presets`, `audience` (default `"peer software engineers"`), `det_retry` (default `True`), and `tiebreak_threshold` (default `0.96`). Returns `rewritten_markdown`, `wall_latency_s`, `mode`, per-section `sections: SectionRace[]`, `verification`, and inline `scorecard`.
3. `polish_selection`: Context-aware rewrite of an arbitrary highlighted span (`selection`, `surrounding_before`, `surrounding_after`, `doc_title`, `user_guidance`, `taste_presets`, `audience`, `mode`, `det_retry`). Returns `PolishSelectionResult` with `auto_winner`, `needs_tiebreak`, `pair_similarity`, and both **Crisp Rewrite** / **Steady Edit** candidates.
4. `compute_scorecard`: Zero-cost offline (`<5 ms`, no API key required) before/after **Slop & Voice Improvement Scorecard** comparing `before_markdown` and `after_markdown`, returning structured metric rows, `%` improvements, a formatted Markdown table, and full deterministic fidelity status.
5. `inspect_routing`: Zero-cost offline dry-run (`<5 ms`, no API key required) identifying weak sections, AI framing patterns, and planned section routing.
6. `check_fidelity`: Zero-cost offline wrapper around `serving/fidelity.py:check_pair` verifying code blocks, flags, URLs, proposal IDs, heading hierarchy, and buzzwords.

### Exposed App-Only MCP Tools (`visibility: ["app"]`)

Hidden from the model context and callable directly by the Readout MCP App (`ui://readout/app.html`):

- `app_inspect_document`
- `app_polish_selection`
- `app_polish_document`
- `app_scorecard`
- `app_save_draft`

### Exposed MCP Resources

- `ui://readout/app.html` (`mimeType: "text/html;profile=mcp-app"`): Single-file Vite bundle (`readout.html`, loaded from `READOUT_APP_HTML`) implementing the interactive highlighter, taste preset chips, **Crisp Rewrite** vs **Steady Edit** diff cards, keyboard shortcuts, and **Finish & Scorecard** summary via `@modelcontextprotocol/ext-apps`.
- `readout://status`: JSON snapshot of active adapter URIs, base model, backend (`oai` vs `sdk`), credential readiness, and routing thresholds.

## 7. Plugin Packaging & Cross-IDE Distribution

The plugin bundle at `plugins/readout/` packages the MCP server launcher, Readout App bundle, Agent Skill, and Workspace Rule into one self-contained directory installable in Antigravity or wired into Claude Code, Cursor, Codex, and ChatGPT:

| Path | Responsibility |
|---|---|
| `plugins/readout/plugin.json` | Antigravity manifest restricted strictly to allowed top-level keys (`name`, `displayName`, `version`, `description`, `logo`, `suggestedPrompts`, `author`, `homepage`, `repository`). |
| `plugins/readout/assets/logo.svg` | Transparent `128×128` SVG icon with >=10% padding and dual-theme indigo/amber contrast. |
| `plugins/readout/assets/readout.html` | Compiled single-file Readout UI bundle copied from the frontend build output. |
| `plugins/readout/mcp_config.json` | Registers server `"app"` (namespaced `readout_app` in Antigravity), running `bash ${PLUGIN_ROOT}/bin/readout-mcp` with `READOUT_DATA_DIR=${PLUGIN_DATA}` and `READOUT_APP_HTML=${PLUGIN_ROOT}/assets/readout.html`. |
| `plugins/readout/bin/readout-mcp` | Executable portable launcher that resolves `READOUT_REPO`, `.repo_path`, in-tree checkout, vendored `lib/`, installed `readout-mcp` / `python3 -m mcp_server`, or `uvx --from git+https://github.com/pranavc28/readout.git readout-mcp` without writing anything to `stdout`. |
| `plugins/readout/skills/readout/SKILL.md` | Cross-IDE agent instructions covering plain-English **Crisp Rewrite** / **Steady Edit** labels, `open_readout`, `polish_document` + quiet Agent Tiebreak, `polish_selection`, and the mandatory `compute_scorecard` Slop & Voice Improvement Table. |
| `plugins/readout/rules/AGENTS.md` | Plain-markdown rule (no YAML frontmatter) reminding agents to offer Readout on substantial technical docs and share the Scorecard when revisions finish. |
| `plugins/readout/README.md` | Setup instructions for Antigravity 1-folder install, `uvx`/pip, Claude Code / Cursor / Codex / ChatGPT, hosted Web App, and CLI usage. |

## 8. Telemetry, Verification & Checkpoint Upgrades

### Local Metadata Telemetry

Each polishing call can record metadata-only telemetry under `${READOUT_DATA_DIR}`: document SHA-256, word count, editorial signal deltas, origin hint, execution mode, winning take split, `det_pass`, retries, and latency. Raw document text is never written to logs on hosted deployments, and API keys are never logged.

### Verification Suite

Before shipping or updating checkpoints, four verification checks must pass (enforced in GitHub Actions via `.github/workflows/ci.yml`):

1. Unit & API tests (`python -m unittest tests/test_serving.py`): standalone signal scoring, table/Mermaid masking round-trip fidelity, Best-of-2 race tie-resolution, `compute_scorecard` / `app_scorecard` / `POST /api/scorecard` metric math and `%` deltas, Tinker OAI response parsing (`message.content` vs `reasoning_content`), selection prompt context-leak guards, and FastAPI + MCP tool contracts.
2. Frontend typecheck & bundle build (`cd studio_ui && npm ci && npx tsc --noEmit && npm run build`): zero TypeScript errors and clean single-file HTML output (`readout.html`).
3. Offline 58-document routing calibration: `inspect_routing` with `origin="unknown"` across all 40 locked human docs and 18 AI drafts (`>= 95%` accuracy).
4. Plugin & launcher validation: strict schema check on `plugins/readout/plugin.json`, JSON validation on `plugins/readout/mcp_config.json`, XML check on `plugins/readout/assets/logo.svg`, `bash -n` + executable permission check on `plugins/readout/bin/readout-mcp`, and YAML frontmatter validation on `plugins/readout/skills/readout/SKILL.md`.

### Checkpoint Registry & Upgrades

Adapter URIs, base model metadata, and routing thresholds live in `serving/registry.py` and support environment or JSON overrides. Promoting a future public Tinker checkpoint requires changing one URI string with zero client, plugin, or UI changes.

## 9. Resolved Decisions (v1 to v5)

1. Clean human sections in hybrid re-runs: `preserve_clean_sections` defaults to `False` so **Steady Edit** still applies light restraint copyediting, while callers can toggle `preserve_clean_sections=True` to pass clean sections through untouched at zero latency.
2. Cross-adapter fallback on hard blockers: enabled by default in `mode="routed"` (**Crisp Rewrite** falls back to **Steady Edit** if a hard deterministic blocker survives retry), and naturally superseded in `mode="best_of_2"` because both checkpoints run concurrently per section.
3. Raw Markdown string interface vs. file paths: MCP tools accept raw `markdown: str` (and `open_readout` accepts an optional read-only `file_path`) so unsaved chat drafts, browser sessions, and remote Streamable HTTP servers share one stateless contract; local file writing lives cleanly in the terminal CLI (`serving/cli.py`).
4. Editorial naming & scorecard transparency: all user-facing labels use **Crisp Rewrite** and **Steady Edit**, and every finished polishing pass or interactive user feedback session produces a deterministic **Slop & Voice Improvement Scorecard** table via `compute_scorecard`.
