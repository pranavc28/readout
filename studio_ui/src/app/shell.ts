import { ICONS, readoutLogoSvg } from "../icons";
import {
  createActiveSelection,
  extractDocTitle,
  normalizeNewlines,
  parseMarkdownDocument,
  resolveDomSelectionToMarkdown,
} from "../markdown";
import type { AdapterId } from "../types";
import type { AppContext } from "./context";
import { hasMeaningfulChange, isMultiLineDocumentPaste } from "./helpers";
import type { AppDomRefs, ReadoutState } from "./state";

export function buildShellDom(root: HTMLElement, state: ReadoutState): AppDomRefs {
  root.innerHTML = "";

  const toolbarEl = document.createElement("header");
  toolbarEl.className = "toolbar";

  const mobileTabsEl = document.createElement("div");
  mobileTabsEl.className = "mobile-pane-tabs";

  const workspaceEl = document.createElement("main");
  workspaceEl.className = "workspace";
  workspaceEl.dataset.activePane = state.narrowPane;

  // Left Canvas Pane
  const canvasPaneEl = document.createElement("section");
  canvasPaneEl.className = "canvas-pane";

  const readoutBarEl = document.createElement("div");
  readoutBarEl.className = "doc-readout-bar";

  const canvasBodyEl = document.createElement("div");
  canvasBodyEl.className = "canvas-body";

  // Calm Empty Launch Canvas (Stitch Screen 3 — zero pre-loaded sample RFC clutter)
  const emptyCanvasStageEl = document.createElement("div");
  emptyCanvasStageEl.className = "empty-canvas-stage";
  emptyCanvasStageEl.innerHTML = `
      <div class="empty-launch-shell">
        <div class="empty-launch-hero">
          <div class="empty-launch-emblem" aria-hidden="true">${readoutLogoSvg(44, "")}</div>
          <h1 class="empty-canvas-headline">Paste Markdown, drop a .md file, or route any chat draft straight here</h1>
          <p class="empty-canvas-tip">After drafting in chat, say &ldquo;Open that in Readout&rdquo; (or specify an audience like &ldquo;Open in Readout for PhD students in engineering&rdquo;).</p>
        </div>

        <div class="empty-canvas-card">
          <div class="empty-canvas-drop-hint">Drop your .md file to open in Readout</div>
          <textarea
            id="empty-canvas-textarea"
            class="empty-canvas-textarea"
            aria-label="Paste Markdown draft"
            spellcheck="false"
            placeholder="Paste your Markdown draft, RFC, architecture spec, or paper section here — or drop a .md file anywhere in this box..."
          ></textarea>
          <div class="empty-canvas-foot">
            <div class="empty-canvas-foot-left">
              <button type="button" class="btn btn-sm" id="empty-open-file-btn">
                ${ICONS.upload}
                <span>Choose .md file</span>
              </button>
              <span id="empty-word-hint">Multi-line paste auto-switches to Workbench</span>
            </div>
            <div class="empty-canvas-foot-right">
              <button type="button" class="btn btn-sm" id="empty-switch-view-btn" style="display:none;">
                Highlight View
              </button>
              <button type="button" class="btn btn-primary btn-sm" id="empty-start-review-btn" disabled>
                <span>Open in Workbench →</span>
              </button>
            </div>
          </div>
        </div>

        <div id="empty-audience-host" class="empty-audience-block"></div>
      </div>
    `;

  const emptyCanvasTextareaEl = emptyCanvasStageEl.querySelector<HTMLTextAreaElement>(
    "#empty-canvas-textarea",
  )!;
  const emptySwitchBtnEl = emptyCanvasStageEl.querySelector<HTMLButtonElement>(
    "#empty-switch-view-btn",
  )!;
  const emptyStartBtnEl = emptyCanvasStageEl.querySelector<HTMLButtonElement>(
    "#empty-start-review-btn",
  )!;
  const emptyWordHintEl = emptyCanvasStageEl.querySelector<HTMLElement>("#empty-word-hint")!;
  const emptyAudienceEl = emptyCanvasStageEl.querySelector<HTMLElement>("#empty-audience-host")!;

  const fileInputEl = document.createElement("input");
  fileInputEl.type = "file";
  fileInputEl.accept = ".md,.markdown,.txt,text/markdown,text/plain";
  fileInputEl.style.display = "none";

  const markdownWrapEl = document.createElement("div");
  markdownWrapEl.className = "canvas-markdown-wrap";

  const markdownEditorEl = document.createElement("textarea");
  markdownEditorEl.className = "markdown-editor";
  markdownEditorEl.spellcheck = false;
  markdownEditorEl.placeholder =
    "Paste your Markdown draft here, drop a .md file, or ask your agent to open a document in Readout...";
  markdownEditorEl.value = state.markdown;
  markdownWrapEl.appendChild(markdownEditorEl);

  const renderedScrollEl = document.createElement("div");
  renderedScrollEl.className = "canvas-rendered-scroll";

  const renderedPaperEl = document.createElement("article");
  renderedPaperEl.className = "rendered-paper";
  renderedScrollEl.appendChild(renderedPaperEl);

  canvasBodyEl.appendChild(emptyCanvasStageEl);
  canvasBodyEl.appendChild(markdownWrapEl);
  canvasBodyEl.appendChild(renderedScrollEl);

  const narrowSelectionBarEl = document.createElement("div");
  narrowSelectionBarEl.className = "narrow-selection-bar";

  canvasPaneEl.appendChild(readoutBarEl);
  canvasPaneEl.appendChild(canvasBodyEl);
  canvasPaneEl.appendChild(narrowSelectionBarEl);

  // Right Refine Pane
  const inspectorPane = document.createElement("aside");
  inspectorPane.className = "inspector-pane";

  const inspectorTabsEl = document.createElement("div");
  inspectorTabsEl.className = "inspector-tabs";

  const inspectorScrollEl = document.createElement("div");
  inspectorScrollEl.className = "inspector-scroll";

  inspectorPane.appendChild(inspectorTabsEl);
  inspectorPane.appendChild(inspectorScrollEl);

  workspaceEl.appendChild(canvasPaneEl);
  workspaceEl.appendChild(inspectorPane);

  const floatingPillHostEl = document.createElement("div");
  const scorecardHostEl = document.createElement("div");
  const settingsHostEl = document.createElement("div");
  const toastHostEl = document.createElement("div");

  root.appendChild(toolbarEl);
  root.appendChild(mobileTabsEl);
  root.appendChild(workspaceEl);
  root.appendChild(fileInputEl);
  root.appendChild(floatingPillHostEl);
  root.appendChild(scorecardHostEl);
  root.appendChild(settingsHostEl);
  root.appendChild(toastHostEl);

  return {
    toolbarEl,
    mobileTabsEl,
    workspaceEl,
    canvasPaneEl,
    readoutBarEl,
    canvasBodyEl,
    emptyCanvasStageEl,
    emptyCanvasTextareaEl,
    emptySwitchBtnEl,
    emptyStartBtnEl,
    emptyWordHintEl,
    emptyAudienceEl,
    fileInputEl,
    renderedScrollEl,
    renderedPaperEl,
    markdownWrapEl,
    markdownEditorEl,
    narrowSelectionBarEl,
    inspectorTabsEl,
    inspectorScrollEl,
    floatingPillHostEl,
    scorecardHostEl,
    settingsHostEl,
    toastHostEl,
  };
}

