# Design Doc: Readout — Dual-Take Document Polishing System, Audience Defaults, Voice Memory, MCP Server & Interactive App

Status: Accepted (v7 — Direct Chat-to-Readout Routing, 7 Built-In + Custom Audience Defaults, Personalized `voice.md` Memory, Actionable "Where to Tighten" Coaching, Clean Blank Canvas, Slop/Voice/Clarity Scorecard, Public Tinker Serving)
Date: 2026-12-28
Base Model: `thinkingmachines/Inkling-2-Mini:peft:65536:free` (`rank=16`, `effort=0.25`)
Repository: `https://github.com/pranavc28/readout`
Scope: Canonical Readout serving architecture, built-in & custom audience defaults (`serving/audiences.py`), platform-aware `voice.md` memory, direct chat-to-Readout routing (`open_readout(..., source_kind="chat", audience=...)`), offline "Where to Tighten" clarity diagnostics, MCP server (`stdio` + Streamable HTTP), Slop, Voice & Clarity Scorecard API, Interactive App integration, and downloadable plugin packaging

Readout adopts **Parallel Best-of-2 per `##` Section + Quiet Agent Tiebreak** as its default polishing pipeline over two permanent public Tinker LoRA checkpoints—presented to users in plain English as **Crisp Rewrite** and **Steady Edit**—served over Tinker's OpenAI-compatible HTTPS endpoint (`READOUT_BACKEND=oai`) with an optional native Tinker SDK backend (`READOUT_BACKEND=sdk`). The system exposes unified MCP tools over local `stdio` and remote Streamable HTTP (`/mcp`), layers **7 researched built-in audiences + custom audiences** (`serving/audiences.py`, exposed via `list_audiences` / `app_list_audiences` / `GET /api/audiences`) beneath platform-native author voice memory in `voice.md` (`taste note > voice.md > audience defaults`), routes chat-generated Markdown straight into the Interactive Markdown Highlighter via `open_readout(markdown=..., title=..., audience=..., source_kind="chat", suggestions=[...])` without requiring a file on disk, surfaces offline **Where to Tighten** clarity cues alongside agent-supplied `suggestions`, computes before/after **Slop, Voice & Clarity Scorecards** (`compute_scorecard` / `app_scorecard` / `POST /api/scorecard`), and ships as a portable Antigravity and multi-IDE plugin bundle (`plugins/readout/`).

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
3. Hand-written human RFCs, KEPs, and Swift Evolution proposals that carry `0.00` AI slop yet still benefit from actionable clarity tightening (long sentences, wordy phrases, passive constructions, dense paragraphs) without stripping repo conventions or author phrasing.
4. Already-polished documents re-submitted after minor edits, where a second pass must remain idempotent and avoid over-compressing clean prose.

### Goals & Non-Goals

Readout pursues ten concrete goals:

- Expose both public checkpoints behind one MCP server supporting local `stdio` (Antigravity, Claude Code, Cursor, Codex) and public Streamable HTTP (`/mcp`) plus a browser Web App (`/`).
- Default agentic full-document calls to Parallel Best-of-2 per `##` section (**Crisp Rewrite** + **Steady Edit**) with masked tables/Mermaid diagrams and Quiet Agent Tiebreak, while retaining deterministic `<5 ms` 3-tier hybrid routing (`mode="routed"`) for single-pass CLI and low-budget workflows.
- Serve inference over Tinker's public OpenAI-compatible HTTPS API by default (`READOUT_BACKEND=oai`) so users install and run Readout with zero local PyTorch, CUDA, or tokenizer dependencies.
- Make direct chat-to-Readout routing first-class via `open_readout(markdown=..., title=..., audience=..., source_kind="chat", suggestions=[...])` so users can send chat-generated design docs, academic papers, student essays, clinical notes, or memos directly into Readout without writing a file to disk, while launching to a clean empty paste/drop writing canvas when opened without content (no pre-loaded sample RFC).
- Provide **7 researched built-in audiences + custom audiences** in `serving/audiences.py` (`list_audiences` / `app_list_audiences` / `GET /api/audiences`) whose defaults automatically apply underneath `voice.md` overrides (`taste note > voice.md > audience defaults`).
- Provide actionable **Where to Tighten** coaching even on zero-slop prose—flagging long sentences (`>32` words), wordy phrases, passive constructions, dense paragraphs, vague qualifiers, and bullet-heavy sections offline, while allowing calling agents to pass 3–5 content-specific `suggestions` directly into `open_readout`.
- Maintain personalized, platform-aware author voice memory in a plain human-editable `voice.md` file (`get_voice_profile`, `update_voice_profile`) with optional repo-local `<repo>/.readout/voice.md` layering and strict privacy rules (distilled preferences only, never raw document excerpts, patient/PHI details, or secrets).
- Quantify every revision pass and interactive feedback session with a deterministic, zero-cost **Slop, Voice & Clarity Scorecard** (`compute_scorecard`, `app_scorecard`, `POST /api/scorecard`) showing plain-English metrics and `%` improvements across Voice Directness, Prose Slop, Clarity, Formatting, Structure, and Fidelity.
- Package the complete stack—MCP launcher, Readout App bundle (`assets/readout.html`), Agent Skill, and Workspace Rule—inside one portable plugin directory (`plugins/readout/`).
- Preserve domain-critical invariants across engineering, academic, student, and clinical documents without mutating code blocks, tables, Mermaid diagrams, LaTeX/citations/error bars, exact quotes/SI units, or vitals/labs/dosages/pertinent negatives/diagnostic uncertainty qualifiers.

