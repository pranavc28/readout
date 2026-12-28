# Readout Plugin

Sharpen and de-slop AI-generated or hybrid engineering docs, RFCs, KEPs, and technical specs into direct peer-engineer prose using Readout's dual-take **Inkling-2-Mini** engine (**Crisp Rewrite** + **Steady Edit**), native interactive inline highlighter, and before/after **Slop & Voice Improvement Scorecards**.

Repository: [github.com/pranavc28/readout](https://github.com/pranavc28/readout)

## What Is Inside

- **Agent Skill (`skills/readout/SKILL.md`):** Guides coding agents (Antigravity, Claude Code, Cursor, Codex, ChatGPT) to open `open_readout`, run dual-take `polish_document` with quiet tiebreak, apply targeted `polish_selection` rewrites with read-only surrounding context, and always return a **Slop & Voice Improvement Scorecard**.
- **Workspace Rule (`rules/AGENTS.md`):** Lightweight prompt rule reminding agents to offer Readout on substantial technical docs and share the Scorecard when edits complete.
- **MCP Launcher (`bin/readout-mcp` & `mcp_config.json`):** Portable `stdio` launcher registering the `app` server (`readout_app` in Antigravity).
- **Interactive Highlighter (`assets/readout.html`):** Single-file MCP App (`ui://readout/app.html`) that opens directly in your IDE pane so you can highlight phrases, sentences, paragraphs, or full sections, attach custom tone notes, compare **Crisp Rewrite** vs **Steady Edit** inline diffs, and export a verified Scorecard.

## Two Editorial Takes

Readout runs two permanent public **Inkling-2-Mini** LoRA checkpoints on Tinker (`thinkingmachines/Inkling-2-Mini:peft:65536:free`, `public=True`, `expires_at=None`) over Tinker's pure-HTTPS OpenAI-compatible API—zero local GPU, PyTorch, or tokenizer install required. Just bring a free `TINKER_API_KEY`.

| Editorial Take | What It Does | Best For |
|---|---|---|
| **Crisp Rewrite** | Cuts AI filler, hedging, buzzwords, bold-leadin bullet soup, and pitch framing for direct peer-engineer voice. | Fresh AI drafts, motivation/overview sections, executive summaries. |
| **Steady Edit** | Polishes clarity and tightens sentences while keeping existing structure, cadence, and technical precision intact. | Hand-written RFCs, dense API/schema/protocol specs, gentle copyedits. |

---

## Install & Usage

### 1. Antigravity Plugin (1-Folder Install)

Copy `plugins/readout/` into Antigravity's plugins directory and configure your free `TINKER_API_KEY`:

```bash
cp -R plugins/readout ~/.gemini/config/plugins/readout
# If running from a local git checkout (optional — otherwise falls back to pip/uvx):
echo "/absolute/path/to/readout" > ~/.gemini/config/plugins/readout/.repo_path
# Optional: store your Tinker API key if not already exported in your shell
mkdir -p ~/.config/readout
printf 'TINKER_API_KEY=tml-...\n' > ~/.config/readout/.env
chmod 600 ~/.config/readout/.env
```

Reload plugins in Antigravity. Readout registers:
- MCP server `readout_app` (including the inline pane app `ui://readout/app.html` via `open_readout`)
- Skill `readout`
- Rule `AGENTS.md`

### 2. Instant Run via `uvx` (Claude Code, Cursor, Codex)

No local clone required—point your MCP client at `uvx`:

```json
{
  "mcpServers": {
    "readout": {
      "command": "uvx",
      "args": ["--from", "git+https://github.com/pranavc28/readout.git", "readout-mcp", "--transport", "stdio"],
      "env": {
        "TINKER_API_KEY": "${TINKER_API_KEY}"
      }
    }
  }
}
```

Or connect any remote MCP client (Antigravity, ChatGPT, Claude, Cursor) over Streamable HTTP:

```json
{
  "mcpServers": {
    "readout": {
      "url": "https://<your-deployed-host>/mcp"
    }
  }
}
```

### 3. Terminal CLI

```bash
# Inspect AI framing patterns & weak sections offline (<5 ms, no API key needed)
readout inspect draft.md

# Polish a full document with dual-take Best-of-2
TINKER_API_KEY=tml-... readout polish draft.md --mode best_of_2 --output draft_polished.md

# Start the local Web App + Streamable HTTP MCP server on port 8765
TINKER_API_KEY=tml-... readout serve --host 127.0.0.1 --port 8765
```

---

## MCP Tools

| Tool | Network / Key | Purpose |
|---|---|---|
| `open_readout` | Local UI | Launches the interactive Readout highlighter (`ui://readout/app.html`) natively inside MCP App-capable hosts. |
| `polish_document` | Tinker API | Parallel **Crisp Rewrite** + **Steady Edit** (default) or routed full-document rewrite with table/Mermaid masking, automatic fidelity retry, and inline scorecard. |
| `polish_selection` | Tinker API | Context-aware rewrite of a highlighted phrase, sentence, paragraph, or span using read-only surrounding context and taste instructions. |
| `compute_scorecard` | Offline (`<5 ms`) | Computes the before/after **Slop & Voice Improvement Scorecard** across Voice Directness, Prose Slop, Bold-Leadin Bullets, Bold Pseudo-Headings, AI Hedges, Buzzwords, Question Headings, Generic Recaps, Word Count, and Fidelity. |
| `inspect_routing` | Offline (`<5 ms`) | Offline diagnostic identifying weak sections and AI framing patterns before calling Tinker. |
| `check_fidelity` | Offline (`<5 ms`) | Deterministic fidelity check verifying verbatim code blocks, identifiers, flags, URLs, and heading hierarchy. |

## Example Slop & Voice Improvement Scorecard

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

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `TINKER_API_KEY` | *(required for inference)* | Free Tinker API key used to call the public checkpoints. Not required for `compute_scorecard`, `inspect_routing`, or `check_fidelity`. |
| `READOUT_BACKEND` | `oai` | `oai` uses Tinker's pure-HTTPS OpenAI-compatible API (zero PyTorch); `sdk` uses native `tinker.ServiceClient`. |
| `READOUT_REPO` | *(auto-detected)* | Path to a local repository checkout containing `serving/` and `mcp_server/`. |
| `READOUT_DATA_DIR` | `${PLUGIN_DATA}` | Directory for local drafts and metadata telemetry. |
| `READOUT_APP_HTML` | `${PLUGIN_ROOT}/assets/readout.html` | Path to the built single-file Readout HTML bundle. |
