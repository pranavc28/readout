---
name: readout
description: De-slop and sharpen technical design docs, RFCs, KEPs, and architecture specs with Readout's dual-take Inkling engine (Crisp Rewrite + Steady Edit), interactive inline highlighter, and before/after Slop & Voice Improvement Scorecards. Use when drafting or revising substantial engineering documents, removing AI framing and filler, applying targeted taste notes to highlighted passages, or verifying factual fidelity and voice gains.
---

# Readout

Use Readout's MCP tools (`open_readout`, `polish_document`, `polish_selection`, `compute_scorecard`, `inspect_routing`, `check_fidelity`) to turn AI-drafted or hybrid engineering docs into direct peer-engineer prose while keeping every code block, table, Mermaid diagram, identifier, CLI flag, URL, and technical caveat intact.

## 1. Plain-English Editorial Labels (User-Facing Rule)

Readout generates two complementary editorial takes per section or selection. Always describe them to users in plain English—never dump raw internal checkpoint names or cryptic router abbreviations in user-facing messages or tables:

- **Crisp Rewrite** — cuts AI filler, hedging, buzzwords, and pitch framing for direct peer-engineer voice.
- **Steady Edit** — polishes clarity and tightens phrasing while keeping original structure, cadence, and dense API/spec precision intact.

## 2. Interactive Inline Highlighter (`open_readout`)

When the user wants to review a draft visually, highlight specific phrases, sentences, paragraphs, or sections, and steer tone directly inside the IDE pane (no browser needed):

- Call `open_readout` with `markdown` (or `file_path`) and `title` to open Readout (`ui://readout/app.html`) natively inside the IDE pane.
- Inside Readout, the user highlights any span, attaches taste presets or custom tone notes, compares **Crisp Rewrite** vs **Steady Edit** inline word diffs side by side, splices accepted edits into exact Markdown offsets, and clicks **Finish & Scorecard**.
- Once the user finishes their feedback session (or returns their finalized draft to chat), run the Mandatory Scorecard Step below.

## 3. Full-Document Polishing (`polish_document`)

Call `polish_document` after drafting or materially revising a design doc, RFC, KEP, or architecture spec:

- Default to `mode="best_of_2"` so each `##` section receives both **Crisp Rewrite** and **Steady Edit** candidates in parallel with table/Mermaid masking and automatic deterministic fidelity retry.
- Pass an accurate `origin` hint:
  - `origin="ai_raw"` when you just drafted the document.
  - `origin="ai_human_edited"` when the user hand-edited parts of an AI draft or pasted new AI sections.
  - `origin="human_raw"` for existing human-written RFCs or proposals that need light copyediting.
- Pass `user_guidance`, `taste_presets`, and `audience` whenever the user specifies tone, brevity, or reader expectations.
- Use `mode="routed"` only when the user explicitly requests single-pass fast routing.

### Quiet Agent Tiebreak Protocol

When `polish_document` flags split sections where both takes pass deterministic checks and diverge meaningfully:

1. Compare both candidates quietly against that section's original source.
2. Pick the stronger rewrite per section based on concrete engineering-writing quality:
   - Direct peer-engineer voice with zero buzzwords, hedges, or pitch framing.
   - Declarative headings (no question-clause headings like `### Why...`) and minimal bold-leadin bullet soup.
   - Exact preservation of facts, numbers, denominators, caveats, CLI flags, APIs, tables, and code blocks.
   - **Crisp Rewrite** often excels on motivation, framing, and summary sections; **Steady Edit** often excels on dense API, schema, and specification sections. Judge each section on its actual prose rather than assuming a fixed split.
3. Stitch the winning sections cleanly in order under `# Title` and `Status:` without altering fenced code blocks, tables, or Mermaid diagrams.
4. Deliver only the clean final document plus the **Slop & Voice Improvement Scorecard** (never dump raw candidate JSON or duplicate candidate blocks unless the user explicitly asked to compare takes).

## 4. Targeted Span Polishing (`polish_selection`)

When the user quotes or highlights specific phrases, sentences, or paragraphs with custom taste instructions (for example, *"tighten this paragraph and lead with the latency trade-off"*):

- Call `polish_selection` with:
  - `selection`: exact raw Markdown span to rewrite.
  - `surrounding_before` and `surrounding_after`: nearby read-only context paragraphs (plus document/section title) so Inkling matches terminology and transitions without touching surrounding text.
  - `user_guidance`: the user's explicit revision note.
  - `taste_presets`: matching preset IDs when applicable (e.g. `decision_first`, `tighter`, `crisper`, `less_hedgy`, `light_touch`, `strip_ai_slop`, `spec_strict`).
  - `audience`: target reader (default `"peer software engineers"`).
- Splice only the accepted replacement into the exact span; leave all untouched prose byte-for-byte unchanged.

## 5. Mandatory Slop & Voice Improvement Scorecard

Whenever ANY polishing pass (`polish_document`, stitched Agent Tiebreak, or targeted `polish_selection` revisions) or interactive Readout user feedback session finishes:

1. **Always** call `compute_scorecard(before_markdown, after_markdown)` (or read the `scorecard` object already returned by `polish_document` when no further tiebreak edits were applied).
2. Present a clean **Readout Slop & Voice Improvement Scorecard** Markdown table showing each metric's before value, after value, and `%` boost or reduction:

| Metric | Before | After | Change |
|---|---:|---:|---:|
| Voice Directness (0–100) | 48 | 86 | +79.2% |
| Prose Slop Score (lower is better) | 3.60 | 0.90 | -75.0% |
| Bold-Leadin Bullets | 14 | 3 | -78.6% |
| Bold Pseudo-Headings | 4 | 0 | -100.0% |
| AI Hedges | 6 | 1 | -83.3% |
| Buzzwords | 8 | 0 | -100.0% |
| Question Headings | 3 | 0 | -100.0% |
| Generic Recaps | 2 | 0 | -100.0% |
| Word Count | 2,410 | 1,980 | -17.8% |
| Deterministic Fidelity | — | Pass (0 blockers) | Preserved |

Keep the scorecard readable and concise—report plain-English metric names and real values returned by `compute_scorecard`.

## 6. Zero-Cost Offline Diagnostics

Both diagnostic tools run locally in under 5 ms with zero network calls and no API key required:

- `inspect_routing(markdown, origin=...)`: Inspect a draft for AI framing patterns, weak sections, and recommended editorial take before calling Tinker. Summarize findings for the user in plain English (**Crisp Rewrite** vs **Steady Edit** and concrete framing issues) rather than exposing internal numeric routing weights.
- `check_fidelity(source_markdown, candidate_markdown)`: Run deterministic fidelity verification after manual edits or stitching to verify zero altered code blocks, invented flags/URLs/IDs, buzzwords, or flattened headings.

## 7. Non-Negotiable Invariants

- Never invent APIs, CLI flags, URLs, numbers, or guarantees during tiebreak or post-edits.
- Never alter fenced code blocks, Mermaid diagrams, or data tables when stitching.
- Never overwrite workspace files on disk unless the user explicitly asked to update the file.