Non-goals remain fixed from v1:

- Training a third router model or deploying a separate paid judge LLM in the hot path; the calling frontier coding agent already sees Best-of-2 split sections and resolves them at near-zero marginal latency.
- Silently overwriting workspace files on disk without explicit caller or user confirmation.
- Persisting private user drafts or secrets into `voice.md` or hosted server logs.
- Replacing the offline training and evaluation harness in `training/`.

## 2. Empirical Dogfooding Evolution (v1 to v7)

Dogfooding the v1 draft of this specification (`specs/routed_mcp_server.md`, 3,311 words, 9 `##` sections, 5 tables and Mermaid diagrams) exposed two concrete failure modes in grouped single-adapter passes and motivated the shift to isolated per-section Best-of-2, followed by the v6 additions for blank-canvas onboarding, actionable clarity coaching on clean prose, and cross-platform `voice.md` memory, and v7's direct chat-to-Readout routing plus multi-audience defaults (`serving/audiences.py`).

| Revision | Pipeline Configuration | Wall Time | Chunk / Section Det-Pass | Prose Slop | Bold-Leadin Bullets | Observed Outcome |
|---|---|---:|---:|---:|---:|---|
| v1 (source) | Raw draft (`specs/routed_mcp_server.md`, 3,311 words) | — | — | `4.35` | `21` | Heavy pitch framing, `### Why` question headings, and bullet soup. |
| v2 | **Crisp Rewrite** (`ai_deslop_rpo`), `kep_full`, grouped chunks, masked tables/diagrams | `25.6 s` | `5/5` (`100%`) | `3.00` | — | Removed framing and pitch slop in §1–2; preserved §8 table verbatim. |
| v3 | **Steady Edit** (`v3_champion_rpo`), `kep_surgical`, grouped chunks, masked tables/diagrams | `21.7 s` | `3/5` (`60%`) | — | — | Cleanest RFC/API prose on §5–6, but kept a `### Why` heading in §2 and dropped §8–9 when three `##` sections were grouped into one `kep_surgical` call. |
| v4 / v5 | Parallel Best-of-2 per `##` section (1 `##` per call) + Quiet Agent Tiebreak, masked tables/diagrams | `26.4 s` (18 jobs) | `9/9` (`100%`) | `2.10` (`4.35 → 2.10`) | `6` (`21 → 6`) | `5/5` tables & Mermaid diagrams intact, `9/9` consistent headings; winning split was `4` **Crisp Rewrite** (§2, §3, §8, §9) + `5` **Steady Edit** (§1, §4, §5, §6, §7). |
| v6 | Adds blank paste/drop canvas, **Where to Tighten** clarity coaching + agent `suggestions`, `voice.md` author memory, and Clarity rows in Scorecard | `<5 ms` offline additions | `9/9` (`100%`) | `2.10` | `6` | Zero-slop docs still surface concrete clarity cues; author taste persists safely across Antigravity, Claude Code, Cursor, Codex, and CLI. |
| v7 | Adds `serving/audiences.py` (7 built-in + custom audiences under `voice.md`), `list_audiences` / `app_list_audiences` / `GET /api/audiences`, and direct chat-to-Readout routing (`open_readout(..., source_kind="chat", audience=...)`) | `<5 ms` offline additions | `9/9` (`100%`) | `2.10` | `6` | Chat drafts open straight in Readout without saving to disk; engineering, academic, student, and clinical drafts inherit researched domain defaults and invariants automatically. |

Three core serving constraints remain unchanged:

1. One `##` section per `kep_surgical` call is mandatory for multi-section rewrites. Grouping three `##` sections into one singular `kep_surgical` call caused `v3_champion_rpo` to truncate §8–9 in v3; isolating one `##` section per job raised section det-pass to `9/9` (`100%`) with zero dropped headings.
2. Pipe tables and fenced Mermaid diagrams must be masked before sampling and restored verbatim afterward. Unmasked sampling risks converting reference tables into prose or altering Mermaid node syntax; masking kept `5/5` tables and diagrams byte-for-byte intact.
3. Running both takes concurrently per section costs almost the same wall-clock latency as a single-adapter pass (`26.4 s` for 18 parallel jobs vs. `25.6 s` for 5 batched chunks) while capturing each take's real strength—**Crisp Rewrite** won `4/9` sections and **Steady Edit** won `5/9` sections.

The trade-off of `mode="best_of_2"` is `2×` inference token volume per section compared to single-adapter routing, borne by the caller's Tinker quota. Callers operating on strict token budgets or batch CI scripts can select `mode="routed"` to invoke one take per section.

## 3. System Architecture

All inference, voice-profile resolution, masking, signal extraction, clarity coaching, routing, scorecard computation, and deterministic verification live in a shared Python library (`serving/`). Both the MCP server (`mcp_server/`) and the terminal CLI (`serving/cli.py`) wrap `serving/` directly so local IDEs, MCP App hosts, browser users, and shell scripts share identical prompt contracts and verification guarantees.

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
        TOOLS["Tools: open_readout, list_audiences, get_voice_profile, update_voice_profile, polish_document, polish_selection, compute_scorecard, inspect_routing, check_fidelity"]
    end

    subgraph Core["Shared Core (serving/)"]
        VOICE["Audience Defaults & Voice Memory (audiences.py + voice_memory.py)"]
        MASK["Table & Mermaid Masker + Section Splitter"]
        SIG["Signals, Clarity Coaching & Scorecard (signals.py, scorecard.py)"]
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
    VOICE --> ENG
    MASK --> SIG --> RTR --> ENG
    ENG --> OAI
    ENG --> SDK
    OAI --> C1
    OAI --> C2
    SDK --> C1
    SDK --> C2
