# Readout Plugin

Sharpen and de-slop AI-generated, hybrid, or human engineering docs, RFCs, KEPs, and technical specs into direct peer-engineer prose using Readout's dual-take **Inkling-2-Mini** engine (**Crisp Rewrite** + **Steady Edit**), native interactive inline highlighter, actionable **Where to Tighten** coaching, personalized **`voice.md` author memory**, and before/after **Slop, Voice & Clarity Scorecards**.

Repository: [github.com/pranavc28/readout](https://github.com/pranavc28/readout)

## What Is Inside

- **Agent Skill (`skills/readout/SKILL.md`):** Guides coding agents (Antigravity, Claude Code, Cursor, Codex, ChatGPT) to load the author's `voice.md` before drafting, open `open_readout` with 3–5 concrete tightening `suggestions`, run dual-take `polish_document` with quiet tiebreak, apply targeted `polish_selection` rewrites with read-only context, save distilled taste preferences to `voice.md`, and always return a **Slop, Voice & Clarity Scorecard**.
- **Workspace Rule (`rules/AGENTS.md`):** Lightweight prompt rule reminding agents to check `voice.md`, offer Readout with actionable coaching on substantial technical docs, record new style preferences safely, and present the Scorecard when edits complete.
- **MCP Launcher (`bin/readout-mcp` & `mcp_config.json`):** Portable `stdio` launcher registering the `app` server (`readout_app` in Antigravity).
- **Interactive Highlighter (`assets/readout.html`):** Single-file MCP App (`ui://readout/app.html`) that opens directly in your IDE pane. Launches to a clean paste/drop writing canvas when opened empty (no sample RFC clutter), highlights phrases, sentences, paragraphs, or full sections, surfaces **Where to Tighten** clarity cues even on zero-slop prose, compares **Crisp Rewrite** vs **Steady Edit** inline diffs, and exports a verified Scorecard.

## Two Editorial Takes

Readout runs two permanent public **Inkling-2-Mini** LoRA checkpoints on Tinker (`thinkingmachines/Inkling-2-Mini:peft:65536:free`, `public=True`, `expires_at=None`) over Tinker's pure-HTTPS OpenAI-compatible API—zero local GPU, PyTorch, or tokenizer install required. Just bring a free `TINKER_API_KEY`.

| Editorial Take | What It Does | Best For |
|---|---|---|
| **Crisp Rewrite** | Cuts AI filler, hedging, buzzwords, bold-leadin bullet soup, and pitch framing for direct peer-engineer voice. | Fresh AI drafts, motivation/overview sections, executive summaries. |
| **Steady Edit** | Polishes clarity and tightens sentences while keeping existing structure, cadence, and technical precision intact. | Hand-written RFCs, dense API/schema/protocol specs, gentle copyedits. |

## Actionable "Where to Tighten" Coaching (Not Just Green Badges)

Even when a human-written RFC has `0.00` AI slop, Readout gives concrete editorial leverage instead of passive green badges:

- **Offline clarity cues (`<5 ms`, no API key needed):** Automatically flags **long sentences (`>32` words)**, **wordy phrases**, **passive constructions**, **dense paragraphs**, **vague qualifiers**, and **bullet-heavy sections**.
- **Agent-supplied content `suggestions`:** When your agent calls `open_readout`, it can pass 3–5 targeted, doc-specific tightening suggestions (e.g., flagging buried trade-offs or missing failure modes) straight into the highlighter pane alongside Readout's offline clarity diagnostics.
- **Clean blank open:** Opening Readout empty presents a focused paste/drop Markdown canvas—no sample RFC pre-loaded in your way.

## Personalized Author Voice Memory (`voice.md`)

Readout learns how you write over time and stores your preferences in a plain, human-editable Markdown file (`voice.md`) in the native config/data directory for your platform. Any frontier LLM (Antigravity, Claude Code, Cursor, Codex, or CLI) reads it before drafting or polishing via `get_voice_profile` and saves distilled, reusable rules via `update_voice_profile` (never raw private document excerpts or secrets).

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
- MCP server `readout_app` (including the inline pane app `ui://readout/app.html` via `open_readout` and voice memory tools `get_voice_profile` / `update_voice_profile`)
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
# Inspect AI framing patterns & offline "Where to Tighten" clarity cues (<5 ms, no API key needed)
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
| `open_readout` | Local UI | Launches the interactive Readout highlighter (`ui://readout/app.html`) natively inside MCP App hosts. Opens to a clean paste/drop canvas when empty, or pre-loads a draft plus optional content-specific `suggestions`. |
| `get_voice_profile` | Offline (`<5 ms`) | Reads the author's platform-native `voice.md` (layered with `<repo>/.readout/voice.md` if present) so agents match voice rules, preserve/avoid lists, and default audience before drafting. |
| `update_voice_profile` | Offline (`<5 ms`) | Persists distilled, reusable writing rules into the platform's `voice.md` (auto-creating it on first use; never stores raw document excerpts or secrets). |
| `polish_document` | Tinker API | Parallel **Crisp Rewrite** + **Steady Edit** (default) or routed full-document rewrite with table/Mermaid masking, automatic fidelity retry, and inline scorecard. |
| `polish_selection` | Tinker API | Context-aware rewrite of a highlighted phrase, sentence, paragraph, or span using read-only surrounding context and taste instructions. |
| `compute_scorecard` | Offline (`<5 ms`) | Computes the before/after **Slop, Voice & Clarity Scorecard** across Voice Directness, Prose Slop, Clarity (Long Sentences, Wordy Phrases, Passive Constructions), Formatting, Structure, Word Count, and Fidelity Gate. |
| `inspect_routing` | Offline (`<5 ms`) | Offline diagnostic identifying weak sections, AI framing patterns, and **Where to Tighten** clarity cues before calling Tinker. |
| `check_fidelity` | Offline (`<5 ms`) | Deterministic fidelity check verifying verbatim code blocks, identifiers, flags, URLs, and heading hierarchy. |

## Example Slop, Voice & Clarity Scorecard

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

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `TINKER_API_KEY` | *(required for inference)* | Free Tinker API key used to call the public checkpoints. Not required for `get_voice_profile`, `update_voice_profile`, `compute_scorecard`, `inspect_routing`, or `check_fidelity`. |
| `READOUT_BACKEND` | `oai` | `oai` uses Tinker's pure-HTTPS OpenAI-compatible API (zero PyTorch); `sdk` uses native `tinker.ServiceClient`. |
| `READOUT_REPO` | *(auto-detected)* | Path to a local repository checkout containing `serving/` and `mcp_server/`. |
| `READOUT_DATA_DIR` | `${PLUGIN_DATA}` | Directory for local drafts, metadata telemetry, and Antigravity's `${PLUGIN_DATA}/voice.md`. |
| `READOUT_VOICE_PATH` | *(platform auto-detected)* | Optional override path for the personal `voice.md` author voice memory file. |
| `READOUT_APP_HTML` | `${PLUGIN_ROOT}/assets/readout.html` | Path to the built single-file Readout HTML bundle. |
