# Readout

[![CI](https://github.com/pranavc28/readout/actions/workflows/ci.yml/badge.svg)](https://github.com/pranavc28/readout/actions/workflows/ci.yml)
[![Live MCP](https://img.shields.io/badge/Live%20MCP-readout--mcp.onrender.com-10B981.svg)](https://readout-mcp.onrender.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB.svg)](pyproject.toml)
[![MCP Apps](https://img.shields.io/badge/MCP%20Apps-ui%3A%2F%2Freadout%2Fapp.html-6366F1.svg)](#native-mcp-app-in-antigravity-chatgpt-and-claude)
[![Tinker Public Checkpoints](https://img.shields.io/badge/Tinker-Public%20Inkling--2--Mini-F59E0B.svg)](#public-tinker-checkpoints)

> **Live Hosted MCP Server:** `https://readout-mcp.onrender.com/mcp` · **Live Web Workbench:** [https://readout-mcp.onrender.com](https://readout-mcp.onrender.com)
> Install any plugin below with **zero local Python, `uvx`, or API key setup** — every plugin connects directly to the hosted Streamable HTTP MCP server.

**Readout** sharpens and de-slops technical design docs, RFCs, KEPs, architecture specs, academic papers, student essays, and clinical notes into direct, audience-calibrated prose—without altering a single code block, table, Mermaid diagram, CLI flag, LaTeX equation, citation, clinical measurement, or technical constraint.

It runs two permanent public **Inkling-2-Mini** LoRA checkpoints in parallel (**Full Rewrite** + **Light Edit**) over pure HTTPS with zero local GPU or PyTorch dependencies, routes any chat-generated Markdown directly into an interactive inline highlighter inside **Antigravity**, **ChatGPT**, and **Claude** via **MCP Apps** (no file on disk required), ships with **7 researched built-in audiences + custom audiences**, gives actionable **Where to Tighten** coaching even on slop-free drafts, learns your personal writing style in a portable **`voice.md`** file, and finishes every pass with a deterministic **Scorecard**.

---

## Route Any Chat-Generated Markdown Straight to Readout

You never need to save a `.md` file to disk before polishing a draft you wrote in chat. Whenever you finish drafting or refining a Markdown document in conversation—a design doc, RFC, engineering memo, conference paper section, student essay, or clinical note—just say:

- *"Send that to Readout"*
- *"Open this in Readout for PhD students in engineering"*
- *"Route this clinical note to Readout for medical students"*

Your agent calls `open_readout` directly with the raw chat Markdown, target audience, `source_kind="chat"`, and 3–5 concrete tightening `suggestions`:

```text
open_readout(
  markdown=<exact chat draft>,
  title=<document title>,
  audience="PhD students in engineering",
  source_kind="chat",
  suggestions=[...3–5 concrete, content-specific tightening cues...]
)
```

Readout opens inline inside your IDE or chat pane pre-loaded with the draft, applies that audience's researched defaults underneath your `voice.md` overrides, highlights concrete **Where to Tighten** spots, lets you compare **Full Rewrite** vs **Light Edit** inline diffs on any highlighted span, and sends the finalized Markdown + **Scorecard** straight back to chat.

---

## Supported Audiences & Default Preferences

Readout includes **7 researched built-in audiences** plus full support for **custom audiences** (queryable offline via `list_audiences` or `GET /api/audiences`). Built-in audience defaults apply automatically underneath your personal **`voice.md`** rules:

> **Precedence:** Explicit per-request taste note (`user_guidance` / `taste_presets`) `>` Author `voice.md` (repo `.readout/voice.md` `>` personal `voice.md`) `>` Built-in audience defaults

| Audience | Typical Documents | Researched Default Preferences | Domain Invariants Preserved |
|---|---|---|---|
| `peer software engineers` *(default)* | Design docs, RFCs, KEPs, architecture specs | Direct active voice, concrete mechanisms, failure modes & trade-offs, declarative headings, zero AI filler or bullet soup. | Code blocks, CLI flags, APIs, URLs, Mermaid diagrams, tables, RFC 2119 keywords (`MUST`/`SHOULD`/`MAY`), exact numbers. |
| `staff & principal engineers` | Cross-org RFCs, system trade-off memos, strategy docs | Decision- & invariant-first framing; explicit blast radius, scalability bounds, operational cost & rejected alternatives; zero basics recap. | Quantitative SLOs/latencies/bounds, failure domains, dependency contracts, migration/rollback constraints, diagrams. |
| `engineering leadership` | Executive memos, roadmap/investment briefs, incident summaries | **BLUF** (Bottom Line Up Front)—decision, impact, timeline, risks, and explicit **DRIs** in the opening section; scannable without implementation trivia. | Named **DRIs**/owners, target dates/milestones, headcount/cost/SLO numbers, explicit asks & risk mitigations. |
| `external OSS contributors` | Public RFCs, Swift/Rust/K8s/Python proposals, migration guides | Welcoming, self-contained, jargon-decoded prose free of internal acronyms; clear motivation, runnable examples & compatibility/deprecation steps. | Public API signatures, CLI flags, version/compatibility constraints, deprecation timelines, proposal IDs (`KEP`/`SE`/`PEP`), links. |
| `students` | Course essays, lab reports, study guides, project write-ups | Clear **claim-first topic sentences**, logical progression from premise to evidence, define key terms on first use, tighten filler without flattening voice. | **Exact quotes**, **citations** (APA/MLA/Chicago/inline), **SI units** & measurements, equations, experimental conditions & scope limits. |
| `PhD students in engineering` | IEEE/ACM/NeurIPS/USENIX papers, thesis chapters, grants, rebuttals | Rigorous, claim-calibrated academic precision; explicit formulation, assumptions, baselines & limitations; strip hype (*"novel paradigm"*) & transition fluff. | **LaTeX math** (`$...$`, `$$...$$`, equations), **theorems/lemmas/proofs**, **`\cite{}`/`\ref{}`/`\label{}`**, **error bars / CIs / p-values / sample sizes**, benchmark tables. |
| `medical students` | Clinical notes (H&P, SOAP, progress), case presentations, clerkship write-ups | Structured, concise, objective clinical clarity and **AMA person-first style**; clear reasoning linking findings to differential without non-clinical fluff. | **Vitals, labs, exact units, medication dosages/routes/frequencies**, **pertinent negatives**, **diagnostic uncertainty qualifiers** (never overstate certainty). |
| *Custom audience* | Any custom label saved in `voice.md` or passed per call | Clean, direct, fidelity-first prose shaped by your `voice.md` rules and explicit taste notes. | All source facts, structured blocks, numbers, citations, and domain terminology preserved verbatim. |

---

## Why Readout

AI-drafted documents suffer from predictable giveaways—throat-clearing openings, bold-leadin bullet soup, question headings (`### Why...`), filler hedges (*"It's worth noting that..."*), and generic recap sections. Meanwhile, human-written RFCs, papers, essays, and clinical notes with zero AI slop still carry sprawling sentences, wordy phrasing, passive voice, and dense paragraphs, and heavy-handed rewrites risk dropping CLI flags, mutating LaTeX equations or tables, or distorting clinical uncertainty.

Readout addresses all of it in one loop:

- **Two complementary editorial takes per section:**
  - **Full Rewrite** — strips AI filler, hedging, buzzwords, bold-leadin bullet soup, and pitch framing for direct, audience-calibrated voice.
  - **Light Edit** — polishes clarity and tightens phrasing while preserving author structure, cadence, and dense technical, academic, or clinical precision.
- **Direct chat routing + clean blank canvas (`open_readout`):** Route any chat-generated Markdown directly into Readout (`source_kind="chat"`) without saving a file, or launch Readout empty to open directly to a distraction-free paste/drop Markdown canvas (no pre-loaded sample RFC in your way). Highlight any phrase, sentence, paragraph, excerpt, or `##` section, attach taste presets or a custom tone note, compare **Full Rewrite** vs **Light Edit** word diffs side by side, and splice accepted edits into exact Markdown source offsets (`1` / `2` to accept, `Cmd/Ctrl+Z` to undo).
- **Actionable "Where to Tighten" coaching (not just green badges):** Even documents with `0.00` AI slop get concrete clarity cues offline (`<5 ms`)—flagging **long sentences (`>32` words)**, **wordy phrases**, **passive constructions**, **dense paragraphs**, **vague qualifiers**, and **bullet-heavy sections**. Coding agents can also pass 3–5 content-specific tightening `suggestions` straight into `open_readout`.
- **Audience defaults + Personalized Author Voice Memory (`voice.md`):** Built-in defaults for all 7 audiences layer underneath a plain, human-editable `voice.md` file in each platform's native config/data directory (with optional per-repo `.readout/voice.md` override). Any agent (Antigravity, Claude Code, Cursor, Codex, or CLI) reads `voice.md` before drafting via `get_voice_profile` and saves distilled reusable rules via `update_voice_profile`—never storing raw private document excerpts, patient/PHI details, or secrets.
- **Masked structure + deterministic retry:** Markdown pipe tables and Mermaid diagrams are masked before inference and restored verbatim; fenced code blocks, identifiers, URLs, flags, and heading hierarchy are checked deterministically with automatic retry on any violation.
- **Every edit shown, then a full scorecard:** Every full-doc polish and interactive feedback session lists each edit (before, after, what changed), then shows plain counts for every check, including the ones that did not change or got worse.

---

## Personalized Author Voice Memory (`voice.md`)

Instead of repeating your writing preferences in every chat, Readout maintains a dedicated, human-editable Markdown file (`voice.md`) that every frontier LLM and IDE agent can read before drafting and update as you give stylistic feedback:

| Platform | Voice Memory Path |
|---|---|
| **Antigravity** | `${PLUGIN_DATA}/voice.md` (via `READOUT_DATA_DIR`, fallback `~/.gemini/antigravity/readout/voice.md`) |
| **Claude Code** | `~/.claude/readout/voice.md` |
| **Cursor** | `~/.cursor/readout/voice.md` |
| **Codex** | `~/.codex/readout/voice.md` |
| **CLI / Generic / Custom** | `~/.config/readout/voice.md` (or any path via `READOUT_VOICE_PATH`) |
| **Per-repo team override (optional)** | `<repo>/.readout/voice.md` |

- **Automatic layering:** If your current repository contains `.readout/voice.md`, Readout layers team conventions on top of your personal `voice.md`.
- **Zero setup friction:** `update_voice_profile` creates the platform's `voice.md` automatically the first time you express a taste preference.
- **Overrides audience defaults:** Your `voice.md` preferences always take precedence over Readout's built-in audience defaults (`taste note > voice.md > audience defaults`).
- **Privacy by design:** Agents save only distilled, reusable rules (e.g., *"lead with failure modes and latency trade-offs"*, *"avoid passive voice in rollout plans"*), never raw private document excerpts, patient/PHI details, or secrets.

Example `voice.md`:

```markdown
# Readout Voice & Style Memory

## Core Voice Preferences
- Lead design docs with latency, failure modes, and deciding trade-offs.
- Prefer short active-voice sentences over multi-clause explanations.

## Always Preserve
- Keep RFC 2119 requirement keywords (MUST, SHOULD, MAY) intact.

## Avoid
- Avoid passive voice in migration and rollout steps.

## Defaults
- Default audience: peer software engineers
- Preferred take: auto

## Saved Taste Notes
- Keep benchmark tables compact with explicit sample sizes.
```

---

## Example Change List & Scorecard

Every Readout polishing pass or interactive highlighting session finishes by computing `compute_scorecard(before_markdown, after_markdown)` and returning every edit, then the full table of checks:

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

---

## Architecture

```mermaid
flowchart LR
    subgraph Hosts["Native Clients & Surfaces"]
        AG["Antigravity (Aux Pane MCP App + Plugin)"]
        AI["ChatGPT / Claude / Cursor / Codex (MCP Apps + Tools)"]
        WEB["Browser Web App (GET / + BYOK)"]
        CLI["Terminal CLI (readout)"]
    end

    subgraph Server["Readout MCP & HTTP Server (mcp_server/ & serving/web_app.py)"]
        STDIO["Local stdio Transport (readout-mcp)"]
        HTTP["FastAPI + Streamable HTTP (/, /api/*, /mcp)"]
        UI["Single-File App Resource (ui://readout/app.html)"]
    end

    subgraph Engine["Shared Core (serving/)"]
        VOICE["Audiences & Voice Memory (audiences.py + voice.md)"]
        MASK["Table & Mermaid Masker + Section Splitter"]
        RACE["Dual-Take Parallel Engine + Deterministic Retry"]
        SCORE["Offline Inspector, Clarity Coaching, Fidelity Gate & Scorecard (<5 ms)"]
    end

    subgraph Tinker["Public Tinker Checkpoints (HTTPS OAI API, Zero GPU)"]
        CRISP["Full Rewrite (Inkling-2-Mini LoRA, public=True)"]
        STEADY["Light Edit (Inkling-2-Mini LoRA, public=True)"]
    end

    AG --> STDIO
    AG --> HTTP
    AI --> STDIO
    AI --> HTTP
    WEB --> HTTP
    CLI --> Engine
    STDIO --> UI
    HTTP --> UI
    STDIO --> Engine
    HTTP --> Engine
    VOICE --> RACE
    MASK --> RACE
    RACE --> SCORE
    RACE --> CRISP
    RACE --> STEADY
```

---

## Native MCP App in Antigravity, ChatGPT, and Claude

Readout bundles its entire interactive highlighter, **Where to Tighten** coaching rail, taste toolbar, side-by-side word diff viewer, keyboard shortcuts, and **Finish & Scorecard** drawer into one self-contained HTML file (`ui://readout/app.html`, `mimeType: text/html;profile=mcp-app`) speaking `@modelcontextprotocol/ext-apps`:

- **Antigravity:** Calling `open_readout` launches Readout directly in an auxiliary side pane right next to your code and chat—no browser tab required. Route chat drafts directly via `open_readout(markdown=..., title=..., audience=..., source_kind="chat", suggestions=[...])` without saving a file, or open empty to launch on a clean paste/drop writing canvas. Accepting edits or clicking **Finish & Scorecard** syncs the final Markdown and Scorecard back to your agent automatically.
- **ChatGPT & Claude:** Connect Readout over Streamable HTTP (`/mcp`) or local `stdio`. MCP App-capable chat hosts render `ui://readout/app.html` inline so you can inspect clarity cues, pick any built-in or custom audience, highlight passages, steer tone with taste chips, pick **Full Rewrite** or **Light Edit**, and send the finalized draft + Scorecard back into the conversation.
- **Standalone Browser:** Running `readout serve` (or deploying the Docker container) serves the exact same bundle at `GET /` on a clean paste/drop canvas with a session-only **BYOK** (`X-Tinker-API-Key`) drawer—no keys or drafts are ever persisted on disk.

---

## Quickstart — Install on Any Platform (Zero Setup, Hosted Live)

Readout is hosted live on Render at **`https://readout-mcp.onrender.com/mcp`** (Web App: [https://readout-mcp.onrender.com](https://readout-mcp.onrender.com)). Every plugin below connects directly to the live hosted Streamable HTTP MCP server — **no local Python, `uvx`, git clone, or API key required**.

### 1-Line Universal Installer (Antigravity, Claude Code, Claude Desktop, OpenAI Codex, Cursor)

Auto-detects your installed AI platforms and connects them directly to `https://readout-mcp.onrender.com/mcp` alongside the Readout Agent Skill:

```bash
curl -fsSL https://raw.githubusercontent.com/pranavc28/readout/main/install.sh | bash
```

*(Target a specific platform with `--target antigravity|claude|claude-desktop|codex|cursor|all`.)*

### Universal Agent Skill (`npx skills` — 20+ Agents)

Install Readout's portable `SKILL.md` into Claude Code, OpenAI Codex, Cursor, Antigravity, Windsurf, Goose, Cline, or Copilot in one command:

```bash
npx skills add pranavc28/readout
```

### Claude Code Plugin Marketplace

```bash
claude plugin marketplace add pranavc28/readout
claude plugin install readout@readout
```

Or register the live hosted MCP server directly:

```bash
claude mcp add --transport http --scope user readout https://readout-mcp.onrender.com/mcp
```

### OpenAI Codex & ChatGPT Apps

- **OpenAI Codex CLI:**
  ```bash
  npx skills add pranavc28/readout
  codex mcp add readout --url https://readout-mcp.onrender.com/mcp
  ```
- **ChatGPT Apps & Claude.ai Connectors:** Paste the live Streamable HTTP MCP URL directly:
  ```text
  https://readout-mcp.onrender.com/mcp
  ```
  Readout's zero-CDN single-file bundle speaks both **SEP-1865 MCP Apps** (`@modelcontextprotocol/ext-apps`) and **OpenAI Apps SDK** (`window.openai` + `openai/outputTemplate` / `openai/widgetAccessible`).

### Antigravity Plugin (1-Command Install or Release Zip)

Download `readout-plugin.zip` from [GitHub Releases](https://github.com/pranavc28/readout/releases), or run:

```bash
curl -fsSL https://raw.githubusercontent.com/pranavc28/readout/main/install.sh | bash -s -- --target antigravity
```

Reload plugins in Antigravity. Readout connects `readout_app` straight to `https://readout-mcp.onrender.com/mcp` (`open_readout` -> `ui://readout/app.html`, `list_audiences`, `get_voice_profile`, `update_voice_profile`, `polish_document`, `polish_selection`, `compute_scorecard`) and registers the `readout` skill and `rules/AGENTS.md`.

### Cursor, Claude Code & Generic Streamable HTTP MCP Clients

Add Readout to your MCP config (`~/.cursor/mcp.json`, `.mcp.json`, or `~/.claude.json`):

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

### Claude Desktop

Add `https://readout-mcp.onrender.com/mcp` directly in **Settings -> Connectors**, or add the hosted bridge to `claude_desktop_config.json`:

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

### Browser Web App

Open [https://readout-mcp.onrender.com](https://readout-mcp.onrender.com) directly in any browser to paste or drop a Markdown file and polish passages immediately.

### Python CLI (Optional Local Developer Tooling)

```bash
pip install git+https://github.com/pranavc28/readout.git

# Inspect weak sections, AI framing & Where to Tighten clarity cues offline (<5 ms, no API key needed)
readout inspect draft.md

# Polish a full document with both Full Rewrite & Light Edit
TINKER_API_KEY=tml-... readout polish draft.md --mode best_of_2 --output draft_polished.md
```

---

## Self-Hosting (Docker, Fly.io, Cloud Run, Render)

Readout ships as one lightweight Python slim container (`<150 MB`, zero GPU or ML packages) serving `/` (Web App), `/api/*` (REST), and `/mcp` (Streamable HTTP MCP) on a single port.

Leave `TINKER_API_KEY` unset on public deployments to run in **BYOK-only mode** (visitors supply their own free Tinker key in the browser drawer via `X-Tinker-API-Key`).

### Docker

```bash
docker build -f deploy/Dockerfile -t readout .
docker run --rm -p 8080:8080 -e TINKER_API_KEY="$TINKER_API_KEY" readout
```

### Fly.io

```bash
fly launch --config deploy/fly.toml --dockerfile deploy/Dockerfile --no-deploy
fly secrets set TINKER_API_KEY="$TINKER_API_KEY"
fly deploy --config deploy/fly.toml --dockerfile deploy/Dockerfile
```

### Google Cloud Run

```bash
gcloud builds submit --tag gcr.io/$PROJECT_ID/readout -f deploy/Dockerfile .
gcloud run deploy readout \
  --image gcr.io/$PROJECT_ID/readout \
  --region us-west1 \
  --allow-unauthenticated \
  --set-env-vars "READOUT_BACKEND=oai,READOUT_RPM=30" \
  --set-secrets "TINKER_API_KEY=TINKER_API_KEY:latest"
```

### Render (Production Blueprint)

Live deployment: **[https://readout-mcp.onrender.com](https://readout-mcp.onrender.com)** (MCP endpoint: `https://readout-mcp.onrender.com/mcp`).

To deploy your own instance: open the Render Dashboard -> **New** -> **Blueprint** and connect this repository (auto-detects root `render.yaml`, or select `deploy/render.yaml`). Set `TINKER_API_KEY` in the service environment for zero-key public access (or leave blank for BYOK mode).

---

## Public Tinker Checkpoints

Both checkpoints are fine-tuned on `thinkingmachines/Inkling-2-Mini:peft:65536:free` (`rank=16`, `effort=0.25`) and published permanently (`public=True`, `expires_at=None`) so anyone with a free `TINKER_API_KEY` can call them directly over Tinker's OpenAI-compatible HTTPS API:

| Editorial Take | Public Tinker Sampler URI | Role & Held-Out Performance |
|---|---|---|
| **Full Rewrite** | `tinker://2f7714a8-6223-5bf6-838e-303c35a6d4f5:train:0/sampler_weights/ai_deslop_rpo-final-sampler` | Cuts AI framing, hedges, buzzwords, and bullet soup (`18/18` det pass and `0.407` mean output slop, down from `2.13`, on held-out AI drafts). |
| **Light Edit** | `tinker://76d23482-dc8f-52d8-bd0b-8501b84cf4d1:train:0/sampler_weights/v3_champion_rpo-final-sampler` | Preserve-first copyediting for human RFCs, Swift proposals, and dense API specs (`38/40` det pass, `31/40` joint det+fidelity, `10/10` Swift proposals). |

---

## MCP Tools & HTTP API Reference

### MCP Tools

| Tool | Cost / Latency | Purpose |
|---|---|---|
| `open_readout` | Local UI | Opens the interactive Readout highlighter (`ui://readout/app.html`) natively inside Antigravity, ChatGPT, or Claude. Routes chat-generated Markdown directly (`markdown` + `source_kind="chat"`—no file on disk required) or loads `file_path`, along with `title`, `audience`, and 3–5 content-specific tightening `suggestions`. Launches to a clean paste/drop canvas when empty. |
| `list_audiences` | Offline (`<5 ms`) | Returns all 7 built-in audiences, their researched default writing preferences and domain invariants, plus any active custom audience from `voice.md`. |
| `get_voice_profile` | Offline (`<5 ms`) | Loads the author's platform-native `voice.md` (with `<repo>/.readout/voice.md` layered on top when present) so agents apply personal voice rules, preserve/avoid lists, and default audience before drafting. |
| `update_voice_profile` | Offline (`<5 ms`) | Persists distilled, reusable style preferences and default/custom audiences into the platform's `voice.md` (creating it automatically on first write; never stores raw document excerpts, patient/PHI details, or secrets). |
| `polish_document` | Tinker API | Parallel **Full Rewrite** + **Light Edit** (default) or routed rewrite of a full Markdown document with audience defaults, `voice.md` overrides, masked tables/Mermaid diagrams, deterministic retry, and inline scorecard. |
| `polish_selection` | Tinker API | Context-aware rewrite of a highlighted phrase, sentence, paragraph, or span using read-only surrounding context, active audience defaults, `voice.md`, and taste instructions. |
| `compute_scorecard` | Offline (`<5 ms`) | Lists every edit between two drafts, then shows before/after counts for every clarity, formatting and structure check. |
| `inspect_routing` | Offline (`<5 ms`) | Inspects a document offline for weak sections, AI framing patterns, and **Where to Tighten** clarity cues before calling Tinker. |
| `check_fidelity` | Offline (`<5 ms`) | Runs deterministic fidelity checks verifying verbatim code blocks, CLI flags, URLs, identifiers, and heading hierarchy. |

### HTTP Endpoints (`readout serve`)

- `GET /` — Interactive Readout Web App (opens directly to a clean paste/drop canvas)
- `POST /mcp` — Remote Streamable HTTP MCP endpoint
- `GET /healthz`, `GET /api/status` — Health and active backend/key readiness
- `GET /api/audiences` — Offline `<5 ms` catalog of all 7 built-in audiences, defaults, invariants, and active custom audience
- `POST /api/inspect`, `POST /api/check-fidelity`, `POST /api/scorecard` — Offline `<5 ms` diagnostics, clarity coaching, and Scorecard API
- `POST /api/polish-selection`, `POST /api/polish-document` — Dual-take inference routes (support BYOK `X-Tinker-API-Key`)
- `POST /api/draft`, `GET /api/draft/{draft_id}` — Draft persistence

### Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `TINKER_API_KEY` | *(optional for server; required for inference)* | Free Tinker API key (falls back to `~/.tinker/credentials.json` locally or `X-Tinker-API-Key` BYOK header over HTTP). |
| `READOUT_BACKEND` | `oai` | `oai` (pure-HTTPS Tinker OpenAI-compatible API, zero PyTorch) or `sdk` (native `tinker.ServiceClient`). |
| `READOUT_RPM` | `30` | Per-IP requests/minute limit for inference routes (`0` disables). |
| `READOUT_APP_HTML` | `studio_ui/dist/readout.html` | Override path to the compiled single-file HTML bundle. |
| `READOUT_DATA_DIR` | *(in-memory)* | Directory for persisted drafts, metadata telemetry, and Antigravity's `${PLUGIN_DATA}/voice.md`. |
| `READOUT_VOICE_PATH` | *(platform auto-detected)* | Explicit path override for the personal `voice.md` author voice memory file. |

---

## Development & Tests

```bash
# Run Python serving, scorecard, voice memory, fidelity, and MCP server unit tests
python3 -m unittest tests/test_serving.py

# Typecheck and build the single-file interactive frontend bundle
cd studio_ui && npm ci && npx tsc --noEmit && npm run build
```

## License

MIT License — see [LICENSE](LICENSE).

<!-- mcp-name: io.github.pranavc28/readout -->
