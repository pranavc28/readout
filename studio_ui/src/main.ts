import "./styles.css";
import { ReadoutBridge } from "./bridge";
import { computeWordDiff, escapeHtml } from "./diff";
import {
  applyInlineDomHighlight,
  countWords,
  createActiveSelection,
  extractDocTitle,
  matchInspectSections,
  normalizeHeadingKey,
  normalizeNewlines,
  parseMarkdownDocument,
  rawOffsetToPlainHint,
  renderInlineMarkdownHtml,
  resolveDomSelectionToMarkdown,
  spliceMarkdown,
  type IndexedBlock,
  type IndexedSection,
  type ParsedDocument,
} from "./markdown";
import { FALLBACK_SAMPLE_RFC } from "./sample";
import type {
  ActiveSelection,
  AdapterId,
  CandidateResult,
  InspectResult,
  InspectSection,
  OpenReadoutPayload,
  PolishDocumentResult,
  PolishSelectionResult,
  ScorecardMetric,
  ScorecardResult,
  SectionRace,
  SelectionPolishMode,
  SessionStats,
  StatusResult,
  ThemeMode,
  UndoSnapshot,
  ViewMode,
} from "./types";

const TASTE_PRESETS = [
  "Tighter prose",
  "Direct engineering voice",
  "Staff-eng rigor",
  "Cut bullet soup",
  "Keep metrics verbatim",
  "Gentle copyedit",
  "Shorten by 30%",
] as const;

const AUDIENCE_OPTIONS = [
  "peer software engineers",
  "staff & principal engineers",
  "OSS contributors",
  "engineering leadership",
] as const;

const EDITORIAL_MODE_META: Record<
  AdapterId,
  {
    label: string;
    shortLabel: string;
    subtitle: string;
    hotkey: "1" | "2";
    checkpoint: string;
  }
> = {
  ai_deslop: {
    label: "Crisp Rewrite",
    shortLabel: "Crisp",
    subtitle: "Cuts filler, hedging, and bullet soup for direct voice",
    hotkey: "1",
    checkpoint: "ai_deslop_rpo",
  },
  v3_champion: {
    label: "Steady Edit",
    shortLabel: "Steady",
    subtitle: "Refines flow and clarity while keeping your structure intact",
    hotkey: "2",
    checkpoint: "v3_champion_rpo",
  },
};

const HIDDEN_INTERNAL_METRIC_IDS = new Set(["s_ai", "s_rfc", "s_adj", "s_ai_adj", "ai_signal"]);

type CandidateViewMode = "diff" | "clean";
type InspectorTab = "selection" | "document";
type NarrowPane = "canvas" | "inspector";
type SectionPick = AdapterId | "original";

interface ReadoutState {
  title: string;
  markdown: string;
  baselineMarkdown: string;
  draftId: string | undefined;
  viewMode: ViewMode;
  inspectorTab: InspectorTab;
  narrowPane: NarrowPane;
  theme: ThemeMode;

  status: StatusResult | null;
  statusError: string | null;
  inspection: InspectResult | null;
  inspectLoading: boolean;

  selection: ActiveSelection | null;
  userGuidance: string;
  selectedPresets: Set<string>;
  audience: string;
  selectionMode: SelectionPolishMode;
  includeContext: boolean;

  polishingSelection: boolean;
  polishingDoc: boolean;
  elapsedSeconds: number;
  errorBanner: string | null;

  selectionResult: PolishSelectionResult | null;
  selectionResultView: CandidateViewMode;
  narrowActiveCandidate: AdapterId;

  docResult: PolishDocumentResult | null;
  docSourceSnapshot: string;
  docSelectedSecIdx: number | null;
  docSectionPicks: Map<number, SectionPick>;
  docResultView: CandidateViewMode;
  docNarrowActiveCandidate: AdapterId;

  sessionStats: SessionStats;
  scorecardOpen: boolean;
  scorecardLoading: boolean;
  scorecardError: string | null;
  scorecardResult: ScorecardResult | null;

  undoStack: UndoSnapshot[];
  settingsOpen: boolean;
  showByokPlaintext: boolean;
  floatingPill: { x: number; y: number } | null;
  toastText: string | null;
}

function adapterLabel(id: AdapterId): string {
  return EDITORIAL_MODE_META[id].label;
}

function humanizeEditorialCopy(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/\bai_deslop_rpo\b/gi, "Crisp Rewrite")
    .replace(/\bai_deslop\b/gi, "Crisp Rewrite")
    .replace(/\bv3_champion_rpo\b/gi, "Steady Edit")
    .replace(/\bv3_champion\b/gi, "Steady Edit")
    .replace(/\bbest_of_2\b/gi, "Compare Both")
    .replace(/\bagent_tiebreak\b/gi, "Pick Your Favorite")
    .replace(/\bauto_accept\b/gi, "Recommended")
    .replace(/\bdet_pass\b/gi, "fidelity check")
    .replace(/\bS_ai\b/g, "AI phrasing")
    .replace(/\bS_rfc\b/g, "editorial restraint")
    .replace(/\bS_ai_adj\b/g, "voice score");
}

function formatWordDelta(sourceWords: number, candidateWords: number): string {
  const delta = candidateWords - sourceWords;
  if (delta === 0) return `${candidateWords}w (same)`;
  return `${candidateWords}w (${delta > 0 ? `+${delta}` : delta}w)`;
}

function deriveVoiceScore(insp: InspectResult): number {
  if (typeof insp.voice_directness === "number" && Number.isFinite(insp.voice_directness)) {
    return Math.max(0, Math.min(100, Math.round(insp.voice_directness)));
  }
  const slop = typeof insp.prose_slop === "number" ? insp.prose_slop : insp.overall_slop;
  return Math.max(0, Math.min(100, Math.round(100 / (1 + 0.55 * Math.max(0, slop)))));
}

class ReadoutApp {
  private root: HTMLElement;
  private bridge: ReadoutBridge;
  private state: ReadoutState;
  private parsed: ParsedDocument;

  // Persistent DOM references (updated granularly to preserve focus/scroll)
  private toolbarEl!: HTMLElement;
  private mobileTabsEl!: HTMLElement;
  private workspaceEl!: HTMLElement;
  private readoutBarEl!: HTMLElement;
  private canvasBodyEl!: HTMLElement;
  private renderedScrollEl!: HTMLElement;
  private renderedPaperEl!: HTMLElement;
  private markdownWrapEl!: HTMLElement;
  private markdownEditorEl!: HTMLTextAreaElement;
  private narrowSelectionBarEl!: HTMLElement;
  private inspectorTabsEl!: HTMLElement;
  private inspectorScrollEl!: HTMLElement;
  private floatingPillHostEl!: HTMLElement;
  private scorecardHostEl!: HTMLElement;
  private settingsHostEl!: HTMLElement;
  private toastHostEl!: HTMLElement;

  // Timers
  private inspectDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  private elapsedTimerInterval: ReturnType<typeof setInterval> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private inspectRequestSeq = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    const initialMd = normalizeNewlines(FALLBACK_SAMPLE_RFC.markdown);

    this.state = {
      title: FALLBACK_SAMPLE_RFC.title ?? extractDocTitle(initialMd),
      markdown: initialMd,
      baselineMarkdown: initialMd,
      draftId: undefined,
      viewMode: "rendered",
      inspectorTab: "selection",
      narrowPane: "canvas",
      theme: "light",

      status: null,
      statusError: null,
      inspection: null,
      inspectLoading: false,

      selection: null,
      userGuidance: "",
      selectedPresets: new Set<string>(),
      audience: AUDIENCE_OPTIONS[0],
      selectionMode: "best_of_2",
      includeContext: true,

      polishingSelection: false,
      polishingDoc: false,
      elapsedSeconds: 0,
      errorBanner: null,

      selectionResult: null,
      selectionResultView: "diff",
      narrowActiveCandidate: "ai_deslop",

      docResult: null,
      docSourceSnapshot: "",
      docSelectedSecIdx: null,
      docSectionPicks: new Map(),
      docResultView: "diff",
      docNarrowActiveCandidate: "ai_deslop",

      sessionStats: {
        editsAccepted: 0,
        crispPicks: 0,
        steadyPicks: 0,
      },
      scorecardOpen: false,
      scorecardLoading: false,
      scorecardError: null,
      scorecardResult: null,

      undoStack: [],
      settingsOpen: false,
      showByokPlaintext: false,
      floatingPill: null,
      toastText: null,
    };

    this.parsed = parseMarkdownDocument(this.state.markdown);