```

### Architectural Separation of Concerns

MCP fits agentic writing workflows for five operational reasons:

- The calling agent already knows document provenance (`origin="ai_raw"` when it just drafted the doc vs. `origin="human_raw"` when reading an existing repo RFC), reads the user's `voice.md` before drafting, passes targeted content `suggestions` into `open_readout`, and resolves Best-of-2 split sections directly in its own context window.
- A persistent server process reuses HTTP connection pools (in `oai` mode) or a single warm `tinker.ServiceClient` with cached `SamplingClient` handles (in `sdk` mode), eliminating cold-start latency across calls.
- Every client inherits the exact grounded prompt contract, structural masking, `check_pair` verification, `--det-retry`, clarity coaching, and Slop, Voice & Clarity Scorecard computation without duplicating guardrails across editors.
- Storing voice memory in a plain Markdown `voice.md` file in each platform's native config directory makes author preferences transparent, versionable, editable outside MCP, and portable across agents.
- Hosting the same MCP server over Streamable HTTP alongside the static single-file Readout HTML app makes the exact same interactive experience available in Antigravity, ChatGPT, Claude, and any web browser.

## 4. Audience Defaults (`serving/audiences.py`) & Personalized Author Voice Memory (`voice.md`)

Readout combines researched domain defaults in `serving/audiences.py` with a plain, human-editable author preference file (`voice.md`) managed by `serving/voice_memory.py`.

### Layering Precedence

Editorial directives resolve deterministically in strict priority order:

> **`taste note` (explicit per-request `user_guidance` / `taste_presets`) `>` `voice.md` (`<repo>/.readout/voice.md` `>` personal `voice.md`) `>` built-in audience defaults (`serving/audiences.py`)**

When a user or agent selects an audience—or inherits `Default audience:` from `voice.md`—Readout automatically injects that audience's baseline voice guidance and domain-preservation invariants underneath `voice.md`. Any explicit rule in `voice.md` or per-request taste note cleanly overrides conflicting audience defaults without editing code.

### Built-In & Custom Audience Registry (`serving/audiences.py`)

`serving/audiences.py` defines **7 built-in audience profiles** plus seamless **custom audience** fallback, exposed offline (`<5 ms`, zero API key) through `list_audiences` (model-facing MCP tool), `app_list_audiences` (app-scoped MCP tool), and `GET /api/audiences` (FastAPI REST):

| Audience Label | Typical Document Types | Default Editorial Directives | Domain-Specific Preservation Invariants |
|---|---|---|---|
| `peer software engineers` *(default)* | Design docs, RFCs, KEPs, architecture specs, implementation plans | Direct peer active voice; concrete mechanisms, failure modes, and operational trade-offs; declarative headings; zero AI filler or bold-leadin bullet soup. | Code blocks, CLI flags, identifiers, APIs, URLs, Mermaid diagrams, data tables, RFC 2119 keywords (`MUST`/`SHOULD`/`MAY`), exact numbers & denominators. |
| `staff & principal engineers` | Cross-org architecture RFCs, trade-off analyses, technical strategy | Decision- and invariant-first framing; explicit blast radius, scalability bounds, operational cost, and rejected alternatives; high density with zero basics recap. | Quantitative SLOs/latencies/bounds, failure domains, dependency contracts, migration/rollback constraints, exact APIs/diagrams, open architectural risks. |
| `engineering leadership` | Executive memos, quarterly proposals, roadmap/investment briefs, incident summaries | **BLUF** (Bottom Line Up Front)—decision, business/reliability impact, timeline, risks, and explicit **DRIs** in the opening section; scannable prose free of implementation trivia. | Named **DRIs**/owners, target dates/milestones, headcount/cost/SLO figures, explicit asks/decisions needed, risk mitigations. |
| `external OSS contributors` | Public RFCs, Swift/Rust/K8s/Python proposals, contributor guides, migration notes | Welcoming, self-contained, jargon-decoded prose free of internal acronyms; clear motivation, concrete usage examples, and explicit compatibility/deprecation/migration steps. | Public API signatures, CLI flags, version/compatibility constraints, deprecation timelines, proposal/issue IDs (`KEP`/`SE`/`PEP`), external links. |
| `students` | Course essays, lab reports, study guides, project write-ups, seminar memos | Clear **claim-first topic sentences**; logical progression from premise to evidence; define terms on first use; remove filler and passive voice without flattening the author's voice. | **Exact quotes**, **citations** (APA/MLA/Chicago/inline), **SI units** and measurements, equations/formulas, experimental conditions, scope limits. |
| `PhD students in engineering` | Conference/journal papers (IEEE, ACM, NeurIPS, USENIX, SOSP), thesis chapters, grants, rebuttals | Claim-calibrated academic precision; explicit formulation, assumptions, baselines, and limitations honesty; strip hype (*"novel paradigm"*, *"revolutionary"*) and transition filler. | **LaTeX math** (`$...$`, `$$...$$`, equation blocks), **theorems/lemmas/proofs/assumptions**, **`\cite{}` / `\ref{}` / `\label{}`**, **error bars / confidence intervals / p-values / sample sizes**, hyperparameters, benchmark tables. |
| `medical students` | Clinical notes (H&P, SOAP, progress notes), case presentations, clerkship/shelf write-ups, biomedical memos | Structured, concise, objective clinical clarity and **AMA person-first style** (e.g., *"patient with diabetes"*); clear clinical reasoning linking findings to differential diagnoses. | **Vitals, labs, exact units, and medication dosages/routes/frequencies**, **pertinent negatives**, **diagnostic uncertainty qualifiers** (e.g., *"concerning for"*, *"cannot exclude"*, *"likely"*—never overstate certainty), timelines, clinical citations. |
| *Custom audience* | Any custom label passed per call or set in `voice.md` under `## Defaults` | Neutral, direct, fidelity-preserving clarity tightening guided by `voice.md` rules and explicit taste notes. | All source facts, structured blocks, numbers, citations, and domain terminology preserved verbatim. |

