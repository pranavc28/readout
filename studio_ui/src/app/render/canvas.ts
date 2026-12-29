import { computeWordDiff, escapeHtml } from "../../diff";
import { ICONS } from "../../icons";
import {
  applyInlineDomHighlight,
  buildMermaidProtectedSlabHtml,
  countWords,
  matchInspectSections,
  normalizeHeadingKey,
  rawOffsetToPlainHint,
  renderInlineMarkdownHtml,
  renderInlineSnippetHtml,
  type IndexedBlock,
  type IndexedSection,
} from "../../markdown";
import { hydrateMermaidDiagrams } from "../../mermaidRenderer";
import type {
  ActiveSelection,
  AdapterId,
  CandidateResult,
  InspectSection,
  PolishSelectionResult,
  SectionRace,
} from "../../types";
import type { AppContext } from "../context";
import {
  defaultPickForSection,
  formatDiffDeltaLabel,
  hasMeaningfulChange,
  orderedCandidates,
} from "../helpers";
import { SEVERITY_ORDER, type CandidateViewMode, type SectionPick } from "../state";

export function renderCanvasLayout(ctx: AppContext): void {
  const { state, dom, actions } = ctx;
  const showEmpty = actions.isShowingEmptyCanvas();
  const mode = state.viewMode;

  if (showEmpty) {
    dom.canvasBodyEl.className = "canvas-body";
    dom.emptyCanvasStageEl.style.display = "flex";
    dom.markdownWrapEl.style.display = "none";
    dom.renderedScrollEl.style.display = "none";
    if (dom.emptyCanvasTextareaEl.value !== state.markdown) {
      dom.emptyCanvasTextareaEl.value = state.markdown;
    }
    actions.updateEmptyCanvasControls();
    return;
  }

  dom.emptyCanvasStageEl.style.display = "none";
  dom.canvasBodyEl.className = `canvas-body view-${mode}`;
  dom.markdownWrapEl.style.display = mode === "rendered" ? "none" : "flex";
  dom.renderedScrollEl.style.display = mode === "markdown" ? "none" : "block";
}

