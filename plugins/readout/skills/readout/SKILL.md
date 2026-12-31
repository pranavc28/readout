---
name: readout
description: De-slop and sharpen technical design docs, RFCs, KEPs, architecture specs, academic papers, student essays, and clinical notes with Readout's dual-take Inkling engine (Full Rewrite + Light Edit), direct chat-to-Readout inline highlighter, audience-aware writing defaults, actionable Where to Tighten coaching, personalized voice.md author memory, and a before/after list of every edit with a full scorecard. Use when drafting or revising substantial Markdown documents in chat or files, routing chat drafts into Readout, adapting prose to a target audience, learning an author's writing preferences, tightening long or passive prose, removing AI framing and filler, applying targeted taste notes to highlighted passages, or verifying factual fidelity and voice gains.
---

# Readout

Use Readout's MCP tools (`get_voice_profile`, `update_voice_profile`, `list_audiences`, `open_readout`, `polish_document`, `polish_selection`, `compute_scorecard`, `inspect_routing`, `check_fidelity`) to turn AI-drafted, hybrid, or human Markdown documents—design docs, RFCs, KEPs, engineering memos, academic papers, student essays, and clinical notes—into direct, audience-appropriate prose while keeping every code block, table, Mermaid diagram, identifier, CLI flag, URL, LaTeX equation, citation, clinical measurement, and technical caveat intact.

## 1. Routing Chat-Generated Markdown Directly to Readout

Readout does **not** require a saved file on disk. Whenever the user generates, drafts, or refines a Markdown document inside chat—such as a design doc, RFC, engineering memo, academic paper section, student essay, or clinical note—and says anything like *"send that to Readout"*, *"open this in Readout"*, *"let me highlight this in Readout"*, or right after you finish drafting a substantial document in chat:

1. Call `open_readout` directly with the exact raw Markdown from chat—**never ask the user to save a `.md` file first**:
   ```text
   open_readout(
     markdown=<exact chat draft>,
     title=<document title>,
     audience=<matching built-in or custom audience>,
     source_kind="chat",
     suggestions=[...3–5 concrete, content-specific tightening cues...]
   )
   ```