### Author Voice Memory (`voice.md`)

Rather than locking preferences inside an opaque database or repeating instructions in every prompt, `serving/voice_memory.py` persists author style rules in a plain, human-editable Markdown file (`voice.md`) structured with five clear sections (`## Core Voice Preferences`, `## Always Preserve`, `## Avoid`, `## Defaults`, and `## Saved Taste Notes`).

### Platform-Aware Storage Paths & Repo Layering

Readout resolves the personal `voice.md` path automatically based on the active platform environment, and layers an optional repo-local `.readout/voice.md` on top whenever the active working directory sits inside a repository with team writing conventions:

| Platform | Personal `voice.md` Path | Notes |
|---|---|---|
| **Antigravity** | `${PLUGIN_DATA}/voice.md` (via `READOUT_DATA_DIR`, fallback `~/.gemini/antigravity/readout/voice.md`) | Plugin manifest wires `READOUT_DATA_DIR=${PLUGIN_DATA}`. |
| **Claude Code** | `~/.claude/readout/voice.md` | Auto-selected when Claude Code environment/config is active. |
| **Cursor** | `~/.cursor/readout/voice.md` | Auto-selected when Cursor environment/config is active. |
| **Codex** | `~/.codex/readout/voice.md` | Auto-selected when Codex environment/config is active. |
| **CLI / Generic / Custom** | `~/.config/readout/voice.md` | Overrideable to any path via `READOUT_VOICE_PATH`. |
| **Per-repo team override (optional)** | `<repo>/.readout/voice.md` | Automatically layered on top of personal `voice.md` when present. |

### Read / Write Lifecycle & Privacy Guardrails

1. **Before drafting or polishing (`get_voice_profile`):** The calling agent reads the merged profile (personal `voice.md` + optional `<repo>/.readout/voice.md`)—or reads the platform's `voice.md` directly when operating without MCP—to pick up the user's accumulated voice rules, preserve-list, avoid-list, preferred editorial balance, and default audience before writing the first sentence.
2. **Learning over time (`update_voice_profile`):** Whenever the user expresses stylistic feedback, taste notes, or recurring corrections in chat or inside Readout's UI, the agent distills a concise, reusable rule and persists it via `update_voice_profile`. If the platform's `voice.md` does not exist yet, `update_voice_profile` creates its parent directory and initializes a clean Markdown template automatically.
3. **Strict privacy boundary:** `voice.md` stores only abstract, reusable writing preferences (e.g., *"Lead design docs with latency and failure-mode trade-offs"*, *"Keep British spelling in RFCs"*, *"Avoid passive voice in migration steps"*, *"Default audience: PhD students in engineering"*). Raw private document excerpts, confidential architecture details, patient/PHI details, internal URLs, and API keys/secrets must never be persisted to `voice.md`.
4. **User visibility:** Whenever an agent appends or updates a preference in `voice.md`, it briefly informs the user so the rule stays inspectable and editable at any time.

## 5. Signal Analysis, Actionable Coaching, Routing Modes & Slop, Voice & Clarity Scorecard

### Standalone vs. Delta Slop Scoring

In `serving/fidelity.py:check_pair(source, candidate)`, two slop terms (`added_buzz` and `added_recaps`) measure deltas relative to `source`. Calling `check_pair(doc, doc)` on an input document zeroes out both terms (for example, `SE-0227` drops from `1.05` to `0.30`).

Readout therefore uses a standalone `score_input_signals(text)` extractor that evaluates lexical buzzwords, generic recap headings, subtle AI hedges, bold pseudo-headings, bold lead-in bullets, question-clause headings, pipe tables, and inline status icons against an empty baseline.

### Actionable "Where to Tighten" Clarity Diagnostics (Zero-Slop Useful)

Early dogfooding showed that showing only green *Clean* badges on well-written human RFCs (`prose_slop = 0.00`) gave authors too little value when opening Readout. In v6, offline inspection (`inspect_document` / `inspect_routing` / `open_readout`) pairs AI-slop analysis with concrete, `<5 ms` prose-clarity cues that work on every document:

