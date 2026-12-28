# Design & Implementation Plan: Readout Interactive Markdown Highlighter, Chat Routing, Audience Defaults & Taste-Context App

Status: Accepted (v4 — Companion Plan to `specs/routed_mcp_server.md` v7)
Date: 2026-12-28
Repository: `https://github.com/pranavc28/readout`
Scope: Direct chat-to-Readout routing (`open_readout(..., source_kind="chat", audience=...)`), clean blank-canvas onboarding, 7 built-in + custom audience defaults (`serving/audiences.py`), actionable "Where to Tighten" coaching, multi-granularity Markdown highlighting, exact source-offset mapping, personalized `voice.md` integration, extra-context prompt injection into Inkling, Crisp Rewrite vs Steady Edit UX, keyboard shortcuts, Finish & Scorecard workflow, and single-bundle MCP App + Public Web App distribution

This plan specifies **Readout**'s interactive frontend (`studio_ui/`), a single-file TypeScript/Vite application (`readout.html`) that runs identically inside MCP App hosts (Antigravity's auxiliary pane, ChatGPT, and Claude via `ui://readout/app.html` and `@modelcontextprotocol/ext-apps`) and in any web browser as a public Web App (`GET /` via FastAPI). Agents can route any chat-generated Markdown draft straight into Readout via `open_readout(markdown=..., title=..., audience=..., source_kind="chat", suggestions=[...])` with no file on disk required, while launching Readout empty opens directly to a clean paste/drop writing canvas (no pre-loaded sample RFC). Once a draft is loaded, Readout activates the selected audience from `serving/audiences.py` (7 built-in audiences + custom audiences via `list_audiences` / `app_list_audiences` / `GET /api/audiences`) underneath the author's `voice.md` overrides (`taste note > voice.md > audience defaults`), surfaces actionable **Where to Tighten** clarity cues (even on zero-slop prose) alongside agent-supplied `suggestions`, lets writers highlight any phrase, sentence, paragraph, multi-paragraph span, or full `##` section in rendered Markdown, compares **Crisp Rewrite** vs **Steady Edit** inline diffs over Tinker's public OpenAI-compatible HTTPS API, splices accepted edits back into exact Markdown source offsets, and finishes with a verified **Slop, Voice & Clarity Scorecard**.

## 1. Problem & Invariants

Full-document polishing handles first-pass de-slopping well, yet real technical, academic, student, and clinical writing is iterative. A writer reviewing a draft rarely wants the entire 3,000-word spec, paper section, essay, or clinical note regenerated when only two paragraphs feel evasive, or when a clean human-written draft has `0.00` AI slop yet hides its core claim inside a 48-word passive sentence. Conversely, copying an isolated sentence into a generic chat box loses surrounding terminology, strips inline Markdown/LaTeX syntax, and invites hallucinated claims or distorted clinical uncertainty.

Readout solves this interactive revision loop under ten non-negotiable invariants:

1. Direct chat-to-Readout routing (no file on disk required): calling `open_readout(markdown=..., title=..., audience=..., source_kind="chat", suggestions=[...])` hydrates a chat-generated Markdown draft immediately in the interactive pane with its active audience, `source_kind="chat"` badge/context, and 3–5 concrete agent tightening suggestions.
2. Clean blank canvas on empty launch: opening Readout without `markdown` or `file_path` (via `open_readout` or `GET /`) opens directly to an empty, focused paste/drop Markdown canvas—never cluttering the workspace with an auto-loaded sample RFC.
3. Deterministic audience & voice precedence: `serving/audiences.py` supplies researched defaults for all 7 built-in audiences (`peer software engineers`, `staff & principal engineers`, `engineering leadership`, `external OSS contributors`, `students`, `PhD students in engineering`, `medical students`) plus custom audiences, strictly layered under `voice.md` and explicit taste notes (**`taste note > voice.md > audience defaults`**).
4. Actionable coaching even at zero AI slop: Readout never dead-ends clean documents with passive green badges alone. Offline diagnostics (`<5 ms`) always surface concrete **Where to Tighten** clarity opportunities (long sentences `>32` words, wordy phrases, passive constructions, dense paragraphs, vague qualifiers, bullet-heavy sections), merged with any content-specific `suggestions` passed by the calling agent.
5. Byte-exact non-target preservation: accepting a selection rewrite splices only `[startOffset, endOffset)` in the raw Markdown source; every character outside that span remains byte-for-byte unchanged.
6. Protected structural & domain blocks: fenced code blocks, Mermaid diagrams, and Markdown pipe tables are visually distinguished and never silently mutated by prose rewrites; domain invariants (LaTeX/theorems/`\cite{}`/error bars for PhD engineering; exact quotes/citations/SI units for students; vitals/labs/units/dosages/pertinent negatives/diagnostic uncertainty qualifiers for medical students) remain intact.
7. Grounded factual ceiling even under strong user guidance: custom `user_guidance`, `taste_presets`, `voice.md` rules, and audience defaults control tone, ordering, brevity, and emphasis, never authorizing invented flags, URLs, proposal IDs, citations, benchmark figures, or clinical measurements.
8. Plain-English editorial UX: users see **Crisp Rewrite** and **Steady Edit** cards, actionable tightening cues, audience selectors, and human-readable **Slop, Voice & Clarity Scorecard** metrics—never raw internal checkpoint IDs or cryptic numeric router variables.
9. Single build artifact across all surfaces: `studio_ui/` compiles once (`npm run build`) via `vite-plugin-singlefile` into one self-contained `readout.html` with zero runtime CDN fetches, loaded verbatim by both `mcp_server` (`ui://readout/app.html`) and the public FastAPI server (`/`).
10. Zero server-side secret or document retention: BYOK keys (`X-Tinker-API-Key`) live strictly in browser `sessionStorage` and in-flight request headers; no user drafts are written to disk on public deployments, and `voice.md` stores only distilled writing preferences (never raw private excerpts, patient/PHI details, or secrets).

