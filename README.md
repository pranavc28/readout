# Readout

[![CI](https://github.com/pranavc28/readout/actions/workflows/ci.yml/badge.svg)](https://github.com/pranavc28/readout/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Python 3.11+](https://img.shields.io/badge/Python-3.11%2B-3776AB.svg)](pyproject.toml)
[![MCP Apps](https://img.shields.io/badge/MCP%20Apps-ui%3A%2F%2Freadout%2Fapp.html-6366F1.svg)](#native-mcp-app-in-antigravity-chatgpt-and-claude)
[![Tinker Public Checkpoints](https://img.shields.io/badge/Tinker-Public%20Inkling--2--Mini-F59E0B.svg)](#public-tinker-checkpoints)

**Readout** sharpens and de-slops technical design docs, RFCs, KEPs, and architecture specs into direct peer-engineer prose—without altering a single code block, table, Mermaid diagram, CLI flag, or technical constraint.

It runs two permanent public **Inkling-2-Mini** LoRA checkpoints in parallel (**Crisp Rewrite** + **Steady Edit**) over pure HTTPS with zero local GPU or PyTorch dependencies, opens an interactive inline Markdown highlighter natively inside **Antigravity**, **ChatGPT**, and **Claude** via **MCP Apps**, and finishes every pass with a deterministic **Slop & Voice Improvement Scorecard**.

---

## Why Readout

AI-drafted design docs usually suffer from predictable giveaways: throat-clearing openings, bold-leadin bullet soup, question headings (`### Why...`), filler hedges (*"It's worth noting that..."*), and generic recap sections. Meanwhile, heavy-handed rewrites risk dropping CLI flags, flattening subheadings, or mutating tables and diagrams.

Readout solves both problems at once:

- **Two complementary editorial takes per section:**
  - **Crisp Rewrite** — strips AI filler, hedging, buzzwords, bold-leadin bullet soup, and pitch framing for direct peer-engineer voice.
  - **Steady Edit** — polishes clarity and tightens phrasing while preserving author structure, cadence, and dense API/spec detail.
- **Interactive inline highlighter (`open_readout`):** Highlight any phrase, sentence, paragraph, excerpt, or `##` section, attach taste presets or a custom tone note, compare **Crisp Rewrite** vs **Steady Edit** word diffs side by side, and splice accepted edits into exact Markdown source offsets (`1` / `2` to accept, `Cmd/Ctrl+Z` to undo).
- **Masked structure + deterministic retry:** Markdown pipe tables and Mermaid diagrams are masked before inference and restored verbatim; fenced code blocks, identifiers, URLs, flags, and heading hierarchy are checked deterministically with automatic retry on any violation.
- **Mandatory before/after Scorecard:** Every full-doc polish and interactive feedback session produces a zero-cost, offline **Slop & Voice Improvement Scorecard** quantifying exact improvements across voice directness, prose slop, formatting hygiene, and fidelity.

---

## Example Slop & Voice Improvement Scorecard

Every Readout polishing pass or interactive highlighting session finishes by computing `compute_scorecard(before_markdown, after_markdown)` and returning a plain-English scorecard table:

| Metric | Before | After | Change |
|---|---:|---:|---:|
| Voice Directness (0–100) | 46 | 85 | +84.8% |
| Prose Slop Score (lower is better) | 3.85 | 0.95 | -75.3% |
| Bold-Leadin Bullets | 16 | 3 | -81.3% |
| Bold Pseudo-Headings | 5 | 0 | -100.0% |
| AI Hedges | 7 | 1 | -85.7% |
| Buzzwords | 9 | 0 | -100.0% |
| Question Headings | 3 | 0 | -100.0% |
| Generic Recaps | 2 | 0 | -100.0% |
| Word Count | 2,680 | 2,190 | -18.3% |
| Deterministic Fidelity | — | Pass (0 blockers) | Preserved |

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
        MASK["Table & Mermaid Masker + Section Splitter"]
        RACE["Dual-Take Parallel Engine + Deterministic Retry"]
        SCORE["Offline Inspector, Fidelity Gate & Scorecard (<5 ms)"]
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
    MASK --> RACE
    RACE --> SCORE
    RACE --> CRISP
    RACE --> STEADY
```

---

## Native MCP App in Antigravity, ChatGPT, and Claude

Readout bundles its entire interactive highlighter, taste toolbar, side-by-side word diff viewer, keyboard shortcuts, and **Finish & Scorecard** drawer into one self-contained HTML file (`ui://readout/app.html`, `mimeType: text/html;profile=mcp-app`) speaking `@modelcontextprotocol/ext-apps`:

- **Antigravity:** Calling `open_readout` launches Readout directly in an auxiliary side pane right next to your code and chat—no browser tab required. Accepting edits or clicking **Finish & Scorecard** syncs the final Markdown and Scorecard back to your agent automatically.
- **ChatGPT & Claude:** Connect Readout over Streamable HTTP (`/mcp`) or local `stdio`. MCP App-capable chat hosts render `ui://readout/app.html` inline so you can highlight passages, steer tone with taste chips, pick **Crisp Rewrite** or **Steady Edit**, and send the finalized draft + Scorecard back into the conversation.
- **Standalone Browser:** Running `readout serve` (or deploying the Docker container) serves the exact same bundle at `GET /` with a session-only **BYOK** (`X-Tinker-API-Key`) drawer—no keys or drafts are ever persisted on disk.

---

## Quickstart

All you need for inference is a free `TINKER_API_KEY` from [Thinking Machines Tinker](https://tinker.thinkingmachines.dev). Offline tools (`compute_scorecard`, `inspect_routing`, `check_fidelity`) run locally in `<5 ms` with no API key at all.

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

Reload plugins in Antigravity. Readout registers the `readout_app` MCP server (`open_readout` -> `ui://readout/app.html`), the `readout` skill, and `rules/AGENTS.md`.

### 2. Zero-Clone Run via `uvx` or `pip`

Run the MCP server directly from GitHub via `uvx`:

```bash
TINKER_API_KEY=tml-... uvx --from git+https://github.com/pranavc28/readout.git readout-mcp --transport stdio
```

Or install Readout into your Python 3.11+ environment with `pip`:

```bash
pip install git+https://github.com/pranavc28/readout.git

# Inspect weak sections and AI framing patterns offline (<5 ms, no API key needed)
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

You can also copy `plugins/readout/skills/readout/SKILL.md` into `.claude/skills/readout/SKILL.md` or `.cursor/rules/` so your agent automatically applies quiet Agent Tiebreak and returns the **Slop & Voice Improvement Scorecard**.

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
| `open_readout` | Local UI | Opens the interactive Readout highlighter (`ui://readout/app.html`) natively inside Antigravity, ChatGPT, or Claude. |
| `polish_document` | Tinker API | Parallel **Crisp Rewrite** + **Steady Edit** (default) or routed rewrite of a full Markdown document with masked tables/Mermaid diagrams, deterministic retry, and inline scorecard. |
| `polish_selection` | Tinker API | Context-aware rewrite of a highlighted phrase, sentence, paragraph, or span using read-only surrounding context and taste instructions. |
| `compute_scorecard` | Offline (`<5 ms`) | Computes the before/after **Slop & Voice Improvement Scorecard** across Voice Directness, Prose Slop, Bold-Leadin Bullets, Bold Pseudo-Headings, AI Hedges, Buzzwords, Question Headings, Generic Recaps, Word Count, and Fidelity. |
| `inspect_routing` | Offline (`<5 ms`) | Inspects a document offline for weak sections and AI framing patterns before calling Tinker. |
| `check_fidelity` | Offline (`<5 ms`) | Runs deterministic fidelity checks verifying verbatim code blocks, CLI flags, URLs, identifiers, and heading hierarchy. |

### HTTP Endpoints (`readout serve`)

- `GET /` — Interactive Readout Web App
- `POST /mcp` — Remote Streamable HTTP MCP endpoint
- `GET /healthz`, `GET /api/status`, `GET /api/sample` — Health, active backend/key readiness, sample RFC loader
- `POST /api/inspect`, `POST /api/check-fidelity`, `POST /api/scorecard` — Offline `<5 ms` diagnostics and Scorecard API
- `POST /api/polish-selection`, `POST /api/polish-document` — Dual-take inference routes (support BYOK `X-Tinker-API-Key`)
- `POST /api/draft`, `GET /api/draft/{draft_id}` — Draft persistence

### Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `TINKER_API_KEY` | *(optional for server; required for inference)* | Free Tinker API key (falls back to `~/.tinker/credentials.json` locally or `X-Tinker-API-Key` BYOK header over HTTP). |
| `READOUT_BACKEND` | `oai` | `oai` (pure-HTTPS Tinker OpenAI-compatible API, zero PyTorch) or `sdk` (native `tinker.ServiceClient`). |
| `READOUT_RPM` | `30` | Per-IP requests/minute limit for inference routes (`0` disables). |
| `READOUT_APP_HTML` | `studio_ui/dist/readout.html` | Override path to the compiled single-file HTML bundle. |
| `READOUT_DATA_DIR` | *(in-memory)* | Directory for persisted drafts and metadata telemetry. |

---

## Development & Tests

```bash
# Run Python serving, scorecard, fidelity, and MCP server unit tests
python3 -m unittest tests/test_serving.py

# Typecheck and build the single-file interactive frontend bundle
cd studio_ui && npm ci && npx tsc --noEmit && npm run build
```

## License

MIT License — see [LICENSE](LICENSE).