    this.bridge = new ReadoutBridge({
      onOpenPayload: (payload) => this.handleOpenPayload(payload),
      onToolInput: (args) => this.handleToolInput(args),
      onThemeChanged: (theme) => {
        this.state.theme = theme;
        this.renderSettingsPopover();
      },
    });
  }

  async mount(): Promise<void> {
    this.buildShellDom();
    this.bindGlobalEvents();
    this.renderAll();

    const mode = await this.bridge.init();
    this.state.theme = this.bridge.getSavedTheme();

    await this.refreshStatus();

    if (mode === "web") {
      try {
        const sample = await this.bridge.getSample();
        if (sample.markdown && this.state.undoStack.length === 0 && this.state.sessionStats.editsAccepted === 0) {
          this.loadDocument(sample.markdown, sample.title, sample.draft_id, false, true);
        }
      } catch {
        // Keep bundled fallback sample
      }
    }

    this.renderToolbar();
    this.renderInspector();
    void this.runInspectNow();
  }

  private buildShellDom(): void {
    this.root.innerHTML = "";

    this.toolbarEl = document.createElement("header");
    this.toolbarEl.className = "toolbar";

    this.mobileTabsEl = document.createElement("div");
    this.mobileTabsEl.className = "mobile-pane-tabs";

    this.workspaceEl = document.createElement("main");
    this.workspaceEl.className = "workspace";
    this.workspaceEl.dataset.activePane = this.state.narrowPane;

    // Left Canvas Pane
    const canvasPane = document.createElement("section");
    canvasPane.className = "canvas-pane";

    this.readoutBarEl = document.createElement("div");
    this.readoutBarEl.className = "doc-readout-bar";

    this.canvasBodyEl = document.createElement("div");
    this.canvasBodyEl.className = "canvas-body";

    this.markdownWrapEl = document.createElement("div");
    this.markdownWrapEl.className = "canvas-markdown-wrap";

    this.markdownEditorEl = document.createElement("textarea");
    this.markdownEditorEl.className = "markdown-editor";
    this.markdownEditorEl.spellcheck = false;
    this.markdownEditorEl.placeholder = "Paste or write Markdown here...";
    this.markdownEditorEl.value = this.state.markdown;
    this.markdownWrapEl.appendChild(this.markdownEditorEl);

    this.renderedScrollEl = document.createElement("div");
    this.renderedScrollEl.className = "canvas-rendered-scroll";

    this.renderedPaperEl = document.createElement("article");
    this.renderedPaperEl.className = "rendered-paper";
    this.renderedScrollEl.appendChild(this.renderedPaperEl);

    this.canvasBodyEl.appendChild(this.markdownWrapEl);
    this.canvasBodyEl.appendChild(this.renderedScrollEl);

    this.narrowSelectionBarEl = document.createElement("div");
    this.narrowSelectionBarEl.className = "narrow-selection-bar";

    canvasPane.appendChild(this.readoutBarEl);
    canvasPane.appendChild(this.canvasBodyEl);
    canvasPane.appendChild(this.narrowSelectionBarEl);

    // Right Refine Pane
    const inspectorPane = document.createElement("aside");
    inspectorPane.className = "inspector-pane";

    this.inspectorTabsEl = document.createElement("div");
    this.inspectorTabsEl.className = "inspector-tabs";

    this.inspectorScrollEl = document.createElement("div");
    this.inspectorScrollEl.className = "inspector-scroll";

    inspectorPane.appendChild(this.inspectorTabsEl);
    inspectorPane.appendChild(this.inspectorScrollEl);

    this.workspaceEl.appendChild(canvasPane);
    this.workspaceEl.appendChild(inspectorPane);

    this.floatingPillHostEl = document.createElement("div");
    this.scorecardHostEl = document.createElement("div");
    this.settingsHostEl = document.createElement("div");
    this.toastHostEl = document.createElement("div");

    this.root.appendChild(this.toolbarEl);
    this.root.appendChild(this.mobileTabsEl);
    this.root.appendChild(this.workspaceEl);
    this.root.appendChild(this.floatingPillHostEl);
    this.root.appendChild(this.scorecardHostEl);
    this.root.appendChild(this.settingsHostEl);
    this.root.appendChild(this.toastHostEl);
  }

  private bindGlobalEvents(): void {
    // Markdown editor live editing
    this.markdownEditorEl.addEventListener("input", () => {
      const next = normalizeNewlines(this.markdownEditorEl.value);
      this.state.markdown = next;
      // Keep baseline synced while user is pasting or preparing their initial draft
      if (this.state.sessionStats.editsAccepted === 0) {
        this.state.baselineMarkdown = next;
      }
      this.parsed = parseMarkdownDocument(next);
      this.state.selection = null;
      this.state.floatingPill = null;
      this.renderFloatingPill();
      if (this.state.viewMode === "split") {
        this.renderCanvasPaper();
      }
      this.renderReadoutBar();
      this.scheduleInspect();
    });

    // Detect pasting a brand-new document into the Markdown editor to reset baseline
    this.markdownEditorEl.addEventListener("paste", (ev) => {
      const pasted = ev.clipboardData?.getData("text/plain") ?? "";
      const prevLen = this.state.markdown.length;
      const selLen = Math.abs(this.markdownEditorEl.selectionEnd - this.markdownEditorEl.selectionStart);
      const isFullReplace =
        pasted.length >= 120 && (prevLen < 80 || selLen >= prevLen * 0.6);
      if (isFullReplace) {
        requestAnimationFrame(() => {
          const next = normalizeNewlines(this.markdownEditorEl.value);
          this.state.baselineMarkdown = next;
          this.state.sessionStats = { editsAccepted: 0, crispPicks: 0, steadyPicks: 0 };
          this.state.title = extractDocTitle(next);
          this.renderToolbar();
          this.renderReadoutBar();
          this.showToast("Baseline reset for pasted document");
        });
      }
    });

    // Drag-selection inside Markdown source textarea
    const handleTextareaSelect = (ev?: MouseEvent) => {
      const start = this.markdownEditorEl.selectionStart;
      const end = this.markdownEditorEl.selectionEnd;
      if (end - start < 2) {
        return;
      }
      const sel = createActiveSelection(this.state.markdown, start, end);
      if (!sel) return;
      this.setActiveSelection(sel, ev ? { x: ev.clientX, y: ev.clientY - 12 } : null);
    };

    this.markdownEditorEl.addEventListener("mouseup", (ev) => {
      requestAnimationFrame(() => handleTextareaSelect(ev));
    });
    this.markdownEditorEl.addEventListener("keyup", (ev) => {
      if (ev.shiftKey) handleTextareaSelect();
    });

    // Drag-selection inside Rendered Markdown paper
    const handlePaperSelect = (ev?: MouseEvent) => {
      const domSel = window.getSelection();
      const resolved = resolveDomSelectionToMarkdown(domSel, this.renderedPaperEl, this.parsed);
      if (!resolved) return;

      let pillPos: { x: number; y: number } | null = null;
      try {
        if (domSel && domSel.rangeCount > 0) {
          const rect = domSel.getRangeAt(0).getBoundingClientRect();
          if (rect.width > 0 || rect.height > 0) {
            pillPos = {
              x: Math.max(110, Math.min(window.innerWidth - 110, rect.left + rect.width / 2)),
              y: Math.max(58, rect.top - 10),
            };
          }
        }
      } catch {
        // Fallback to pointer coordinates
      }
      if (!pillPos && ev) {
        pillPos = {
          x: Math.max(110, Math.min(window.innerWidth - 110, ev.clientX)),
          y: Math.max(58, ev.clientY - 14),
        };
      }

      try {
        domSel?.removeAllRanges();
      } catch {
        // Ignore
      }
      this.setActiveSelection(resolved, pillPos);
    };

    this.renderedPaperEl.addEventListener("mouseup", (ev) => {
      const target = ev.target as HTMLElement | null;
      if (target?.closest("button")) return;
      setTimeout(() => handlePaperSelect(ev), 0);
    });

    // Hide floating pill on scroll or outside click
    this.renderedScrollEl.addEventListener("scroll", () => {
      if (this.state.floatingPill) {
        this.state.floatingPill = null;
        this.renderFloatingPill();
      }
    });

    document.addEventListener("mousedown", (ev) => {
      const target = ev.target as HTMLElement | null;
      if (this.state.floatingPill && !target?.closest(".floating-pill")) {
        this.state.floatingPill = null;
        this.renderFloatingPill();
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

      // Escape always closes active modal/popover first, else clears active selection
      if (ev.key === "Escape") {
        if (this.state.scorecardOpen) {
          ev.preventDefault();
          this.closeScorecardModal();
          return;
        }
        if (this.state.settingsOpen) {
          ev.preventDefault();
          this.state.settingsOpen = false;
          this.renderSettingsPopover();
          return;
        }
        if (this.state.floatingPill) {
          ev.preventDefault();
          this.state.floatingPill = null;
          this.renderFloatingPill();
          return;
        }
        if (!isEditingField && this.state.selection) {
          ev.preventDefault();
          this.setActiveSelection(null, null);
          return;
        }
      }

      // Skip all other shortcuts when modals are open or focus is in a form field
      if (this.state.scorecardOpen || this.state.settingsOpen || isEditingField) {
        return;
      }

      // Undo shortcut (Cmd/Ctrl+Z)
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "z" && !ev.shiftKey) {
        if (this.state.undoStack.length > 0) {
          ev.preventDefault();
          this.performUndo();
        }
        return;
      }

      if (ev.metaKey || ev.ctrlKey || ev.altKey) {
        return;
      }

      // Candidate comparison hotkeys: 1 (Crisp Rewrite), 2 (Steady Edit), D (Diff/Clean toggle)
      const lowerKey = ev.key.toLowerCase();

      if (this.state.inspectorTab === "selection" && this.state.selectionResult) {
        const cands = this.state.selectionResult.candidates;
        if (lowerKey === "1" && cands.ai_deslop) {
          ev.preventDefault();
          this.acceptSelectionCandidate("ai_deslop");
          return;
        }
        if (lowerKey === "2" && cands.v3_champion) {
          ev.preventDefault();
          this.acceptSelectionCandidate("v3_champion");
          return;
        }
        if (lowerKey === "d") {
          ev.preventDefault();
          this.state.selectionResultView =
            this.state.selectionResultView === "diff" ? "clean" : "diff";
          this.renderInspector();
          return;
        }
      } else if (this.state.inspectorTab === "document" && this.state.docResult) {
        const activeSec =
          this.state.docResult.sections.find((s) => s.sec_idx === this.state.docSelectedSecIdx) ??
          this.state.docResult.sections[0] ??
          null;
        if (activeSec) {
          if (lowerKey === "1" && activeSec.candidates.ai_deslop) {
            ev.preventDefault();
            this.pickDocSectionCandidate(activeSec.sec_idx, "ai_deslop");
            return;
          }
          if (lowerKey === "2" && activeSec.candidates.v3_champion) {
            ev.preventDefault();
            this.pickDocSectionCandidate(activeSec.sec_idx, "v3_champion");
            return;
          }
          if (lowerKey === "d") {
            ev.preventDefault();
            this.state.docResultView = this.state.docResultView === "diff" ? "clean" : "diff";
            this.renderInspector();
            return;
          }
        }
      }
    });
  }

  // ========================================================================
  // MCP Tool Input / Result Handlers
  // ========================================================================

  private handleToolInput(args: Record<string, unknown>): void {
    const md = typeof args.markdown === "string" ? args.markdown : undefined;
    const title = typeof args.title === "string" ? args.title : undefined;
    const draftId = typeof args.draft_id === "string" ? args.draft_id : undefined;
    if (md && md.trim()) {
      this.loadDocument(md, title, draftId, false, true);
    } else if (title) {
      this.state.title = title;
      this.renderToolbar();
    }
  }

  private handleOpenPayload(payload: OpenReadoutPayload): void {
    if (payload.status) {
      this.state.status = payload.status;
      this.state.statusError = null;
    }
    if (typeof payload.markdown === "string" && payload.markdown.trim()) {
      this.loadDocument(payload.markdown, payload.title, payload.draft_id, false, true);
    } else {
      if (payload.title) this.state.title = payload.title;
      if (payload.draft_id) this.state.draftId = payload.draft_id;
    }
    if (payload.inspection) {
      this.state.inspection = payload.inspection;
    } else if (payload.markdown) {
      void this.runInspectNow();
    }
    this.renderAll();
  }

  private loadDocument(
    markdown: string,
    title?: string,
    draftId?: string,
    pushUndo = true,
    resetBaseline = true,
  ): void {
    const normalized = normalizeNewlines(markdown);
    if (pushUndo && this.state.markdown !== normalized) {
      this.pushUndo("Before loading document");
    }
    this.state.markdown = normalized;
    if (resetBaseline) {
      this.state.baselineMarkdown = normalized;
      this.state.sessionStats = {
        editsAccepted: 0,
        crispPicks: 0,
        steadyPicks: 0,
      };
      this.state.scorecardResult = null;
    }
    this.state.title = title?.trim() || extractDocTitle(normalized);
    if (draftId !== undefined) this.state.draftId = draftId;
    this.state.selection = null;
    this.state.selectionResult = null;
    this.state.docResult = null;
    this.state.errorBanner = null;
    this.state.floatingPill = null;
    this.parsed = parseMarkdownDocument(normalized);
    if (this.markdownEditorEl) {
      this.markdownEditorEl.value = normalized;
    }
    this.renderAll();
    void this.runInspectNow();
  }

  // ========================================================================
  // State Transitions & Actions
  // ========================================================================

  private pushUndo(description: string): void {
    this.state.undoStack.push({
      markdown: this.state.markdown,
      title: this.state.title,
      timestamp: Date.now(),
      description,
      sessionStats: { ...this.state.sessionStats },
    });
    if (this.state.undoStack.length > 30) {
      this.state.undoStack.shift();
    }
  }

  private performUndo(): void {
    const prev = this.state.undoStack.pop();
    if (!prev) return;
    this.state.markdown = prev.markdown;
    this.state.title = prev.title;
    this.state.sessionStats = { ...prev.sessionStats };
    this.state.selection = null;
    this.state.selectionResult = null;
    this.state.floatingPill = null;
    this.parsed = parseMarkdownDocument(prev.markdown);
    this.markdownEditorEl.value = prev.markdown;
    this.renderAll();
    this.scheduleInspect(120);
    this.showToast(`Undid edit (${prev.description})`);
    void this.saveDraftQuietly();
  }

  private setActiveSelection(
    selection: ActiveSelection | null,
    pillPos: { x: number; y: number } | null = null,
  ): void {
    this.state.selection = selection;
    this.state.floatingPill = selection ? pillPos : null;
    this.state.errorBanner = null;
    if (selection && this.state.selectionResult?.selection !== selection.text) {
      this.state.selectionResult = null;
    }
    if (selection) {
      this.state.inspectorTab = "selection";
    }
    this.renderCanvasPaper();
    this.renderNarrowSelectionBar();
    this.renderFloatingPill();
    this.renderInspector();
    this.renderMobileTabs();
  }

  private selectBlock(block: IndexedBlock): void {
    const sel = createActiveSelection(this.state.markdown, block.startOffset, block.endOffset, {
      granularity: block.type === "heading" && block.depth === 2 ? "phrase" : "paragraph",
      label: `${block.type[0].toUpperCase()}${block.type.slice(1)} block`,
      secIdx: block.secIdx,
      blockId: block.id,
    });
    this.setActiveSelection(sel, null);
    this.focusTasteComposerIfDesktop();
  }

  private selectSection(section: IndexedSection): void {
    const sel = createActiveSelection(this.state.markdown, section.startOffset, section.endOffset, {
      granularity: "section",
      label: `Section: ${section.heading}`,
      secIdx: section.secIdx,
    });
    this.setActiveSelection(sel, null);
    this.focusTasteComposerIfDesktop();
  }

  private focusTasteComposerIfDesktop(): void {
    if (window.innerWidth > 900) {
      requestAnimationFrame(() => {
        const ta = this.inspectorScrollEl.querySelector<HTMLTextAreaElement>("#taste-guidance-input");
        ta?.focus();
      });
    }
  }

  private async refreshStatus(): Promise<void> {
    try {
      this.state.status = await this.bridge.getStatus();
      this.state.statusError = null;
    } catch (err) {
      this.state.status = null;
      this.state.statusError = err instanceof Error ? err.message : "Status unavailable";
    }
    this.renderToolbar();
  }

  private scheduleInspect(delayMs = 450): void {
    if (this.inspectDebounceTimer !== null) {
      clearTimeout(this.inspectDebounceTimer);
    }
    this.inspectDebounceTimer = setTimeout(() => {
      this.inspectDebounceTimer = null;
      void this.runInspectNow();
    }, delayMs);
  }

  private async runInspectNow(): Promise<void> {
    const reqId = ++this.inspectRequestSeq;
    this.state.inspectLoading = true;
    this.renderReadoutBar();
    try {
      const result = await this.bridge.inspectDocument(this.state.markdown);
      if (reqId !== this.inspectRequestSeq) return;
      this.state.inspection = result;
    } catch {
      if (reqId !== this.inspectRequestSeq) return;
      // Leave previous inspection or show clean word count gracefully
    } finally {
      if (reqId === this.inspectRequestSeq) {
        this.state.inspectLoading = false;
        this.renderReadoutBar();
        this.renderCanvasPaper();
      }
    }
  }

  private startElapsedTimer(): void {
    this.stopElapsedTimer();
    const startedAt = performance.now();
    this.state.elapsedSeconds = 0;
    this.elapsedTimerInterval = setInterval(() => {
      this.state.elapsedSeconds = (performance.now() - startedAt) / 1000;
      const timerNodes = this.root.querySelectorAll<HTMLElement>(".elapsed-timer");
      const text = `${this.state.elapsedSeconds.toFixed(1)}s`;
      timerNodes.forEach((el) => {
        el.textContent = text;
      });
    }, 100);
  }

  private stopElapsedTimer(): void {
    if (this.elapsedTimerInterval !== null) {
      clearInterval(this.elapsedTimerInterval);
      this.elapsedTimerInterval = null;
    }
  }

  private async runPolishSelection(): Promise<void> {
    const sel = this.state.selection;
    if (!sel || this.state.polishingSelection || this.state.polishingDoc) return;

    this.state.floatingPill = null;
    this.renderFloatingPill();
    this.state.errorBanner = null;
    this.state.polishingSelection = true;
    this.state.inspectorTab = "selection";
    this.state.narrowPane = "inspector";
    this.workspaceEl.dataset.activePane = this.state.narrowPane;
    this.startElapsedTimer();
    this.renderMobileTabs();
    this.renderToolbar();
    this.renderInspector();

    try {
      const result = await this.bridge.polishSelection({
        selection: sel.text,
        surrounding_before: this.state.includeContext ? sel.surroundingBefore : undefined,
        surrounding_after: this.state.includeContext ? sel.surroundingAfter : undefined,
        doc_title: this.state.title,
        user_guidance: this.state.userGuidance.trim() || undefined,
        taste_presets: Array.from(this.state.selectedPresets),
        audience: this.state.audience,
        mode: this.state.selectionMode,
        det_retry: true,
      });

      this.state.selectionResult = result;
      this.state.narrowActiveCandidate =
        result.auto_winner ?? (result.candidates.ai_deslop ? "ai_deslop" : "v3_champion");
      this.updateWorkspaceWidthClass();
    } catch (err) {
      this.state.errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      this.state.polishingSelection = false;
      this.stopElapsedTimer();
      this.renderToolbar();
      this.renderInspector();
      this.renderMobileTabs();
    }
  }

  private async runPolishFullDocument(): Promise<void> {
    if (!this.state.markdown.trim() || this.state.polishingDoc || this.state.polishingSelection) return;

    this.state.floatingPill = null;
    this.renderFloatingPill();
    this.state.errorBanner = null;
    this.state.polishingDoc = true;
    this.state.inspectorTab = "document";
    this.state.narrowPane = "inspector";
    this.workspaceEl.dataset.activePane = this.state.narrowPane;
    this.startElapsedTimer();
    this.renderToolbar();
    this.renderMobileTabs();
    this.renderInspector();

    const snapshot = this.state.markdown;
    try {
      const result = await this.bridge.polishDocument({
        markdown: snapshot,
        mode: "best_of_2",
        user_guidance: this.state.userGuidance.trim() || undefined,
        taste_presets: Array.from(this.state.selectedPresets),
        audience: this.state.audience,
        det_retry: true,
      });

      this.state.docResult = result;
      this.state.docSourceSnapshot = snapshot;
      this.state.docSectionPicks = new Map<number, SectionPick>();

      let firstTiebreak: number | null = null;
      for (const sec of result.sections) {
        const isTiebreak = this.isSectionTiebreak(sec);
        if (isTiebreak && firstTiebreak === null) {
          firstTiebreak = sec.sec_idx;
        }
        const defaultPick = this.defaultPickForSection(sec);
        this.state.docSectionPicks.set(sec.sec_idx, defaultPick);
      }

      this.state.docSelectedSecIdx =
        firstTiebreak ?? (result.sections.length > 0 ? result.sections[0].sec_idx : null);
      this.updateWorkspaceWidthClass();
      this.showToast(`Full-doc polish ready in ${result.wall_latency_s.toFixed(1)}s`);
    } catch (err) {
      this.state.errorBanner = err instanceof Error ? err.message : String(err);
    } finally {
      this.state.polishingDoc = false;
      this.stopElapsedTimer();
      this.renderToolbar();
      this.renderInspector();
      this.renderMobileTabs();
    }
  }

  private acceptSelectionCandidate(adapter: AdapterId): void {
    const sel = this.state.selection;
    const cand = this.state.selectionResult?.candidates[adapter];
    if (!sel || !cand) return;

    const label = adapterLabel(adapter);
    this.pushUndo(`Accepted ${label} on ${sel.granularity}`);

    const spliced = spliceMarkdown(this.state.markdown, sel.startOffset, sel.endOffset, cand.markdown);
    this.state.markdown = spliced.markdown;
    this.parsed = parseMarkdownDocument(spliced.markdown);
    this.markdownEditorEl.value = spliced.markdown;
    this.state.title = extractDocTitle(spliced.markdown);

    this.state.sessionStats.editsAccepted += 1;
    if (adapter === "ai_deslop") {
      this.state.sessionStats.crispPicks += 1;
    } else {
      this.state.sessionStats.steadyPicks += 1;
    }

    this.state.selection = createActiveSelection(spliced.markdown, spliced.newStart, spliced.newEnd, {
      granularity: sel.granularity,
      label: `Updated (${label})`,
    });
    this.state.selectionResult = null;
    this.updateWorkspaceWidthClass();

    this.renderAll();
    this.showToast(`Applied ${label}`);
    this.scheduleInspect(80);
    void this.saveDraftQuietly();
  }

  private pickDocSectionCandidate(secIdx: number, pick: SectionPick): void {
    this.state.docSectionPicks.set(secIdx, pick);
    this.renderInspector();
    const label = pick === "original" ? "Original" : adapterLabel(pick);
    this.showToast(`Section ${secIdx + 1} set to ${label}`);
  }

  private applyAllDocumentPicks(): void {
    const docRes = this.state.docResult;
    if (!docRes) return;

    this.pushUndo("Applied Full-Doc polish");

    let hasCustomOverride = false;
    let crispDelta = 0;
    let steadyDelta = 0;

    for (const sec of docRes.sections) {
      const picked = this.state.docSectionPicks.get(sec.sec_idx) ?? this.defaultPickForSection(sec);
      if (picked === "ai_deslop") crispDelta += 1;
      else if (picked === "v3_champion") steadyDelta += 1;

      const serverWinner = this.serverDefaultWinner(sec);
      if (picked && picked !== serverWinner) {
        hasCustomOverride = true;
      }
    }

    let finalMarkdown = normalizeNewlines(docRes.rewritten_markdown || this.state.docSourceSnapshot);

    if (hasCustomOverride && docRes.sections.length > 0) {
      finalMarkdown = this.reconstructMarkdownWithPicks(finalMarkdown, docRes.sections);
    }

    this.state.markdown = finalMarkdown;
    this.state.title = extractDocTitle(finalMarkdown);
    this.parsed = parseMarkdownDocument(finalMarkdown);
    this.markdownEditorEl.value = finalMarkdown;

    if (crispDelta + steadyDelta > 0) {
      this.state.sessionStats.crispPicks += crispDelta;
      this.state.sessionStats.steadyPicks += steadyDelta;
      this.state.sessionStats.editsAccepted += crispDelta + steadyDelta;
    } else if (finalMarkdown !== this.state.docSourceSnapshot) {
      this.state.sessionStats.editsAccepted += 1;
    }

    this.state.selection = null;
    this.state.selectionResult = null;
    this.state.docResult = null;
    this.state.inspectorTab = "selection";
    this.updateWorkspaceWidthClass();

    this.renderAll();
    this.showToast("Applied full-document polish — click Finish & Scorecard to view impact");
    this.scheduleInspect(80);
    void this.saveDraftQuietly();
  }

  private reconstructMarkdownWithPicks(baseMarkdown: string, sections: SectionRace[]): string {
    const parsedOut = parseMarkdownDocument(baseMarkdown);

    if (parsedOut.sections.length === 0 && sections.length === 1) {
      const only = sections[0];
      const pick = this.state.docSectionPicks.get(only.sec_idx);
      if (pick === "original") return normalizeNewlines(only.source_markdown).trim() + "\n";
      if (pick && only.candidates[pick]) {
        return normalizeNewlines(only.candidates[pick]!.markdown).trim() + "\n";
      }
      return baseMarkdown;
    }

    const replacements: Array<{ start: number; end: number; text: string }> = [];

    for (const sec of sections) {
      const pick = this.state.docSectionPicks.get(sec.sec_idx);
      if (!pick) continue;

      let chosenText = "";
      if (pick === "original") {
        chosenText = normalizeNewlines(sec.source_markdown).trim();
      } else {
        const cand = sec.candidates[pick];
        if (!cand) continue;
        chosenText = normalizeNewlines(cand.markdown).trim();
      }

      const normKey = normalizeHeadingKey(sec.heading);
      const matched =
        parsedOut.sections.find((s) => s.normalizedHeading === normKey) ??
        parsedOut.sections[sec.sec_idx];

      if (matched) {
        const outHasHeading = /^##\s+/m.test(chosenText);
        if (!outHasHeading && sec.heading && !sec.heading.startsWith("#")) {
          chosenText = `## ${sec.heading}\n\n${chosenText}`;
        }
        replacements.push({
          start: matched.startOffset,
          end: matched.endOffset,
          text: chosenText,
        });
      }
    }

    if (replacements.length === 0) return baseMarkdown;

    replacements.sort((a, b) => b.start - a.start);
    let result = parsedOut.normalizedMarkdown;
    for (const rep of replacements) {
      result = `${result.slice(0, rep.start)}${rep.text}${result.slice(rep.end)}`;
    }
    return result;
  }

  private async openScorecardModal(): Promise<void> {
    this.state.scorecardOpen = true;
    this.state.scorecardLoading = true;
    this.state.scorecardError = null;
    this.state.settingsOpen = false;
    this.state.floatingPill = null;
    this.renderFloatingPill();
    this.renderSettingsPopover();
    this.renderScorecardModal();

    try {
      const result = await this.bridge.computeScorecard(
        this.state.baselineMarkdown,
        this.state.markdown,
        {
          edits_accepted: this.state.sessionStats.editsAccepted,
          crisp_picks: this.state.sessionStats.crispPicks,
          steady_picks: this.state.sessionStats.steadyPicks,
        },
      );
      this.state.scorecardResult = result;
      this.state.scorecardError = null;
    } catch (err) {
      this.state.scorecardResult = null;
      this.state.scorecardError = err instanceof Error ? err.message : String(err);
    } finally {
      this.state.scorecardLoading = false;
      this.renderScorecardModal();
    }
  }

  private closeScorecardModal(): void {
    this.state.scorecardOpen = false;
    this.renderScorecardModal();
  }

  private async handleSendScorecardToChat(): Promise<void> {
    const sc = this.state.scorecardResult;
    if (!sc) return;

    const h = sc.headline;
    const voiceDelta =
      h.voice_boost_pct > 0
        ? `+${h.voice_boost_pct.toFixed(1)}%`
        : `${h.voice_boost_pct.toFixed(1)}%`;
    const slopDelta =
      h.prose_slop_before === 0 && h.prose_slop_after === 0
        ? "Already clean"
        : h.slop_reduction_pct >= 0
          ? `-${h.slop_reduction_pct.toFixed(1)}%`
          : `+${Math.abs(h.slop_reduction_pct).toFixed(1)}%`;

    const summaryLines = [
      `### Readout Polish Summary — ${this.state.title || "Polished Document"}`,
      "",
      `- **Voice Directness:** ${h.voice_directness_before.toFixed(1)} → ${h.voice_directness_after.toFixed(1)} / 100 (${voiceDelta})`,
      `- **Prose Slop:** ${h.prose_slop_before.toFixed(2)} → ${h.prose_slop_after.toFixed(2)} (${slopDelta})`,
      `- **Fidelity Gate:** ${h.fidelity_pass ? "PASS" : "CHECK"} (${h.structured_blocks_preserved} structured blocks preserved)`,
      `- **Session Edits:** ${h.edits_accepted} accepted (${h.crisp_picks} Crisp Rewrite · ${h.steady_picks} Steady Edit)`,
      "",
      sc.markdown_table,
      "",
      "#### Polished Document",
      "",
      "```markdown",
      this.state.markdown.trim(),
      "```",
    ];

    try {
      await this.bridge.sendToChat(summaryLines.join("\n"));
      this.showToast("Sent scorecard & polished document to chat");
    } catch (err) {
      this.showToast(`Send failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async saveDraftQuietly(): Promise<void> {
    try {
      const saved = await this.bridge.saveDraft({
        draft_id: this.state.draftId,
        title: this.state.title,
        markdown: this.state.markdown,
      });
      if (saved.draft_id) {
        this.state.draftId = saved.draft_id;
      }
    } catch {
      // Non-fatal in offline/preview mode
    }
  }

  private async handleAttachToChat(): Promise<void> {
    const sel = this.state.selection;
    if (!sel) {
      this.showToast("Highlight text first to attach to chat");
      return;
    }
    try {
      let candidatesSummary: string | undefined;
      if (this.state.selectionResult) {
        const r = this.state.selectionResult;
        const winnerLabel = r.auto_winner ? adapterLabel(r.auto_winner) : "Compare Both";
        const parts = [
          `**Readout Comparison:** ${r.needs_tiebreak ? "Ready for your pick" : `Recommended: ${winnerLabel}`}`,
        ];
        if (r.candidates.ai_deslop) {
          parts.push(
            `- **Crisp Rewrite**: ${r.candidates.ai_deslop.det_pass ? "Pass" : "Check"}, ${r.candidates.ai_deslop.words}w`,
          );
        }
        if (r.candidates.v3_champion) {
          parts.push(
            `- **Steady Edit**: ${r.candidates.v3_champion.det_pass ? "Pass" : "Check"}, ${r.candidates.v3_champion.words}w`,
          );
        }
        candidatesSummary = parts.join("\n");
      }

      await this.bridge.attachHighlightToChat({
        title: this.state.title,
        selection: sel.text,
        granularity: sel.granularity,
        guidance: this.state.userGuidance,
        presets: Array.from(this.state.selectedPresets),
        audience: this.state.audience,
        candidatesSummary,
      });
      this.showToast("Attached highlighted excerpt + taste note to chat");
    } catch (err) {
      this.showToast(`Attach failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async handleSendToChat(): Promise<void> {
    const sel = this.state.selection;
    const lines: string[] = [];
    if (sel) {
      lines.push(`Please review this highlighted ${sel.granularity} from "${this.state.title}":`);
      lines.push("", "```markdown", sel.text, "```");
    } else {
      lines.push(`Please help me refine "${this.state.title}" (${countWords(this.state.markdown)} words).`);
    }
    if (this.state.userGuidance.trim()) {
      lines.push("", `Taste & constraints: ${this.state.userGuidance.trim()}`);
    }
    if (this.state.selectedPresets.size > 0) {
      lines.push(`Presets: ${Array.from(this.state.selectedPresets).join(", ")}`);
    }
    try {
      await this.bridge.sendToChat(lines.join("\n"));
      this.showToast("Sent highlight & notes to chat");
    } catch (err) {
      this.showToast(`Send failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async copyTextToClipboard(text: string, successLabel: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.showToast(successLabel);
    } catch {
      const tmp = document.createElement("textarea");
      tmp.value = text;
      tmp.style.position = "fixed";
      tmp.style.opacity = "0";
      document.body.appendChild(tmp);
      tmp.select();
      try {
        document.execCommand("copy");
        this.showToast(successLabel);
      } catch {
        this.showToast("Clipboard blocked — use Download .md instead");
      }
      tmp.remove();
    }
  }

  private showToast(message: string): void {
    this.state.toastText = message;
    this.renderToast();
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.state.toastText = null;
      this.renderToast();
    }, 3000);
  }

  private updateWorkspaceWidthClass(): void {
    const hasSideBySide =
      (this.state.inspectorTab === "selection" && Boolean(this.state.selectionResult)) ||
      (this.state.inspectorTab === "document" && Boolean(this.state.docResult));
    this.workspaceEl.classList.toggle("wide-inspector", hasSideBySide);
  }

  // ========================================================================
  // Helpers for Section Comparisons & Status
  // ========================================================================

  private isSectionTiebreak(sec: SectionRace): boolean {
    if (sec.needs_agent_tiebreak === true) return true;
    const dec = (sec.mcp_decision || "").toLowerCase();
    return dec.includes("tiebreak") || sec.winner === null;
  }

  private serverDefaultWinner(sec: SectionRace): SectionPick {
    if (sec.winner === "ai_deslop" || sec.winner === "v3_champion") return sec.winner;
    if (sec.candidates.ai_deslop?.det_pass && !sec.candidates.v3_champion?.det_pass) return "ai_deslop";
    if (sec.candidates.v3_champion?.det_pass && !sec.candidates.ai_deslop?.det_pass) return "v3_champion";
    if (sec.candidates.ai_deslop && sec.candidates.v3_champion) {
      return sec.candidates.ai_deslop.prose_slop <= sec.candidates.v3_champion.prose_slop
        ? "ai_deslop"
        : "v3_champion";
    }
    if (sec.candidates.ai_deslop) return "ai_deslop";
    if (sec.candidates.v3_champion) return "v3_champion";
    return "original";
  }

  private defaultPickForSection(sec: SectionRace): SectionPick {
    return this.serverDefaultWinner(sec);
  }

  private computeStatusBadge(): { state: "ready" | "byok" | "warn" | "offline"; label: string } {
    const mode = this.bridge.getMode();
    const hasByok = Boolean(this.bridge.getByokKey());
    const st = this.state.status;

    if (mode === "mcp") {
      if (st?.tinker_ready === false || st?.ready === false) {
        return { state: "warn", label: "Key Needed" };
      }
      return { state: "ready", label: "Connected" };
    }

    if (hasByok) {
      return { state: "byok", label: "BYOK Active" };
    }

    if (st) {
      const serverReady =
        st.ready === true ||
        st.tinker_ready === true ||
        st.tinker_configured === true ||
        st.has_server_key === true ||
        st.server_key_configured === true ||
        st.has_api_key === true;
      if (serverReady) {
        return { state: "ready", label: "Ready" };
      }
      if (st.byok_supported) {
        return { state: "warn", label: "Add API Key" };
      }
      return { state: "warn", label: st.status || "Read-Only" };
    }

    if (this.state.statusError) {
      return { state: "offline", label: "Local Preview" };
    }
    return { state: "warn", label: "Connecting…" };
  }

  // ========================================================================
  // Granular Renderers
  // ========================================================================

  private renderAll(): void {
    this.updateWorkspaceWidthClass();
    this.renderToolbar();
    this.renderMobileTabs();
    this.renderReadoutBar();
    this.renderCanvasLayout();
    this.renderCanvasPaper();
    this.renderNarrowSelectionBar();
    this.renderInspector();
    this.renderFloatingPill();
    this.renderScorecardModal();
    this.renderSettingsPopover();
    this.renderToast();
  }

  private renderToolbar(): void {
    const badge = this.computeStatusBadge();
    const busy = this.state.polishingSelection || this.state.polishingDoc;
    const undoCount = this.state.undoStack.length;
    const editsCount = this.state.sessionStats.editsAccepted;

    this.toolbarEl.innerHTML = `
      <div class="toolbar-left">
        <div class="brand-group">
          <span class="brand-mark" aria-hidden="true">R</span>
          <span class="brand-name">Readout</span>
        </div>
        <button class="status-pill" data-action="open-settings" data-state="${badge.state}" title="Connection & API key settings">
          <span class="status-dot"></span>
          <span>${escapeHtml(badge.label)}</span>
        </button>
        <input
          class="doc-title-input"
          type="text"
          value="${escapeHtml(this.state.title)}"
          aria-label="Document title"
          placeholder="Document title"
        />
      </div>

      <div class="toolbar-center">
        <div class="segmented" role="tablist" aria-label="Document view mode">
          <button class="segmented-btn ${this.state.viewMode === "rendered" ? "active" : ""}" data-view="rendered">Rendered</button>
          <button class="segmented-btn ${this.state.viewMode === "markdown" ? "active" : ""}" data-view="markdown">Markdown</button>
          <button class="segmented-btn ${this.state.viewMode === "split" ? "active" : ""}" data-view="split">Split</button>
        </div>
      </div>

      <div class="toolbar-right">
        <button class="btn btn-sm hide-xs" data-action="load-sample" ${busy ? "disabled" : ""} title="Load sample RFC">
          Sample RFC
        </button>
        <button class="btn btn-primary btn-sm" data-action="polish-doc" ${busy ? "disabled" : ""} title="Compare Crisp Rewrite & Steady Edit across all sections">
          ${
            this.state.polishingDoc
              ? `<span class="spinner"></span><span>Polishing… <span class="elapsed-timer">${this.state.elapsedSeconds.toFixed(1)}s</span></span>`
              : `<span>✦ Polish Full Doc</span>`
          }
        </button>
        <button
          class="btn btn-sm ${editsCount > 0 ? "btn-scorecard-ready" : ""}"
          data-action="open-scorecard"
          title="View Slop & Voice Improvement Scorecard"
        >
          <span>Finish &amp; Scorecard</span>
          ${editsCount > 0 ? `<span class="btn-badge">${editsCount}</span>` : ""}
        </button>
        <button class="btn btn-sm" data-action="undo" ${undoCount === 0 ? "disabled" : ""} title="Undo last edit (Cmd/Ctrl+Z)">
          Undo ${undoCount > 0 ? `<span class="btn-badge">${undoCount}</span>` : ""}
        </button>
        <button class="btn btn-sm hide-xs" data-action="copy-md" title="Copy polished Markdown">Copy</button>
        <button class="btn btn-sm hide-xs" data-action="export-md" title="Download readout-polished.md">Export .md</button>
        <button class="btn btn-sm" data-action="open-settings" title="Readout settings">⚙</button>
      </div>
    `;

    const titleInput = this.toolbarEl.querySelector<HTMLInputElement>(".doc-title-input");
    titleInput?.addEventListener("input", () => {
      this.state.title = titleInput.value;
    });

    this.toolbarEl.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextView = btn.dataset.view as ViewMode;
        if (nextView && nextView !== this.state.viewMode) {
          this.state.viewMode = nextView;
          this.renderToolbar();
          this.renderCanvasLayout();
          if (nextView !== "markdown") this.renderCanvasPaper();
        }
      });
    });

    this.toolbarEl.querySelector('[data-action="load-sample"]')?.addEventListener("click", async () => {
      const sample = await this.bridge.getSample();
      this.loadDocument(sample.markdown, sample.title, sample.draft_id, true, true);
      this.showToast("Loaded Sample RFC");
    });

    this.toolbarEl.querySelector('[data-action="polish-doc"]')?.addEventListener("click", () => {
      void this.runPolishFullDocument();
    });

    this.toolbarEl.querySelector('[data-action="open-scorecard"]')?.addEventListener("click", () => {
      void this.openScorecardModal();
    });

    this.toolbarEl.querySelector('[data-action="undo"]')?.addEventListener("click", () => {
      this.performUndo();
    });

    this.toolbarEl.querySelector('[data-action="copy-md"]')?.addEventListener("click", () => {
      void this.copyTextToClipboard(this.state.markdown, "Copied polished Markdown to clipboard");
    });

    this.toolbarEl.querySelector('[data-action="export-md"]')?.addEventListener("click", () => {
      void this.bridge.exportMarkdownFile("readout-polished.md", this.state.markdown);
      this.showToast("Downloaded readout-polished.md");
    });

    this.toolbarEl.querySelectorAll('[data-action="open-settings"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.settingsOpen = !this.state.settingsOpen;
        this.renderSettingsPopover();
      });
    });
  }

  private renderMobileTabs(): void {
    const refineLabel = this.state.selection
      ? `Refine · ${this.state.selection.granularity}`
      : this.state.docResult
        ? "Full-Doc Review"
        : "Refine Selection";

    this.mobileTabsEl.innerHTML = `
      <button class="mobile-pane-tab ${this.state.narrowPane === "canvas" ? "active" : ""}" data-pane="canvas">
        Document
      </button>
      <button class="mobile-pane-tab ${this.state.narrowPane === "inspector" ? "active" : ""}" data-pane="inspector">
        ${escapeHtml(refineLabel)}
        ${this.state.selection || this.state.selectionResult || this.state.docResult ? `<span class="btn-badge">•</span>` : ""}
      </button>
    `;

    this.mobileTabsEl.querySelectorAll<HTMLButtonElement>("[data-pane]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.narrowPane = btn.dataset.pane as NarrowPane;
        this.workspaceEl.dataset.activePane = this.state.narrowPane;
        this.renderMobileTabs();
      });
    });
  }

  private renderReadoutBar(): void {
    const insp = this.state.inspection;
    const totalWords = insp?.total_words ?? countWords(this.state.markdown);
    const edits = this.state.sessionStats.editsAccepted;

    let voicePillHtml = `<span class="pill-badge neutral">${this.state.inspectLoading ? "Scoring…" : "Voice —"}</span>`;
    if (insp) {
      const voice = deriveVoiceScore(insp);
      const tone = voice >= 80 ? "clean" : voice >= 55 ? "warm" : "danger";
      voicePillHtml = `<span class="pill-badge ${tone}" title="Directness and clarity of prose (0–100)">Voice ${voice}/100</span>`;
    }

    const rightNoteHtml =
      edits > 0
        ? `<button class="btn btn-ghost btn-sm" data-action="bar-scorecard">${edits} edit${edits === 1 ? "" : "s"} accepted · View Scorecard →</button>`
        : `<span class="readout-session-note hide-xs">Highlight any passage to refine</span>`;

    this.readoutBarEl.innerHTML = `
      <div class="readout-metrics">
        <span class="readout-metric-item"><strong>${totalWords.toLocaleString()}</strong> words</span>
        ${voicePillHtml}
      </div>
      <div>${rightNoteHtml}</div>
    `;

    this.readoutBarEl.querySelector('[data-action="bar-scorecard"]')?.addEventListener("click", () => {
      void this.openScorecardModal();
    });
  }

  private renderCanvasLayout(): void {
    const mode = this.state.viewMode;
    this.canvasBodyEl.className = `canvas-body view-${mode}`;
    this.markdownWrapEl.style.display = mode === "rendered" ? "none" : "flex";
    this.renderedScrollEl.style.display = mode === "markdown" ? "none" : "block";
  }

  private renderCanvasPaper(): void {
    if (this.state.viewMode === "markdown") return;

    const sel = this.state.selection;
    const matchedInspect = matchInspectSections(this.parsed.sections, this.state.inspection?.sections);
    const sectionByHeadingBlock = new Map<number, IndexedSection>();
    for (const sec of this.parsed.sections) {
      sectionByHeadingBlock.set(sec.headingBlockId, sec);
    }

    const frag = document.createDocumentFragment();

    for (const block of this.parsed.blocks) {
      const wrapper = document.createElement("div");
      wrapper.className = "md-block";
      wrapper.dataset.blockId = String(block.id);
      wrapper.dataset.start = String(block.startOffset);
      wrapper.dataset.end = String(block.endOffset);

      const isFullyCovered =
        sel !== null && sel.startOffset <= block.startOffset && sel.endOffset >= block.endOffset;
      const isPartiallyCovered =
        sel !== null &&
        !isFullyCovered &&
        sel.startOffset < block.endOffset &&
        sel.endOffset > block.startOffset;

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

        // Show subtle plain-English "Tighten" tag ONLY when this section has prose slop > 0
        const inspSec: InspectSection | undefined = matchedInspect.get(sectionInfo.secIdx);
        if (inspSec && inspSec.prose_slop > 0) {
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
          this.selectSection(sectionInfo);
        });
        actionsDiv.appendChild(selectSecBtn);

        headerRow.appendChild(contentDiv);
        headerRow.appendChild(actionsDiv);
        wrapper.appendChild(headerRow);

        if (isPartiallyCovered && sel) {
          this.highlightPartialBlock(contentDiv, block, sel);
        }
      } else {
        if (block.type !== "hr") {
          const gutterBtn = document.createElement("button");
          gutterBtn.type = "button";
          gutterBtn.className = "block-gutter-btn";
          gutterBtn.textContent = "¶";
          gutterBtn.title = `Select ${block.type} block`;
          gutterBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            this.selectBlock(block);
          });
          wrapper.appendChild(gutterBtn);
        }

        const contentDiv = document.createElement("div");
        contentDiv.className = "md-block-content";
        contentDiv.innerHTML = block.html;
        wrapper.appendChild(contentDiv);

        if (isPartiallyCovered && sel) {
          this.highlightPartialBlock(contentDiv, block, sel);
        }
      }

      frag.appendChild(wrapper);
    }

    this.renderedPaperEl.innerHTML = "";
    this.renderedPaperEl.appendChild(frag);
  }

  private highlightPartialBlock(
    contentEl: HTMLElement,
    block: IndexedBlock,
    sel: ActiveSelection,
  ): void {
    const overlapStart = Math.max(block.startOffset, sel.startOffset);
    const overlapEnd = Math.min(block.endOffset, sel.endOffset);
    if (overlapEnd <= overlapStart) return;
    const rawOverlap = this.parsed.normalizedMarkdown.slice(overlapStart, overlapEnd);
    const plainHint = rawOffsetToPlainHint(block.raw, overlapStart - block.startOffset);
    applyInlineDomHighlight(contentEl, rawOverlap, plainHint);
  }

  private renderNarrowSelectionBar(): void {
    const sel = this.state.selection;
    if (!sel) {
      this.narrowSelectionBarEl.className = "narrow-selection-bar";
      this.narrowSelectionBarEl.innerHTML = "";
      return;
    }
    this.narrowSelectionBarEl.className = "narrow-selection-bar visible";
    this.narrowSelectionBarEl.innerHTML = `
      <span style="font-size:12px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
        <strong style="color:var(--text-primary);">${escapeHtml(sel.label)}</strong> · ${countWords(sel.text)}w
      </span>
      <button class="btn btn-primary btn-sm" data-action="go-inspector">Refine Highlight →</button>
    `;
    this.narrowSelectionBarEl
      .querySelector('[data-action="go-inspector"]')
      ?.addEventListener("click", () => {
        this.state.narrowPane = "inspector";
        this.workspaceEl.dataset.activePane = "inspector";
        this.renderMobileTabs();
      });
  }

  private renderFloatingPill(): void {
    const pos = this.state.floatingPill;
    if (!pos || !this.state.selection) {
      this.floatingPillHostEl.innerHTML = "";
      return;
    }

    this.floatingPillHostEl.innerHTML = `
      <div class="floating-pill" style="left:${pos.x}px;top:${pos.y}px;">
        <span data-action="quick-polish" style="display:inline-flex;align-items:center;gap:5px;">✦ Refine Selection</span>
        <span style="opacity:0.38;">|</span>
        <span data-action="add-taste" style="opacity:0.9;font-weight:500;">+ Taste note</span>
      </div>
    `;

    this.floatingPillHostEl.querySelector('[data-action="quick-polish"]')?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      void this.runPolishSelection();
    });

    this.floatingPillHostEl.querySelector('[data-action="add-taste"]')?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.state.floatingPill = null;
      this.renderFloatingPill();
      this.state.inspectorTab = "selection";
      this.state.narrowPane = "inspector";
      this.workspaceEl.dataset.activePane = "inspector";
      this.renderMobileTabs();
      this.renderInspector();
      requestAnimationFrame(() => {
        const ta = this.inspectorScrollEl.querySelector<HTMLTextAreaElement>("#taste-guidance-input");
        ta?.focus();
      });
    });
  }

  // ========================================================================
  // Right Refine Drawer
  // ========================================================================

  private renderInspector(): void {
    const docRes = this.state.docResult;
    const tiebreakCount = docRes ? docRes.sections.filter((s) => this.isSectionTiebreak(s)).length : 0;

    this.inspectorTabsEl.innerHTML = `
      <button class="inspector-tab ${this.state.inspectorTab === "selection" ? "active" : ""}" data-tab="selection">
        Refine Selection
        ${this.state.selection ? `<span class="btn-badge">${countWords(this.state.selection.text)}w</span>` : ""}
      </button>
      <button class="inspector-tab ${this.state.inspectorTab === "document" ? "active" : ""}" data-tab="document">
        Full-Doc Review
        ${
          docRes
            ? `<span class="btn-badge">${tiebreakCount > 0 ? `${tiebreakCount} pick` : `${docRes.sections.length}`}</span>`
            : ""
        }
      </button>
    `;

    this.inspectorTabsEl.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.inspectorTab = btn.dataset.tab as InspectorTab;
        this.updateWorkspaceWidthClass();
        this.renderInspector();
      });
    });

    if (this.state.inspectorTab === "document") {
      this.renderDocumentQueueInspector();
    } else {
      this.renderSelectionInspector();
    }
  }

  private renderSelectionInspector(): void {
    const sel = this.state.selection;
    const caps = this.bridge.getHostCapabilities();
    const busy = this.state.polishingSelection || this.state.polishingDoc;

    // 1. Active Selection Card (or quick-start guide)
    const selectionCardHtml = sel
      ? `
        <div class="card">
          <div class="card-header">
            <span class="card-title">
              Active Highlight
              <span class="pill-badge info">${escapeHtml(sel.granularity)}</span>
              <span class="pill-badge neutral">${countWords(sel.text)}w</span>
            </span>
            <button class="btn btn-ghost btn-sm" data-action="clear-selection">Clear</button>
          </div>
          <div class="selection-preview">${escapeHtml(sel.text)}</div>
        </div>
      `
      : `
        <div class="empty-selection-box">
          <h3>Highlight anything to refine with Readout</h3>
          <ol class="empty-selection-steps">
            <li><strong>Drag-select</strong> any phrase or sentence in Rendered or Markdown view.</li>
            <li><strong>Click <code>¶</code></strong> in the left margin to select a full paragraph or list.</li>
            <li><strong>Click <code>Select section</code></strong> on any <code>##</code> heading to refine an entire section.</li>
          </ol>
          ${
            this.parsed.sections.length > 0
              ? `<button class="btn btn-sm" data-action="select-top-tighten" style="align-self:flex-start;">Jump to section to tighten →</button>`
              : ""
          }
        </div>
      `;

    // 2. Taste & Context Composer
    const chipsHtml = TASTE_PRESETS.map((preset) => {
      const active = this.state.selectedPresets.has(preset);
      return `<button type="button" class="preset-chip ${active ? "active" : ""}" data-preset="${escapeHtml(preset)}">${escapeHtml(preset)}</button>`;
    }).join("");

    const audienceOptsHtml = AUDIENCE_OPTIONS.map(
      (aud) => `<option value="${escapeHtml(aud)}" ${this.state.audience === aud ? "selected" : ""}>${escapeHtml(aud)}</option>`,
    ).join("");

    const hostActionsHtml =
      caps.canUpdateModelContext || caps.canSendMessage
        ? `
          <div class="host-actions-row">
            ${
              caps.canUpdateModelContext
                ? `<button class="btn btn-sm" data-action="attach-chat" ${!sel ? "disabled" : ""}>Attach Highlight to Chat</button>`
                : ""
            }
            ${
              caps.canSendMessage
                ? `<button class="btn btn-sm" data-action="send-chat">Send to Chat</button>`
                : ""
            }
          </div>
        `
        : "";

    const composerHtml = `
      <div class="card">
        <div class="card-header">
          <span class="card-title">Taste &amp; Notes</span>
          ${
            this.state.userGuidance.trim() || this.state.selectedPresets.size > 0
              ? `<button class="btn btn-ghost btn-sm" data-action="clear-taste">Reset notes</button>`
              : ""
          }
        </div>
        <textarea
          id="taste-guidance-input"
          class="taste-textarea"
          placeholder="Add your taste, constraints, or editorial notes for Readout… (e.g., &quot;Make this punchier for Staff Engineers&quot;, &quot;Remove salesy framing, keep exact numbers&quot;, &quot;Turn bullet soup into 2 crisp paragraphs&quot;)"
        >${escapeHtml(this.state.userGuidance)}</textarea>

        <div class="preset-chips" role="group" aria-label="Taste presets">
          ${chipsHtml}
        </div>

        <div class="controls-grid">
          <label class="field-label">
            Audience
            <select class="field-select" id="audience-select">${audienceOptsHtml}</select>
          </label>
          <label class="field-label">
            Editorial Mode
            <select class="field-select" id="mode-select">
              <option value="best_of_2" ${this.state.selectionMode === "best_of_2" ? "selected" : ""}>Compare Both (Recommended)</option>
              <option value="ai_deslop" ${this.state.selectionMode === "ai_deslop" ? "selected" : ""}>Crisp Rewrite — stronger de-slop</option>
              <option value="v3_champion" ${this.state.selectionMode === "v3_champion" ? "selected" : ""}>Steady Edit — lighter touch</option>
            </select>
          </label>
        </div>

        <label class="checkbox-row">
          <input type="checkbox" id="context-checkbox" ${this.state.includeContext ? "checked" : ""} />
          <span>Pass surrounding context (read-only)</span>
        </label>

        <div class="cta-row">
          <button class="btn btn-primary btn-lg btn-full" data-action="run-polish-selection" ${!sel || busy ? "disabled" : ""}>
            ${
              this.state.polishingSelection
                ? `<span class="spinner"></span><span>Generating rewrites… <span class="elapsed-timer">${this.state.elapsedSeconds.toFixed(1)}s</span></span>`
                : `<span>✦ Polish Highlight</span>`
            }
          </button>
          ${hostActionsHtml}
        </div>
      </div>
    `;

    // 3. Error banner if any
    const errorHtml = this.state.errorBanner
      ? `
        <div class="decision-banner error">
          <div class="decision-banner-head">
            <span>Polish request failed</span>
            <button class="btn btn-ghost btn-sm" data-action="dismiss-error">✕</button>
          </div>
          <div class="decision-banner-reason">${escapeHtml(this.state.errorBanner)}</div>
        </div>
      `
      : "";

    // 4. Candidate Comparison Panel
    const resultsHtml = this.state.selectionResult
      ? this.buildSelectionResultsHtml(this.state.selectionResult)
      : "";

    this.inspectorScrollEl.innerHTML = `${selectionCardHtml}${composerHtml}${errorHtml}${resultsHtml}`;
    this.bindSelectionInspectorEvents();
  }

  private buildSelectionResultsHtml(res: PolishSelectionResult): string {
    const simPct = Math.round((res.pair_similarity ?? 0) * 100);
    const bannerClass = res.needs_tiebreak ? "tiebreak" : "auto";
    const bannerTitle = res.needs_tiebreak
      ? "Compare Both — Pick Your Favorite"
      : res.auto_winner
        ? `Recommended: ${adapterLabel(res.auto_winner)}`
        : "Rewrite Ready";

    const entries = this.orderedCandidates(res.candidates);
    const isPair = entries.length > 1;
    const sourceWords = countWords(res.selection);

    const narrowTabsHtml = isPair
      ? `
        <div class="candidate-tabs-bar">
          ${entries
            .map(([id, cand]) => {
              const meta = EDITORIAL_MODE_META[id];
              const active = this.state.narrowActiveCandidate === id;
              return `
                <button class="candidate-tab-btn ${active ? "active" : ""}" data-narrow-cand="${id}">
                  <span><kbd class="kbd-badge">${meta.hotkey}</kbd> ${escapeHtml(meta.label)}</span>
                  <span class="pill-badge ${cand.det_pass ? "clean" : "danger"}">${cand.det_pass ? "Pass" : "Check"}</span>
                </button>
              `;
            })
            .join("")}
        </div>
      `
      : "";

    const cardsHtml = entries
      .map(([id, cand]) => {
        const meta = EDITORIAL_MODE_META[id];
        return this.buildCandidateCardHtml({
          adapterId: id,
          cand,
          sourceText: res.selection,
          sourceWords,
          viewMode: this.state.selectionResultView,
          isRecommended: res.auto_winner === id,
          isPicked: false,
          hiddenOnNarrow: isPair && this.state.narrowActiveCandidate !== id,
          actionAttr: `data-accept-selection="${id}"`,
          actionLabel: `Use ${meta.label} (${meta.hotkey})`,
        });
      })
      .join("");

    const engineRows = entries
      .map(([id, cand]) => {
        const meta = EDITORIAL_MODE_META[id];
        return `<div>${escapeHtml(meta.label)} → <strong>${meta.checkpoint}</strong> · slop ${cand.prose_slop.toFixed(2)} · ${cand.latency_s.toFixed(1)}s${cand.retry_triggered ? " · fidelity retry" : ""}</div>`;
      })
      .join("");

    return `
      <div class="decision-banner ${bannerClass}">
        <div class="decision-banner-head">
          <span>${escapeHtml(bannerTitle)}</span>
          <span class="pill-badge neutral">${res.latency_s.toFixed(1)}s</span>
        </div>
        <div class="decision-banner-reason">${escapeHtml(humanizeEditorialCopy(res.reason) || "Compare options below and pick the version that fits your voice.")}</div>
      </div>

      <div class="results-toolbar">
        <div class="segmented" role="tablist" aria-label="Candidate preview mode">
          <button class="segmented-btn ${this.state.selectionResultView === "diff" ? "active" : ""}" data-sel-res-view="diff">Diff View</button>
          <button class="segmented-btn ${this.state.selectionResultView === "clean" ? "active" : ""}" data-sel-res-view="clean">Clean View</button>
        </div>
        <button class="btn btn-sm" data-action="refine-again">↻ Refine Note</button>
      </div>

      ${narrowTabsHtml}

      <div class="candidates-grid ${isPair ? "" : "single-candidate"}">
        ${cardsHtml}
      </div>

      <div class="shortcut-hint" aria-label="Keyboard shortcuts">
        <span>Shortcuts:</span>
        ${res.candidates.ai_deslop ? `<span class="shortcut-hint-item"><kbd class="kbd-badge">1</kbd> Crisp</span>` : ""}
        ${res.candidates.v3_champion ? `<span class="shortcut-hint-item"><kbd class="kbd-badge">2</kbd> Steady</span>` : ""}
        <span class="shortcut-hint-item"><kbd class="kbd-badge">D</kbd> Diff</span>
      </div>

      <details class="engine-details">
        <summary>Engine details</summary>
        <div class="engine-details-body">
          ${engineRows}
          ${isPair ? `<div>Pair agreement: ${simPct}% · Wall latency: ${res.latency_s.toFixed(1)}s</div>` : ""}
        </div>
      </details>
    `;
  }

  private buildCandidateCardHtml(opts: {
    adapterId: AdapterId;
    cand: CandidateResult;
    sourceText: string;
    sourceWords: number;
    viewMode: CandidateViewMode;
    isRecommended: boolean;
    isPicked: boolean;
    hiddenOnNarrow: boolean;
    actionAttr: string;
    actionLabel: string;
  }): string {
    const {
      adapterId,
      cand,
      sourceText,
      sourceWords,
      viewMode,
      isRecommended,
      isPicked,
      hiddenOnNarrow,
      actionAttr,
      actionLabel,
    } = opts;
    const meta = EDITORIAL_MODE_META[adapterId];
    const diff = computeWordDiff(sourceText, cand.markdown);
    const bodyHtml =
      viewMode === "diff"
        ? `<div class="diff-surface">${diff.html}</div>`
        : `<div class="clean-prose-surface">${renderInlineMarkdownHtml(cand.markdown)}</div>`;

    const cardClasses = [
      "candidate-card",
      isRecommended ? "is-recommended" : "",
      isPicked ? "is-picked" : "",
      hiddenOnNarrow ? "hidden-on-narrow" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const wordDeltaStr = formatWordDelta(sourceWords, cand.words);

    return `
      <div class="${cardClasses}">
        <div class="candidate-head">
          <div class="candidate-title-row">
            <span class="candidate-title-group">
              <span class="candidate-title-main">${escapeHtml(meta.label)}</span>
              <kbd class="kbd-badge" title="Press ${meta.hotkey} to choose ${escapeHtml(meta.label)}">${meta.hotkey}</kbd>
            </span>
            <span style="display:inline-flex;gap:4px;align-items:center;">
              ${isRecommended ? `<span class="pill-badge clean">★ Best</span>` : ""}
              <span class="pill-badge ${cand.det_pass ? "clean" : "danger"}">${cand.det_pass ? "Pass" : "Check"}</span>
            </span>
          </div>
          <div class="candidate-subtitle">${escapeHtml(meta.subtitle)}</div>
          <div class="candidate-meta">
            <span>${escapeHtml(wordDeltaStr)}</span>
            <span>·</span>
            <span style="color:var(--text-success);">+${diff.stats.addedWords}</span>/<span style="color:var(--text-danger);">-${diff.stats.removedWords}</span>
          </div>
        </div>

        <div class="candidate-body">${bodyHtml}</div>

        ${
          cand.blockers.length > 0
            ? `<div class="candidate-issues"><strong>Fidelity check:</strong> ${escapeHtml(cand.blockers.join(", "))}</div>`
            : ""
        }
        ${
          cand.warnings.length > 0
            ? `<div class="candidate-warnings"><strong>Notes:</strong> ${escapeHtml(cand.warnings.join(", "))}</div>`
            : ""
        }

        <div class="candidate-foot">
          <button class="btn ${isPicked ? "btn-success" : isRecommended ? "btn-primary" : ""} btn-sm btn-full" ${actionAttr}>
            ${escapeHtml(actionLabel)}
          </button>
        </div>
      </div>
    `;
  }

  private bindSelectionInspectorEvents(): void {
    this.inspectorScrollEl
      .querySelector('[data-action="clear-selection"]')
      ?.addEventListener("click", () => {
        this.setActiveSelection(null, null);
      });

    this.inspectorScrollEl
      .querySelector('[data-action="select-top-tighten"]')
      ?.addEventListener("click", () => {
        const matched = matchInspectSections(this.parsed.sections, this.state.inspection?.sections);
        let bestSec = this.parsed.sections[0];
        let bestSlop = -1;
        for (const sec of this.parsed.sections) {
          const score = matched.get(sec.secIdx)?.prose_slop ?? 0;
          if (score > bestSlop) {
            bestSlop = score;
            bestSec = sec;
          }
        }
        if (bestSec) {
          this.selectSection(bestSec);
          const el = this.renderedPaperEl.querySelector<HTMLElement>(
            `[data-block-id="${bestSec.headingBlockId}"]`,
          );
          el?.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });

    const tasteInput = this.inspectorScrollEl.querySelector<HTMLTextAreaElement>("#taste-guidance-input");
    tasteInput?.addEventListener("input", () => {
      this.state.userGuidance = tasteInput.value;
    });

    this.inspectorScrollEl
      .querySelector('[data-action="clear-taste"]')
      ?.addEventListener("click", () => {
        this.state.userGuidance = "";
        this.state.selectedPresets.clear();
        this.renderInspector();
      });

    this.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-preset]").forEach((chip) => {
      chip.addEventListener("click", () => {
        const preset = chip.dataset.preset ?? "";
        if (!preset) return;
        if (this.state.selectedPresets.has(preset)) {
          this.state.selectedPresets.delete(preset);
          chip.classList.remove("active");
        } else {
          this.state.selectedPresets.add(preset);
          chip.classList.add("active");
        }
      });
    });

    const audSelect = this.inspectorScrollEl.querySelector<HTMLSelectElement>("#audience-select");
    audSelect?.addEventListener("change", () => {
      this.state.audience = audSelect.value;
    });

    const modeSelect = this.inspectorScrollEl.querySelector<HTMLSelectElement>("#mode-select");
    modeSelect?.addEventListener("change", () => {
      this.state.selectionMode = modeSelect.value as SelectionPolishMode;
    });

    const ctxCheckbox = this.inspectorScrollEl.querySelector<HTMLInputElement>("#context-checkbox");
    ctxCheckbox?.addEventListener("change", () => {
      this.state.includeContext = ctxCheckbox.checked;
    });

    this.inspectorScrollEl
      .querySelector('[data-action="run-polish-selection"]')
      ?.addEventListener("click", () => {
        void this.runPolishSelection();
      });

    this.inspectorScrollEl
      .querySelector('[data-action="attach-chat"]')
      ?.addEventListener("click", () => {
        void this.handleAttachToChat();
      });

    this.inspectorScrollEl
      .querySelector('[data-action="send-chat"]')
      ?.addEventListener("click", () => {
        void this.handleSendToChat();
      });

    this.inspectorScrollEl
      .querySelector('[data-action="dismiss-error"]')
      ?.addEventListener("click", () => {
        this.state.errorBanner = null;
        this.renderInspector();
      });

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>("[data-sel-res-view]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          this.state.selectionResultView = btn.dataset.selResView as CandidateViewMode;
          this.renderInspector();
        });
      });

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>("[data-narrow-cand]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          this.state.narrowActiveCandidate = btn.dataset.narrowCand as AdapterId;
          this.renderInspector();
        });
      });

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>("[data-accept-selection]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          this.acceptSelectionCandidate(btn.dataset.acceptSelection as AdapterId);
        });
      });

    this.inspectorScrollEl
      .querySelector('[data-action="refine-again"]')
      ?.addEventListener("click", () => {
        const ta = this.inspectorScrollEl.querySelector<HTMLTextAreaElement>("#taste-guidance-input");
        ta?.scrollIntoView({ behavior: "smooth", block: "center" });
        ta?.focus();
      });
  }

  // ========================================================================
  // Full-Document Review Inspector
  // ========================================================================

  private renderDocumentQueueInspector(): void {
    if (this.state.polishingDoc) {
      this.inspectorScrollEl.innerHTML = `
        <div class="card" style="text-align:center;padding:28px 16px;">
          <div style="display:inline-flex;align-items:center;gap:8px;font-weight:600;margin-bottom:8px;">
            <span class="spinner spinner-dark"></span>
            <span>Polishing Full Document… <span class="elapsed-timer">${this.state.elapsedSeconds.toFixed(1)}s</span></span>
          </div>
          <p class="settings-note">
            Comparing <strong>Crisp Rewrite</strong> and <strong>Steady Edit</strong> across every section while keeping code blocks, tables, and diagrams intact.
          </p>
        </div>
      `;
      return;
    }

    const errorHtml = this.state.errorBanner
      ? `
        <div class="decision-banner error">
          <div class="decision-banner-head">
            <span>Full-doc polish failed</span>
            <button class="btn btn-ghost btn-sm" data-action="dismiss-error">✕</button>
          </div>
          <div class="decision-banner-reason">${escapeHtml(this.state.errorBanner)}</div>
        </div>
      `
      : "";

    const docRes = this.state.docResult;
    if (!docRes) {
      this.inspectorScrollEl.innerHTML = `
        ${errorHtml}
        <div class="empty-selection-box">
          <h3>Full-Document Review</h3>
          <p class="settings-note">
            Run <strong>Polish Full Doc</strong> to compare <strong>Crisp Rewrite</strong> and <strong>Steady Edit</strong> across every <code>##</code> section in parallel. Clear winners are pre-selected automatically, and any divergent sections queue up here for quick side-by-side selection.
          </p>
          <button class="btn btn-primary" data-action="trigger-doc-polish">✦ Polish Full Doc</button>
        </div>
      `;
      this.inspectorScrollEl
        .querySelector('[data-action="trigger-doc-polish"]')
        ?.addEventListener("click", () => void this.runPolishFullDocument());
      this.inspectorScrollEl
        .querySelector('[data-action="dismiss-error"]')
        ?.addEventListener("click", () => {
          this.state.errorBanner = null;
          this.renderInspector();
        });
      return;
    }

    const ver = docRes.verification;
    const totalSections = docRes.sections.length;
    const tiebreakCount = docRes.sections.filter((s) => this.isSectionTiebreak(s)).length;
    const autoCount = totalSections - tiebreakCount;

    const activeSec =
      docRes.sections.find((s) => s.sec_idx === this.state.docSelectedSecIdx) ??
      docRes.sections[0] ??
      null;

    const queueItemsHtml = docRes.sections
      .map((sec) => {
        const picked = this.state.docSectionPicks.get(sec.sec_idx) ?? this.defaultPickForSection(sec);
        const isTie = this.isSectionTiebreak(sec);
        const isActive = activeSec?.sec_idx === sec.sec_idx;
        const badgeCls = isTie ? "warm" : "clean";
        const pickLabel = picked === "original" ? "Original" : EDITORIAL_MODE_META[picked].shortLabel;
        const badgeText =
          picked === "original"
            ? "Keep Original"
            : isTie
              ? `Pick · ${pickLabel}`
              : `Auto · ${pickLabel}`;

        const srcWords = countWords(sec.source_markdown);
        const pickedCand = picked === "original" ? undefined : sec.candidates[picked];
        const subText =
          pickedCand !== undefined
            ? formatWordDelta(srcWords, pickedCand.words)
            : `${srcWords}w · unchanged`;

        return `
          <button class="queue-item ${isActive ? "active" : ""}" data-doc-sec="${sec.sec_idx}">
            <div style="min-width:0;">
              <div class="queue-item-title">${escapeHtml(sec.heading || `Section ${sec.sec_idx + 1}`)}</div>
              <div class="queue-item-sub">${escapeHtml(subText)}</div>
            </div>
            <span class="pill-badge ${badgeCls}">${escapeHtml(badgeText)}</span>
          </button>
        `;
      })
      .join("");

    let comparatorHtml = "";
    if (activeSec) {
      const picked =
        this.state.docSectionPicks.get(activeSec.sec_idx) ?? this.defaultPickForSection(activeSec);
      const entries = this.orderedCandidates(activeSec.candidates);
      const isPair = entries.length > 1;
      const sourceWords = countWords(activeSec.source_markdown);

      const narrowTabs = isPair
        ? `
          <div class="candidate-tabs-bar">
            ${entries
              .map(([id, cand]) => {
                const meta = EDITORIAL_MODE_META[id];
                const active = this.state.docNarrowActiveCandidate === id;
                return `
                  <button class="candidate-tab-btn ${active ? "active" : ""}" data-doc-narrow-cand="${id}">
                    <span><kbd class="kbd-badge">${meta.hotkey}</kbd> ${escapeHtml(meta.label)}</span>
                    <span class="pill-badge ${cand.det_pass ? "clean" : "danger"}">${cand.det_pass ? "Pass" : "Check"}</span>
                  </button>
                `;
              })
              .join("")}
          </div>
        `
        : "";

      const cards = entries
        .map(([id, cand]) => {
          const meta = EDITORIAL_MODE_META[id];
          return this.buildCandidateCardHtml({
            adapterId: id,
            cand,
            sourceText: activeSec.source_markdown,
            sourceWords,
            viewMode: this.state.docResultView,
            isRecommended: activeSec.winner === id,
            isPicked: picked === id,
            hiddenOnNarrow: isPair && this.state.docNarrowActiveCandidate !== id,
            actionAttr: `data-pick-sec="${activeSec.sec_idx}" data-pick-val="${id}"`,
            actionLabel:
              picked === id ? `✓ ${meta.label} (${meta.hotkey})` : `Use ${meta.label} (${meta.hotkey})`,
          });
        })
        .join("");

      const engineRows = entries
        .map(([id, cand]) => {
          const meta = EDITORIAL_MODE_META[id];
          return `<div>${escapeHtml(meta.label)} → <strong>${meta.checkpoint}</strong> · slop ${cand.prose_slop.toFixed(2)} · ${cand.latency_s.toFixed(1)}s</div>`;
        })
        .join("");

      comparatorHtml = `
        <div class="decision-banner ${this.isSectionTiebreak(activeSec) ? "tiebreak" : "auto"}">
          <div class="decision-banner-head">
            <span>${escapeHtml(activeSec.heading || `Section ${activeSec.sec_idx + 1}`)}</span>
            <span class="pill-badge neutral">${this.isSectionTiebreak(activeSec) ? "Your pick" : "Auto-picked"}</span>
          </div>
          <div class="decision-banner-reason">${escapeHtml(humanizeEditorialCopy(activeSec.mcp_reason) || "Compare section options below.")}</div>
        </div>

        <div class="results-toolbar">
          <div class="segmented" role="tablist">
            <button class="segmented-btn ${this.state.docResultView === "diff" ? "active" : ""}" data-doc-res-view="diff">Diff View</button>
            <button class="segmented-btn ${this.state.docResultView === "clean" ? "active" : ""}" data-doc-res-view="clean">Clean View</button>
          </div>
          <button class="btn btn-sm ${picked === "original" ? "btn-success" : ""}" data-pick-sec="${activeSec.sec_idx}" data-pick-val="original">
            ${picked === "original" ? "✓ Keeping Original" : "Keep Original"}
          </button>
        </div>

        ${narrowTabs}

        <div class="candidates-grid ${isPair ? "" : "single-candidate"}">
          ${cards}
        </div>

        <div class="shortcut-hint" aria-label="Keyboard shortcuts">
          <span>Shortcuts:</span>
          ${activeSec.candidates.ai_deslop ? `<span class="shortcut-hint-item"><kbd class="kbd-badge">1</kbd> Crisp</span>` : ""}
          ${activeSec.candidates.v3_champion ? `<span class="shortcut-hint-item"><kbd class="kbd-badge">2</kbd> Steady</span>` : ""}
          <span class="shortcut-hint-item"><kbd class="kbd-badge">D</kbd> Diff</span>
        </div>

        <details class="engine-details">
          <summary>Engine details</summary>
          <div class="engine-details-body">
            ${engineRows}
            <div>Section agreement: ${Math.round((activeSec.pair_similarity ?? 0) * 100)}% · Source slop: ${activeSec.src_prose_slop.toFixed(2)}</div>
          </div>
        </details>
      `;
    }

    const srcVoice = Math.round(100 / (1 + 0.55 * Math.max(0, ver.src_prose_slop)));
    const outVoice = Math.round(100 / (1 + 0.55 * Math.max(0, ver.out_prose_slop)));

    this.inspectorScrollEl.innerHTML = `
      ${errorHtml}
      <div class="card">
        <div class="card-header">
          <span class="card-title">
            Full-Doc Summary
            <span class="pill-badge ${ver.masked_det_pass ? "clean" : "danger"}">${ver.masked_det_pass ? "Fidelity Pass" : "Check Fidelity"}</span>
          </span>
          <span class="pill-badge neutral">${docRes.wall_latency_s.toFixed(1)}s</span>
        </div>

        <div class="queue-summary">
          <div class="queue-stat">
            <div class="queue-stat-val">${srcVoice} → ${outVoice}</div>
            <div class="queue-stat-lbl">Voice Score</div>
          </div>
          <div class="queue-stat">
            <div class="queue-stat-val">${autoCount}</div>
            <div class="queue-stat-lbl">Auto-picked</div>
          </div>
          <div class="queue-stat">
            <div class="queue-stat-val" style="${tiebreakCount > 0 ? "color:var(--text-warning);" : ""}">${tiebreakCount}</div>
            <div class="queue-stat-lbl">To review</div>
          </div>
        </div>

        ${
          ver.blockers.length > 0
            ? `<div class="candidate-issues" style="margin-top:8px;border-radius:var(--radius-sm);"><strong>Fidelity check:</strong> ${escapeHtml(ver.blockers.join(", "))}</div>`
            : ""
        }

        <div class="cta-row">
          <button class="btn btn-primary btn-lg btn-full" data-action="apply-all-doc">
            Apply All to Document
          </button>
        </div>
      </div>

      ${
        totalSections > 0
          ? `
            <div class="card">
              <div class="card-header">
                <span class="card-title">Sections (${totalSections})</span>
                <span class="settings-note">Click any section to compare</span>
              </div>
              <div class="queue-list">${queueItemsHtml}</div>
            </div>
          `
          : ""
      }

      ${comparatorHtml}
    `;

    this.inspectorScrollEl
      .querySelector('[data-action="apply-all-doc"]')
      ?.addEventListener("click", () => this.applyAllDocumentPicks());

    this.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-doc-sec]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.docSelectedSecIdx = Number(btn.dataset.docSec);
        this.renderInspector();
      });
    });

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>("[data-doc-res-view]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          this.state.docResultView = btn.dataset.docResView as CandidateViewMode;
          this.renderInspector();
        });
      });

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>("[data-doc-narrow-cand]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          this.state.docNarrowActiveCandidate = btn.dataset.docNarrowCand as AdapterId;
          this.renderInspector();
        });
      });

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>("[data-pick-sec]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          const secIdx = Number(btn.dataset.pickSec);
          const pick = btn.dataset.pickVal as SectionPick;
          this.pickDocSectionCandidate(secIdx, pick);
        });
      });
  }

  private orderedCandidates(candidates: {
    ai_deslop?: CandidateResult;
    v3_champion?: CandidateResult;
  }): Array<[AdapterId, CandidateResult]> {
    const list: Array<[AdapterId, CandidateResult]> = [];
    if (candidates.ai_deslop) list.push(["ai_deslop", candidates.ai_deslop]);
    if (candidates.v3_champion) list.push(["v3_champion", candidates.v3_champion]);
    return list;
  }

  // ========================================================================
  // End-of-Session Slop & Voice Improvement Scorecard Modal
  // ========================================================================

  private renderScorecardModal(): void {
    if (!this.state.scorecardOpen) {
      this.scorecardHostEl.innerHTML = "";
      return;
    }

    const caps = this.bridge.getHostCapabilities();
    let bodyHtml = "";
    let hasResult = false;

    if (this.state.scorecardLoading) {
      bodyHtml = `
        <div style="text-align:center;padding:40px 16px;">
          <div style="display:inline-flex;align-items:center;gap:9px;font-weight:600;">
            <span class="spinner spinner-dark"></span>
            <span>Computing Slop &amp; Voice Scorecard…</span>
          </div>
        </div>
      `;
    } else if (this.state.scorecardError) {
      bodyHtml = `
        <div class="decision-banner error">
          <div class="decision-banner-head">
            <span>Unable to compute scorecard</span>
          </div>
          <div class="decision-banner-reason">${escapeHtml(this.state.scorecardError)}</div>
        </div>
        <div style="display:flex;justify-content:flex-start;">
          <button class="btn btn-sm" data-action="retry-scorecard">↻ Retry</button>
        </div>
      `;
    } else if (this.state.scorecardResult) {
      hasResult = true;
      bodyHtml = this.buildScorecardBodyHtml(this.state.scorecardResult);
    }

    const sendChatBtn =
      hasResult && caps.canSendMessage
        ? `<button class="btn btn-primary btn-sm" data-action="scorecard-send-chat">Send Scorecard &amp; Polished Doc to Chat</button>`
        : "";

    this.scorecardHostEl.innerHTML = `
      <div class="scorecard-backdrop" data-action="close-scorecard-backdrop">
        <div class="scorecard-modal" role="dialog" aria-modal="true" aria-label="Slop & Voice Improvement Scorecard">
          <div class="scorecard-header">
            <div>
              <div class="scorecard-eyebrow">Readout Scorecard</div>
              <h2 class="scorecard-title">Slop &amp; Voice Improvement</h2>
            </div>
            <button class="btn btn-ghost btn-sm" data-action="close-scorecard" aria-label="Close scorecard">✕</button>
          </div>

          <div class="scorecard-body">
            ${bodyHtml}
          </div>

          <div class="scorecard-footer">
            <button class="btn btn-sm" data-action="close-scorecard">Keep Editing</button>
            <div class="scorecard-footer-actions">
              ${
                hasResult
                  ? `
                    <button class="btn btn-sm" data-action="scorecard-copy-table">Copy Markdown Table</button>
                    <button class="btn btn-sm" data-action="scorecard-copy-doc">Copy Polished Doc</button>
                    <button class="btn btn-sm" data-action="scorecard-download">Download .md</button>
                  `
                  : ""
              }
              ${sendChatBtn}
            </div>
          </div>
        </div>
      </div>
    `;

    this.scorecardHostEl
      .querySelector('[data-action="close-scorecard-backdrop"]')
      ?.addEventListener("click", (ev) => {
        if (ev.target === ev.currentTarget) {
          this.closeScorecardModal();
        }
      });

    this.scorecardHostEl.querySelectorAll('[data-action="close-scorecard"]').forEach((btn) => {
      btn.addEventListener("click", () => this.closeScorecardModal());
    });

    this.scorecardHostEl
      .querySelector('[data-action="retry-scorecard"]')
      ?.addEventListener("click", () => void this.openScorecardModal());

    this.scorecardHostEl
      .querySelector('[data-action="scorecard-copy-table"]')
      ?.addEventListener("click", () => {
        const table = this.state.scorecardResult?.markdown_table ?? "";
        if (table) {
          void this.copyTextToClipboard(table, "Copied Scorecard Markdown table");
        }
      });

    this.scorecardHostEl
      .querySelector('[data-action="scorecard-copy-doc"]')
      ?.addEventListener("click", () => {
        void this.copyTextToClipboard(this.state.markdown, "Copied polished document");
      });

    this.scorecardHostEl
      .querySelector('[data-action="scorecard-download"]')
      ?.addEventListener("click", () => {
        void this.bridge.exportMarkdownFile("readout-polished.md", this.state.markdown);
        this.showToast("Downloaded readout-polished.md");
      });

    this.scorecardHostEl
      .querySelector('[data-action="scorecard-send-chat"]')
      ?.addEventListener("click", () => {
        void this.handleSendScorecardToChat();
      });
  }

  private buildScorecardBodyHtml(sc: ScorecardResult): string {
    const h = sc.headline;

    // Hero KPI 1: Voice Directness Boost
    let voiceKpiVal = "0.0%";
    let voiceTone: "positive" | "negative" | "neutral" = "neutral";
    if (h.voice_boost_pct > 0) {
      voiceKpiVal = `+${h.voice_boost_pct.toFixed(1)}%`;
      voiceTone = "positive";
    } else if (h.voice_boost_pct < 0) {
      voiceKpiVal = `${h.voice_boost_pct.toFixed(1)}%`;
      voiceTone = "negative";
    } else if (h.voice_directness_after >= 99.9) {
      voiceKpiVal = "100 / 100";
      voiceTone = "positive";
    }
    const voiceSub = `${h.voice_directness_before.toFixed(1)} → ${h.voice_directness_after.toFixed(1)} / 100`;

    // Hero KPI 2: Slop Reduction
    let slopKpiVal = "0.0%";
    let slopTone: "positive" | "negative" | "neutral" = "neutral";
    if (h.prose_slop_before === 0 && h.prose_slop_after === 0) {
      slopKpiVal = "Already clean";
      slopTone = "positive";
    } else if (h.prose_slop_before > 0 && h.prose_slop_after === 0) {
      slopKpiVal = "-100%";
      slopTone = "positive";
    } else if (h.slop_reduction_pct > 0) {
      slopKpiVal = `-${h.slop_reduction_pct.toFixed(1)}%`;
      slopTone = "positive";
    } else if (h.slop_reduction_pct < 0) {
      slopKpiVal = `+${Math.abs(h.slop_reduction_pct).toFixed(1)}%`;
      slopTone = "negative";
    }
    const slopSub = `${h.prose_slop_before.toFixed(2)} → ${h.prose_slop_after.toFixed(2)}`;

    // Hero KPI 3: Fidelity Gate
    const fidPass = h.fidelity_pass;
    const fidTone: "positive" | "negative" = fidPass ? "positive" : "negative";
    const fidBlocks = h.structured_blocks_preserved || "0/0";
    const totalBlocks = Number(fidBlocks.split("/")[1] ?? "0");
    const fidSub =
      totalBlocks > 0
        ? `${fidBlocks} tables & diagrams preserved`
        : fidPass
          ? "All facts & structure intact"
          : `${sc.fidelity.blockers.length} blocker(s) found`;

    // Session breakdown line
    const sessionSummary =
      h.edits_accepted > 0
        ? `<strong>${h.edits_accepted}</strong> edit${h.edits_accepted === 1 ? "" : "s"} accepted: <strong>${h.crisp_picks}</strong> Crisp Rewrite · <strong>${h.steady_picks}</strong> Steady Edit`
        : `Previewing baseline vs. current document — accept edits to track session breakdown`;

    // Filter defensively to guarantee only human-meaningful metrics appear
    const visibleMetrics: ScorecardMetric[] = (sc.metrics || []).filter(
      (m) => !HIDDEN_INTERNAL_METRIC_IDS.has(m.id.toLowerCase()),
    );

    const rowsHtml = visibleMetrics
      .map((m) => {
        const badgeCls = m.status || "info";
        return `
          <tr>
            <td class="scorecard-metric-name">${escapeHtml(m.label)}</td>
            <td class="scorecard-cat">${escapeHtml(m.category)}</td>
            <td>${escapeHtml(m.display_before)}</td>
            <td><strong>${escapeHtml(m.display_after)}</strong></td>
            <td><span class="delta-badge ${escapeHtml(badgeCls)}">${escapeHtml(m.display_boost)}</span></td>
          </tr>
        `;
      })
      .join("");

    const blockersHtml =
      sc.fidelity.blockers.length > 0
        ? `<div class="decision-banner error"><div class="decision-banner-head"><span>Fidelity Blockers</span></div><div class="decision-banner-reason">${escapeHtml(sc.fidelity.blockers.join(", "))}</div></div>`
        : "";

    const warningsHtml =
      sc.fidelity.warnings.length > 0
        ? `<div class="decision-banner tiebreak"><div class="decision-banner-head"><span>Fidelity Notes</span></div><div class="decision-banner-reason">${escapeHtml(sc.fidelity.warnings.join(", "))}</div></div>`
        : "";

    return `
      <div class="scorecard-kpis">
        <div class="kpi-pill ${voiceTone === "positive" ? "is-positive" : voiceTone === "negative" ? "is-negative" : ""}">
          <span class="kpi-label">Voice Directness Boost</span>
          <span class="kpi-value ${voiceTone}">${escapeHtml(voiceKpiVal)}</span>
          <span class="kpi-sub">${escapeHtml(voiceSub)}</span>
        </div>

        <div class="kpi-pill ${slopTone === "positive" ? "is-positive" : slopTone === "negative" ? "is-negative" : ""}">
          <span class="kpi-label">Slop Reduction</span>
          <span class="kpi-value ${slopTone}">${escapeHtml(slopKpiVal)}</span>
          <span class="kpi-sub">${escapeHtml(slopSub)}</span>
        </div>

        <div class="kpi-pill ${fidPass ? "is-positive" : "is-negative"}">
          <span class="kpi-label">Fidelity Gate</span>
          <span class="kpi-value ${fidTone}">${fidPass ? "PASS" : "CHECK"}</span>
          <span class="kpi-sub">${escapeHtml(fidSub)}</span>
        </div>
      </div>

      <div class="scorecard-session-strip">
        <span>${sessionSummary}</span>
        <span>${escapeHtml(this.state.title || "Untitled Document")}</span>
      </div>

      <div class="table-wrap">
        <table class="scorecard-table">
          <thead>
            <tr>
              <th>Metric</th>
              <th>Category</th>
              <th>Before</th>
              <th>After</th>
              <th>Improvement</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>

      ${blockersHtml}
      ${warningsHtml}
    `;
  }

  // ========================================================================
  // Settings Popover & Toast
  // ========================================================================

  private renderSettingsPopover(): void {
    if (!this.state.settingsOpen) {
      this.settingsHostEl.innerHTML = "";
      return;
    }

    const isWeb = this.bridge.getMode() === "web";
    const byokKey = this.bridge.getByokKey();
    const apiBase = this.bridge.getApiBaseUrl();

    this.settingsHostEl.innerHTML = `
      <div class="popover-backdrop" data-action="close-settings-backdrop">
        <div class="settings-popover" role="dialog" aria-label="Readout settings">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <h3>Readout Settings</h3>
            <button class="btn btn-ghost btn-sm" data-action="close-settings">✕</button>
          </div>

          <p class="settings-note">
            Connection: <strong>${isWeb ? "Web API" : "MCP App Bridge"}</strong>
          </p>

          ${
            isWeb
              ? `
                <label class="field-label">
                  BYOK Tinker API Key (optional <code>X-Tinker-API-Key</code>)
                  <div style="display:flex;gap:6px;">
                    <input
                      id="settings-byok-input"
                      class="field-input"
                      type="${this.state.showByokPlaintext ? "text" : "password"}"
                      value="${escapeHtml(byokKey)}"
                      placeholder="tml-... (stored in memory/session only)"
                      autocomplete="off"
                    />
                    <button class="btn btn-sm" type="button" data-action="toggle-byok-vis">
                      ${this.state.showByokPlaintext ? "Hide" : "Show"}
                    </button>
                  </div>
                </label>

                <label class="field-label">
                  Custom API Base URL (blank = current origin)
                  <input
                    id="settings-api-base"
                    class="field-input"
                    type="url"
                    value="${escapeHtml(apiBase)}"
                    placeholder="http://localhost:8765"
                  />
                </label>

                <div style="display:flex;align-items:center;justify-content:space-between;">
                  <span style="font-size:12px;font-weight:600;color:var(--text-secondary);">Theme</span>
                  <div class="segmented">
                    <button class="segmented-btn ${this.state.theme === "light" ? "active" : ""}" data-set-theme="light">Light Paper</button>
                    <button class="segmented-btn ${this.state.theme === "dark" ? "active" : ""}" data-set-theme="dark">Dark Ink</button>
                  </div>
                </div>

                <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:4px;">
                  <button class="btn btn-sm" data-action="clear-byok">Clear Key</button>
                  <button class="btn btn-primary btn-sm" data-action="save-settings">Save &amp; Reconnect</button>
                </div>
              `
              : `
                <p class="settings-note">
                  Theme, typography, and server credentials are managed automatically by your host.
                </p>
              `
          }

          <details class="engine-details">
            <summary>Engine details</summary>
            <div class="engine-details-body">
              <div>Crisp Rewrite → <strong>ai_deslop_rpo</strong></div>
              <div>Steady Edit → <strong>v3_champion_rpo</strong></div>
              <div>Compare Both runs both checkpoints in parallel with deterministic fidelity checks.</div>
            </div>
          </details>
        </div>
      </div>
    `;

    this.settingsHostEl
      .querySelector('[data-action="close-settings-backdrop"]')
      ?.addEventListener("click", (ev) => {
        if (ev.target === ev.currentTarget) {
          this.state.settingsOpen = false;
          this.renderSettingsPopover();
        }
      });

    this.settingsHostEl
      .querySelector('[data-action="close-settings"]')
      ?.addEventListener("click", () => {
        this.state.settingsOpen = false;
        this.renderSettingsPopover();
      });

    this.settingsHostEl
      .querySelector('[data-action="toggle-byok-vis"]')
      ?.addEventListener("click", () => {
        this.state.showByokPlaintext = !this.state.showByokPlaintext;
        this.renderSettingsPopover();
      });

    this.settingsHostEl.querySelectorAll<HTMLButtonElement>("[data-set-theme]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const t = btn.dataset.setTheme as ThemeMode;
        this.bridge.setTheme(t);
      });
    });

    this.settingsHostEl
      .querySelector('[data-action="clear-byok"]')
      ?.addEventListener("click", async () => {
        this.bridge.setByokKey("");
        this.state.settingsOpen = false;
        this.renderSettingsPopover();
        await this.refreshStatus();
        this.showToast("Cleared BYOK API key");
      });

    this.settingsHostEl
      .querySelector('[data-action="save-settings"]')
      ?.addEventListener("click", async () => {
        const keyInput = this.settingsHostEl.querySelector<HTMLInputElement>("#settings-byok-input");
        const baseInput = this.settingsHostEl.querySelector<HTMLInputElement>("#settings-api-base");
        if (keyInput) this.bridge.setByokKey(keyInput.value);
        if (baseInput) this.bridge.setApiBaseUrl(baseInput.value);
        this.state.settingsOpen = false;
        this.renderSettingsPopover();
        await this.refreshStatus();
        void this.runInspectNow();
        this.showToast("Saved settings & refreshed connection");
      });
  }

  private renderToast(): void {
    if (!this.state.toastText) {
      this.toastHostEl.innerHTML = "";
      return;
    }
    this.toastHostEl.innerHTML = `<div class="toast" role="status">${escapeHtml(this.state.toastText)}</div>`;
  }
}

const rootEl = document.getElementById("app");
if (rootEl) {
  const readout = new ReadoutApp(rootEl);
  void readout.mount();
}