export function bindGlobalEvents(ctx: AppContext): void {
  const { dom, state, render, actions } = ctx;

  // Empty Writing Canvas typing & auto-switch on multi-line paste
  dom.emptyCanvasTextareaEl.addEventListener("input", () => {
    const next = normalizeNewlines(dom.emptyCanvasTextareaEl.value);
    const hadText = state.markdown.trim().length > 0;
    const hasText = next.trim().length > 0;
    state.markdown = next;
    if (state.sessionStats.editsAccepted === 0) {
      state.baselineMarkdown = next;
    }
    dom.markdownEditorEl.value = next;
    ctx.parsed = parseMarkdownDocument(next);
    if (hasText) {
      const extracted = extractDocTitle(next);
      if (extracted !== "Untitled Document" || state.title === "Untitled Draft") {
        state.title = extracted === "Untitled Document" ? "Untitled Draft" : extracted;
      }
    }
    actions.updateEmptyCanvasControls();
    render.renderReadoutBar();
    if (hadText !== hasText) {
      render.renderToolbar();
    }
  });

  dom.emptyCanvasTextareaEl.addEventListener("paste", (ev) => {
    const pasted = ev.clipboardData?.getData("text/plain") ?? "";
    const prevTrimmed = dom.emptyCanvasTextareaEl.value.trim();
    if (isMultiLineDocumentPaste(pasted) && prevTrimmed.length < 24) {
      requestAnimationFrame(() => {
        const next = normalizeNewlines(dom.emptyCanvasTextareaEl.value);
        if (next.trim()) {
          state.markdown = next;
          state.baselineMarkdown = next;
          state.sessionStats = { editsAccepted: 0, crispPicks: 0, steadyPicks: 0 };
          dom.markdownEditorEl.value = next;
          actions.exitEmptyCanvasToHighlightView(true);
        }
      });
    }
  });

  dom.emptySwitchBtnEl.addEventListener("click", () => {
    actions.exitEmptyCanvasToHighlightView(false);
  });

  dom.emptyStartBtnEl.addEventListener("click", () => {
    actions.exitEmptyCanvasToHighlightView(false);
  });

  dom.emptyCanvasStageEl.querySelector("#empty-open-file-btn")?.addEventListener("click", () => {
    dom.fileInputEl.value = "";
    dom.fileInputEl.click();
  });

  dom.fileInputEl.addEventListener("change", () => {
    const file = dom.fileInputEl.files?.[0];
    if (file) {
      void actions.handleDroppedOrSelectedFile(file);
    }
  });

  // Drag-and-drop .md file support across the entire left canvas pane
  let dragDepth = 0;
  const isFileDrag = (ev: DragEvent): boolean =>
    Boolean(ev.dataTransfer && Array.from(ev.dataTransfer.types).includes("Files"));

  dom.canvasPaneEl.addEventListener("dragenter", (ev) => {
    if (!isFileDrag(ev)) return;
    ev.preventDefault();
    dragDepth += 1;
    dom.emptyCanvasStageEl.classList.add("is-dragover");
  });

  dom.canvasPaneEl.addEventListener("dragover", (ev) => {
    if (!isFileDrag(ev)) return;
    ev.preventDefault();
    if (ev.dataTransfer) {
      ev.dataTransfer.dropEffect = "copy";
    }
  });

  dom.canvasPaneEl.addEventListener("dragleave", (ev) => {
    if (!isFileDrag(ev)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      dom.emptyCanvasStageEl.classList.remove("is-dragover");
    }
  });

  dom.canvasPaneEl.addEventListener("drop", (ev) => {
    if (!isFileDrag(ev)) return;
    ev.preventDefault();
    dragDepth = 0;
    dom.emptyCanvasStageEl.classList.remove("is-dragover");
    const file = ev.dataTransfer?.files?.[0];
    if (file) {
      void actions.handleDroppedOrSelectedFile(file);
    }
  });

  // Markdown editor live editing
  dom.markdownEditorEl.addEventListener("input", () => {
    const next = normalizeNewlines(dom.markdownEditorEl.value);
    const hadText = state.markdown.trim().length > 0;
    const hasText = next.trim().length > 0;
    state.markdown = next;
    dom.emptyCanvasTextareaEl.value = next;
    if (state.sessionStats.editsAccepted === 0) {
      state.baselineMarkdown = next;
    }
    ctx.parsed = parseMarkdownDocument(next);
    state.selection = null;
    state.docResult = null;
    state.floatingPill = null;
    render.renderFloatingPill();
    if (state.viewMode === "split") {
      render.renderCanvasPaper();
    }
    if (!hasText) {
      state.inspection = null;
      state.agentSuggestions = [];
    }
    if (hadText !== hasText) {
      render.renderToolbar();
    }
    render.renderReadoutBar();
    if (hasText) {
      actions.scheduleInspect();
    } else {
      render.renderInspector();
    }
  });

  // Detect pasting a brand-new document into the Markdown editor to reset baseline
  dom.markdownEditorEl.addEventListener("paste", (ev) => {
    const pasted = ev.clipboardData?.getData("text/plain") ?? "";
    const prevLen = state.markdown.length;
    const selLen = Math.abs(dom.markdownEditorEl.selectionEnd - dom.markdownEditorEl.selectionStart);
    const isFullReplace = pasted.length >= 120 && (prevLen < 80 || selLen >= prevLen * 0.6);
    if (isFullReplace) {
      requestAnimationFrame(() => {
        const next = normalizeNewlines(dom.markdownEditorEl.value);
        state.baselineMarkdown = next;
        state.sessionStats = { editsAccepted: 0, crispPicks: 0, steadyPicks: 0 };
        state.agentSuggestions = [];
        state.hasAutoFocusedSuggestions = false;
        state.title = extractDocTitle(next);
        render.renderToolbar();
        render.renderReadoutBar();
        actions.showToast("Baseline reset for pasted document");
      });
    }
  });

  // Drag-selection inside Markdown source textarea
  const handleTextareaSelect = (ev?: MouseEvent) => {
    const start = dom.markdownEditorEl.selectionStart;
    const end = dom.markdownEditorEl.selectionEnd;
    if (end - start < 2) {
      return;
    }
    const sel = createActiveSelection(state.markdown, start, end);
    if (!sel) return;
    actions.setActiveSelection(sel, ev ? { x: ev.clientX, y: ev.clientY - 12 } : null);
  };

  dom.markdownEditorEl.addEventListener("mouseup", (ev) => {
    requestAnimationFrame(() => handleTextareaSelect(ev));
  });
  dom.markdownEditorEl.addEventListener("keyup", (ev) => {
    if (ev.shiftKey) handleTextareaSelect();
  });

  // Drag-selection inside Rendered Markdown paper
  const handlePaperSelect = (ev?: MouseEvent) => {
    const domSel = window.getSelection();
    const resolved = resolveDomSelectionToMarkdown(domSel, dom.renderedPaperEl, ctx.parsed);
    if (!resolved) return;

    let pillPos: { x: number; y: number } | null = null;
    try {
      if (domSel && domSel.rangeCount > 0) {
        const rect = domSel.getRangeAt(0).getBoundingClientRect();
        if (rect.width > 0 || rect.height > 0) {
          const preferBelow = rect.bottom + 56 < window.innerHeight;
          pillPos = {
            x: Math.max(150, Math.min(window.innerWidth - 150, rect.left + rect.width / 2)),
            y: preferBelow ? rect.bottom + 10 : Math.max(68, rect.top - 48),
          };
        }
      }
    } catch {
      // Fallback to pointer coordinates
    }
    if (!pillPos && ev) {
      pillPos = {
        x: Math.max(150, Math.min(window.innerWidth - 150, ev.clientX)),
        y: Math.min(window.innerHeight - 56, ev.clientY + 14),
      };
    }

    try {
      domSel?.removeAllRanges();
    } catch {
      // Ignore
    }
    actions.setActiveSelection(resolved, pillPos);
  };

  dom.renderedPaperEl.addEventListener("mouseup", (ev) => {
    const target = ev.target as HTMLElement | null;
    if (target?.closest("button")) return;
    setTimeout(() => handlePaperSelect(ev), 0);
  });

  // Hide floating pill on scroll or outside click
  dom.renderedScrollEl.addEventListener("scroll", () => {
    if (state.floatingPill) {
      state.floatingPill = null;
      render.renderFloatingPill();
    }
  });

  document.addEventListener("mousedown", (ev) => {
    const target = ev.target as HTMLElement | null;
    if (state.floatingPill && !target?.closest(".floating-pill")) {
      state.floatingPill = null;
      render.renderFloatingPill();
    }
    if (state.moreMenuOpen && !target?.closest(".more-menu-wrap")) {
      state.moreMenuOpen = false;
      render.renderToolbar();
    }
    if (state.styleMenuOpen && !target?.closest(".style-menu-wrap")) {
      state.styleMenuOpen = false;
      render.renderToolbar();
    }
    if (state.gdocsMenuOpen && !target?.closest(".gdocs-menu-wrap")) {
      state.gdocsMenuOpen = false;
      render.renderToolbar();
    }
  });

  // Snappy Keyboard Shortcuts (1 / 2 / D / Esc / Cmd+Z)
  document.addEventListener("keydown", (ev) => {
    const activeEl = document.activeElement as HTMLElement | null;
    const tag = (activeEl?.tagName ?? "").toLowerCase();
    const isEditingField =
      tag === "textarea" ||
      tag === "input" ||
      tag === "select" ||
      Boolean(activeEl?.isContentEditable);

    if (ev.key === "Escape") {
      if (state.gdocsMenuOpen) {
        ev.preventDefault();
        state.gdocsMenuOpen = false;
        render.renderToolbar();
        return;
      }
      if (state.moreMenuOpen) {
        ev.preventDefault();
        state.moreMenuOpen = false;
        render.renderToolbar();
        return;
      }
      if (state.styleMenuOpen) {
        ev.preventDefault();
        state.styleMenuOpen = false;
        render.renderToolbar();
        return;
      }
      if (state.addingCustomAudienceFor !== null) {
        ev.preventDefault();
        state.addingCustomAudienceFor = null;
        state.customAudienceDraft = "";
        render.renderInspector();
        return;
      }
      if (state.scorecardOpen) {
        ev.preventDefault();
        actions.closeScorecardModal();
        return;
      }
      if (state.settingsOpen) {
        ev.preventDefault();
        state.settingsOpen = false;
        render.renderSettingsPopover();
        return;
      }
      if (state.floatingPill) {
        ev.preventDefault();
        state.floatingPill = null;
        render.renderFloatingPill();
        return;
      }
      if (!isEditingField && state.selection) {
        ev.preventDefault();
        actions.setActiveSelection(null, null);
        return;
      }
    }

    if (state.scorecardOpen || state.settingsOpen || isEditingField) {
      return;
    }

    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "z" && !ev.shiftKey) {
      if (state.undoStack.length > 0) {
        ev.preventDefault();
        actions.performUndo();
      }
      return;
    }

    if ((ev.metaKey || ev.ctrlKey) && ev.shiftKey && ev.key.toLowerCase() === "p") {
      if (state.markdown.trim()) {
        ev.preventDefault();
        void actions.runPolishFullDocument();
      }
      return;
    }

    if (ev.metaKey || ev.ctrlKey || ev.altKey) {
      return;
    }

    const lowerKey = ev.key.toLowerCase();

    if (state.inspectorTab === "refine" && state.selectionResult) {
      const cands = state.selectionResult.candidates;
      if (ev.key === "Enter") {
        const activeId: AdapterId = cands[state.narrowActiveCandidate]
          ? state.narrowActiveCandidate
          : (state.selectionResult.auto_winner ??
            (cands.v3_champion ? "v3_champion" : "ai_deslop"));
        const activeCand = cands[activeId];
        if (activeCand && hasMeaningfulChange(state.selectionResult.selection, activeCand.markdown)) {
          ev.preventDefault();
          actions.acceptSelectionCandidate(activeId);
        }
        return;
      }
      if (lowerKey === "1" && cands.ai_deslop) {
        ev.preventDefault();
        state.narrowActiveCandidate = "ai_deslop";
        render.renderCanvasPaper();
        render.renderInspector();
        return;
      }
      if (lowerKey === "2" && cands.v3_champion) {
        ev.preventDefault();
        state.narrowActiveCandidate = "v3_champion";
        render.renderCanvasPaper();
        render.renderInspector();
        return;
      }
      if (lowerKey === "d") {
        ev.preventDefault();
        state.selectionResultView = state.selectionResultView === "diff" ? "clean" : "diff";
        render.renderCanvasPaper();
        render.renderInspector();
        return;
      }
    } else if (state.inspectorTab === "document" && state.docResult) {
      const activeSec =
        state.docResult.sections.find((s) => s.sec_idx === state.docSelectedSecIdx) ??
        state.docResult.sections[0] ??
        null;
      if (activeSec) {
        if (lowerKey === "1" && activeSec.candidates.ai_deslop) {
          ev.preventDefault();
          actions.pickDocSectionCandidate(activeSec.sec_idx, "ai_deslop");
          return;
        }
        if (lowerKey === "2" && activeSec.candidates.v3_champion) {
          ev.preventDefault();
          actions.pickDocSectionCandidate(activeSec.sec_idx, "v3_champion");
          return;
        }
        if (lowerKey === "d") {
          ev.preventDefault();
          state.docResultView = state.docResultView === "diff" ? "clean" : "diff";
          render.renderCanvasPaper();
          render.renderInspector();
          return;
        }
      }
    }
  });
}