2. Always set `source_kind="chat"` for chat-originated Markdown so Readout knows the draft came straight from the conversation rather than a workspace file.
3. Choose the matching `audience` from the 7 built-in audiences (or the user's custom audience from `voice.md`; call `list_audiences` if needed).
4. Include **3–5 concrete, content-specific `suggestions`** alongside the raw Markdown (for example, flagging where a trade-off is buried, where an assumption lacks support, where a clinical differential misses a pertinent negative, or where a section repeats motivation).
5. When opening a local workspace file in Readout, read the file locally first and pass its raw contents via `markdown` (with optional `file_path` metadata and `source_kind="file"`), since the hosted Readout MCP server runs remotely and does not read local filesystem paths.

## 2. Audiences & Default Writing Preferences

Readout ships with **7 researched built-in audiences** plus full support for **custom audiences**. Call `list_audiences` (zero-cost offline, `<5 ms`, no API key required) anytime you want to inspect the active audience catalog and defaults.

### Precedence Rule (Overrides Always Work Cleanly)

Readout layers editorial rules in strict priority order:

> **Explicit per-request taste note (`user_guidance` / `taste_presets`) `>` Author `voice.md` (repo `.readout/voice.md` `>` personal `voice.md`) `>` Built-in audience defaults**

Built-in audience defaults automatically apply underneath `voice.md` so every draft starts with strong domain instincts out of the box—and **the author's personal `voice.md` preferences ALWAYS override built-in audience defaults** whenever they conflict.

### Built-In & Custom Audience Profiles

| Audience | Typical Documents | Default Editorial Focus | Domain Invariants Always Preserved |
|---|---|---|---|
| `peer software engineers` *(default)* | Design docs, RFCs, KEPs, architecture specs, implementation plans | Direct peer-to-peer active voice; clear mechanisms, failure modes, and concrete trade-offs; declarative headings; zero AI filler or bold-leadin bullet soup. | Code blocks, CLI flags, identifiers, APIs, URLs, Mermaid diagrams, tables, RFC 2119 keywords (`MUST`/`SHOULD`/`MAY`), exact numbers & denominators, open questions. |
| `staff & principal engineers` | Cross-org architecture RFCs, system trade-off memos, technical strategy | Decision- and invariant-first framing; explicit blast radius, scalability bounds, operational cost, and rejected alternatives; high density with zero basics recap. | Quantitative SLOs/latencies/bounds, failure domains, dependency contracts, migration/rollback constraints, exact APIs, diagrams, and open risks. |
| `engineering leadership` | Executive memos, roadmap/investment briefs, incident summaries | **BLUF** (Bottom Line Up Front)—decision, business/reliability impact, timeline, risks, and explicit **DRIs** in the opening section; scannable prose without implementation trivia. | Named **DRIs**/owners, target dates/milestones, headcount/cost/SLO metrics, explicit asks/decisions needed, and risk mitigations. |
| `external OSS contributors` | Public RFCs, Swift/Rust/K8s/Python proposals, contributor docs, migration guides | Welcoming, self-contained, jargon-decoded prose free of internal-only acronyms; clear motivation, runnable usage examples, and explicit compatibility/migration steps. | Public API signatures, CLI flags, version/compatibility constraints, deprecation timelines, proposal/issue IDs (`KEP`, `SE`, `PEP`), and external links. |
| `students` | Course essays, lab reports, study guides, project write-ups, seminar memos | Clear **claim-first topic sentences**; logical progression from premise to evidence; define technical terms on first use; cut filler and passive voice without flattening the author's voice. | **Exact quotes**, **citations** (APA/MLA/Chicago/inline), **SI units** and measurements, equations/formulas, experimental conditions, and scope limits. |
| `PhD students in engineering` | Conference/journal paper sections (IEEE, ACM, NeurIPS, USENIX, SOSP), thesis chapters, grants, rebuttals | Rigorous, claim-calibrated academic engineering prose; explicit problem setup, assumptions, baselines, and limitations honesty; strip hype (*"novel paradigm"*, *"revolutionary"*) and transition fluff. | **LaTeX math** (`$...$`, `$$...$$`, equation blocks), **theorems/lemmas/proofs/assumptions**, **`\cite{}` / `\ref{}` / `\label{}`**, **error bars / confidence intervals / p-values / sample sizes**, hyperparameters, and benchmark tables. |
| `medical students` | Clinical notes (H&P, SOAP, progress notes), case presentations, clerkship/shelf write-ups, biomedical memos | Structured, concise, objective clinical clarity; **AMA person-first style** (e.g., *"patient with diabetes"*); tight clinical reasoning linking findings to the differential without non-clinical fluff. | **Vitals, labs, exact units, and medication dosages/routes/frequencies**, **pertinent negatives**, **diagnostic uncertainty qualifiers** (e.g., *"concerning for"*, *"cannot exclude"*, *"likely"*—never overstate certainty), timelines, and clinical citations. |
| *Custom audience* (any label saved in `voice.md` or passed per call) | Specialized domains (e.g., `"security auditors"`, `"product managers"`, `"grant reviewers"`) | Clean, direct, fidelity-preserving prose shaped by your `voice.md` rules and explicit taste notes. | All source facts, structured blocks, numbers, citations, and domain terminology preserved verbatim. |

## 3. Personalized Author Voice Memory (`voice.md`)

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
2. Apply the author's accumulated voice rules, preserve-list (terms, conventions, or stylistic habits to keep), avoid-list (banned phrasing or patterns), and default `audience` from the very first draft (remembering `voice.md` always overrides built-in audience defaults) and pass matching guidance into `open_readout` / `polish_document` / `polish_selection`.

### Learning the User's Voice Over Time

1. Whenever the user gives stylistic feedback, taste notes, or recurring corrections—either in chat (e.g., *"lead with trade-offs, never use passive voice in migration steps"*, *"default my audience to PhD students in engineering"*) or inside Readout's UI—distill a short, reusable rule.
2. Persist it with `update_voice_profile` (which creates the platform's `voice.md` automatically on first use if it does not exist yet, organizing rules cleanly under `## Core Voice Preferences`, `## Always Preserve`, `## Avoid`, `## Defaults`, and `## Saved Taste Notes`).
3. **Privacy boundary:** Store only distilled, reusable writing rules and stylistic preferences. **Never store raw private document excerpts, confidential project details, patient/PHI details, customer names, or secrets** in `voice.md`.
4. Let the user know briefly when a new preference was saved to their `voice.md` (so they know it is remembered and can edit or remove it anytime).

## 4. Plain-English Editorial Labels (User-Facing Rule)

Readout generates two complementary editorial takes per section or selection. Always describe them to users in plain English—never dump raw internal checkpoint names or cryptic router abbreviations in user-facing messages or tables:

- **Full Rewrite** — cuts AI filler, hedging, buzzwords, and pitch framing for direct, audience-appropriate voice.
- **Light Edit** — polishes clarity and tightens phrasing while keeping original structure, cadence, and dense technical, academic, or clinical precision intact.

## 5. Interactive Inline Highlighter & "Where to Tighten" Coaching (`open_readout`)

When the user wants to review a chat draft or workspace file visually, inspect actionable tightening cues, highlight specific spans, and steer tone directly inside the IDE pane (no browser needed):

- Call `open_readout` with `markdown` (for chat drafts, use `source_kind="chat"`; for local workspace files, read the file first and pass its contents via `markdown` with `source_kind="file"`), `title`, `audience`, and 3–5 concrete `suggestions` to open Readout (`ui://readout/app.html`) natively inside the IDE pane.
- **Clean blank canvas:** Launching `open_readout` with no `markdown` or `file_path` opens directly to an empty paste/drop writing canvas (no pre-loaded sample RFC) so the user can paste Markdown or drop a `.md` file immediately.
- **Actionable "Where to Tighten" coaching (even at zero AI slop):** Readout never dead-ends a clean draft with passive green badges alone. Even when prose has `0.00` AI slop, Readout flags concrete clarity and tightness opportunities offline:
  - **Long sentences (`>32` words)** that split cleaner into two claims
  - **Wordy phrases** (e.g., *"in order to"*, *"due to the fact that"*, *"make use of"*)
  - **Passive constructions** that obscure who or what acts
  - **Dense paragraphs (`>110` words)** that read as walls of prose
  - **Vague qualifiers** (e.g., *"various"*, *"somewhat"*, *"basically"*, *"essentially"*)
  - **Bullet-heavy sections** better expressed as tight prose or a concise table
- **Pass 3–5 content-specific `suggestions`:** When calling `open_readout` on a draft, pass 3–5 concrete, content-specific tightening `suggestions` alongside the Markdown (for example, pointing out a section that buries the failure mode, duplicates motivation, leaves an experimental limitation implicit, or omits a pertinent negative). Readout pairs your substantive cues with its offline clarity diagnostics inside the pane.
- Remind users that Readout surfaces these clarity and tightness cues even on slop-free human prose.
- Inside Readout, the user can switch or confirm the target `audience`, highlight any phrase, sentence, paragraph, excerpt, or `##` section, attach taste presets or custom tone notes, compare **Full Rewrite** vs **Light Edit** inline word diffs side by side, splice accepted edits into exact Markdown offsets, and click **Finish & Scorecard**.
- Once the user finishes their feedback session (or returns their finalized draft to chat), run the Mandatory Scorecard Step below and persist any newly learned reusable taste rules via `update_voice_profile`.

## 6. Full-Document Polishing (`polish_document`)

Call `polish_document` after drafting or materially revising a design doc, RFC, KEP, architecture spec, academic paper section, student essay, or clinical note:

- Default to `mode="best_of_2"` so each `##` section receives both **Full Rewrite** and **Light Edit** candidates in parallel with table/Mermaid masking and automatic deterministic fidelity retry.
- Pass an accurate `origin` hint:
  - `origin="ai_raw"` when you just drafted the document.
  - `origin="ai_human_edited"` when the user hand-edited parts of an AI draft or pasted new AI sections.
  - `origin="human_raw"` for existing human-written docs that need light copyediting.
- Pass `audience` (matching one of the 7 built-in audiences or the user's custom audience from `voice.md`), plus `user_guidance` and `taste_presets` whenever the user specifies tone, brevity, or reader expectations—or when `get_voice_profile` returns active preferences from `voice.md`.
- Use `mode="routed"` only when the user explicitly requests single-pass fast routing.

### Quiet Agent Tiebreak Protocol

When `polish_document` flags split sections where both takes pass deterministic checks and diverge meaningfully:

1. Compare both candidates quietly against that section's original source, the active audience's invariants, and the user's `voice.md` preferences.
2. Pick the stronger rewrite per section based on concrete writing quality:
   - Direct, audience-appropriate voice with zero buzzwords, filler hedges, or pitch framing.
   - Crisp sentence length, active voice, declarative headings (no question-clause headings like `### Why...`), and minimal bold-leadin bullet soup.
   - Exact preservation of facts, numbers, denominators, caveats, CLI flags, APIs, tables, code blocks, LaTeX/citations/error bars, quotes/SI units, and clinical vitals/labs/dosages/uncertainty qualifiers.
   - **Full Rewrite** often excels on motivation, framing, and summary sections; **Light Edit** often excels on dense API, schema, proof, specification, and clinical-detail sections. Judge each section on its actual prose rather than assuming a fixed split.
3. Stitch the winning sections cleanly in order under `# Title` and `Status:` (when present) without altering fenced code blocks, tables, or Mermaid diagrams.
4. Deliver the final document with its change list and full scorecard (Section 8). Never dump raw candidate JSON or duplicate candidate blocks unless the user explicitly asked to compare takes.

## 7. Targeted Span Polishing (`polish_selection`)

When the user quotes or highlights specific phrases, sentences, or paragraphs with custom taste instructions (for example, *"tighten this paragraph and lead with the latency trade-off"* or *"convert this clinical note sentence to AMA person-first style while keeping the vitals unchanged"*):

- Call `polish_selection` with:
  - `selection`: exact raw Markdown span to rewrite.
  - `surrounding_before` and `surrounding_after`: nearby read-only context paragraphs (plus document/section title) so Inkling matches terminology and transitions without touching surrounding text.
  - `user_guidance`: the user's explicit revision note (incorporating relevant rules from `voice.md`).
  - `taste_presets`: matching preset IDs when applicable (e.g. `decision_first`, `tighter`, `crisper`, `less_hedgy`, `light_touch`, `strip_ai_slop`, `spec_strict`).
  - `audience`: target reader (matching one of the 7 built-in audiences, a custom audience, or the default from `voice.md`).
- Splice only the accepted replacement into the exact span; leave all untouched prose byte-for-byte unchanged.
- If the user's taste note reflects a reusable preference (not a one-off factual tweak), save the distilled rule via `update_voice_profile`.

## 8. Mandatory: Show What Changed, Then the Full Scorecard

Whenever ANY polishing pass (`polish_document`, stitched Agent Tiebreak, or targeted `polish_selection` revisions) or interactive Readout feedback session finishes:

1. **Always** call `compute_scorecard(before_markdown, after_markdown)` on the final text, or reuse the `scorecard` returned by `polish_document` when you made no further edits.
2. **Lead with the changes.** Show the summary line and the before/after edit list. For a light edit, also show the marked-up copy (`~~removed~~ **added**`). The user should never have to ask what changed.
3. **Then show every row of the checks table**, including rows that did not change or got worse. Never pick out only the rows that improved.
4. **Report counts, not percentages.** Do not work out percentage improvements, quote a slop or directness score, or describe a light edit as a large gain.
5. **Do not overclaim.** The checks count patterns. They do not measure writing quality, and a passing structure check does not mean the facts or meaning are intact. If you noticed a possible change in meaning, say so.

Example:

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

## 9. Zero-Cost Offline Diagnostics

All offline diagnostic and catalog tools run locally in under 5 ms with zero network calls and no API key required:

- `list_audiences()`: List all 7 built-in audiences, their researched default writing preferences and domain invariants, and any custom audience active in `voice.md`.
- `inspect_routing(markdown, origin=...)`: Inspect a draft for AI framing patterns, weak sections, recommended editorial take, and offline **Where to Tighten** clarity cues (long sentences >32 words, wordy phrases, passive constructions, dense paragraphs, vague qualifiers, bullet-heavy sections) before calling Tinker. Summarize findings in plain English (**Full Rewrite** vs **Light Edit** and concrete tightening spots) rather than exposing internal numeric routing weights.
- `check_fidelity(source_markdown, candidate_markdown)`: Run deterministic fidelity verification after manual edits or stitching to verify zero altered code blocks, invented flags/URLs/IDs, buzzwords, or flattened headings.

## 10. Direct Export to Google Docs

When the user clicks **Google Docs** inside **readout** or asks to export a Readout draft directly to Google Docs:

1. **Check for the Google Docs plugin first** (`list_plugin_accounts` or checking for the `gdocs` CLI).
2. **If the Google Docs plugin is NOT installed or not signed in:**
   - Do **not** tell the user to manually copy-paste into `docs.new`.
   - Prompt the user to install the official **Google Docs** plugin (`antigravity-plugins-official/plugin/gdocs`) — in Antigravity, search the marketplace and present the one-click `<plugin-card catalog-id="antigravity-plugins-official/plugin/gdocs"></plugin-card>` (and ask them to sign in if installed but disconnected), then continue exporting automatically once they add it.
   - *(On non-Antigravity hosts without Google Docs MCP/plugin support, mention that they can either connect Google Drive OAuth via `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` on the Readout server or download the styled `.docx` file directly.)*
3. **Once installed and signed in, export directly to Google Docs** using the `gdocs` skill/CLI:
   - **Title, Co-author & Link:** Set the Google Doc file title to `<Document Title>, Readout`, keep the body H1 heading clean (do NOT append `, Readout` to the H1 heading), and include `**Co-author:** [Readout](https://pranavc28.github.io/readout/)` in the opening metadata section.
   - **Mermaid Diagrams & Math:** Render any ```` ```mermaid ```` blocks to unclipped high-DPI PNG images (via `mmdc` or headless Chrome + Mermaid) and embed them natively alongside `--render-math` and `--auto-fit-tables`.
   - **Clean Heading & Subheading Spacing:** Apply generous paragraph spacing across headings and subheadings (`HEADING_1`: 0pt/10pt, `HEADING_2`: 24pt/10pt, `HEADING_3`: 18pt/6pt or 8pt/6pt directly under H2, `HEADING_4`: 14pt/5pt, with `keepWithNext: true`) in a single batch call.
   - **Preserve full Google Docs native styling:** Headings (`Heading 1`–`Heading 6`), **bold**, *italics*, ~~strikethrough~~, clickable links, inline monospace code, shaded code blocks, bordered/header-shaded tables, left-bordered blockquotes, nested bulleted/numbered lists, and separate lines for opening metadata (`Co-author`, `Status`, `Date`, `Base Model`, `Scope`, etc.).
   - Return the live `https://docs.google.com/document/d/<DOC_ID>/edit` URL directly to the user.

## 11. Non-Negotiable Invariants

- Never invent APIs, CLI flags, URLs, numbers, citations, clinical values, or guarantees during tiebreak or post-edits.
- Never alter fenced code blocks, Mermaid diagrams, data tables, LaTeX math/theorems/`\cite{}`/error bars, exact student quotes/citations/SI units, or clinical vitals/labs/dosages/pertinent negatives/diagnostic uncertainty qualifiers.
- Never require a saved file on disk before calling `open_readout` on chat-generated Markdown—always pass raw `markdown` with `source_kind="chat"`.
- Never store raw private document excerpts, patient/PHI details, or secrets in `voice.md`.
- Never overwrite workspace files on disk unless the user explicitly asked to update the file.
