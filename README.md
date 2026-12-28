# Readout

[![CI](https://github.com/pranavc28/readout/actions/workflows/ci.yml/badge.svg)](https://github.com/pranavc28/readout/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB.svg)](pyproject.toml)
[![MCP Apps](https://img.shields.io/badge/MCP%20Apps-ui%3A%2F%2Freadout%2Fapp.html-6366F1.svg)](#native-mcp-app-in-antigravity-chatgpt-and-claude)
[![Tinker Public Checkpoints](https://img.shields.io/badge/Tinker-Public%20Inkling--2--Mini-F59E0B.svg)](#public-tinker-checkpoints)

**Readout** sharpens and de-slops technical design docs, RFCs, KEPs, and architecture specs into direct peer-engineer prose—without altering a single code block, table, Mermaid diagram, CLI flag, or technical constraint.

It runs two permanent public **Inkling-2-Mini** LoRA checkpoints in parallel (**Crisp Rewrite** + **Steady Edit**) over pure HTTPS with zero local GPU or PyTorch dependencies, opens an interactive inline Markdown highlighter natively inside **Antigravity**, **ChatGPT**, and **Claude** via **MCP Apps**, gives actionable **Where to Tighten** coaching even on slop-free drafts, learns your personal writing style in a portable **`voice.md`** file, and finishes every pass with a deterministic **Slop, Voice & Clarity Scorecard**.

---

## Why Readout

AI-drafted design docs suffer from predictable giveaways—throat-clearing openings, bold-leadin bullet soup, question headings (`### Why...`), filler hedges (*"It's worth noting that..."*), and generic recap sections. Meanwhile, human-written RFCs with zero AI slop still carry sprawling sentences, wordy phrasing, passive voice, and dense paragraphs, and heavy-handed rewrites risk dropping CLI flags or mutating tables and diagrams.

Readout addresses all of it in one loop:

- **Two complementary editorial takes per section:**
  - **Crisp Rewrite** — strips AI filler, hedging, buzzwords, bold-leadin bullet soup, and pitch framing for direct peer-engineer voice.
  - **Steady Edit** — polishes clarity and tightens phrasing while preserving author structure, cadence, and dense API/spec detail.
- **Clean blank canvas + interactive inline highlighter (`open_readout`):** Launching Readout empty opens directly to a distraction-free paste/drop Markdown canvas (no pre-loaded sample RFC in your way). Highlight any phrase, sentence, paragraph, excerpt, or `##` section, attach taste presets or a custom tone note, compare **Crisp Rewrite** vs **Steady Edit** word diffs side by side, and splice accepted edits into exact Markdown source offsets (`1` / `2` to accept, `Cmd/Ctrl+Z` to undo).
- **Actionable "Where to Tighten" coaching (not just green badges):** Even documents with `0.00` AI slop get concrete clarity cues offline (`<5 ms`)—flagging **long sentences (`>32` words)**, **wordy phrases**, **passive constructions**, **dense paragraphs**, **vague qualifiers**, and **bullet-heavy sections**. Coding agents can also pass 3–5 content-specific tightening `suggestions` straight into `open_readout`.
- **Personalized Author Voice Memory (`voice.md`):** A plain, human-editable Markdown file stored in each platform's native config/data directory (with optional per-repo `.readout/voice.md` override). Any agent (Antigravity, Claude Code, Cursor, Codex, or CLI) reads it before drafting via `get_voice_profile` and saves distilled reusable rules via `update_voice_profile`—never storing raw private document excerpts or secrets.
- **Masked structure + deterministic retry:** Markdown pipe tables and Mermaid diagrams are masked before inference and restored verbatim; fenced code blocks, identifiers, URLs, flags, and heading hierarchy are checked deterministically with automatic retry on any violation.
- **Mandatory before/after Scorecard:** Every full-doc polish and interactive feedback session produces a zero-cost, offline **Slop, Voice & Clarity Scorecard** quantifying exact `%` improvements across voice directness, prose slop, clarity, formatting hygiene, structure, and fidelity.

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
- **Privacy by design:** Agents save only distilled, reusable rules (e.g., *"lead with failure modes and latency trade-offs"*, *"avoid passive voice in rollout plans"*), never raw private document excerpts or secrets.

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

## Example Slop, Voice & Clarity Scorecard

Every Readout polishing pass or interactive highlighting session finishes by computing `compute_scorecard(before_markdown, after_markdown)` and returning a plain-English scorecard table:

| Metric | Category | Before | After | Change |
|---|---|---:|---:|---:|
| Voice Directness (0–100) | Voice | 46.0 | 85.0 | +84.8% |
| Prose Slop Score (lower is better) | Slop | 3.85 | 0.95 | -75.3% |
| Long Sentences (>32w) | Clarity | 11 | 2 | -81.8% |
| Wordy Phrases | Clarity | 13 | 1 | -92.3% |
| Passive Constructions | Clarity | 8 | 2 | -75.0% |
| Bold-Leadin Bullets | Formatting | 16 | 3 | -81.3% |
| Bold Pseudo-Headings | Formatting | 5 | 0 | -100.0% |
| AI Hedges | Voice | 7 | 1 | -85.7% |
| Buzzwords | Voice | 9 | 0 | -100.0% |
| Question Headings | Structure | 3 | 0 | -100.0% |
| Generic Recaps | Structure | 2 | 0 | -100.0% |
| Word Count | Conciseness | 2,680 | 2,190 | -18.3% |
| Deterministic Fidelity | Fidelity Gate | 5 blocks | Pass (0 blockers) | 5/5 preserved |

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
        VOICE["Author Voice Memory (voice.md + .readout/voice.md)"]
        MASK["Table & Mermaid Masker + Section Splitter"]
        RACE["Dual-Take Parallel Engine + Deterministic Retry"]
        SCORE["Offline Inspector, Clarity Coaching, Fidelity Gate & Scorecard (<5 ms)"]
    end

    subgraph Tinker["Public Tinker Checkpoints (HTTPS OAI API, Zero GPU)"]
        CRISP["Crisp Rewrite (Inkling-2-Mini LoRA, public=True)"]
        STEADY["Steady Edit (Inkling-2-Mini LoRA, public=True)"]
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

- **Antigravity:** Calling `open_readout` launches Readout directly in an auxiliary side pane right next to your code and chat—no browser tab required. Opening empty shows a clean paste/drop writing canvas; opening on a draft hydrates your Markdown plus any agent-supplied tightening `suggestions`. Accepting edits or clicking **Finish & Scorecard** syncs the final Markdown and Scorecard back to your agent automatically.
- **ChatGPT & Claude:** Connect Readout over Streamable HTTP (`/mcp`) or local `stdio`. MCP App-capable chat hosts render `ui://readout/app.html` inline so you can inspect clarity cues, highlight passages, steer tone with taste chips, pick **Crisp Rewrite** or **Steady Edit**, and send the finalized draft + Scorecard back into the conversation.
- **Standalone Browser:** Running `readout serve` (or deploying the Docker container) serves the exact same bundle at `GET /` on a clean paste/drop canvas with a session-only **BYOK** (`X-Tinker-API-Key`) drawer—no keys or drafts are ever persisted on disk.

---

## Quickstart

All you need for inference is a free `TINKER_API_KEY` from [Thinking Machines Tinker](https://tinker.thinkingmachines.dev). Offline tools (`get_voice_profile`, `update_voice_profile`, `compute_scorecard`, `inspect_routing`, `check_fidelity`) run locally in `<5 ms` with no API key at all.

### 1. Antigravity Plugin (1-Folder Install)

Clone this repo and copy `plugins/readout/` into Antigravity's plugins directory:

```bash
git clone https://github.com/pranavc28/readout.git
cp -R readout/plugins/readout ~/.gemini/config/plugins/readout
echo "$(cd readout && pwd)" > ~/.gemini/config/plugins/readout/.repo_path

# Optional: store your Tinker API key if not already exported in your shell
mkdir -p ~/.config/readout
printf 'TINKER_API_KEY=tml-...\n' > ~/.config/readout/.env
chmod 600 ~/.config/readout/.env
```

Reload plugins in Antigravity. Readout registers the `readout_app` MCP server (`open_readout` -> `ui://readout/app.html`, plus `get_voice_profile` / `update_voice_profile`), the `readout` skill, and `rules/AGENTS.md`.

### 2. Zero-Clone Run via `uvx` or `pip`

Run the MCP server directly from GitHub via `uvx`:

```bash
TINKER_API_KEY=tml-... uvx --from git+https://github.com/pranavc28/readout.git readout-mcp --transport stdio
```

Or install Readout into your Python 3.11+ environment with `pip`:

```bash
pip install git+https://github.com/pranavc28/readout.git

# Inspect weak sections, AI framing & Where to Tighten clarity cues offline (<5 ms, no API key needed)
readout inspect draft.md

# Polish a full document with dual-take Best-of-2
TINKER_API_KEY=tml-... readout polish draft.md --mode best_of_2 --output draft_polished.md

# Launch the local Web App + Streamable HTTP MCP server on http://127.0.0.1:8765
TINKER_API_KEY=tml-... readout serve --host 127.0.0.1 --port 8765
```

### 3. Claude Code, Cursor, Codex & ChatGPT Configuration

**Local `stdio` MCP (`uvx`):**

```json
{
  "mcpServers": {
    "readout": {
      "command": "uvx",
      "args": [
        "--from",
        "git+https://github.com/pranavc28/readout.git",
        "readout-mcp",
        "--transport",
        "stdio"
      ],
      "env": {
        "TINKER_API_KEY": "${TINKER_API_KEY}"
      }
    }
  }
}
```

**Remote Streamable HTTP MCP (Antigravity, ChatGPT, Claude, Cursor):**

```json
{
  "mcpServers": {
    "readout": {
      "url": "https://<your-deployed-host>/mcp"
    }
  }
}
```

You can also copy `plugins/readout/skills/readout/SKILL.md` into `.claude/skills/readout/SKILL.md` or `.cursor/rules/` so your agent automatically loads `voice.md`, passes targeted tightening `suggestions` into `open_readout`, applies quiet Agent Tiebreak, and returns the **Slop, Voice & Clarity Scorecard**.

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

### Render

Open the Render Dashboard -> **New** -> **Blueprint** and select `deploy/render.yaml`. Optionally set `TINKER_API_KEY` in the service environment (or leave blank for BYOK mode).

---

## Public Tinker Checkpoints

Both checkpoints are fine-tuned on `thinkingmachines/Inkling-2-Mini:peft:65536:free` (`rank=16`, `effort=0.25`) and published permanently (`public=True`, `expires_at=None`) so anyone with a free `TINKER_API_KEY` can call them directly over Tinker's OpenAI-compatible HTTPS API:

| Editorial Take | Public Tinker Sampler URI | Role & Held-Out Performance |
|---|---|---|
| **Crisp Rewrite** | `tinker://2f7714a8-6223-5bf6-838e-303c35a6d4f5:train:0/sampler_weights/ai_deslop_rpo-final-sampler` | Cuts AI framing, hedges, buzzwords, and bullet soup (`18/18` det pass and `0.407` mean output slop, down from `2.13`, on held-out AI drafts). |
| **Steady Edit** | `tinker://76d23482-dc8f-52d8-bd0b-8501b84cf4d1:train:0/sampler_weights/v3_champion_rpo-final-sampler` | Preserve-first copyediting for human RFCs, Swift proposals, and dense API specs (`38/40` det pass, `31/40` joint det+fidelity, `10/10` Swift proposals). |

---

## MCP Tools & HTTP API Reference

### MCP Tools

| Tool | Cost / Latency | Purpose |
|---|---|---|
| `open_readout` | Local UI | Opens the interactive Readout highlighter (`ui://readout/app.html`) natively inside Antigravity, ChatGPT, or Claude. Launches to a clean paste/drop canvas when empty, or pre-loads `markdown` / `file_path` plus optional content-specific tightening `suggestions`. |
| `get_voice_profile` | Offline (`<5 ms`) | Loads the author's platform-native `voice.md` (with `<repo>/.readout/voice.md` layered on top when present) so agents apply personal voice rules, preserve/avoid lists, and default audience before drafting. |
| `update_voice_profile` | Offline (`<5 ms`) | Persists distilled, reusable style preferences into the platform's `voice.md` (creating it automatically on first write; never stores raw document excerpts or secrets). |
| `polish_document` | Tinker API | Parallel **Crisp Rewrite** + **Steady Edit** (default) or routed rewrite of a full Markdown document with masked tables/Mermaid diagrams, deterministic retry, and inline scorecard. |
| `polish_selection` | Tinker API | Context-aware rewrite of a highlighted phrase, sentence, paragraph, or span using read-only surrounding context and taste instructions. |
| `compute_scorecard` | Offline (`<5 ms`) | Computes the before/after **Slop, Voice & Clarity Scorecard** across Voice Directness, Prose Slop, Clarity (Long Sentences, Wordy Phrases, Passive Constructions), Formatting, Structure, Word Count, and Fidelity Gate. |
| `inspect_routing` | Offline (`<5 ms`) | Inspects a document offline for weak sections, AI framing patterns, and **Where to Tighten** clarity cues before calling Tinker. |
| `check_fidelity` | Offline (`<5 ms`) | Runs deterministic fidelity checks verifying verbatim code blocks, CLI flags, URLs, identifiers, and heading hierarchy. |

### HTTP Endpoints (`readout serve`)

- `GET /` — Interactive Readout Web App (opens directly to a clean paste/drop canvas)
- `POST /mcp` — Remote Streamable HTTP MCP endpoint
- `GET /healthz`, `GET /api/status` — Health and active backend/key readiness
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