## 2. Direct Chat Routing, Clean Blank-Canvas Onboarding & "Where to Tighten" Coaching

### Direct Chat-to-Readout Routing (`source_kind="chat"`)

Whenever a user drafts or refines Markdown in chat and asks to send, open, or route it to Readout (*"send that to Readout"*, *"open this in Readout for PhD students in engineering"*), the host agent passes the raw chat draft straight into `open_readout`:

- Parameters hydrated into `ui://readout/app.html`: `markdown` (exact raw chat Markdown), `title`, `audience` (one of the 7 built-in audiences or a custom audience), `source_kind="chat"`, and `suggestions` (3–5 concrete, content-specific tightening cues).
- No workspace file on disk is required (`file_path` stays empty). Readout immediately initializes `sessionBaselineMarkdown`, selects the matching `audience` in the header selector (loading audience defaults + `voice.md` overrides), displays the agent's `suggestions` at the top of the **Where to Tighten** rail, and lets the author iterate and push the final Markdown + Scorecard straight back to chat.

### Blank Open Behavior (No Pre-Loaded Sample RFC)

When launched with empty `markdown` and no `file_path`:

- The document canvas opens to a focused empty-state workspace featuring direct Markdown paste, a drag-and-drop `.md` file dropzone, and a "Start Writing" / "Paste Markdown" input—with zero pre-populated sample RFC text.
- As soon as the user pastes text, drops a `.md` file, or receives a document pushed via `open_readout(markdown=..., title=..., audience=..., source_kind="chat", suggestions=...)`, Readout captures `sessionBaselineMarkdown`, runs offline inspection (`<5 ms`), and activates the full highlighter + **Where to Tighten** coaching rail.

### Actionable "Where to Tighten" Coaching Panel

Every loaded document populates a unified **Where to Tighten** coaching panel combining two sources:

1. **Agent-supplied content `suggestions` (top priority when provided):** Up to 3–5 concrete, content-specific editorial cues passed by the calling coding agent via `open_readout(..., suggestions=[...])`—highlighting architectural or narrative issues an offline regex cannot infer (e.g., *"Lead §2 with the 2× token trade-off instead of burying it at the end"*, *"Clarify failure behavior when the upstream timeout triggers"*).
2. **Offline clarity & slop cues (`<5 ms`, always active—even when `prose_slop = 0.00`):**
   - **Long sentences (`>32` words)** — flags sprawling multi-clause sentences with exact word count and one-click jump/select.
   - **Wordy phrases** — flags mechanical padding (*"in order to"*, *"due to the fact that"*, *"make use of"*, *"at this point in time"*).
   - **Passive constructions** — flags passive verbs that hide actor ownership in design specs and rollout steps.
   - **Dense paragraphs (`>110` words)** — flags long unbroken prose blocks ready for splitting or compression.
   - **Vague qualifiers** — flags unquantified softeners (*"various"*, *"somewhat"*, *"basically"*, *"essentially"*).
   - **Bullet-heavy sections** — flags sections dominated by list items where concise prose or a compact table reads cleaner.
   - Plus standard AI framing alerts (AI hedges, buzzwords, bold-leadin bullet soup, question headings, generic recaps) whenever present.

Clicking any coaching cue scrolls directly to the offending sentence, paragraph, or `##` section, selects the exact Markdown span, and pre-populates a concrete revision note so the author can trigger **Crisp Rewrite** vs **Steady Edit** in one click (`Cmd/Ctrl+Enter`).

