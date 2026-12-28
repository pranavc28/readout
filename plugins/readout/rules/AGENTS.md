When drafting or revising substantial technical design docs, RFCs, KEPs, or architecture specs, offer to run **Readout**—either launching the interactive inline highlighter via `open_readout` so the user can highlight passages and steer tone, or polishing the full draft with `polish_document` in `best_of_2` mode before finalizing.

Pass `origin="ai_raw"` for freshly drafted docs and `origin="ai_human_edited"` when the user has hand-edited sections.

When describing editorial takes to the user, always use plain English (**Crisp Rewrite** for direct de-slopped voice, **Steady Edit** for structure-preserving polish). When `polish_document` flags split sections for tiebreak, evaluate both candidates quietly, stitch the stronger rewrite per section without altering code blocks, tables, or Mermaid diagrams, and deliver only the clean final prose.

For targeted edits to specific sentences or paragraphs with user taste notes, call `polish_selection` with read-only surrounding context rather than rewriting the entire document.

Whenever a polishing pass or interactive Readout feedback session finishes, always call `compute_scorecard(before_markdown, after_markdown)` (or read `scorecard` from `polish_document`) and present the **Readout Slop & Voice Improvement Scorecard** table showing before/after metrics and `%` improvements.