| Clarity Cue | What It Flags Offline (Outside Fenced Code / Tables) | Why It Matters |
|---|---|---|
| **Long sentences (`>32` words)** | Prose sentences exceeding 32 words. | Multi-clause sentences bury constraints and slow technical review. |
| **Wordy phrases** | Multi-word padding (e.g., *"in order to"*, *"due to the fact that"*, *"make use of"*, *"at this point in time"*). | Easy mechanical tightening without touching technical meaning. |
| **Passive constructions** | Passive verb phrases obscuring actor/ownership (e.g., *"is handled by"*, *"will be validated"*). | Ambiguous ownership in architecture and rollout specs hides operational responsibility. |
| **Dense paragraphs (`>110` words)** | Long wall-of-text paragraphs exceeding 110 words that combine multiple distinct claims. | Splitting or tightening improves scannability without falling back to bullet soup. |
| **Vague qualifiers** | Softeners without concrete thresholds (e.g., *"various"*, *"somewhat"*, *"basically"*, *"essentially"*). | Signals places where a number, bound, or explicit condition belongs. |
| **Bullet-heavy sections** | Sections heavily skewed toward list items over narrative prose. | Flags areas where cohesive paragraphs or a compact table communicate trade-offs faster. |

In addition to offline diagnostics, `open_readout` accepts an optional `suggestions` parameter so the calling coding agent can inject **3–5 concrete, content-specific tightening suggestions** (for instance, identifying a section that delays the core trade-off, repeats motivation, or omits a failure mode). Inside the interactive pane, Readout combines both sources in the **Where to Tighten** coaching panel so users can click any cue to jump straight to the passage and run **Crisp Rewrite** vs **Steady Edit**.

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
    IN["Input Markdown + Voice Memory + Optional Guidance"] --> SPLIT["Mask Tables & Mermaid Diagrams; Split into 1 ## Section per Job"]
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

The server populates `rewritten_markdown` with a deterministic best-effort stitched baseline and attaches an inline `scorecard` comparing the source document against `rewritten_markdown`. When a coding agent resolves `needs_agent_tiebreak` sections into a final stitched document, it calls `compute_scorecard(before_markdown, after_markdown)` on the exact final Markdown and delivers the resulting **Slop, Voice & Clarity Scorecard** table to the user.

### Mode 2: Deterministic 3-Tier Hybrid Router (`mode="routed"`)

When callers request single-pass execution (`mode="routed"` or an explicit take override), the 3-tier hybrid router resolves assignments offline in `<5 ms`:

1. Tier 0 honors any explicit adapter override immediately while still computing signals for observability.
2. Tier 1 computes standalone structural/lexical AI score (`S_ai`), human-RFC restraint score (`S_rfc`), technical spec density (`S_spec`), and bounded provenance prior (`delta_origin`: `+0.25` for `ai_raw`, `0.00` for `ai_human_edited` and `unknown`, `-0.25` for `human_raw`). Clear AI drafts route to **Crisp Rewrite** (`ai_deslop`); clear human RFCs, already-clean inputs, and dense API specifications route to **Steady Edit** (`v3_champion`).
3. Tier 2 handles hybrid documents (`>= 2` `##` sections with `origin="ai_human_edited"`, gray-zone global score, or wide section spread) by routing each `##` section independently: hot AI sections go to **Crisp Rewrite**, warm or spec-dense sections go to **Steady Edit**, and clean sections pass through untouched when `preserve_clean_sections=True` or receive light copyediting via **Steady Edit** when `preserve_clean_sections=False`.

Short gray-zone documents with `origin="unknown"` default to **Steady Edit**, because its generalist profile (`15/18` joint `det+fid` on AI drafts and `31/40` on human RFCs) carries a smaller misrouting cost than running **Crisp Rewrite** on hand-written prose. Re-running a previously polished document shifts it out of the aggressive rewrite zone automatically (`0.407 < 0.45`), preserving idempotency.

### Mode 3: Highlighted Selection & Taste Context (`polish_selection`)