## 3. Multi-Granularity Highlighting & Source-Offset Mapping

Mapping a visual selection in rendered HTML back to exact UTF-16 character offsets `[startOffset, endOffset)` in raw Markdown is the single most error-prone part of an interactive Markdown editor. Naive `markdown.indexOf(selectedText)` fails immediately whenever a phrase repeats in the document or contains inline formatting (`**bold**`, `` `code` ``, `[label](url)`).

### Supported Selection Granularities

Readout supports five selection granularities (`SelectionGranularity`):

| Granularity | Trigger Mechanism | Spliced Unit in Raw Markdown |
|---|---|---|
| `phrase` | Mouse drag across a clause inside a single paragraph or list item | Exact inline Markdown substring (auto-expanded to enclose any split atomic link/code/emphasis token) |
| `sentence` | Drag across one sentence, click a **Where to Tighten** sentence cue, or click `Expand -> Sentence` | Complete sentence boundaries within the containing block |
| `paragraph` | Click a block's gutter chip, click a dense-paragraph cue, or click `Expand -> Paragraph` | Full raw paragraph or list-item block `[blockStart, blockEnd)` |
| `excerpt` | Drag across multiple adjacent paragraphs or list items | Contiguous multi-block raw slice `[firstBlockStart, lastBlockEnd)` |
| `section` | Click a `##` section header pill, outline entry, or `Expand -> Section` | Entire `##` section from heading start through the end of its last child block before the next `##` |

### Deterministic AST-to-DOM Offset Mapping Pipeline

```mermaid
flowchart LR
    RAW["Raw Markdown Source"] --> LEX["marked.lexer(raw); Track Exact [rawStart, rawEnd) per Block & Section"]
    LEX --> DOM["Render HTML Blocks (data-md-start, data-md-end, data-md-kind, data-sec-idx)"]
    DOM --> SEL["User Highlights Text or Clicks Where-to-Tighten Cue"]
    SEL --> MAP["Inline Plain-to-Raw Index Map; Align Visible Text to Raw UTF-16 Offsets"]
    MAP --> SNAP["Syntax-Safe Boundary Expansion (Never Split Links or Inline Code)"]
    SNAP --> CTX["Extract Read-Only Context (surrounding_before <= 400w, surrounding_after <= 250w) + voice.md"]
    CTX --> CALL["polish_selection (Crisp Rewrite + Steady Edit)"]
    CALL --> SPLICE["Verified Immutable Splice + Push Undo Snapshot"]
```

Implementation rules for `studio_ui/src/markdown.ts`:

1. Block offset indexing: walk the token array produced by `marked.lexer(markdown)` sequentially while maintaining a running cursor `pos` over `markdown` (`markdown.indexOf(token.raw, pos)`). Record `BlockSpan { blockId, secIdx, kind, rawStart, rawEnd, protected }` for every heading, paragraph, list, blockquote, table, and fenced code block. Mark `code` (including `mermaid`) and `table` blocks with `protected = true`.
2. DOM stamping: during HTML rendering, wrap each top-level block in a container carrying `data-block-id`, `data-md-start`, `data-md-end`, `data-sec-idx`, and `data-md-protected`. For `##` sections, stamp section headers with a clickable "Select Section" affordance and plain-English coaching counts (e.g., *High Slop*, *3 Clarity Cues*, or *Tight*).
3. Sub-block inline alignment: when a `Selection` starts and ends inside rendered prose nodes within one or more non-protected blocks, locate the enclosing `data-block-id` containers and compute visible character offsets inside each container's `textContent` via a `TreeWalker(NodeFilter.SHOW_TEXT)`. Convert visible character offsets inside `rawBlock = markdown.slice(rawStart, rawEnd)` to exact raw Markdown offsets using a linear tokenizer that tracks visible characters versus syntax delimiters (`**`, `__`, `*`, `_`, `` ` ``, `~~`, `[label](url)`, `![alt](src)`).
4. Atomic token expansion: if the resolved `[rawStart, rawEnd)` lands inside an inline code span, Markdown link destination, or emphasis delimiter pair, expand the span outward to encompass the full atomic inline construct so replacements always splice at valid Markdown boundaries.
5. Protected-block boundary handling: if a user drags across a fenced code block or pipe table, mask protected blocks automatically before calling `polish_selection` or constrain the drag to prose blocks so code and tables remain intact.
6. Stale-offset guard and undo stack: before splicing an accepted candidate, assert `currentMarkdown.slice(sel.startOffset, sel.endOffset) === sel.text`. If the user edited raw Markdown in split view while inference was in flight, refuse silent corruption and display a "Source changed — copy candidate or re-select" banner. Every accepted splice pushes an `UndoSnapshot` (`markdown`, `title`, `timestamp`, `description`) onto the undo/redo stack (`Cmd/Ctrl+Z`, `Cmd/Ctrl+Shift+Z`).

