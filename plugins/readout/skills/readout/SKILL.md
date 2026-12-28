---
name: readout
description: De-slop and sharpen technical design docs, RFCs, KEPs, and architecture specs with Readout's dual-take Inkling engine (Crisp Rewrite + Steady Edit), interactive inline highlighter, actionable Where to Tighten coaching, personalized voice.md author memory, and before/after Slop, Voice & Clarity Scorecards. Use when drafting or revising substantial engineering documents, learning an author's writing preferences, tightening long or passive prose, removing AI framing and filler, applying targeted taste notes to highlighted passages, or verifying factual fidelity and voice gains.
---

# Readout

Use Readout's MCP tools (`get_voice_profile`, `update_voice_profile`, `open_readout`, `polish_document`, `polish_selection`, `compute_scorecard`, `inspect_routing`, `check_fidelity`) to turn AI-drafted, hybrid, or human engineering docs into direct peer-engineer prose while keeping every code block, table, Mermaid diagram, identifier, CLI flag, URL, and technical caveat intact.

## 1. Personalized Author Voice Memory (`voice.md`)

Readout stores each author's reusable writing preferences in a plain, human-editable Markdown file (`voice.md`) placed in the native config/data directory of whichever platform the user runs—and automatically layers a repo-local `.readout/voice.md` on top when present:

| Platform | Personal Voice File Path |
|---|---|
| **Antigravity** | `${PLUGIN_DATA}/voice.md` (via `READOUT_DATA_DIR`, fallback `~/.gemini/antigravity/readout/voice.md`) |
| **Claude Code** | `~/.claude/readout/voice.md` |
| **Cursor** | `~/.cursor/readout/voice.md` |
| **Codex** | `~/.codex/readout/voice.md` |
| **CLI / Generic / Custom** | `~/.config/readout/voice.md` (or any path via `READOUT_VOICE_PATH`) |
| **Per-repo team override (optional)** | `<repo>/.readout/voice.md` |

### Before Drafting or Polishing