For targeted edits to a phrase, sentence, paragraph, or span inside an existing document, `polish_selection` injects bounded read-only surrounding context (`surrounding_before`, `surrounding_after`) plus explicit `taste_presets` and `user_guidance`, and runs Parallel Best-of-2 (**Crisp Rewrite** vs **Steady Edit**) by default. Prompt layout, context-leak guards, and Markdown offset mapping are specified in [interactive_studio_plan.md](file:///Users/pranavchaudhary/Documents/ChatGPT/doc%20writing/specs/interactive_studio_plan.md).

### Slop, Voice & Clarity Scorecard (`compute_scorecard`)

To give authors immediate, objective feedback once any polishing pass or interactive highlighting session completes—including clarity gains on already slop-free human prose—`serving/scorecard.py` exposes a deterministic, `<5 ms`, zero-network `compute_scorecard(before_markdown, after_markdown, edits_accepted=0, crisp_picks=0, steady_picks=0)` function surfaced via:

- Model-facing MCP tool: `compute_scorecard(before_markdown, after_markdown)` (returns structured JSON plus pre-formatted `markdown_table`)
- App-scoped MCP tool: `app_scorecard(before_markdown, after_markdown, edits_accepted, crisp_picks, steady_picks)`
- Public REST endpoint: `POST /api/scorecard`
- Inline `scorecard` field embedded in `polish_document` responses

Every scorecard compares the session's original baseline Markdown against the finalized Markdown and reports plain-English editorial metrics with before value, after value, absolute delta, and `%` improvement/reduction:

| Scorecard Metric | Category | Direction | Definition |
|---|---|---|---|
| **Voice Directness** (`0–100`) | Voice | Higher is better (`+X%`) | Composite readability and directness index derived inversely from prose slop density, hedge count, buzzword density, bold pseudo-headings, question headings, and recap boilerplate. |
| **Prose Slop Score** | Slop | Lower is better (`-X%`) | Masked standalone prose slop score (pipe tables and Mermaid blocks excluded). |
| **Long Sentences (>32w)** | Clarity | Lower is better (`-X%`) | Count of prose sentences longer than 32 words outside code fences and tables. |
| **Wordy Phrases** | Clarity | Lower is better (`-X%`) | Count of multi-word filler phrases (e.g., *"in order to"*, *"due to the fact that"*, *"make use of"*). |
| **Passive Constructions** | Clarity | Lower is better (`-X%`) | Count of passive-voice verb constructions in prose outside code spans. |
| **Bold-Leadin Bullets** | Formatting | Lower is better (`-X%`) | Count of `- **Label:** ...` bullet-soup items outside fenced code blocks. |
| **Bold Pseudo-Headings** | Formatting | Lower is better (`-X%`) | Count of standalone `**Heading:**` lines used in place of real Markdown headings. |
| **AI Hedges** | Voice | Lower is better (`-X%`) | Count of filler transition/hedging phrases (e.g., *"It's worth noting that..."*, *"It is important to note..."*). |
| **Buzzwords** | Voice | Lower is better (`-X%`) | Count of non-technical promotional/AI buzzwords outside code spans. |
| **Question Headings** | Structure | Lower is better (`-X%`) | Count of question-clause headings (`### Why...`, `### What...`). |
| **Generic Recaps** | Structure | Lower is better (`-X%`) | Count of generic summary/takeaway boilerplate headings (`## Key Takeaways`, `## Conclusion`). |
| **Word Count** | Conciseness | Informational (`±X%`) | Total document word count before vs. after (highlights tightness/compression). |
| **Deterministic Fidelity** | Fidelity Gate | Gate (`Pass` / blockers) | Full `check_pair(before_markdown, after_markdown)` gate confirming verbatim code blocks, preserved tables/Mermaid blocks, identifiers/flags/URLs, and zero structural regressions. |

User-facing scorecard tables and UI banners strictly display these plain-English metrics—never internal router symbols (`S_ai`, `S_rfc`, `S_adj`) or raw checkpoint IDs.

## 6. Dual-Backend Serving, Masking & `--det-retry`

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

## 7. MCP Server, MCP App UI & Public Web API

### Transports & Endpoints

The `mcp_server` package supports two runtime transports from the same MCP tool registry:

- Local `stdio` (`readout-mcp --transport stdio` / `python3 -m mcp_server --transport stdio`) for desktop and IDE MCP clients. All logs write strictly to `stderr` or under `READOUT_DATA_DIR`; `stdout` carries only JSON-RPC frames.
- Public HTTP + Streamable HTTP MCP (`readout serve` / `python3 -m mcp_server --transport http --host 0.0.0.0 --port 8765`) via FastAPI/Uvicorn, exposing:
  - `GET /`: serves the compiled single-file Readout Web App (`readout.html`), opening to a clean empty paste/drop canvas.
  - `/mcp`: Streamable HTTP MCP endpoint for remote IDE, ChatGPT, and Claude clients.
  - `GET /healthz`, `GET /api/status`: health and active backend/checkpoint status.
  - `GET /api/audiences`: zero-cost offline catalog of all 7 built-in audiences (default preferences + domain invariants) plus any custom audience configured in `voice.md`.
  - `POST /api/inspect`, `POST /api/check-fidelity`, `POST /api/scorecard`, `POST /api/polish-document`, `POST /api/polish-selection`, `POST /api/draft`, `GET /api/draft/{draft_id}`: JSON REST API consumed by the browser Readout Web App, honoring per-request `X-Tinker-API-Key` BYOK headers without persisting keys on disk.

### Exposed Model-Facing MCP Tools

1. `open_readout`: Opens Readout (`ui://readout/app.html`) inside MCP App-capable hosts (Antigravity side pane, ChatGPT, Claude). Supports direct chat-to-Readout routing without requiring a file on disk: accepts `markdown`, optional `file_path`, `title`, `audience` (matching one of the 7 built-in audiences or a custom audience from `voice.md`), `source_kind` (`"chat"` for chat-generated Markdown drafts, `"file"` when loaded from `file_path`, or blank/paste), and `suggestions` (3–5 content-specific tightening suggestions from the calling agent). When called with neither `markdown` nor `file_path`, launches directly into a clean empty paste/drop writing canvas with no pre-loaded sample RFC.
2. `list_audiences`: Zero-cost offline (`<5 ms`, no API key required) catalog returning all 7 built-in audiences from `serving/audiences.py` (with their researched default writing directives and domain-preservation invariants) plus any custom audience defined in `voice.md`, alongside the precedence order (`taste note > voice.md > audience defaults`).
3. `get_voice_profile`: Zero-cost offline (`<5 ms`, no API key required) reader that resolves the active platform's `voice.md` (plus optional `<repo>/.readout/voice.md` override) and returns structured preferences, raw Markdown, and resolved file paths so agents respect the user's style before drafting or polishing.
4. `update_voice_profile`: Zero-cost offline (`<5 ms`, no API key required) writer that persists distilled, reusable writing preferences and default/custom audiences into the platform's `voice.md`, auto-creating the file on first use while rejecting raw private document dumps, patient/PHI details, or secrets.
5. `polish_document`: Rewrites a full Markdown document. Accepts `markdown`, `origin` (`"unknown" | "ai_raw" | "ai_human_edited" | "human_raw"`), `mode` (`"best_of_2" | "routed" | "ai_deslop" | "v3_champion"`, default `"best_of_2"`), `user_guidance`, `taste_presets`, `audience` (default `"peer software engineers"`, resolved via `serving/audiences.py` underneath `voice.md` overrides), `det_retry` (default `True`), and `tiebreak_threshold` (default `0.96`). Returns `rewritten_markdown`, `wall_latency_s`, `mode`, per-section `sections: SectionRace[]`, `verification`, and inline `scorecard`.
6. `polish_selection`: Context-aware rewrite of an arbitrary highlighted span (`selection`, `surrounding_before`, `surrounding_after`, `doc_title`, `user_guidance`, `taste_presets`, `audience`, `mode`, `det_retry`). Resolves `taste note > voice.md > audience defaults` and returns `PolishSelectionResult` with `auto_winner`, `needs_tiebreak`, `pair_similarity`, and both **Crisp Rewrite** / **Steady Edit** candidates.
7. `compute_scorecard`: Zero-cost offline (`<5 ms`, no API key required) before/after **Slop, Voice & Clarity Scorecard** comparing `before_markdown` and `after_markdown`, returning structured metric rows, `%` improvements (including Long Sentences, Wordy Phrases, and Passive Constructions), a formatted Markdown table, and full deterministic fidelity status.
8. `inspect_routing`: Zero-cost offline dry-run (`<5 ms`, no API key required) identifying weak sections, AI framing patterns, planned section routing, and **Where to Tighten** clarity cues.
9. `check_fidelity`: Zero-cost offline wrapper around `serving/fidelity.py:check_pair` verifying code blocks, flags, URLs, proposal IDs, heading hierarchy, and buzzwords.

### Exposed App-Only MCP Tools (`visibility: ["app"]`)

Hidden from the model context and callable directly by the Readout MCP App (`ui://readout/app.html`):

- `app_list_audiences`
- `app_inspect_document`
- `app_polish_selection`
- `app_polish_document`
- `app_scorecard`
- `app_save_draft`
- `app_get_voice_profile` / `app_update_voice_profile` (when updating voice memory or custom audiences from inside the interactive pane)

### Exposed MCP Resources

- `ui://readout/app.html` (`mimeType: "text/html;profile=mcp-app"`): Single-file Vite bundle (`readout.html`, loaded from `READOUT_APP_HTML`) implementing the blank-canvas onboarding, interactive highlighter, **Where to Tighten** coaching panel, taste preset chips, **Crisp Rewrite** vs **Steady Edit** diff cards, keyboard shortcuts, and **Finish & Scorecard** summary via `@modelcontextprotocol/ext-apps`.
- `readout://status`: JSON snapshot of active adapter URIs, base model, backend (`oai` vs `sdk`), credential readiness, resolved `voice.md` path, and routing thresholds.

## 8. Plugin Packaging & Cross-IDE Distribution

The plugin bundle at `plugins/readout/` packages the MCP server launcher, Readout App bundle, Agent Skill, and Workspace Rule into one self-contained directory installable in Antigravity or wired into Claude Code, Cursor, Codex, and ChatGPT:

| Path | Responsibility |
|---|---|
| `plugins/readout/plugin.json` | Antigravity manifest restricted strictly to allowed top-level keys (`name`, `displayName`, `version`, `description`, `logo`, `suggestedPrompts`, `author`, `homepage`, `repository`). |
| `plugins/readout/assets/logo.svg` | Transparent `128×128` SVG icon with >=10% padding and dual-theme indigo/amber contrast. |
| `plugins/readout/assets/readout.html` | Compiled single-file Readout UI bundle copied from the frontend build output. |
| `plugins/readout/mcp_config.json` | Registers server `"app"` (namespaced `readout_app` in Antigravity), running `bash ${PLUGIN_ROOT}/bin/readout-mcp` with `READOUT_DATA_DIR=${PLUGIN_DATA}` and `READOUT_APP_HTML=${PLUGIN_ROOT}/assets/readout.html`. |
| `plugins/readout/bin/readout-mcp` | Executable portable launcher that resolves `READOUT_REPO`, `.repo_path`, in-tree checkout, vendored `lib/`, installed `readout-mcp` / `python3 -m mcp_server`, or `uvx --from git+https://github.com/pranavc28/readout.git readout-mcp` without writing anything to `stdout`. |
| `plugins/readout/skills/readout/SKILL.md` | Cross-IDE agent instructions covering direct chat-to-Readout routing (`open_readout(..., source_kind="chat", audience=..., suggestions=[...])`), all 7 built-in + custom audiences (`list_audiences`), `get_voice_profile` / `update_voice_profile` (`voice.md` overrides, platform paths & privacy rules), plain-English **Crisp Rewrite** / **Steady Edit** labels, `polish_document` + quiet Agent Tiebreak, `polish_selection`, and the mandatory `compute_scorecard` **Slop, Voice & Clarity Scorecard** table. |
| `plugins/readout/rules/AGENTS.md` | Plain-markdown rule (no YAML frontmatter) reminding agents to load `voice.md` before drafting, route chat-generated Markdown straight into `open_readout(..., source_kind="chat", audience=..., suggestions=[...])` without requiring a file on disk, select the matching audience, persist distilled taste rules, and share the Scorecard when revisions finish. |
| `plugins/readout/README.md` | Setup instructions for Antigravity 1-folder install, `uvx`/pip, Claude Code / Cursor / Codex / ChatGPT, direct chat-to-Readout workflow, supported audience defaults table, `voice.md` memory paths, hosted Web App, and CLI usage. |

## 9. Telemetry, Verification & Checkpoint Upgrades

### Local Metadata Telemetry

Each polishing call can record metadata-only telemetry under `${READOUT_DATA_DIR}`: document SHA-256, word count, editorial and clarity signal deltas, origin hint, execution mode, winning take split, `det_pass`, retries, and latency. Raw document text is never written to logs on hosted deployments, raw excerpts are never written to `voice.md`, and API keys are never logged.

### Verification Suite

Before shipping or updating checkpoints, four verification checks must pass (enforced in GitHub Actions via `.github/workflows/ci.yml`):

1. Unit & API tests (`python -m unittest tests/test_serving.py`): standalone signal scoring, clarity diagnostics (long sentences >32w, wordy phrases, passive constructions, dense paragraphs, vague qualifiers, bullet-heavy sections), `serving/audiences.py` registry + precedence tests (`taste note > voice.md > audience defaults` across all 7 built-in + custom audiences), platform-aware `voice.md` resolution/layering/update tests, table/Mermaid masking round-trip fidelity, Best-of-2 race tie-resolution, `compute_scorecard` / `app_scorecard` / `POST /api/scorecard` metric math and `%` deltas, Tinker OAI response parsing (`message.content` vs `reasoning_content`), selection prompt context-leak guards, direct chat-to-Readout `open_readout(..., source_kind="chat", audience=...)` + blank-canvas behavior, and FastAPI (`GET /api/audiences`, `/api/*`) + MCP tool (`list_audiences`, `app_list_audiences`, etc.) contracts.
2. Frontend typecheck & bundle build (`cd studio_ui && npm ci && npx tsc --noEmit && npm run build`): zero TypeScript errors and clean single-file HTML output (`readout.html`).
3. Offline 58-document routing calibration: `inspect_routing` with `origin="unknown"` across all 40 locked human docs and 18 AI drafts (`>= 95%` accuracy).
4. Plugin & launcher validation: strict schema check on `plugins/readout/plugin.json`, JSON validation on `plugins/readout/mcp_config.json`, XML check on `plugins/readout/assets/logo.svg`, `bash -n` + executable permission check on `plugins/readout/bin/readout-mcp`, YAML frontmatter validation on `plugins/readout/skills/readout/SKILL.md`, and no-frontmatter check on `plugins/readout/rules/AGENTS.md`.

### Checkpoint Registry & Upgrades

Adapter URIs, base model metadata, and routing thresholds live in `serving/registry.py` and support environment or JSON overrides. Promoting a future public Tinker checkpoint requires changing one URI string with zero client, plugin, or UI changes.

## 10. Resolved Decisions (v1 to v7)

1. Clean human sections in hybrid re-runs: `preserve_clean_sections` defaults to `False` so **Steady Edit** still applies light restraint copyediting, while callers can toggle `preserve_clean_sections=True` to pass clean sections through untouched at zero latency.
2. Cross-adapter fallback on hard blockers: enabled by default in `mode="routed"` (**Crisp Rewrite** falls back to **Steady Edit** if a hard deterministic blocker survives retry), and naturally superseded in `mode="best_of_2"` because both checkpoints run concurrently per section.
3. Direct chat-to-Readout routing over mandatory disk files: MCP tools accept raw `markdown: str`, and `open_readout(..., source_kind="chat", audience=..., suggestions=[...])` makes routing unsaved chat drafts first-class alongside optional read-only `file_path`; local file writing lives cleanly in the terminal CLI (`serving/cli.py`).
4. Blank canvas over pre-loaded sample RFC: calling `open_readout` without content or opening `/` in a browser starts on an empty paste/drop writing canvas rather than injecting a sample document, keeping every session immediately ready for real prose.
5. Actionable coaching on clean prose: Readout pairs AI-slop signals with offline **Where to Tighten** clarity cues (long sentences >32w, wordy phrases, passive constructions, dense paragraphs, vague qualifiers, bullet-heavy sections) and optional agent-supplied `suggestions` so clean docs never hit a dead-end green badge.
6. Researched audience defaults beneath portable `voice.md` overrides: `serving/audiences.py` provides 7 built-in audiences (`peer software engineers`, `staff & principal engineers`, `engineering leadership`, `external OSS contributors`, `students`, `PhD students in engineering`, `medical students`) plus custom audiences (`list_audiences` / `app_list_audiences` / `GET /api/audiences`), strictly layered under `voice.md` and explicit taste notes (`taste note > voice.md > audience defaults`).
7. Portable plain-Markdown author voice memory: preferences persist in platform-native `voice.md` files (with automatic `<repo>/.readout/voice.md` layering) rather than an opaque binary database, keeping rules transparent, editable, private, and portable across Antigravity, Claude Code, Cursor, Codex, and CLI.
8. Editorial naming & scorecard transparency: all user-facing labels use **Crisp Rewrite** and **Steady Edit**, and every finished polishing pass or interactive user feedback session produces a deterministic **Slop, Voice & Clarity Scorecard** table via `compute_scorecard`.