### Three Synchronized Editing Views

Readout supports three view modes (`ViewMode = "rendered" | "markdown" | "split"`):

- Rendered mode (default): clean typographic reader with per-section coaching counts, gutter block-select chips, and floating highlight bar.
- Markdown mode: direct `<textarea>` raw source selection (`selectionStart` / `selectionEnd` map `1:1` to `[startOffset, endOffset)` with zero translation loss, ideal for surgical edits near complex inline syntax).
- Split mode: side-by-side raw editor and live rendered preview synchronized on edits.

## 4. Audience Defaults (`serving/audiences.py`), Personalized Voice Memory (`voice.md`) & Extra-Context Injection (`polish_selection`)

### Audience Selector & Precedence (`taste note > voice.md > audience defaults`)

Readout fetches the active audience catalog from `serving/audiences.py` via `app_list_audiences` (MCP App mode) or `GET /api/audiences` (Web mode) and renders an interactive audience picker in the workspace header—supporting all **7 built-in audiences** (`peer software engineers`, `staff & principal engineers`, `engineering leadership`, `external OSS contributors`, `students`, `PhD students in engineering`, `medical students`) plus any **custom audience** saved in `voice.md` or typed inline:

- **Built-in audience defaults** automatically inject concise, domain-calibrated voice directives and preservation invariants (e.g., BLUF & DRIs for `engineering leadership`; claim-first topic sentences, exact quotes, citations, and SI units for `students`; LaTeX math, theorems/proofs, `\cite{}`/`\ref{}`, and error bars for `PhD students in engineering`; AMA person-first style plus vitals, labs, units, dosages, pertinent negatives, and diagnostic uncertainty qualifiers for `medical students`).
- **`voice.md` always overrides audience defaults**, and **per-selection taste notes (`user_guidance` / `taste_presets`) take highest priority** (`taste note > voice.md > audience defaults`).

### Author Voice Memory Integration

Readout surfaces the active platform's `voice.md` profile (layered automatically with `<repo>/.readout/voice.md` when present) inside the interactive workflow:

- **Platform paths:** Antigravity `${PLUGIN_DATA}/voice.md` (via `READOUT_DATA_DIR`, fallback `~/.gemini/antigravity/readout/voice.md`), Claude Code `~/.claude/readout/voice.md`, Cursor `~/.cursor/readout/voice.md`, Codex `~/.codex/readout/voice.md`, CLI/generic `~/.config/readout/voice.md` (or `READOUT_VOICE_PATH`), plus optional `<repo>/.readout/voice.md`.
- **Automatic style seeding:** Active voice rules, preserve-list, avoid-list, and default/custom audience from `voice.md` layer over `serving/audiences.py` defaults during selection and full-document rewrites.
- **Remembering taste notes safely:** Reusable taste notes and default/custom audience choices entered inside Readout can be saved as concise rules into `voice.md` via `update_voice_profile` / `app_update_voice_profile` (never storing private document excerpts, patient/PHI details, or secrets), and finished sessions notify the calling agent of newly expressed stylistic preferences.

### Structured Selection Prompt Contract

`serving/prompts.py` builds the `polish_selection` user prompt as an explicit extension of Inkling's grounded rewrite contract:

```markdown
Rewrite ONLY the highlighted excerpt in `## Highlighted Selection to Rewrite` for {audience}.
Preserve every technical fact, identifier, code block, CLI flag, number, constraint, and modality from the highlighted selection.
Prioritize clear technical reasoning and a natural engineering voice.
Treat the source material below as the sole technical ground truth. Do not invent APIs, flags, identifiers, URLs, guarantees, or verification results not supported by the source.
Output Contract: Return ONLY the rewritten text for the highlighted selection. Do NOT repeat any text from the surrounding context, do NOT add commentary or explanations before or after your rewrite, and do NOT wrap the entire answer in outer markdown code fences.

Document Title: {doc_title}

## Surrounding Context (Read-Only — Do Not Repeat)
### Preceding Text (Read-Only)
{surrounding_before}

### Following Text (Read-Only)
{surrounding_after}

## Author Taste & Revision Instructions
- {preset_directive_1}
- Author voice & instruction: {user_guidance}