export function renderCanvasPaper(ctx: AppContext): void {
  const { state, dom, actions } = ctx;
  if (actions.isShowingEmptyCanvas() || state.viewMode === "markdown") return;

  // Capture scroll position before DOM rebuild so re-renders never jump the scrollbar
  const prevScrollTop = dom.renderedScrollEl.scrollTop;

  const sel = state.selection;
  const selRes = state.showDocInlineChanges && sel ? state.selectionResult : null;
  const showSelInlineCard = Boolean(
    sel && state.showDocInlineChanges && (selRes || state.polishingSelection),
  );
  const docRes = state.showDocInlineChanges && !showSelInlineCard ? state.docResult : null;
  const matchedInspect = matchInspectSections(ctx.parsed.sections, state.inspection?.sections);
  const sectionByHeadingBlock = new Map<number, IndexedSection>();
  for (const sec of ctx.parsed.sections) {
    sectionByHeadingBlock.set(sec.headingBlockId, sec);
  }

  // Map parsed ## sections to docResult sections when showing All-Sections inline diffs
  const docResByParsedSec = new Map<number, { section: IndexedSection; resSec: SectionRace }>();
  if (docRes) {
    for (const parsedSec of ctx.parsed.sections) {
      const resSec =
        docRes.sections.find(
          (rs) => normalizeHeadingKey(rs.heading || "") === parsedSec.normalizedHeading,
        ) ?? docRes.sections.find((rs) => rs.sec_idx === parsedSec.secIdx);
      if (resSec) {
        docResByParsedSec.set(parsedSec.secIdx, { section: parsedSec, resSec });
      }
    }
  }

  const frag = document.createDocumentFragment();
  let renderedSelectionDiffFrame = false;
  const renderedDocDiffSecs = new Set<number>();

  for (const block of ctx.parsed.blocks) {
    const isFullyCovered =
      sel !== null && sel.startOffset <= block.startOffset && sel.endOffset >= block.endOffset;
    const isPartiallyCovered =
      sel !== null &&
      !isFullyCovered &&
      sel.startOffset < block.endOffset &&
      sel.endOffset > block.startOffset;

    // 1. Live Inline Diff (or live generating bar) right inside the technical design doc
    if (showSelInlineCard && sel && (isFullyCovered || isPartiallyCovered)) {
      if (!renderedSelectionDiffFrame) {
        renderedSelectionDiffFrame = true;
        const isSingleBlockSubspan =
          sel.startOffset >= block.startOffset &&
          sel.endOffset <= block.endOffset &&
          block.type !== "code" &&
          !block.isMermaid;
        const diffFrame = buildInlineSelectionDiffElement(
          ctx,
          sel,
          selRes,
          isSingleBlockSubspan ? block : null,
        );
        if (diffFrame) {
          frag.appendChild(diffFrame);
          continue;
        }
      } else {
        continue;
      }
    }

    // 2. Live Inline Diff right inside the technical design doc for All-Sections pass
    if (docRes && block.secIdx !== null && block.secIdx !== undefined) {
      const mapped = docResByParsedSec.get(block.secIdx);
      if (mapped) {
        const pick =
          state.docSectionPicks.get(mapped.resSec.sec_idx) ?? defaultPickForSection(mapped.resSec);
        const cand = pick === "original" ? null : (mapped.resSec.candidates[pick] ?? null);
        if (
          cand &&
          cand.markdown.trim() &&
          cand.markdown.trim() !== mapped.resSec.source_markdown.trim()
        ) {
          const isHeadingBlock = block.id === mapped.section.headingBlockId;
          if (isHeadingBlock) {
            if (!renderedDocDiffSecs.has(mapped.section.secIdx)) {
              renderedDocDiffSecs.add(mapped.section.secIdx);
              frag.appendChild(
                buildInlineDocSectionDiffElement(ctx, mapped.section, mapped.resSec, pick, cand),
              );
            }
            continue;
          }
          if (renderedDocDiffSecs.has(mapped.section.secIdx)) {
            continue;
          }
        }
      }
    }

    const wrapper = document.createElement("div");
    wrapper.className = "md-block";
    wrapper.dataset.blockId = String(block.id);
    wrapper.dataset.start = String(block.startOffset);
    wrapper.dataset.end = String(block.endOffset);

    if (isFullyCovered) {
      wrapper.classList.add("is-selected-block");
    } else if (isPartiallyCovered) {
      wrapper.classList.add("is-selected-partial");
    }

    const sectionInfo = sectionByHeadingBlock.get(block.id);

    if (sectionInfo) {
      wrapper.classList.add("md-block-h2");
      const headerRow = document.createElement("div");
      headerRow.className = "section-header-row";

      const contentDiv = document.createElement("div");
      contentDiv.className = "md-block-content";
      contentDiv.innerHTML = block.html;

      const actionsDiv = document.createElement("div");
      actionsDiv.className = "section-header-actions";

      const inspSec: InspectSection | undefined = matchedInspect.get(sectionInfo.secIdx);
      const secSuggestions = actions.getSuggestionsForSection(sectionInfo, inspSec);

      // Show subtle suggestion count pill ONLY when this section has tightening suggestions.
      if (secSuggestions.length > 0) {
        const targetSecIdx = inspSec?.sec_idx ?? sectionInfo.secIdx;
        const hasHigh = secSuggestions.some((s) => s.severity === "high");
        const hasMed = secSuggestions.some((s) => s.severity === "medium");
        const hasAgentOnly = secSuggestions.every((s) => s.isAgent);
        const suggestBtn = document.createElement("button");
        suggestBtn.type = "button";
        suggestBtn.className = `section-suggest-pill ${hasHigh ? "is-high" : hasAgentOnly ? "is-agent" : ""}`;
        const label = hasAgentOnly
          ? secSuggestions.length === 1
            ? "Agent cue"
            : `${secSuggestions.length} agent cues`
          : `${secSuggestions.length} ${hasHigh ? "high" : hasMed ? "medium" : "low"} cue${secSuggestions.length === 1 ? "" : "s"}`;
        suggestBtn.textContent = label;
        suggestBtn.title = secSuggestions.map((s) => s.title).join(" · ");
        suggestBtn.addEventListener("mouseenter", () => {
          actions.previewSectionSuggestionsOnRight(targetSecIdx, sectionInfo.heading);
        });
        suggestBtn.addEventListener("mouseleave", () => {
          actions.clearSectionLinkedCards();
        });
        suggestBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          actions.jumpToSectionSuggestions(targetSecIdx, sectionInfo.heading);
        });
        actionsDiv.appendChild(suggestBtn);

        headerRow.addEventListener("mouseenter", () => {
          actions.previewSectionSuggestionsOnRight(targetSecIdx, sectionInfo.heading);
        });
        headerRow.addEventListener("mouseleave", () => {
          actions.clearSectionLinkedCards();
        });
      } else if (inspSec && inspSec.prose_slop > 0 && !state.inspection?.suggestions) {
        const tightenTag = document.createElement("span");
        tightenTag.className = "tighten-pill";
        tightenTag.textContent = "Tighten";
        tightenTag.title = "This section has wording that can be tightened for a more direct voice.";
        actionsDiv.appendChild(tightenTag);
      }

      const selectSecBtn = document.createElement("button");
      selectSecBtn.type = "button";
      selectSecBtn.className = "select-section-btn";
      selectSecBtn.textContent = "Select section";
      selectSecBtn.title = `Select "${sectionInfo.heading}"`;
      selectSecBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        actions.selectSection(sectionInfo);
      });
      actionsDiv.appendChild(selectSecBtn);

      headerRow.appendChild(contentDiv);
      headerRow.appendChild(actionsDiv);
      wrapper.appendChild(headerRow);

      if (isPartiallyCovered && sel) {
        highlightPartialBlock(ctx, contentDiv, block, sel);
      }
    } else {
      if (block.type !== "hr" && !block.isMermaid) {
        const gutterBtn = document.createElement("button");
        gutterBtn.type = "button";
        gutterBtn.className = "block-gutter-btn";
        gutterBtn.textContent = "¶";
        gutterBtn.title = `Select ${block.type} block`;
        gutterBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          actions.selectBlock(block);
        });
        wrapper.appendChild(gutterBtn);
      }

      const contentDiv = document.createElement("div");
      contentDiv.className = "md-block-content";
      if (block.isMermaid) {
        wrapper.dataset.protectedBlock = "true";
        contentDiv.innerHTML = buildMermaidProtectedSlabHtml(
          block.mermaidSource ?? "",
          block.html,
          ICONS.lock,
        );
      } else if (block.type === "code") {
        const langMatch = block.raw.match(/^```([a-zA-Z0-9_+-]*)/);
        const langLabel = (langMatch?.[1] || "code").toLowerCase();
        contentDiv.innerHTML = `
            <div class="md-protected-slab">
              <div class="md-protected-bar">
                <span>${escapeHtml(langLabel)}</span>
                <span class="md-protected-badge">${ICONS.lock}<span>Protected · Verbatim</span></span>
              </div>
              ${block.html}
            </div>
          `;
      } else {
        contentDiv.innerHTML = block.html;
      }
      wrapper.appendChild(contentDiv);

      if (isPartiallyCovered && sel && !block.isMermaid) {
        highlightPartialBlock(ctx, contentDiv, block, sel);
      }

      if (!sel && state.recentlyAccepted && !block.isMermaid && block.type !== "code") {
        const rec = state.recentlyAccepted;
        if (rec.startOffset < block.endOffset && rec.endOffset > block.startOffset) {
          const overlapStart = Math.max(block.startOffset, rec.startOffset);
          const overlapEnd = Math.min(block.endOffset, rec.endOffset);
          if (overlapEnd > overlapStart) {
            const rawOverlap = ctx.parsed.normalizedMarkdown.slice(overlapStart, overlapEnd);
            const plainHint = rawOffsetToPlainHint(block.raw, overlapStart - block.startOffset);
            applyInlineDomHighlight(contentDiv, rawOverlap, plainHint, "readout-accepted-wash");
            wrapper.classList.add("is-recently-accepted");
          }
        }
      }
    }

    frag.appendChild(wrapper);
  }

  dom.renderedPaperEl.innerHTML = "";
  dom.renderedPaperEl.appendChild(frag);
  hydrateMermaidDiagrams(dom.renderedPaperEl, state.theme);
  applyInlineCueMarksToPaper(ctx);
  dom.renderedScrollEl.scrollTop = prevScrollTop;
}

function buildInlineSelectionDiffElement(
  ctx: AppContext,
  sel: ActiveSelection,
  res: PolishSelectionResult | null,
  enclosingBlock: IndexedBlock | null = null,
): HTMLElement | null {
  const { state, render, actions } = ctx;

  // Helper to render inline text (single-sentence surgical focus inside its paragraph)
  const renderSurgicalBody = (innerHtml: string, modeClass: string): string => {
    if (enclosingBlock) {
      const beforeRaw = enclosingBlock.raw.slice(
        0,
        Math.max(0, sel.startOffset - enclosingBlock.startOffset),
      );
      const afterRaw = enclosingBlock.raw.slice(
        Math.max(0, sel.endOffset - enclosingBlock.startOffset),
      );
      const hasContext = beforeRaw.trim().length > 0 || afterRaw.trim().length > 0;
      if (hasContext) {
        const beforeHtml = beforeRaw
          ? `<span class="doc-diff-context">${renderInlineSnippetHtml(beforeRaw)}</span>`
          : "";
        const afterHtml = afterRaw
          ? `<span class="doc-diff-context">${renderInlineSnippetHtml(afterRaw)}</span>`
          : "";
        return `<div class="doc-surgical-paragraph">${beforeHtml}<span class="doc-inline-sentence-diff ${modeClass}">${innerHtml}</span>${afterHtml}</div>`;
      }
    }
    return `<div class="doc-inline-diff-body ${modeClass}">${innerHtml}</div>`;
  };

  // Loading state while Inkling is generating the inline rewrite
  if (!res) {
    const frame = document.createElement("section");
    frame.className = "doc-surgical-wrap is-loading";
    frame.dataset.inlineDiffUi = "true";
    frame.setAttribute("aria-label", "Generating inline rewrite");
    frame.innerHTML = `
        ${renderSurgicalBody(renderInlineSnippetHtml(sel.text), "is-generating")}
        <div class="doc-inline-action-bar">
          <div class="doc-inline-diff-left">
            <span class="doc-inline-loading-note">
              <span class="spinner spinner-dark"></span>
              <span>Tightening passage… <span class="elapsed-timer">${state.elapsedSeconds.toFixed(1)}s</span></span>
            </span>
          </div>
          <div class="doc-inline-diff-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-inline-cancel>Cancel</button>
          </div>
        </div>
      `;
    bindInlineScopeAndCancelEvents(ctx, frame, false);
    return frame;
  }

  const entries = orderedCandidates(res.candidates);
  if (entries.length === 0) return null;

  const activeId: AdapterId = res.candidates[state.narrowActiveCandidate]
    ? state.narrowActiveCandidate
    : (res.auto_winner ?? entries[0][0]);
  const activeCand = res.candidates[activeId] ?? entries[0][1];
  const diff = computeWordDiff(sel.text, activeCand.markdown);
  const hasDiff = hasMeaningfulChange(sel.text, activeCand.markdown);
  const viewMode = state.selectionResultView;
  const isCrisp = activeId === "ai_deslop";

  const isSurgicalSubspan =
    Boolean(enclosingBlock) &&
    (sel.startOffset > (enclosingBlock?.startOffset ?? 0) ||
      sel.endOffset < (enclosingBlock?.endOffset ?? 0));
  const hasMultiParagraphOutput = /\n[ \t]*\n/.test(activeCand.markdown);

  const innerDiffHtml =
    viewMode === "diff"
      ? diff.html
      : isSurgicalSubspan && !hasMultiParagraphOutput
        ? `<span class="doc-after-clean">${renderInlineSnippetHtml(activeCand.markdown)}</span>`
        : renderInlineMarkdownHtml(activeCand.markdown, ICONS.lock);

  const frame = document.createElement("section");
  frame.className = isSurgicalSubspan
    ? `doc-surgical-wrap ${isCrisp ? "is-crisp" : "is-steady"}`
    : `doc-inline-diff-frame ${isCrisp ? "is-crisp" : "is-steady"}`;
  frame.dataset.inlineDiffUi = "true";
  frame.setAttribute("aria-label", "Inline rewrite preview");

  const deltaHtml = hasDiff
    ? `<span class="doc-inline-diff-delta">${escapeHtml(formatDiffDeltaLabel(sel.text, activeCand.markdown, diff))}</span>`
    : `<span class="doc-inline-diff-delta is-unchanged">No changes</span>`;

  const primaryActionHtml = hasDiff
    ? `
        <button type="button" class="btn btn-accept btn-sm" data-inline-accept="${activeId}">
          ✓ Accept
        </button>
      `
    : !res.candidates.ai_deslop
      ? `
          <button type="button" class="btn btn-primary btn-sm" data-try-stronger ${state.polishingSelection ? "disabled" : ""}>
            ${state.polishingSelection ? "Running…" : "Try Full Rewrite"}
          </button>
        `
      : `<span class="pill-badge clean">${ICONS.verified}<span>Already clean</span></span>`;

  const actionBarHtml = state.polishingSelection
    ? `
      <div class="${isSurgicalSubspan ? "doc-inline-action-bar" : "doc-inline-diff-bar"}">
        <div class="doc-inline-diff-left">
          <span class="doc-inline-loading-note">
            <span class="spinner spinner-dark"></span>
            <span>Generating updated rewrite… <span class="elapsed-timer">${state.elapsedSeconds.toFixed(1)}s</span></span>
          </span>
        </div>
        <div class="doc-inline-diff-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-inline-cancel>Cancel</button>
        </div>
      </div>
    `
    : `
      <div class="${isSurgicalSubspan ? "doc-inline-action-bar" : "doc-inline-diff-bar"}">
        <div class="doc-inline-diff-left">
          <div class="inline-diff-pills" role="group" aria-label="Diff or after view">
            <button type="button" class="inline-diff-pill ${viewMode === "diff" ? "active" : ""}" data-inline-view="diff" title="Show inline word and paragraph changes">Diff</button>
            <button type="button" class="inline-diff-pill ${viewMode === "clean" ? "active" : ""}" data-inline-view="clean" title="Show the clean rewritten text after accepting">After</button>
          </div>
          ${deltaHtml}
        </div>
        <div class="doc-inline-diff-actions">
          <button type="button" class="btn btn-dismiss btn-sm" data-inline-dismiss title="Dismiss suggestion">
            ${ICONS.closeSm}
            <span>Dismiss</span>
          </button>
          ${primaryActionHtml}
        </div>
      </div>
    `;

  const surgicalModeClass = `${isCrisp ? "is-crisp" : "is-steady"}${hasMultiParagraphOutput ? " is-multi-para" : ""}`;
  frame.innerHTML = isSurgicalSubspan
    ? `${renderSurgicalBody(innerDiffHtml, surgicalModeClass)}${actionBarHtml}`
    : `<div class="doc-inline-diff-body ${viewMode === "diff" ? "diff-surface" : "clean-prose-surface"}">${innerDiffHtml}</div>${actionBarHtml}`;

  bindInlineScopeAndCancelEvents(ctx, frame, true);

  frame.querySelectorAll<HTMLButtonElement>("[data-inline-view]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const nextView = btn.dataset.inlineView as CandidateViewMode;
      if (nextView) {
        state.selectionResultView = nextView;
        render.renderCanvasPaper();
        render.renderInspector();
      }
    });
  });

  frame
    .querySelector<HTMLButtonElement>("[data-inline-accept]")
    ?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      actions.acceptSelectionCandidate(activeId);
    });

  frame
    .querySelector<HTMLButtonElement>("[data-try-stronger]")
    ?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      void actions.runTryStrongerRewrite();
    });

  return frame;
}

function bindInlineScopeAndCancelEvents(
  ctx: AppContext,
  frame: HTMLElement,
  autoRepolishOnScopeChange: boolean,
): void {
  const { state, runtime, actions, render } = ctx;

  frame.querySelectorAll<HTMLButtonElement>("[data-inline-scope]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const nextScope = btn.dataset.inlineScope as "sentence" | "paragraph" | "section";
      if (!nextScope || state.polishingSelection) return;
      const prevStart = state.selection?.startOffset;
      const prevEnd = state.selection?.endOffset;
      actions.expandSelectionTo(nextScope);
      const changed =
        state.selection?.startOffset !== prevStart || state.selection?.endOffset !== prevEnd;
      if (autoRepolishOnScopeChange && changed) {
        void actions.runPolishSelection();
      }
    });
  });

  frame.querySelector<HTMLButtonElement>("[data-inline-cancel]")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    runtime.selectionPolishSeq += 1;
    state.polishingSelection = false;
    actions.stopElapsedTimer();
    state.selectionResult = null;
    state.activeSuggestionCueTitle = null;
    actions.setActiveSelection(null, null);
    render.renderToolbar();
  });

  frame
    .querySelector<HTMLButtonElement>("[data-inline-dismiss]")
    ?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (state.activeSuggestionId) {
        actions.dismissSuggestion(state.activeSuggestionId);
        return;
      }
      state.selectionResult = null;
      state.activeSuggestionCueTitle = null;
      actions.setActiveSelection(null, null);
    });
}

function buildInlineDocSectionDiffElement(
  ctx: AppContext,
  section: IndexedSection,
  resSec: SectionRace,
  pick: SectionPick,
  cand: CandidateResult,
): HTMLElement {
  const { state, actions, render } = ctx;
  const diff = computeWordDiff(resSec.source_markdown, cand.markdown);
  const viewMode = state.docResultView;
  const frame = document.createElement("section");
  frame.className = `doc-inline-diff-frame ${pick === "ai_deslop" ? "is-crisp" : "is-steady"}`;
  frame.dataset.inlineDiffUi = "true";

  const bodyHtml =
    viewMode === "diff"
      ? `<div class="doc-inline-diff-body diff-surface">${diff.html}</div>`
      : `<div class="doc-inline-diff-body clean-prose-surface">${renderInlineMarkdownHtml(cand.markdown, ICONS.lock)}</div>`;

  frame.innerHTML = `
      <div class="doc-inline-diff-bar">
        <div class="doc-inline-diff-left">
          <span class="inline-diff-sec-name">${escapeHtml(section.heading)}</span>
          <div class="inline-diff-pills" role="group" aria-label="Choose section take">
            ${
              resSec.candidates.ai_deslop
                ? `<button type="button" class="inline-diff-pill ${pick === "ai_deslop" ? "active" : ""}" data-doc-inline-pick="ai_deslop">Full Rewrite</button>`
                : ""
            }
            ${
              resSec.candidates.v3_champion
                ? `<button type="button" class="inline-diff-pill ${pick === "v3_champion" ? "active" : ""}" data-doc-inline-pick="v3_champion">Light Edit</button>`
                : ""
            }
            <button type="button" class="inline-diff-pill" data-doc-inline-pick="original">Keep Original</button>
          </div>
          <span class="doc-inline-diff-delta">−${diff.stats.removedWords}w / +${diff.stats.addedWords}w</span>
        </div>
        <div class="doc-inline-diff-actions">
          <div class="inline-diff-pills" role="group" aria-label="Diff or clean preview">
            <button type="button" class="inline-diff-pill ${viewMode === "diff" ? "active" : ""}" data-doc-inline-view="diff">Changes</button>
            <button type="button" class="inline-diff-pill ${viewMode === "clean" ? "active" : ""}" data-doc-inline-view="clean">Preview</button>
          </div>
        </div>
      </div>
      ${bodyHtml}
    `;

  frame.querySelectorAll<HTMLButtonElement>("[data-doc-inline-pick]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const nextPick = btn.dataset.docInlinePick as SectionPick;
      if (nextPick) {
        actions.pickDocSectionCandidate(resSec.sec_idx, nextPick);
      }
    });
  });

  frame.querySelectorAll<HTMLButtonElement>("[data-doc-inline-view]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const nextView = btn.dataset.docInlineView as CandidateViewMode;
      if (nextView) {
        state.docResultView = nextView;
        render.renderCanvasPaper();
        render.renderInspector();
      }
    });
  });

  return frame;
}

function applyInlineCueMarksToPaper(ctx: AppContext): void {
  const { state, dom, actions } = ctx;
  const allSuggestions = actions.getAllSuggestions();
  if (allSuggestions.length === 0) return;

  const activeSev = state.suggestionsSeverityFilter;
  const activeSrc = state.suggestionsFilter;
  const visible = allSuggestions
    .filter((s) => (activeSev === "all" ? true : s.severity === activeSev))
    .filter((s) => {
      if (activeSrc === "agent") return Boolean(s.isAgent);
      if (activeSrc === "clarity") return !s.isAgent;
      return true;
    })
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);

  for (const s of visible) {
    const target = actions.resolveSuggestionTarget(s);
    if (
      !target.primaryBlock ||
      target.primaryBlock.type === "code" ||
      target.primaryBlock.isMermaid
    ) {
      continue;
    }
    const blockEl = dom.renderedPaperEl.querySelector<HTMLElement>(
      `[data-block-id="${target.primaryBlock.id}"]`,
    );
    if (!blockEl) continue;
    const contentEl = blockEl.querySelector<HTMLElement>(".md-block-content");
    if (!contentEl) continue;
    if (target.needles.length > 0) {
      actions.highlightCueInElement(contentEl, target.needles, s);
    }
  }

  dom.renderedPaperEl.querySelectorAll<HTMLElement>("mark.readout-cue-mark").forEach((mark) => {
    mark.addEventListener("click", (ev) => {
      const winSel = window.getSelection();
      if (winSel && !winSel.isCollapsed) return;
      ev.stopPropagation();
      const cueId = mark.dataset.cueId ?? "";
      if (cueId) actions.jumpToSuggestionById(cueId);
    });
  });
}

function highlightPartialBlock(
  ctx: AppContext,
  contentEl: HTMLElement,
  block: IndexedBlock,
  sel: ActiveSelection,
): void {
  const overlapStart = Math.max(block.startOffset, sel.startOffset);
  const overlapEnd = Math.min(block.endOffset, sel.endOffset);
  if (overlapEnd <= overlapStart) return;
  const rawOverlap = ctx.parsed.normalizedMarkdown.slice(overlapStart, overlapEnd);
  const plainHint = rawOffsetToPlainHint(block.raw, overlapStart - block.startOffset);
  applyInlineDomHighlight(contentEl, rawOverlap, plainHint);
}

export function renderNarrowSelectionBar(ctx: AppContext): void {
  const { state, dom, render } = ctx;
  const sel = state.selection;
  if (!sel) {
    dom.narrowSelectionBarEl.className = "narrow-selection-bar";
    dom.narrowSelectionBarEl.innerHTML = "";
    return;
  }
  dom.narrowSelectionBarEl.className = "narrow-selection-bar visible";
  dom.narrowSelectionBarEl.innerHTML = `
      <span style="font-size:12px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
        <strong style="color:var(--text-primary);">${escapeHtml(sel.label)}</strong> · ${countWords(sel.text)}w
      </span>
      <button class="btn btn-primary btn-sm" data-action="go-inspector">Refine Highlight →</button>
    `;
  dom.narrowSelectionBarEl
    .querySelector('[data-action="go-inspector"]')
    ?.addEventListener("click", () => {
      state.narrowPane = "inspector";
      dom.workspaceEl.dataset.activePane = "inspector";
      render.renderMobileTabs();
    });
}

export function renderFloatingPill(ctx: AppContext): void {
  const { state, dom, actions } = ctx;
  const pos = state.floatingPill;
  const sel = state.selection;
  if (!pos || !sel || state.selectionResult || state.polishingSelection) {
    dom.floatingPillHostEl.innerHTML = "";
    return;
  }

  const words = countWords(sel.text);
  const granLabel =
    sel.granularity === "section"
      ? "Section"
      : sel.granularity === "paragraph"
        ? "Paragraph"
        : "Sentence";
  const clampedX = Math.max(150, Math.min(window.innerWidth - 150, pos.x));
  const clampedY = Math.max(72, pos.y);

  dom.floatingPillHostEl.innerHTML = `
      <div class="floating-pill floating-pill-compact" style="left:${clampedX}px;top:${clampedY}px;" role="dialog" aria-label="Suggest rewrite for selection">
        <span class="floating-pill-tag">${escapeHtml(granLabel)} · ${words}w</span>
        <span class="floating-pill-sep" aria-hidden="true"></span>
        <button type="button" class="btn btn-primary btn-sm floating-pill-cta" data-action="quick-polish" ${state.polishingSelection ? "disabled" : ""}>
          <span>✦ Suggest Rewrite</span>
        </button>
      </div>
    `;

  dom.floatingPillHostEl
    .querySelector('[data-action="quick-polish"]')
    ?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      void actions.runPolishSelection();
    });
}
