# Readout Plugin

Sharpen and de-slop AI-generated, hybrid, or human technical docs, RFCs, KEPs, architecture specs, academic papers, student essays, and clinical notes into direct, audience-calibrated prose using Readout's dual-take **Inkling-2-Mini** engine (**Full Rewrite** + **Light Edit**), direct chat-to-Readout inline highlighter, **7 built-in audiences + custom audiences**, actionable **Where to Tighten** coaching, personalized **`voice.md` author memory**, and before/after **Scorecards**.

- **Live Hosted MCP Server:** `https://readout-mcp.onrender.com/mcp`
- **Live Web Workbench:** [https://readout-mcp.onrender.com](https://readout-mcp.onrender.com)
- **Repository:** [github.com/pranavc28/readout](https://github.com/pranavc28/readout)

## Route Any Chat-Generated Markdown Straight to Readout

No workspace file on disk is needed. Whenever you draft or refine any Markdown document in chat—a design doc, RFC, engineering memo, conference paper section, student essay, or clinical note—just say *"send that to Readout"* or *"open this in Readout for PhD students in engineering"*.

Your agent routes the raw chat Markdown straight into the interactive Readout pane in one call:

```text
open_readout(
  markdown=<exact chat draft>,
  title=<document title>,
  audience="PhD students in engineering",
  source_kind="chat",
  suggestions=[...3–5 concrete, content-specific tightening cues...]
)
```

Readout immediately loads the draft with your audience defaults and `voice.md` preferences active, pairs your agent's tightening `suggestions` with offline **Where to Tighten** clarity cues, lets you highlight any span to compare **Full Rewrite** vs **Light Edit** word diffs, and returns your finalized Markdown + **Scorecard** back to chat.

## What Is Inside

- **Agent Skill (`skills/readout/SKILL.md`):** Guides coding agents (Antigravity, Claude Code, Cursor, Codex, ChatGPT) to load the author's `voice.md` before drafting, route chat-generated Markdown directly into `open_readout(..., source_kind="chat", audience=..., suggestions=[...])`, select the right audience profile (`list_audiences`), run dual-take `polish_document` with quiet tiebreak, apply targeted `polish_selection` rewrites with read-only context, save distilled taste preferences to `voice.md`, and always return a **Scorecard**.
- **Workspace Rule (`rules/AGENTS.md`):** Lightweight prompt rule reminding agents to check `voice.md`, route chat Markdown straight into Readout without requiring a saved file, pick the matching audience, record new style preferences safely, and present the Scorecard when edits complete.
- **Hosted MCP Config (`mcp_config.json`):** Connects directly to the live hosted Streamable HTTP MCP server (`https://readout-mcp.onrender.com/mcp`) as `readout_app` in Antigravity — zero local Python, `uvx`, or API key setup required.
- **Interactive Highlighter (`ui://readout/app.html`):** Single-file MCP App served directly by the live MCP server that opens inside your IDE pane. Launches to a clean paste/drop writing canvas when opened empty (no sample RFC clutter), hydrates chat drafts or files with audience selection, highlights phrases, sentences, paragraphs, or full sections, surfaces **Where to Tighten** clarity cues even on zero-slop prose, compares **Full Rewrite** vs **Light Edit** inline diffs, and exports a verified Scorecard.

## Supported Audiences & Default Preferences

Readout ships with **7 researched built-in audiences** plus **custom audiences** (inspectable offline via `list_audiences` or `GET /api/audiences`). Audience defaults apply automatically underneath your personal **`voice.md`** overrides:

> **Precedence:** Explicit per-request taste note (`user_guidance` / `taste_presets`) `>` Author `voice.md` (repo `.readout/voice.md` `>` personal `voice.md`) `>` Built-in audience defaults

| Audience | Typical Docs | Researched Default Preferences | Domain Invariants Preserved |
|---|---|---|---|
| `peer software engineers` *(default)* | Design docs, RFCs, KEPs, architecture specs | Direct active voice, concrete mechanisms, failure modes & trade-offs, declarative headings, zero AI filler. | Code blocks, CLI flags, APIs, URLs, Mermaid diagrams, tables, RFC 2119 keywords, exact numbers. |
| `staff & principal engineers` | Cross-org RFCs, trade-off memos, technical strategy | Decision- & invariant-first framing, blast radius, scalability bounds, rejected alternatives, zero basics recap. | SLOs/latency bounds, failure domains, dependency contracts, migration/rollback constraints, diagrams. |
| `engineering leadership` | Executive memos, roadmap/investment briefs, incident summaries | **BLUF** (Bottom Line Up Front)—decision, impact, timeline, risks, and explicit **DRIs** up front; concise & scannable. | Named **DRIs**/owners, target dates/milestones, cost/headcount/SLO numbers, explicit asks & mitigations. |
| `external OSS contributors` | Public RFCs, Swift/Rust/K8s proposals, migration guides | Self-contained, jargon-decoded prose free of internal acronyms; clear motivation, examples & compatibility steps. | Public API signatures, CLI flags, version/deprecation constraints, proposal/issue IDs (`KEP`/`SE`/`PEP`), links. |
| `students` | Course essays, lab reports, study guides, project write-ups | Clear **claim-first topic sentences**, logical evidence flow, define terms on first use, tighten filler without flattening voice. | **Exact quotes**, **citations**, **SI units** & measurements, equations, experimental conditions & scope limits. |
| `PhD students in engineering` | IEEE/ACM/NeurIPS/USENIX papers, thesis chapters, grants, rebuttals | Claim-calibrated academic precision; explicit setup, assumptions, baselines & limitations; zero hype (*"novel paradigm"*). | **LaTeX math**, **theorems/lemmas/proofs**, **`\cite{}`/`\ref{}`/`\label{}`**, **error bars / CIs / p-values / sample sizes**, tables. |
| `medical students` | H&P/SOAP/progress notes, case presentations, clerkship write-ups | Objective structured clinical clarity and **AMA person-first style**; concise reasoning linking findings to differential. | **Vitals, labs, exact units, medication dosages/routes/frequencies**, **pertinent negatives**, **diagnostic uncertainty qualifiers**. |
| *Custom audience* | Any custom label in `voice.md` or per call (e.g., `"security auditors"`) | Neutral, direct, fidelity-first tightening guided by your `voice.md` rules and explicit taste notes. | All source facts, structured blocks, numbers, citations, and domain terminology preserved verbatim. |

## Two Editorial Takes

Readout runs two permanent public **Inkling-2-Mini** LoRA checkpoints on Tinker (`thinkingmachines/Inkling-2-Mini:peft:65536:free`, `public=True`, `expires_at=None`) over Tinker's pure-HTTPS OpenAI-compatible API—zero local GPU, PyTorch, or tokenizer install required. Just bring a free `TINKER_API_KEY`.

| Editorial Take | What It Does | Best For |
|---|---|---|
| **Full Rewrite** | Cuts AI filler, hedging, buzzwords, bold-leadin bullet soup, and pitch framing for direct, audience-calibrated voice. | Fresh AI drafts, motivation/overview sections, executive summaries. |
| **Light Edit** | Polishes clarity and tightens sentences while keeping existing structure, cadence, and dense technical, academic, or clinical precision intact. | Hand-written RFCs, dense API/schema specs, proofs/methods sections, clinical notes, gentle copyedits. |

## Actionable "Where to Tighten" Coaching (Not Just Green Badges)

Even when a human-written draft has `0.00` AI slop, Readout gives concrete editorial leverage instead of passive green badges:

- **Offline clarity cues (`<5 ms`, no API key needed):** Automatically flags **long sentences (`>32` words)**, **wordy phrases**, **passive constructions**, **dense paragraphs**, **vague qualifiers**, and **bullet-heavy sections**.
- **Agent-supplied content `suggestions`:** When your agent calls `open_readout`, it can pass 3–5 targeted, doc-specific tightening suggestions (e.g., flagging buried trade-offs, missing failure modes, unsupported claims, or omitted pertinent negatives) straight into the highlighter pane alongside Readout's offline clarity diagnostics.
- **Clean blank open:** Opening Readout empty presents a focused paste/drop Markdown canvas—no sample RFC pre-loaded in your way.

## Personalized Author Voice Memory (`voice.md`)

Readout learns how you write over time and stores your preferences in a plain, human-editable Markdown file (`voice.md`) in the native config/data directory for your platform. Any frontier LLM (Antigravity, Claude Code, Cursor, Codex, or CLI) reads it before drafting or polishing via `get_voice_profile` and saves distilled, reusable rules via `update_voice_profile` (never raw private document excerpts, patient/PHI details, or secrets). Your `voice.md` rules always override built-in audience defaults.

If a repository contains `.readout/voice.md`, Readout automatically layers those team conventions on top of your personal `voice.md`:

| Platform | Voice Memory Path |
|---|---|
| **Antigravity** | `${PLUGIN_DATA}/voice.md` (via `READOUT_DATA_DIR`, fallback `~/.gemini/antigravity/readout/voice.md`) |
| **Claude Code** | `~/.claude/readout/voice.md` |
| **Cursor** | `~/.cursor/readout/voice.md` |
| **Codex** | `~/.codex/readout/voice.md` |
| **CLI / Generic / Custom** | `~/.config/readout/voice.md` (or any path via `READOUT_VOICE_PATH`) |
| **Per-repo team override (optional)** | `<repo>/.readout/voice.md` |

---

## Install & Usage (Zero Local Setup — Hosted Live)

All plugins connect directly to the live hosted Streamable HTTP MCP server at **`https://readout-mcp.onrender.com/mcp`**. No local Python, `uvx`, git clone, or API key is required.

### 1. Antigravity Plugin (1-Command Install)

```bash
curl -fsSL https://raw.githubusercontent.com/pranavc28/readout/main/install.sh | bash -s -- --target antigravity
```

Or copy `plugins/readout/` directly into `~/.gemini/config/plugins/readout` and reload plugins in Antigravity. Readout registers:
- Hosted MCP server `readout_app` (`https://readout-mcp.onrender.com/mcp`, serving `ui://readout/app.html` via `open_readout`, `list_audiences`, `get_voice_profile`, `update_voice_profile`, `polish_document`, `polish_selection`, and `compute_scorecard`)
- Skill `readout`
- Rule `AGENTS.md`

### 2. Cross-Platform Setup: Claude (Claude Code / Claude Desktop / Claude.ai), OpenAI (Codex / ChatGPT Apps) & Cursor

Readout serves a single zero-CDN, strict-CSP HTML bundle (`ui://readout/app.html`) speaking both **SEP-1865 MCP Apps** (`@modelcontextprotocol/ext-apps` — native on **Antigravity**, **Claude**, **ChatGPT MCP Apps**, and **VS Code**) and **OpenAI Apps SDK** (`window.openai` + `openai/outputTemplate` / `openai/widgetAccessible` metadata).

**Claude Code:**
```bash
claude plugin marketplace add pranavc28/readout
claude plugin install readout@readout
# Or register MCP directly:
claude mcp add --transport http --scope user readout https://readout-mcp.onrender.com/mcp
```

**OpenAI Codex:**
```bash
npx skills add pranavc28/readout
codex mcp add readout --url https://readout-mcp.onrender.com/mcp
```

**Cursor / Generic Streamable HTTP MCP (`~/.cursor/mcp.json`, `.mcp.json`, `~/.claude.json`):**
```json
{
  "mcpServers": {
    "readout": {
      "type": "http",
      "url": "https://readout-mcp.onrender.com/mcp"
    }
  }
}
```

**Claude Desktop / Claude.ai / ChatGPT Apps:**
- Add `https://readout-mcp.onrender.com/mcp` directly under **Settings -> Connectors** / **Apps**, or in `claude_desktop_config.json`:
```json
{
  "mcpServers": {
    "readout": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://readout-mcp.onrender.com/mcp"]
    }
  }
}
```

- **Zero-CDN Strict CSP:** The hosted UI embeds all CSS, JS, and SVG icons inline (zero external CDN fetches), so it renders identically inside sandboxed iframes on Antigravity, Claude, and ChatGPT.

---

## MCP Tools & Key Endpoints

| Tool | Network / Key | Purpose |
|---|---|---|
| `open_readout` | Local UI | Launches the interactive Readout highlighter (`ui://readout/app.html`) natively inside MCP App hosts. Accepts raw chat `markdown` directly (`source_kind="chat"`—no file on disk needed) or `file_path`, `title`, `audience`, and 3–5 content-specific `suggestions`. Opens to a clean paste/drop canvas when empty. |
| `list_audiences` | Offline (`<5 ms`) | Returns all 7 built-in audiences, their researched default writing preferences and domain invariants, plus any active custom audience from `voice.md` (also available over HTTP at `GET /api/audiences`). |
| `get_voice_profile` | Offline (`<5 ms`) | Reads the author's platform-native `voice.md` (layered with `<repo>/.readout/voice.md` if present) so agents match voice rules, preserve/avoid lists, and default audience before drafting. |
| `update_voice_profile` | Offline (`<5 ms`) | Persists distilled, reusable writing rules and default/custom audiences into the platform's `voice.md` (auto-creating it on first use; never stores raw document excerpts or secrets). |
| `polish_document` | Tinker API | Parallel **Full Rewrite** + **Light Edit** (default) or routed full-document rewrite with audience defaults, `voice.md` overrides, table/Mermaid masking, automatic fidelity retry, and inline scorecard. |
| `polish_selection` | Tinker API | Context-aware rewrite of a highlighted phrase, sentence, paragraph, or span using read-only surrounding context, active audience defaults, `voice.md`, and taste instructions. |
| `compute_scorecard` | Offline (`<5 ms`) | Lists every edit between two drafts, then shows before/after counts for every clarity, formatting and structure check. |
| `inspect_routing` | Offline (`<5 ms`) | Offline diagnostic identifying weak sections, AI framing patterns, and **Where to Tighten** clarity cues before calling Tinker. |
| `check_fidelity` | Offline (`<5 ms`) | Deterministic fidelity check verifying verbatim code blocks, identifiers, flags, URLs, and heading hierarchy. |

## Example Change List & Scorecard

**What changed:** 4 edits, about 2% of words changed. Light edit: most of your draft is unchanged.

| # | Before | After | What changed |
|---:|---|---|---|
| 1 | It's worth noting that sales rose 4% in March. | Sales rose 4% in March. | Cut hedge phrase "it's worth noting that" |
| 2 | The plan was updated by the regional team. | The regional team updated the plan. | Removed passive phrasing |
| 3 | Because costs fell, profit rose. | Profit rose because costs fell. | Reordered, same words |
| 4 | - Leverage the new vendor list | - Use the new vendor list | Cut buzzword "leverage" |

**Checks:** every row appears, including rows that did not change or got worse.

| Check | Category | Before | After | Change |
|---|---|---|---|---|
| Bold-Leadin Bullet Soup | Slop | 0 | 0 | No change |
| Bold Pseudo-Headings | Slop | 0 | 0 | No change |
| AI Hedge Phrases | Voice | 1 | 0 | -1 |
| Buzzwords | Voice | 1 | 0 | -1 |
| Passive Constructions | Voice | 3 | 2 | -1 |
| Long Sentences (>32w) | Clarity | 2 | 2 | No change |
| Wordy Phrases | Clarity | 0 | 0 | No change |
| Dense Paragraphs (>110w) | Clarity | 0 | 0 | No change |
| Vague Qualifiers | Clarity | 1 | 1 | No change |
| Question Headings | Structure | 0 | 0 | No change |
| Generic Recap Headings | Structure | 0 | 0 | No change |
| Word Count | Length | 1,210 | 1,204 | -6 |
| Structure Check (code, links, flags, IDs) | Safety | 1 block(s) | PASS | 0 blockers · 1/1 blocks preserved |

These are automated pattern counts. They do not measure writing quality or confirm that the meaning is unchanged.

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `TINKER_API_KEY` | *(required for inference)* | Free Tinker API key used to call the public checkpoints. Not required for `list_audiences`, `get_voice_profile`, `update_voice_profile`, `compute_scorecard`, `inspect_routing`, or `check_fidelity`. |
| `READOUT_BACKEND` | `oai` | `oai` uses Tinker's pure-HTTPS OpenAI-compatible API (zero PyTorch); `sdk` uses native `tinker.ServiceClient`. |
| `READOUT_REPO` | *(auto-detected)* | Path to a local repository checkout containing `serving/` and `mcp_server/`. |
| `READOUT_DATA_DIR` | `${PLUGIN_DATA}` | Directory for local drafts, metadata telemetry, and Antigravity's `${PLUGIN_DATA}/voice.md`. |
| `READOUT_VOICE_PATH` | *(platform auto-detected)* | Optional override path for the personal `voice.md` author voice memory file. |
| `READOUT_APP_HTML` | `${PLUGIN_ROOT}/assets/readout.html` | Path to the built single-file Readout HTML bundle. |