## Highlighted Selection to Rewrite
{selection}
```

### Context Window Sizing

Readout bounds read-only context tightly so Inkling-2-Mini stays inside its sharpest surgical window (`~400–1,200` total input tokens) and keeps selection latency to `2–5 s`:

- `surrounding_before`: up to `~1,200` characters (~2–3 preceding paragraphs within the same section) plus the enclosing document title.
- `surrounding_after`: up to `~1,200` characters (~1–2 following paragraphs within the same section) so closing transitions connect smoothly into the next paragraph.
- Empty context blocks are omitted from the prompt rather than rendered as blank sections.

### Taste Presets

Preset chips translate user intent into concise, non-conflicting editorial directives that compose cleanly with free-text `user_guidance` and `voice.md` rules:

| UI Chip | Preset ID | Injected Prompt Directive |
|---|---|---|
| Tighter prose | `tighter` / `crisp_rfc` | Cut throat-clearing, filler transitions, wordy phrases, and repetitive framing while keeping every technical detail. |
| Direct engineering voice | `crisper` / `conversational_staff` | Use sharper active-voice sentences and candid peer-engineer prose without marketing tone. |
| Strip AI framing | `strip_ai_slop` / `deslop_aggressive` | Strip AI buzzwords, hedges, bold-leadin bullet soup, and generic recap framing into cohesive prose. |
| Decision first | `decision_first` / `executive_clarity` | State the core decision, mechanism, and deciding trade-offs in the opening sentence. |
| Keep specs verbatim | `spec_strict` | Treat every API name, CLI flag, parameter type, status line, code block, and threshold as immutable. |
| Gentle copyedit | `light_touch` / `preserve_voice` | Apply only light copyediting; retain the author's phrasing, structure, and cadence wherever already clear. |
| Less hedgy | `less_hedgy` | Remove conversational hedging and vague qualifiers while preserving genuine technical uncertainty. |

### Granularity-Aware `--det-retry` & Context-Leak Guard

`polish_selection` applies a scoped deterministic verification gate tailored to inline spans:

1. Enforce factual and hygiene blockers against `selection` (permitting identifiers/URLs grounded in `surrounding_before` / `surrounding_after` when resolving pronouns, while still blocking any identifier absent from both selection and context): verbatim fenced code blocks, zero invented `KEP`/`SE` IDs, zero invented CLI flags or URLs, zero banned buzzwords, zero question headings, zero inline status icons, and zero HTML comments.
2. Context-leak detection: `strip_context_echo` checks whether the candidate begins with a prefix copied from `surrounding_before` or ends with a suffix copied from `surrounding_after`, stripping clean boundary echoes automatically and retrying at `temperature=0.1` when needed.
3. Granularity preservation: inline phrases and single sentences never get inflated into extra headings or bullet lists.
4. Parallel Best-of-2 race: `mode="best_of_2"` (default) runs **Crisp Rewrite** and **Steady Edit** concurrently and returns both candidates alongside `auto_winner`, `needs_tiebreak`, and `pair_similarity` so the author inspects real side-by-side differences instead of guessing which take fits best.

## 5. Crisp Rewrite vs Steady Edit UX, Keyboard Shortcuts & Finish & Scorecard Flow

### Workspace Layout

1. **Top Header Bar:** editable document title, `source_kind` indicator (e.g., *Chat Draft* when opened with `source_kind="chat"`), interactive **Audience** picker (all 7 built-in audiences + custom audience entry hydrated from `app_list_audiences` / `GET /api/audiences`), `Rendered / Split / Markdown` view switcher, live document health pill (Voice Directness, Prose Slop, and Clarity cue count since session start), Undo/Redo controls, **Polish Whole Doc** button, **Finish & Scorecard** button, Light/Dark theme toggle, and (in Web mode) the BYOK **Tinker Key** drawer + **Export `.md`**.
2. **Collapsible Outline & "Where to Tighten" Coaching Strip:** clickable list of `##` sections plus actionable coaching cards showing agent-supplied `suggestions` and offline clarity cues (long sentences >32w, wordy phrases, passive constructions, dense paragraphs, vague qualifiers, bullet-heavy sections)—without exposing cryptic internal router weights.
3. **Center Document Canvas:** clean paste/drop empty state when no doc is loaded; interactive rendered Markdown (or raw/split editor) once loaded. Highlighting any text opens a compact floating selection bar with granularity badge (`Phrase`, `Sentence`, `Paragraph`, `Excerpt`, `Section`), one-click expand buttons (`Sentence`, `Paragraph`, `Section`), taste preset chips, a custom guidance text input, and mode selector (`Both Takes`, `Crisp Rewrite`, `Steady Edit`).
4. **Right Comparison Inspector:**
   - **Selection Tab:** displays **Crisp Rewrite** (amber accent — *"Cuts AI filler & framing for direct peer voice"*) and **Steady Edit** (indigo accent — *"Tightens clarity while keeping your structure intact"*) side by side, with toggleable **Inline Word Diff** vs **Clean Preview**, deterministic verification pill (`Verified` / blockers), Prose Slop delta, word count delta, latency, **Accept & Splice**, and **Refine Further** (seeds the next pass with the selected candidate and a follow-up taste note).
   - **Whole-Doc Tab:** lists section-by-section dual-take results when **Polish Whole Doc** runs, letting the user inspect and pick **Crisp Rewrite**, **Steady Edit**, or **Keep Original** per section before applying.