1. Call `get_voice_profile` (or read the platform's `voice.md` directly if running without MCP, plus `<repo>/.readout/voice.md` if present).
2. Apply the author's accumulated voice rules, preserve-list (terms, conventions, or stylistic habits to keep), avoid-list (banned phrasing or patterns), and default `audience` from the very first draft and pass matching guidance into `polish_document` / `polish_selection`.

### Learning the User's Voice Over Time

1. Whenever the user gives stylistic feedback, taste notes, or recurring corrections—either in chat (e.g., *"lead with trade-offs, never use passive voice in migration steps"*) or inside Readout's UI—distill a short, reusable rule.
2. Persist it with `update_voice_profile` (which creates the platform's `voice.md` automatically on first use if it does not exist yet, organizing rules cleanly under `## Core Voice Preferences`, `## Always Preserve`, `## Avoid`, `## Defaults`, and `## Saved Taste Notes`).
3. **Privacy boundary:** Store only distilled, reusable writing rules and stylistic preferences. **Never store raw private document excerpts, confidential project details, customer names, or secrets** in `voice.md`.
4. Let the user know briefly when a new preference was saved to their `voice.md` (so they know it is remembered and can edit or remove it anytime).

## 2. Plain-English Editorial Labels (User-Facing Rule)

Readout generates two complementary editorial takes per section or selection. Always describe them to users in plain English—never dump raw internal checkpoint names or cryptic router abbreviations in user-facing messages or tables:

- **Crisp Rewrite** — cuts AI filler, hedging, buzzwords, and pitch framing for direct peer-engineer voice.
- **Steady Edit** — polishes clarity and tightens phrasing while keeping original structure, cadence, and dense API/spec precision intact.

## 3. Interactive Inline Highlighter & "Where to Tighten" Coaching (`open_readout`)

When the user wants to review a draft visually, inspect actionable tightening cues, highlight specific spans, and steer tone directly inside the IDE pane (no browser needed):

- Call `open_readout` with `markdown` (or `file_path`), `title`, and optional `suggestions` to open Readout (`ui://readout/app.html`) natively inside the IDE pane.
- **Clean blank canvas:** Launching `open_readout` with no `markdown` or `file_path` opens directly to an empty paste/drop writing canvas (no pre-loaded sample RFC) so the user can paste Markdown or drop a `.md` file immediately.
- **Actionable "Where to Tighten" coaching (even at zero AI slop):** Readout never dead-ends a clean draft with passive green badges alone. Even when prose has `0.00` AI slop, Readout flags concrete clarity and tightness opportunities offline:
  - **Long sentences (`>32` words)** that split cleaner into two claims
  - **Wordy phrases** (e.g., *"in order to"*, *"due to the fact that"*, *"make use of"*)
  - **Passive constructions** that obscure who or what acts
  - **Dense paragraphs (`>110` words)** that read as walls of prose
  - **Vague qualifiers** (e.g., *"various"*, *"somewhat"*, *"basically"*, *"essentially"*)
  - **Bullet-heavy sections** better expressed as tight prose or a concise table
- **Pass 3–5 content-specific `suggestions`:** When calling `open_readout` on a draft, pass 3–5 concrete, content-specific tightening `suggestions` alongside the Markdown (for example, pointing out a section that buries the failure mode, duplicates motivation, or leaves an operational trade-off implicit). Readout pairs your substantive cues with its offline clarity diagnostics inside the pane.
- Remind users that Readout surfaces these clarity and tightness cues even on slop-free human prose.
- Inside Readout, the user highlights any phrase, sentence, paragraph, excerpt, or `##` section, attaches taste presets or custom tone notes, compares **Crisp Rewrite** vs **Steady Edit** inline word diffs side by side, splices accepted edits into exact Markdown offsets, and clicks **Finish & Scorecard**.
- Once the user finishes their feedback session (or returns their finalized draft to chat), run the Mandatory Scorecard Step below and persist any newly learned reusable taste rules via `update_voice_profile`.

## 4. Full-Document Polishing (`polish_document`)

Call `polish_document` after drafting or materially revising a design doc, RFC, KEP, or architecture spec:

- Default to `mode="best_of_2"` so each `##` section receives both **Crisp Rewrite** and **Steady Edit** candidates in parallel with table/Mermaid masking and automatic deterministic fidelity retry.
- Pass an accurate `origin` hint:
  - `origin="ai_raw"` when you just drafted the document.
  - `origin="ai_human_edited"` when the user hand-edited parts of an AI draft or pasted new AI sections.
  - `origin="human_raw"` for existing human-written RFCs or proposals that need light copyediting.
- Pass `user_guidance`, `taste_presets`, and `audience` whenever the user specifies tone, brevity, or reader expectations—or when `get_voice_profile` returns active preferences from `voice.md`.
- Use `mode="routed"` only when the user explicitly requests single-pass fast routing.

### Quiet Agent Tiebreak Protocol

When `polish_document` flags split sections where both takes pass deterministic checks and diverge meaningfully:

1. Compare both candidates quietly against that section's original source and the user's `voice.md` preferences.
2. Pick the stronger rewrite per section based on concrete engineering-writing quality:
   - Direct peer-engineer voice with zero buzzwords, hedges, or pitch framing.
   - Crisp sentence length, active voice, declarative headings (no question-clause headings like `### Why...`), and minimal bold-leadin bullet soup.
   - Exact preservation of facts, numbers, denominators, caveats, CLI flags, APIs, tables, and code blocks.
   - **Crisp Rewrite** often excels on motivation, framing, and summary sections; **Steady Edit** often excels on dense API, schema, and specification sections. Judge each section on its actual prose rather than assuming a fixed split.
3. Stitch the winning sections cleanly in order under `# Title` and `Status:` without altering fenced code blocks, tables, or Mermaid diagrams.
4. Deliver only the clean final document plus the **Slop, Voice & Clarity Scorecard** (never dump raw candidate JSON or duplicate candidate blocks unless the user explicitly asked to compare takes).

## 5. Targeted Span Polishing (`polish_selection`)

When the user quotes or highlights specific phrases, sentences, or paragraphs with custom taste instructions (for example, *"tighten this paragraph and lead with the latency trade-off"*):

- Call `polish_selection` with:
  - `selection`: exact raw Markdown span to rewrite.
  - `surrounding_before` and `surrounding_after`: nearby read-only context paragraphs (plus document/section title) so Inkling matches terminology and transitions without touching surrounding text.
  - `user_guidance`: the user's explicit revision note (incorporating relevant rules from `voice.md`).
  - `taste_presets`: matching preset IDs when applicable (e.g. `decision_first`, `tighter`, `crisper`, `less_hedgy`, `light_touch`, `strip_ai_slop`, `spec_strict`).
  - `audience`: target reader (from `voice.md` or default `"peer software engineers"`).
- Splice only the accepted replacement into the exact span; leave all untouched prose byte-for-byte unchanged.
- If the user's taste note reflects a reusable preference (not a one-off factual tweak), save the distilled rule via `update_voice_profile`.

## 6. Mandatory Slop, Voice & Clarity Scorecard

Whenever ANY polishing pass (`polish_document`, stitched Agent Tiebreak, or targeted `polish_selection` revisions) or interactive Readout user feedback session finishes:

1. **Always** call `compute_scorecard(before_markdown, after_markdown)` (or read the `scorecard` object already returned by `polish_document` when no further tiebreak edits were applied).
2. Present a clean **Readout Slop, Voice & Clarity Scorecard** Markdown table showing each metric's before value, after value, and `%` boost or reduction across **Voice Directness**, **Prose Slop**, **Clarity** (**Long Sentences**, **Wordy Phrases**, **Passive Constructions**), **Formatting**, **Structure**, and the **Fidelity Gate**:

| Metric | Category | Before | After | Change |
|---|---|---:|---:|---:|
| Voice Directness (0–100) | Voice | 48.0 | 86.0 | +79.2% |
| Prose Slop Score (lower is better) | Slop | 3.60 | 0.90 | -75.0% |
| Long Sentences (>32w) | Clarity | 9 | 2 | -77.8% |
| Wordy Phrases | Clarity | 11 | 1 | -90.9% |
| Passive Constructions | Clarity | 7 | 2 | -71.4% |
| Bold-Leadin Bullets | Formatting | 14 | 3 | -78.6% |
| Bold Pseudo-Headings | Formatting | 4 | 0 | -100.0% |
| AI Hedges | Voice | 6 | 1 | -83.3% |
| Buzzwords | Voice | 8 | 0 | -100.0% |
| Question Headings | Structure | 3 | 0 | -100.0% |
| Generic Recaps | Structure | 2 | 0 | -100.0% |
| Word Count | Conciseness | 2,410 | 1,980 | -17.8% |
| Deterministic Fidelity | Fidelity Gate | 5 blocks | Pass (0 blockers) | 5/5 preserved |

Keep the scorecard readable and concise—report plain-English metric names and real values returned by `compute_scorecard`.

## 7. Zero-Cost Offline Diagnostics

Both diagnostic tools run locally in under 5 ms with zero network calls and no API key required:

- `inspect_routing(markdown, origin=...)`: Inspect a draft for AI framing patterns, weak sections, recommended editorial take, and offline **Where to Tighten** clarity cues (long sentences >32 words, wordy phrases, passive constructions, dense paragraphs, vague qualifiers, bullet-heavy sections) before calling Tinker. Summarize findings in plain English (**Crisp Rewrite** vs **Steady Edit** and concrete tightening spots) rather than exposing internal numeric routing weights.
- `check_fidelity(source_markdown, candidate_markdown)`: Run deterministic fidelity verification after manual edits or stitching to verify zero altered code blocks, invented flags/URLs/IDs, buzzwords, or flattened headings.

## 8. Non-Negotiable Invariants

- Never invent APIs, CLI flags, URLs, numbers, or guarantees during tiebreak or post-edits.
- Never alter fenced code blocks, Mermaid diagrams, or data tables when stitching.
- Never store raw private document excerpts or secrets in `voice.md`.
- Never overwrite workspace files on disk unless the user explicitly asked to update the file.