### Keyboard Shortcuts

Readout supports fast, low-friction keyboard workflows without clashing with native `<textarea>` text editing:

| Shortcut | Context | Action |
|---|---|---|
| `Cmd/Ctrl + Enter` | Selection guidance input focused (or active selection) | Run Readout on the highlighted selection with active taste presets and guidance note |
| `1` | Comparison cards visible (non-input focus) | Accept & splice **Crisp Rewrite** |
| `2` | Comparison cards visible (non-input focus) | Accept & splice **Steady Edit** |
| `Cmd/Ctrl + Z` | Non-input focus | Undo the most recent accepted splice or whole-doc apply |
| `Cmd/Ctrl + Shift + Z` | Non-input focus | Redo an undone splice |
| `Cmd/Ctrl + Shift + P` | Global | Trigger **Polish Whole Doc** |
| `Cmd/Ctrl + Shift + S` | Global | Open the **Finish & Scorecard** drawer |
| `Escape` | Global | Dismiss active floating selection bar, settings drawer, or Scorecard modal |

### Finish & Scorecard Workflow

Readout captures an immutable `sessionBaselineMarkdown` snapshot when a document is first opened or pasted:

```mermaid
flowchart LR
    LOAD["Open / Paste Doc (Capture sessionBaselineMarkdown)"] --> EDIT["Iterate: Act on Where-to-Tighten Cues, Highlight Spans, Accept Crisp Rewrite / Steady Edit"]
    EDIT --> FINISH["Click Finish & Scorecard (or Cmd/Ctrl+Shift+S)"]
    FINISH --> CALL["MCP App: app_scorecard(before, after) | Web: POST /api/scorecard"]
    CALL --> CARD["Render Slop, Voice & Clarity Scorecard (Metrics + % Change + Fidelity)"]
    CARD --> EXPORT["Copy Markdown | Copy Scorecard Table | Download .md | Send Final Draft & Scorecard to Chat"]
```

1. Clicking **Finish & Scorecard** (or completing a whole-doc polish) calls `app_scorecard(sessionBaselineMarkdown, currentMarkdown, edits_accepted, crisp_picks, steady_picks)` in MCP App mode or `POST /api/scorecard` in Web mode (`<5 ms`, offline, zero Tinker tokens).
2. The Scorecard drawer presents headline improvement pills (**Voice Directness** `%` boost, **Prose Slop** `%` reduction, **Deterministic Fidelity** pass badge) above the full metric table spanning **Voice Directness**, **Prose Slop**, **Clarity** (**Long Sentences (>32w)**, **Wordy Phrases**, **Passive Constructions**), **Formatting** (**Bold-Leadin Bullets**, **Bold Pseudo-Headings**), **Voice Hygiene** (**AI Hedges**, **Buzzwords**), **Structure** (**Question Headings**, **Generic Recaps**), **Word Count**, and **Fidelity Gate**.
3. One-click finish actions:
   - **Send Final Draft & Scorecard to Chat** (MCP App mode): calls `app.updateModelContext(...)` with the finalized Markdown and Scorecard payload, plus `app.sendMessage(...)` so the calling agent immediately sees the user's finished document, presents the Scorecard summary in chat, and distills any reusable taste notes into `voice.md`.
   - **Copy Markdown** / **Copy Scorecard Table** / **Download `.md`** (both MCP App and Web modes).

## 6. Dual-Surface Single-Bundle UI Architecture

### Frontend Stack (`studio_ui/`)

- TypeScript 5 (`strict` mode) + Vite 6 + `vite-plugin-singlefile` (`dist/readout.html`, single self-contained HTML file with zero runtime CDN fetches).
- `marked` (`^15.0.0`) for CommonMark/GFM lexing and rendering, paired with HTML sanitization for untrusted Markdown inputs in public web mode.
- `@modelcontextprotocol/ext-apps` (`^1.0.0`) for bidirectional MCP App communication inside Antigravity, ChatGPT, and Claude.
- Custom word-level Myers/LCS diff renderer (`studio_ui/src/diff.ts`) for crisp inline addition/deletion previews on **Crisp Rewrite** and **Steady Edit** cards.

### Transport Abstraction (`ReadoutBridge`)

```mermaid
flowchart TD
    UI["Single Bundle: readout.html (Blank Canvas, Coaching Rail, Highlighter, Taste Chips, Diff Cards, Scorecard)"] --> DETECT{"Detect Host Surface (MCP App Bridge Available?)"}
    DETECT -- "Yes (Antigravity / ChatGPT / Claude)" --> MCP_T["MCP App Mode (@modelcontextprotocol/ext-apps)"]
    DETECT -- "No (Standalone Browser)" --> WEB_T["Standalone Web Mode (fetch + X-Tinker-API-Key)"]

    MCP_T --> CALL1["app.callServerTool(app_list_audiences | app_polish_selection | app_polish_document | app_inspect_document | app_scorecard | app_save_draft | app_get_voice_profile | app_update_voice_profile)"]
    MCP_T --> SYNC["app.updateModelContext() & sendMessage() (Push Final Draft & Scorecard to Agent)"]

    WEB_T --> CALL2["GET /api/audiences | POST /api/polish-selection | /api/polish-document | /api/inspect | /api/scorecard | /api/draft"]
    WEB_T --> EXPORT["Download .md / Copy Markdown / Copy Scorecard + Session-Only BYOK Key Drawer"]
```

`ReadoutBridge` (`studio_ui/src/bridge.ts`) unifies both surfaces behind one typed interface (`getStatus`, `listAudiences`, `inspectDocument`, `polishSelection`, `polishDocument`, `computeScorecard`, `saveDraft`, `exportMarkdownFile`):

- **MCP App mode (`TransportMode = "mcp"`):** registers `ontoolinput`, `ontoolresult`, and `onhostcontextchanged` before calling `app.connect()`, hydrates any chat draft (`source_kind="chat"`), `audience`, and agent `suggestions` from `open_readout` (or opens directly on the clean paste/drop canvas when launched empty), calls app-scoped server tools (`app_list_audiences`, `app_inspect_document`, `app_polish_selection`, `app_polish_document`, `app_scorecard`, `app_save_draft`, `app_get_voice_profile`, `app_update_voice_profile`), adapts automatically to host theme/font CSS variables, and pushes finalized drafts + Scorecards back to the host agent via `app.updateModelContext(...)` and `app.sendMessage(...)`.
- **Standalone Web mode (`TransportMode = "web"`):** activates automatically when running top-level (`window.parent === window`) or when the MCP App handshake times out (`1500 ms`). Opens directly to the clean paste/drop writing canvas, hydrates built-in and custom audiences from `GET /api/audiences`, attaches the user's session-stored `TINKER_API_KEY` via `X-Tinker-API-Key`, supports drag-and-drop `.md` upload, and offers one-click Copy / Download `.md` / Copy Scorecard.

## 7. Public Internet Serving Model & Security

Publishing both LoRA checkpoints on Tinker with `public=True` and `expires_at=None` lets anyone run Readout over the public internet without hosting GPUs:

- Inference transport: `serving/engine.py` calls `https://tinker.thinkingmachines.dev/services/tinker-prod/oai/api/v1/chat/completions` over pooled HTTPS (`httpx`) with `reasoning_effort="low"`. The server container requires zero GPU, PyTorch, or tokenizer weights (`<150 MB` Python slim image).
- Dual authentication model:
  - BYOK tier (primary): users enter their own free `TINKER_API_KEY` in Readout's key drawer (or pass `X-Tinker-API-Key` to remote `/mcp`). The server forwards the key strictly on the outbound Tinker request and discards it on response completion.
  - Optional hosted demo tier: operators may set a server `TINKER_API_KEY` paired with `READOUT_RPM` per-IP sliding-window rate limiting (`30` RPM default).
- Deployment architecture: one stateless container (`deploy/Dockerfile`) runnable on Fly.io (`deploy/fly.toml`), Google Cloud Run, or Render (`deploy/render.yaml`) behind TLS, serving `/` (Web App), `/api/*` (REST), and `/mcp` (Streamable HTTP MCP) on a single port (`8080` / `8765`).
- Security controls:
  - Strict HTML sanitization on rendered Markdown (stripping raw `<script>`, event-handler attributes, and `javascript:` URLs).
  - Zero logging of `X-Tinker-API-Key`, `Authorization`, or raw Markdown bodies on hosted deployments; zero raw private excerpts or secrets stored in `voice.md`.

## 8. Cross-IDE Distribution & Asset Synchronization

One build command keeps all distribution surfaces synchronized:

```mermaid
flowchart LR
    SRC["studio_ui/src/*"] --> BUILD["npm run build (tsc + vite singlefile)"]
    BUILD --> DIST["studio_ui/dist/readout.html"]
    DIST --> PLUG["plugins/readout/assets/readout.html (Antigravity Plugin Bundle)"]
    DIST --> WEB_A["FastAPI Web App (/) & MCP Resource (ui://readout/app.html)"]
```

Three adoption paths share this exact artifact:

1. **Hosted Web App & Remote MCP:** open `https://<deployed-url>/` in any browser or connect Antigravity, ChatGPT, Claude, or Cursor to `https://<deployed-url>/mcp` with zero local install.
2. **Downloadable Antigravity Plugin:** copy `plugins/readout/` into `~/.gemini/config/plugins/readout/`. Antigravity loads `plugin.json`, registers `readout_app` via `mcp_config.json`, serves `assets/readout.html` inside the auxiliary pane when `open_readout` runs, persists author voice rules in `${PLUGIN_DATA}/voice.md`, and activates `skills/readout/SKILL.md` + `rules/AGENTS.md`.
3. **Claude Code, Cursor, Codex & CLI:** launch via `uvx --from git+https://github.com/pranavc28/readout.git readout-mcp`, install with `pip install git+https://github.com/pranavc28/readout.git`, or run `readout inspect` / `readout polish` / `readout serve` from the terminal, reading/writing `~/.claude/readout/voice.md`, `~/.cursor/readout/voice.md`, `~/.codex/readout/voice.md`, or `~/.config/readout/voice.md` (plus `<repo>/.readout/voice.md` when present).

## 9. Verification Matrix

Every release validates seven automated test dimensions (wired into GitHub Actions via `.github/workflows/ci.yml`):

- **Direct chat routing, blank-canvas & coaching accuracy:** Verify `open_readout(markdown=..., title=..., audience=..., source_kind="chat", suggestions=[...])` hydrates chat drafts without a file on disk, empty `open_readout()` returns an empty canvas payload (no sample RFC), offline clarity cues flag long sentences (`>32` words), wordy phrases, passive constructions, dense paragraphs, vague qualifiers, and bullet-heavy sections even when `prose_slop == 0.0`, and agent-supplied `suggestions` pass cleanly into the UI payload.
- **Audience registry & precedence (`serving/audiences.py`):** Verify `list_audiences`, `app_list_audiences`, and `GET /api/audiences` return all 7 built-in audiences (`peer software engineers`, `staff & principal engineers`, `engineering leadership`, `external OSS contributors`, `students`, `PhD students in engineering`, `medical students`) plus custom audiences, and confirm prompt composition enforces `taste note > voice.md > audience defaults` while preserving domain-specific invariants.
- **Voice memory resolution & privacy:** Verify platform path resolution across Antigravity (`READOUT_DATA_DIR`), Claude Code, Cursor, Codex, CLI, and `READOUT_VOICE_PATH`, automatic `<repo>/.readout/voice.md` layering, auto-creation on first `update_voice_profile`, and rejection/stripping of unsafe raw excerpts, patient/PHI details, or secrets.
- **Offset round-trip accuracy:** Markdown fixtures covering inline code, nested bold/italic, links with parentheses, blockquotes, nested lists, fenced code blocks, Mermaid diagrams, pipe tables, repeated phrases, and multi-byte Unicode—asserting lossless `source.slice(0, start) + replacement + source.slice(end)` splicing.
- **Grounding & context-leak enforcement:** adversarial `user_guidance` tests verify `check_pair` blocks invented flags/numbers and `strip_context_echo` catches echoed `surrounding_before`/`surrounding_after` text.
- **Scorecard accuracy:** `compute_scorecard`, `app_scorecard`, and `POST /api/scorecard` verified for exact metric counts across Voice Directness, Prose Slop, Clarity (Long Sentences, Wordy Phrases, Passive Constructions), Formatting, Structure, Word Count, `%` boost/reduction math, zero-division handling, Markdown table rendering, and deterministic fidelity integration.
- **Dual-transport parity & plugin hygiene:** MCP tool listing (`open_readout`, `list_audiences`, `get_voice_profile`, `update_voice_profile`, `polish_document`, `polish_selection`, `compute_scorecard`, `inspect_routing`, `check_fidelity`, plus `app_*` tools including `app_list_audiences`), `ui://readout/app.html` resource serving, FastAPI (`GET /api/audiences`, `/api/*`, `/mcp`) endpoints, `cd studio_ui && npm ci && npx tsc --noEmit && npm run build`, strict schema check on `plugins/readout/plugin.json`, JSON check on `plugins/readout/mcp_config.json`, XML check on `plugins/readout/assets/logo.svg`, `bash -n` on `plugins/readout/bin/readout-mcp`, YAML frontmatter check on `plugins/readout/skills/readout/SKILL.md`, and no-frontmatter check on `plugins/readout/rules/AGENTS.md`.
