import "./styles.css";
import { ReadoutBridge } from "./bridge";
import { computeWordDiff, escapeHtml, type WordDiffResult } from "./diff";
import { ICONS, readoutLogoSvg } from "./icons";
import {
  buildGoogleDocsDocxBytes,
  buildGoogleDocsHtml,
  formatGoogleDocsCoauthorTitle,
  sanitizeExportFilename,
} from "./gdocsExport";
import {
  applyInlineDomHighlight,
  buildMermaidProtectedSlabHtml,
  countWords,
  createActiveSelection,
  extractDocTitle,
  matchInspectSections,
  normalizeHeadingKey,
  normalizeNewlines,
  parseMarkdownDocument,
  rawOffsetToPlainHint,
  renderInlineMarkdownHtml,
  renderInlineSnippetHtml,
  resolveDomSelectionToMarkdown,
  spliceMarkdown,
  type IndexedBlock,
  type IndexedSection,
  type ParsedDocument,
} from "./markdown";
import { hydrateMermaidDiagrams } from "./mermaidRenderer";
import {
  DEFAULT_AUDIENCE_PRESETS,
  type ActiveSelection,
  type AdapterId,
  type AudiencePreset,
  type CandidateResult,
  type InspectResult,
  type InspectSection,
  type OpenReadoutPayload,
  type PolishDocumentResult,
  type PolishSelectionResult,
  type ScorecardMetric,
  type ScorecardResult,
  type SectionRace,
  type SelectionGranularity,
  type SelectionPolishMode,
  type SessionStats,
  type SourceKind,
  type StatusResult,
  type SuggestionSeverity,
  type ThemeMode,
  type TighteningSuggestion,
  type UndoSnapshot,
  type ViewMode,
  type VoiceProfile,
  type VoiceRuleCategory,
} from "./types";

const DEFAULT_AUDIENCE_VALUE = DEFAULT_AUDIENCE_PRESETS[0].value;
const ADD_CUSTOM_AUDIENCE_VALUE = "__readout_add_custom_audience__";

const AUDIENCE_LEGACY_ALIASES: Record<string, string> = {
  "oss contributors": "external OSS contributors",
  "external contributors": "external OSS contributors",
  "peer engineers": "peer software engineers",
  "staff & principal": "staff & principal engineers",
  "staff and principal engineers": "staff & principal engineers",
  "eng leadership": "engineering leadership",
  "undergrad": "students",
  "grad students": "students",
  "students (undergrad / grad)": "students",
  "phd": "PhD students in engineering",
  "phd students": "PhD students in engineering",
  "med students": "medical students",
  "medical students & clinical trainees": "medical students",
  "clinical trainees": "medical students",
};

const EDITORIAL_MODE_META: Record<
  AdapterId,
  {
    label: string;
    shortLabel: string;
    subtitle: string;
    hotkey: "1" | "2";
  }
> = {
  ai_deslop: {
    label: "Full Rewrite",
    shortLabel: "Full Rewrite",
    subtitle: "Rewrites sentences to cut filler, hedging, and AI fluff",
    hotkey: "1",
  },
  v3_champion: {
    label: "Light Edit",
    shortLabel: "Light Edit",
    subtitle: "Smooths clarity and flow while keeping your phrasing intact",
    hotkey: "2",
  },
};

const HIDDEN_INTERNAL_METRIC_IDS = new Set(["s_ai", "s_rfc", "s_adj", "s_ai_adj", "ai_signal"]);

const SEVERITY_ORDER: Record<SuggestionSeverity, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

const SEVERITY_LABELS: Record<SuggestionSeverity, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

type CandidateViewMode = "diff" | "clean";
type InspectorTab = "refine" | "document" | "voice";
type NarrowPane = "canvas" | "inspector";
type SectionPick = AdapterId | "original";
type VoiceEditorMode = "rules" | "raw";
type SuggestionsFilter = "all" | "agent" | "clarity";
type SeverityFilter = "all" | SuggestionSeverity;

interface EnrichedSuggestion extends TighteningSuggestion {
  isAgent?: boolean;
}

interface ReadoutState {
  title: string;
  markdown: string;
  baselineMarkdown: string;
  draftId: string | undefined;
  sourceKind: SourceKind;
  emptyCanvasActive: boolean;
  viewMode: ViewMode;
  inspectorTab: InspectorTab;
  narrowPane: NarrowPane;
  theme: ThemeMode;

  status: StatusResult | null;
  statusError: string | null;
  inspection: InspectResult | null;
  inspectLoading: boolean;
  agentSuggestions: TighteningSuggestion[];
  suggestionsFilter: SuggestionsFilter;
  suggestionsSeverityFilter: SeverityFilter;
  hoveredSuggestionId: string | null;
  deselectedSuggestionIds: Set<string>;
  dismissedSuggestionIds: Set<string>;
  acceptedSuggestionIds: Set<string>;
  noOpSuggestionIds: Set<string>;
  applyingBatch: boolean;
  batchProgress: { done: number; total: number; applied: number } | null;
  flashedSuggestionSecIdx: number | null;
  flashedSuggestionHeading: string | null;
  flashedSuggestionId: string | null;
  activeSuggestionId: string | null;
  activeSuggestionCueTitle: string | null;
  activeSuggestionDetail: string | null;
  activeSuggestionSeverity: SuggestionSeverity | null;
  activeSuggestionHeading: string | null;
  activeSuggestionGuidance: string;
  recentlyAccepted: {
    startOffset: number;
    endOffset: number;
    label: string;
    secIdx?: number;
    timestamp: number;
  } | null;
  lastBatchSummary: {
    appliedSuggestions: number;
    editedPassages: number;
    remainingAfter: number | null;
    dismissed: boolean;
    stopped?: boolean;
    totalPlanned?: number;
  } | null;
  expandedExcerptIds: Set<string>;
  showDocInlineChanges: boolean;
  hasAutoFocusedSuggestions: boolean;

  audiences: AudiencePreset[];
  sessionCustomAudiences: string[];
  addingCustomAudienceFor: "refine" | "voice" | null;
  customAudienceDraft: string;
  savingCustomAudience: boolean;
  refineAudienceDefaultsOpen: boolean;
  voiceAudienceDefaultsOpen: boolean;

  voiceProfile: VoiceProfile | null;
  voiceLoading: boolean;
  voiceSaving: boolean;
  voiceError: string | null;
  voiceEditorMode: VoiceEditorMode;
  voiceNewRuleKind: Exclude<VoiceRuleCategory, "taste_note">;
  voiceNewRuleText: string;
  voiceRawDraft: string;
  useVoiceProfile: boolean;
  saveNoteToVoice: boolean;

  selection: ActiveSelection | null;
  selectionScopeAnchor: {
    startOffset: number;
    endOffset: number;
    blockId?: number;
    secIdx?: number;
  } | null;
  userGuidance: string;
  selectedPresets: Set<string>;
  audience: string;
  audienceTouchedByUser: boolean;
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
  scorecardShowAllMetrics: boolean;

  undoStack: UndoSnapshot[];
  moreMenuOpen: boolean;
  gdocsMenuOpen: boolean;
  gdocsExporting: boolean;
  gdocsExportStatus: "idle" | "exported" | "auth_required" | "sent_to_agent" | "needs_config" | "error";
  gdocsExportUrl: string | null;
  gdocsExportTitle: string | null;
  gdocsExportMessage: string | null;
  settingsOpen: boolean;
  showByokPlaintext: boolean;
  floatingPill: { x: number; y: number } | null;
  toastText: string | null;
  toastUndoable: boolean;
}

function adapterLabel(id: AdapterId): string {
  return EDITORIAL_MODE_META[id].label;
}

function humanizeEditorialCopy(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/\bai_deslop_rpo\b/gi, "Full Rewrite")
    .replace(/\bai_deslop\b/gi, "Full Rewrite")
    .replace(/\bv3_champion_rpo\b/gi, "Light Edit")
    .replace(/\bv3_champion\b/gi, "Light Edit")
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

function deriveVoiceScore(insp: InspectResult): number | null {
  if (typeof insp.voice_directness === "number" && Number.isFinite(insp.voice_directness)) {
    return Math.max(0, Math.min(100, Math.round(insp.voice_directness)));
  }
  const slop = typeof insp.prose_slop === "number" ? insp.prose_slop : insp.overall_slop;
  if (typeof slop !== "number" || !Number.isFinite(slop)) return null;
  return Math.max(0, Math.min(100, Math.round(100 / (1 + 0.55 * Math.max(0, slop)))));
}

function countVoiceRules(vp: VoiceProfile | null): number {
  if (!vp) return 0;
  return (
    (vp.preferences?.length ?? 0) +
    (vp.avoid?.length ?? 0) +
    (vp.preserve?.length ?? 0) +
    (vp.taste_notes?.length ?? 0)
  );
}

function removeBulletLineFromVoiceMarkdown(markdown: string, ruleText: string): string {
  const normTarget = ruleText.trim().toLowerCase().replace(/\s+/g, " ");
  const lines = normalizeNewlines(markdown).split("\n");
  let removed = false;
  const kept = lines.filter((line) => {
    if (removed) return true;
    const m = line.match(/^\s*[-*]\s+(.+?)\s*$/);
    if (m) {
      const normItem = m[1].trim().toLowerCase().replace(/\s+/g, " ");
      if (normItem === normTarget) {
        removed = true;
        return false;
      }
    }
    return true;
  });
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

function isMultiLineDocumentPaste(pasted: string): boolean {
  const normalized = normalizeNewlines(pasted).trim();
  if (!normalized.includes("\n")) return false;
  const nonEmptyLines = normalized.split("\n").filter((ln) => ln.trim().length > 0);
  return nonEmptyLines.length >= 2;
}

function normalizeAudienceKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function makeCustomAudiencePreset(name: string): AudiencePreset {
  const cleaned = name.trim().replace(/\s+/g, " ");
  const slug =
    cleaned
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "audience";
  return {
    id: `custom_${slug}`,
    value: cleaned,
    label: cleaned,
    group: "Custom",
    is_custom: true,
    description: `Custom target audience: ${cleaned}.`,
    recommended_tone: `Clear, direct, evidence-backed prose calibrated for ${cleaned}.`,
    default_preferences: [
      `Write clearly and directly for ${cleaned}, leading with concrete points and evidence`,
      "Cut AI filler, throat-clearing, and vague hedging while preserving domain precision",
    ],
    always_preserve: [
      "All source facts, numbers, units, citations, identifiers, code blocks, and tables verbatim",
      "Explicit caveats, uncertainties, and open questions from the source",
    ],
    avoid: [
      "Inventing unsupported facts, claims, citations, metrics, or guarantees",
      "AI pitch-deck framing, buzzwords, and mechanical transition filler",
    ],
  };
}

function findAudiencePreset(
  raw: string,
  presets: readonly AudiencePreset[],
): AudiencePreset | undefined {
  const norm = normalizeAudienceKey(raw);
  if (!norm) return undefined;
  const aliased = AUDIENCE_LEGACY_ALIASES[norm];
  const targetNorm = aliased ? normalizeAudienceKey(aliased) : norm;

  return presets.find((p) => {
    const valNorm = normalizeAudienceKey(p.value);
    const lblNorm = normalizeAudienceKey(p.label);
    const idNorm = normalizeAudienceKey(p.id).replace(/_/g, " ");
    return (
      valNorm === targetNorm ||
      lblNorm === targetNorm ||
      idNorm === targetNorm ||
      p.id.toLowerCase() === norm
    );
  });
}

function mergeAudiencePresets(
  base: readonly AudiencePreset[],
  extraCustomNames: string[],
): AudiencePreset[] {
  const result: AudiencePreset[] = [];
  const seen = new Set<string>();

  const pushPreset = (preset: AudiencePreset) => {
    const key = normalizeAudienceKey(preset.value);
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push(preset);
  };

  const sourceList = base.length > 0 ? base : DEFAULT_AUDIENCE_PRESETS;
  for (const preset of sourceList) {
    pushPreset(preset);
  }

  for (const rawName of extraCustomNames) {
    const clean = rawName.trim();
    if (!clean) continue;
    if (findAudiencePreset(clean, result)) continue;
    pushPreset(makeCustomAudiencePreset(clean));
  }

  return result;
}

function buildAudienceSelectOptionsHtml(
  presets: readonly AudiencePreset[],
  selectedValue: string,
): string {
  const matchedSelected = findAudiencePreset(selectedValue, presets);
  const selectedKey = normalizeAudienceKey(matchedSelected?.value ?? selectedValue);

  const grouped = new Map<string, AudiencePreset[]>();
  const preferredGroupOrder = ["Engineering", "Academic & Clinical"];

  for (const g of preferredGroupOrder) {
    grouped.set(g, []);
  }

  const customItems: AudiencePreset[] = [];
  for (const preset of presets) {
    if (preset.is_custom || normalizeAudienceKey(preset.group) === "custom") {
      customItems.push(preset);
      continue;
    }
    const groupName = preset.group?.trim() || "Other";
    const list = grouped.get(groupName) ?? [];
    list.push(preset);
    grouped.set(groupName, list);
  }

  const parts: string[] = [];
  for (const [groupLabel, items] of grouped.entries()) {
    if (items.length === 0) continue;
    const optsHtml = items
      .map((p) => {
        const isSel = normalizeAudienceKey(p.value) === selectedKey;
        return `<option value="${escapeHtml(p.value)}" ${isSel ? "selected" : ""}>${escapeHtml(p.label)}</option>`;
      })
      .join("");
    parts.push(`<optgroup label="${escapeHtml(groupLabel)}">${optsHtml}</optgroup>`);
  }

  const customOptsHtml = customItems
    .map((p) => {
      const isSel = normalizeAudienceKey(p.value) === selectedKey;
      return `<option value="${escapeHtml(p.value)}" ${isSel ? "selected" : ""}>${escapeHtml(p.label)}</option>`;
    })
    .join("");

  parts.push(
    `<optgroup label="Custom">${customOptsHtml}<option value="${ADD_CUSTOM_AUDIENCE_VALUE}">+ Add custom audience…</option></optgroup>`,
  );

  return parts.join("");
}

function voiceProfileContainsRule(vp: VoiceProfile | null, ruleText: string): boolean {
  if (!vp) return false;
  const target = normalizeAudienceKey(ruleText);
  if (!target) return false;
  const buckets = [
    ...(vp.preferences ?? []),
    ...(vp.preserve ?? []),
    ...(vp.avoid ?? []),
    ...(vp.taste_notes ?? []),
  ];
  return buckets.some((item) => normalizeAudienceKey(item) === target);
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
  private canvasPaneEl!: HTMLElement;
  private readoutBarEl!: HTMLElement;
  private canvasBodyEl!: HTMLElement;
  private emptyCanvasStageEl!: HTMLElement;
  private emptyCanvasTextareaEl!: HTMLTextAreaElement;
  private emptySwitchBtnEl!: HTMLButtonElement;
  private emptyStartBtnEl!: HTMLButtonElement;
  private emptyWordHintEl!: HTMLElement;
  private emptyAudienceEl!: HTMLElement;
  private fileInputEl!: HTMLInputElement;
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
  private flashTimer: ReturnType<typeof setTimeout> | null = null;
  private recentlyAcceptedTimer: ReturnType<typeof setTimeout> | null = null;
  private inspectRequestSeq = 0;
  private selectionPolishSeq = 0;
  private batchRunSeq = 0;
  private batchStopRequested = false;
  private batchStopResolver: (() => void) | null = null;
  private batchAbortController: AbortController | null = null;
  private prefetchCache = new Map<string, { selectionText: string; result: PolishSelectionResult }>();
  private prefetchGeneration = 0;
  private prefetchInFlight = new Map<string, Promise<PolishSelectionResult | null>>();
  private pendingAcceptPrevCount: number | null = null;

  constructor(root: HTMLElement) {
    this.root = root;

    this.state = {
      title: "Untitled Draft",
      markdown: "",
      baselineMarkdown: "",
      draftId: undefined,
      sourceKind: "empty",
      emptyCanvasActive: true,
      viewMode: "rendered",
      inspectorTab: "refine",
      narrowPane: "canvas",
      theme: "light",

      status: null,
      statusError: null,
      inspection: null,
      inspectLoading: false,
      agentSuggestions: [],
      suggestionsFilter: "all",
      suggestionsSeverityFilter: "all",
      hoveredSuggestionId: null,
      deselectedSuggestionIds: new Set<string>(),
      dismissedSuggestionIds: new Set<string>(),
      acceptedSuggestionIds: new Set<string>(),
      noOpSuggestionIds: new Set<string>(),
      applyingBatch: false,
      batchProgress: null,
      flashedSuggestionSecIdx: null,
      flashedSuggestionHeading: null,
      flashedSuggestionId: null,
      activeSuggestionId: null,
      activeSuggestionCueTitle: null,
      activeSuggestionDetail: null,
      activeSuggestionSeverity: null,
      activeSuggestionHeading: null,
      activeSuggestionGuidance: "",
      recentlyAccepted: null,
      lastBatchSummary: null,
      expandedExcerptIds: new Set<string>(),
      showDocInlineChanges: true,
      hasAutoFocusedSuggestions: false,

      audiences: [...DEFAULT_AUDIENCE_PRESETS],
      sessionCustomAudiences: [],
      addingCustomAudienceFor: null,
      customAudienceDraft: "",
      savingCustomAudience: false,
      refineAudienceDefaultsOpen: false,
      voiceAudienceDefaultsOpen: false,

      voiceProfile: null,
      voiceLoading: false,
      voiceSaving: false,
      voiceError: null,
      voiceEditorMode: "rules",
      voiceNewRuleKind: "preference",
      voiceNewRuleText: "",
      voiceRawDraft: "",
      useVoiceProfile: true,
      saveNoteToVoice: false,

      selection: null,
      selectionScopeAnchor: null,
      userGuidance: "",
      selectedPresets: new Set<string>(),
      audience: DEFAULT_AUDIENCE_VALUE,
      audienceTouchedByUser: false,
      selectionMode: "v3_champion",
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
      scorecardShowAllMetrics: false,

      undoStack: [],
      moreMenuOpen: false,
      gdocsMenuOpen: false,
      gdocsExporting: false,
      gdocsExportStatus: "idle",
      gdocsExportUrl: null,
      gdocsExportTitle: null,
      gdocsExportMessage: null,
      settingsOpen: false,
      showByokPlaintext: false,
      floatingPill: null,
      toastText: null,
      toastUndoable: false,
    };

    this.parsed = parseMarkdownDocument("");

    this.bridge = new ReadoutBridge({
      onOpenPayload: (payload) => this.handleOpenPayload(payload),
      onToolInput: (args) => this.handleToolInput(args),
      onThemeChanged: (theme) => {
        this.state.theme = theme;
        this.renderSettingsPopover();
        hydrateMermaidDiagrams(this.renderedPaperEl, theme);
        hydrateMermaidDiagrams(this.inspectorScrollEl, theme);
      },
    });
  }

  async mount(): Promise<void> {
    this.buildShellDom();
    this.bindGlobalEvents();
    this.renderAll();

    await this.bridge.init();
    this.state.theme = this.bridge.getSavedTheme();

    await Promise.all([
      this.refreshStatus(),
      this.refreshVoiceProfile(),
      this.refreshAudiences(),
    ]);

    this.renderToolbar();
    this.renderInspector();
    if (this.state.markdown.trim() && !this.state.inspection) {
      void this.runInspectNow();
    }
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
    this.canvasPaneEl = document.createElement("section");
    this.canvasPaneEl.className = "canvas-pane";

    this.readoutBarEl = document.createElement("div");
    this.readoutBarEl.className = "doc-readout-bar";

    this.canvasBodyEl = document.createElement("div");
    this.canvasBodyEl.className = "canvas-body";

    // Calm Empty Launch Canvas (Stitch Screen 3 — zero pre-loaded sample RFC clutter)
    this.emptyCanvasStageEl = document.createElement("div");
    this.emptyCanvasStageEl.className = "empty-canvas-stage";
    this.emptyCanvasStageEl.innerHTML = `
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

    this.emptyCanvasTextareaEl = this.emptyCanvasStageEl.querySelector<HTMLTextAreaElement>(
      "#empty-canvas-textarea",
    )!;
    this.emptySwitchBtnEl = this.emptyCanvasStageEl.querySelector<HTMLButtonElement>(
      "#empty-switch-view-btn",
    )!;
    this.emptyStartBtnEl = this.emptyCanvasStageEl.querySelector<HTMLButtonElement>(
      "#empty-start-review-btn",
    )!;
    this.emptyWordHintEl = this.emptyCanvasStageEl.querySelector<HTMLElement>("#empty-word-hint")!;
    this.emptyAudienceEl = this.emptyCanvasStageEl.querySelector<HTMLElement>(
      "#empty-audience-host",
    )!;

    this.fileInputEl = document.createElement("input");
    this.fileInputEl.type = "file";
    this.fileInputEl.accept = ".md,.markdown,.txt,text/markdown,text/plain";
    this.fileInputEl.style.display = "none";

    this.markdownWrapEl = document.createElement("div");
    this.markdownWrapEl.className = "canvas-markdown-wrap";

    this.markdownEditorEl = document.createElement("textarea");
    this.markdownEditorEl.className = "markdown-editor";
    this.markdownEditorEl.spellcheck = false;
    this.markdownEditorEl.placeholder =
      "Paste your Markdown draft here, drop a .md file, or ask your agent to open a document in Readout...";
    this.markdownEditorEl.value = this.state.markdown;
    this.markdownWrapEl.appendChild(this.markdownEditorEl);

    this.renderedScrollEl = document.createElement("div");
    this.renderedScrollEl.className = "canvas-rendered-scroll";

    this.renderedPaperEl = document.createElement("article");
    this.renderedPaperEl.className = "rendered-paper";
    this.renderedScrollEl.appendChild(this.renderedPaperEl);

    this.canvasBodyEl.appendChild(this.emptyCanvasStageEl);
    this.canvasBodyEl.appendChild(this.markdownWrapEl);
    this.canvasBodyEl.appendChild(this.renderedScrollEl);

    this.narrowSelectionBarEl = document.createElement("div");
    this.narrowSelectionBarEl.className = "narrow-selection-bar";

    this.canvasPaneEl.appendChild(this.readoutBarEl);
    this.canvasPaneEl.appendChild(this.canvasBodyEl);
    this.canvasPaneEl.appendChild(this.narrowSelectionBarEl);

    // Right Refine Pane
    const inspectorPane = document.createElement("aside");
    inspectorPane.className = "inspector-pane";

    this.inspectorTabsEl = document.createElement("div");
    this.inspectorTabsEl.className = "inspector-tabs";

    this.inspectorScrollEl = document.createElement("div");
    this.inspectorScrollEl.className = "inspector-scroll";

    inspectorPane.appendChild(this.inspectorTabsEl);
    inspectorPane.appendChild(this.inspectorScrollEl);

    this.workspaceEl.appendChild(this.canvasPaneEl);
    this.workspaceEl.appendChild(inspectorPane);

    this.floatingPillHostEl = document.createElement("div");
    this.scorecardHostEl = document.createElement("div");
    this.settingsHostEl = document.createElement("div");
    this.toastHostEl = document.createElement("div");

    this.root.appendChild(this.toolbarEl);
    this.root.appendChild(this.mobileTabsEl);
    this.root.appendChild(this.workspaceEl);
    this.root.appendChild(this.fileInputEl);
    this.root.appendChild(this.floatingPillHostEl);
    this.root.appendChild(this.scorecardHostEl);
    this.root.appendChild(this.settingsHostEl);
    this.root.appendChild(this.toastHostEl);
  }

  private bindGlobalEvents(): void {
    // Empty Writing Canvas typing & auto-switch on multi-line paste
    this.emptyCanvasTextareaEl.addEventListener("input", () => {
      const next = normalizeNewlines(this.emptyCanvasTextareaEl.value);
      const hadText = this.state.markdown.trim().length > 0;
      const hasText = next.trim().length > 0;
      this.state.markdown = next;
      if (this.state.sessionStats.editsAccepted === 0) {
        this.state.baselineMarkdown = next;
      }
      this.markdownEditorEl.value = next;
      this.parsed = parseMarkdownDocument(next);
      if (hasText) {
        const extracted = extractDocTitle(next);
        if (extracted !== "Untitled Document" || this.state.title === "Untitled Draft") {
          this.state.title = extracted === "Untitled Document" ? "Untitled Draft" : extracted;
        }
      }
      this.updateEmptyCanvasControls();
      this.renderReadoutBar();
      if (hadText !== hasText) {
        this.renderToolbar();
      }
    });

    this.emptyCanvasTextareaEl.addEventListener("paste", (ev) => {
      const pasted = ev.clipboardData?.getData("text/plain") ?? "";
      const prevTrimmed = this.emptyCanvasTextareaEl.value.trim();
      if (isMultiLineDocumentPaste(pasted) && prevTrimmed.length < 24) {
        requestAnimationFrame(() => {
          const next = normalizeNewlines(this.emptyCanvasTextareaEl.value);
          if (next.trim()) {
            this.state.markdown = next;
            this.state.baselineMarkdown = next;
            this.state.sessionStats = { editsAccepted: 0, crispPicks: 0, steadyPicks: 0 };
            this.markdownEditorEl.value = next;
            this.exitEmptyCanvasToHighlightView(true);
          }
        });
      }
    });

    this.emptySwitchBtnEl.addEventListener("click", () => {
      this.exitEmptyCanvasToHighlightView(false);
    });

    this.emptyStartBtnEl.addEventListener("click", () => {
      this.exitEmptyCanvasToHighlightView(false);
    });

    this.emptyCanvasStageEl
      .querySelector("#empty-open-file-btn")
      ?.addEventListener("click", () => {
        this.fileInputEl.value = "";
        this.fileInputEl.click();
      });

    this.fileInputEl.addEventListener("change", () => {
      const file = this.fileInputEl.files?.[0];
      if (file) {
        void this.handleDroppedOrSelectedFile(file);
      }
    });

    // Drag-and-drop .md file support across the entire left canvas pane
    let dragDepth = 0;
    const isFileDrag = (ev: DragEvent): boolean =>
      Boolean(ev.dataTransfer && Array.from(ev.dataTransfer.types).includes("Files"));

    this.canvasPaneEl.addEventListener("dragenter", (ev) => {
      if (!isFileDrag(ev)) return;
      ev.preventDefault();
      dragDepth += 1;
      this.emptyCanvasStageEl.classList.add("is-dragover");
    });

    this.canvasPaneEl.addEventListener("dragover", (ev) => {
      if (!isFileDrag(ev)) return;
      ev.preventDefault();
      if (ev.dataTransfer) {
        ev.dataTransfer.dropEffect = "copy";
      }
    });

    this.canvasPaneEl.addEventListener("dragleave", (ev) => {
      if (!isFileDrag(ev)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) {
        this.emptyCanvasStageEl.classList.remove("is-dragover");
      }
    });

    this.canvasPaneEl.addEventListener("drop", (ev) => {
      if (!isFileDrag(ev)) return;
      ev.preventDefault();
      dragDepth = 0;
      this.emptyCanvasStageEl.classList.remove("is-dragover");
      const file = ev.dataTransfer?.files?.[0];
      if (file) {
        void this.handleDroppedOrSelectedFile(file);
      }
    });

    // Markdown editor live editing
    this.markdownEditorEl.addEventListener("input", () => {
      const next = normalizeNewlines(this.markdownEditorEl.value);
      const hadText = this.state.markdown.trim().length > 0;
      const hasText = next.trim().length > 0;
      this.state.markdown = next;
      this.emptyCanvasTextareaEl.value = next;
      if (this.state.sessionStats.editsAccepted === 0) {
        this.state.baselineMarkdown = next;
      }
      this.parsed = parseMarkdownDocument(next);
      this.state.selection = null;
      this.state.docResult = null;
      this.state.floatingPill = null;
      this.renderFloatingPill();
      if (this.state.viewMode === "split") {
        this.renderCanvasPaper();
      }
      if (!hasText) {
        this.state.inspection = null;
        this.state.agentSuggestions = [];
      }
      if (hadText !== hasText) {
        this.renderToolbar();
      }
      this.renderReadoutBar();
      if (hasText) {
        this.scheduleInspect();
      } else {
        this.renderInspector();
      }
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
          this.state.agentSuggestions = [];
          this.state.hasAutoFocusedSuggestions = false;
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
      if (this.state.moreMenuOpen && !target?.closest(".more-menu-wrap")) {
        this.state.moreMenuOpen = false;
        this.renderToolbar();
      }
      if (this.state.gdocsMenuOpen && !target?.closest(".gdocs-menu-wrap")) {
        this.state.gdocsMenuOpen = false;
        this.renderToolbar();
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
        if (this.state.gdocsMenuOpen) {
          ev.preventDefault();
          this.state.gdocsMenuOpen = false;
          this.renderToolbar();
          return;
        }
        if (this.state.moreMenuOpen) {
          ev.preventDefault();
          this.state.moreMenuOpen = false;
          this.renderToolbar();
          return;
        }
        if (this.state.addingCustomAudienceFor !== null) {
          ev.preventDefault();
          this.state.addingCustomAudienceFor = null;
          this.state.customAudienceDraft = "";
          this.renderInspector();
          return;
        }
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

      if (this.state.scorecardOpen || this.state.settingsOpen || isEditingField) {
        return;
      }

      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "z" && !ev.shiftKey) {
        if (this.state.undoStack.length > 0) {
          ev.preventDefault();
          this.performUndo();
        }
        return;
      }

      if ((ev.metaKey || ev.ctrlKey) && ev.shiftKey && ev.key.toLowerCase() === "p") {
        if (this.state.markdown.trim()) {
          ev.preventDefault();
          void this.runPolishFullDocument();
        }
        return;
      }

      if (ev.metaKey || ev.ctrlKey || ev.altKey) {
        return;
      }

      const lowerKey = ev.key.toLowerCase();

      if (this.state.inspectorTab === "refine" && this.state.selectionResult) {
        const cands = this.state.selectionResult.candidates;
        if (ev.key === "Enter") {
          const activeId: AdapterId =
            cands[this.state.narrowActiveCandidate]
              ? this.state.narrowActiveCandidate
              : (this.state.selectionResult.auto_winner ?? (cands.v3_champion ? "v3_champion" : "ai_deslop"));
          const activeCand = cands[activeId];
          if (activeCand && this.hasMeaningfulChange(this.state.selectionResult.selection, activeCand.markdown)) {
            ev.preventDefault();
            this.acceptSelectionCandidate(activeId);
          }
          return;
        }
        if (lowerKey === "1" && cands.ai_deslop) {
          ev.preventDefault();
          this.state.narrowActiveCandidate = "ai_deslop";
          this.renderCanvasPaper();
          this.renderInspector();
          return;
        }
        if (lowerKey === "2" && cands.v3_champion) {
          ev.preventDefault();
          this.state.narrowActiveCandidate = "v3_champion";
          this.renderCanvasPaper();
          this.renderInspector();
          return;
        }
        if (lowerKey === "d") {
          ev.preventDefault();
          this.state.selectionResultView =
            this.state.selectionResultView === "diff" ? "clean" : "diff";
          this.renderCanvasPaper();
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
            this.renderCanvasPaper();
            this.renderInspector();
            return;
          }
        }
      }
    });
  }

  // ========================================================================
  // Empty Writing Canvas & File Drop Transitions
  // ========================================================================

  private isShowingEmptyCanvas(): boolean {
    return (
      this.state.emptyCanvasActive ||
      (!this.state.markdown.trim() && this.state.viewMode === "rendered")
    );
  }

  private updateEmptyCanvasControls(): void {
    const hasText = this.state.markdown.trim().length > 0;
    const words = countWords(this.state.markdown);
    this.emptySwitchBtnEl.style.display = "none";
    this.emptyStartBtnEl.disabled = !hasText;
    this.emptyWordHintEl.textContent = hasText
      ? `${words.toLocaleString()} word${words === 1 ? "" : "s"} ready to review`
      : "Multi-line paste auto-switches to Workbench";
    this.renderEmptyAudienceChips();
  }

  private renderEmptyAudienceChips(): void {
    if (!this.emptyAudienceEl) return;
    const resolvedAudiences = this.getResolvedAudiences();
    const activeKey = normalizeAudienceKey(this.state.audience);

    const chipsHtml = resolvedAudiences
      .map((preset) => {
        const active = normalizeAudienceKey(preset.value) === activeKey;
        return `
          <button
            type="button"
            class="audience-pill-chip ${active ? "active" : ""}"
            aria-pressed="${active ? "true" : "false"}"
            data-launch-audience="${escapeHtml(preset.value)}"
          >${escapeHtml(preset.label)}</button>
        `;
      })
      .join("");

    this.emptyAudienceEl.innerHTML = `
      <div class="empty-audience-head">
        <span class="empty-audience-label">Pre-select audience</span>
        <span class="empty-audience-precedence">Your note &gt; My Voice &gt; Style Guide</span>
      </div>
      <div class="empty-audience-chips" role="group" aria-label="Pre-select audience">
        ${chipsHtml}
        <button type="button" class="audience-pill-chip is-add" data-launch-add-audience="true">
          + Add custom audience…
        </button>
      </div>
    `;

    this.emptyAudienceEl
      .querySelectorAll<HTMLButtonElement>("[data-launch-audience]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          const val = btn.dataset.launchAudience ?? "";
          if (!val) return;
          this.state.audience = this.resolveAudienceValue(val);
          this.state.audienceTouchedByUser = true;
          this.renderEmptyAudienceChips();
          this.renderToolbar();
        });
      });

    this.emptyAudienceEl
      .querySelector('[data-launch-add-audience="true"]')
      ?.addEventListener("click", () => {
        this.state.inspectorTab = "voice";
        this.state.addingCustomAudienceFor = "voice";
        this.state.customAudienceDraft = "";
        this.state.narrowPane = "inspector";
        this.workspaceEl.dataset.activePane = "inspector";
        this.updateWorkspaceWidthClass();
        this.renderToolbar();
        this.renderMobileTabs();
        this.renderInspector();
        if (!this.state.voiceProfile && !this.state.voiceLoading) {
          void this.refreshVoiceProfile();
        }
        requestAnimationFrame(() => {
          this.inspectorScrollEl.querySelector<HTMLInputElement>("#custom-audience-input")?.focus();
        });
      });
  }

  private exitEmptyCanvasToHighlightView(autoSwitched: boolean): void {
    const text = normalizeNewlines(this.state.markdown);
    if (!text.trim()) return;
    this.state.emptyCanvasActive = false;
    this.state.sourceKind = "empty";
    this.state.viewMode = "rendered";
    this.state.baselineMarkdown = text;
    this.state.title = extractDocTitle(text);
    this.state.hasAutoFocusedSuggestions = false;
    this.parsed = parseMarkdownDocument(text);
    this.markdownEditorEl.value = text;
    this.renderAll();
    void this.runInspectNow();
    if (autoSwitched) {
      this.showToast("Switched to Highlight View — ready to review");
    }
  }

  private async handleDroppedOrSelectedFile(file: File): Promise<void> {
    try {
      const content = await file.text();
      if (!content.trim()) {
        this.showToast(`"${file.name}" is empty`);
        return;
      }
      const extracted = extractDocTitle(content);
      const fallbackName = file.name.replace(/\.(md|markdown|txt)$/i, "") || "Untitled Draft";
      const title = extracted !== "Untitled Document" ? extracted : fallbackName;
      const hadExisting = this.state.markdown.trim().length > 0;
      this.state.sourceKind = "file";
      this.loadDocument(content, title, undefined, hadExisting, true);
      this.showToast(`Opened ${file.name}`);
    } catch (err) {
      this.showToast(`Unable to read file: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // ========================================================================
  // MCP Tool Input / Result Handlers
  // ========================================================================

  private handleToolInput(args: Record<string, unknown>): void {
    const md = typeof args.markdown === "string" ? args.markdown : undefined;
    const filePath = typeof args.file_path === "string" ? args.file_path.trim() : "";
    const title = typeof args.title === "string" ? args.title : undefined;
    const draftId = typeof args.draft_id === "string" ? args.draft_id : undefined;
    const audienceArg = typeof args.audience === "string" ? args.audience.trim() : "";

    if (audienceArg) {
      this.applyIncomingAudience(audienceArg, true);
    }

    if (md && md.trim()) {
      this.state.sourceKind = filePath ? "file" : "chat";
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
    if (Array.isArray(payload.audiences) && payload.audiences.length > 0) {
      this.state.audiences = payload.audiences;
    }
    if (payload.audience_profile && payload.audience_profile.is_custom) {
      const customProf = payload.audience_profile;
      const alreadyHas = this.state.audiences.some(
        (a) => normalizeAudienceKey(a.value) === normalizeAudienceKey(customProf.value),
      );
      if (!alreadyHas) {
        this.state.audiences = [...this.state.audiences, customProf];
      }
    }
    if (payload.voice_profile) {
      if (this.hasVoiceProfileContent(payload.voice_profile)) {
        this.applyVoiceProfileState(payload.voice_profile);
      } else {
        this.applyVoiceProfileState(payload.voice_profile, false);
        if (this.readCachedVoiceMarkdown()) {
          void this.refreshVoiceProfile(true);
        }
      }
    }
    if (typeof payload.audience === "string" && payload.audience.trim()) {
      this.applyIncomingAudience(payload.audience.trim(), true);
    }

    const hasMd = typeof payload.markdown === "string" && payload.markdown.trim().length > 0;
    if (
      payload.source_kind === "chat" ||
      payload.source_kind === "file" ||
      payload.source_kind === "empty"
    ) {
      this.state.sourceKind = payload.source_kind;
    } else if (hasMd) {
      this.state.sourceKind = payload.file_path?.trim() ? "file" : "chat";
    } else {
      this.state.sourceKind = "empty";
    }

    const incomingAgentSuggestions = Array.isArray(payload.agent_suggestions)
      ? payload.agent_suggestions
      : [];

    if (hasMd && payload.markdown) {
      this.loadDocument(
        payload.markdown,
        payload.title,
        payload.draft_id,
        false,
        true,
        incomingAgentSuggestions,
        Boolean(payload.inspection),
      );
    } else {
      this.state.agentSuggestions = incomingAgentSuggestions;
      if (payload.title && payload.title.trim()) this.state.title = payload.title.trim();
      if (payload.draft_id) this.state.draftId = payload.draft_id;
      if (!this.state.markdown.trim()) {
        this.state.emptyCanvasActive = true;
      }
    }

    if (payload.inspection) {
      this.state.inspection = payload.inspection;
      this.maybeAutoFocusSuggestionsTab();
    }
    this.renderAll();
    if (this.state.markdown.trim() && this.getAllSuggestions().length > 0) {
      this.schedulePrefetchTopSuggestions();
    }
  }

  private loadDocument(
    markdown: string,
    title?: string,
    draftId?: string,
    pushUndo = true,
    resetBaseline = true,
    agentSuggestions: TighteningSuggestion[] = [],
    skipInspect = false,
  ): void {
    const normalized = normalizeNewlines(markdown);
    if (pushUndo && this.state.markdown !== normalized) {
      this.pushUndo("Before loading document");
    }
    this.state.markdown = normalized;
    this.state.emptyCanvasActive = !normalized.trim();
    if (normalized.trim() && this.state.viewMode !== "split" && this.state.viewMode !== "markdown") {
      this.state.viewMode = "rendered";
    }
    if (resetBaseline) {
      this.state.baselineMarkdown = normalized;
      this.state.deselectedSuggestionIds.clear();
      this.state.dismissedSuggestionIds.clear();
      this.state.acceptedSuggestionIds.clear();
      this.state.noOpSuggestionIds.clear();
      this.state.hoveredSuggestionId = null;
      this.state.recentlyAccepted = null;
      if (this.recentlyAcceptedTimer !== null) {
        clearTimeout(this.recentlyAcceptedTimer);
        this.recentlyAcceptedTimer = null;
      }
      this.state.sessionStats = {
        editsAccepted: 0,
        crispPicks: 0,
        steadyPicks: 0,
      };
      this.state.scorecardResult = null;
      this.state.hasAutoFocusedSuggestions = false;
    }
    const extracted = extractDocTitle(normalized);
    this.state.title =
      title?.trim() || (extracted !== "Untitled Document" ? extracted : "Untitled Draft");
    if (draftId !== undefined) this.state.draftId = draftId;
    this.state.agentSuggestions = [...agentSuggestions];
    this.state.selection = null;
    this.state.selectionResult = null;
    this.state.docResult = null;
    this.state.errorBanner = null;
    this.state.floatingPill = null;
    this.parsed = parseMarkdownDocument(normalized);
    if (this.markdownEditorEl) {
      this.markdownEditorEl.value = normalized;
    }
    if (this.emptyCanvasTextareaEl) {
      this.emptyCanvasTextareaEl.value = normalized;
    }
    this.renderAll();
    if (normalized.trim()) {
      if (!skipInspect) {
        void this.runInspectNow();
      }
    } else {
      this.state.inspection = null;
      this.renderReadoutBar();
      this.renderInspector();
    }
  }

  // ========================================================================
  // Audience Presets, Custom Audiences & Voice Profile State (voice.md)
  // ========================================================================

  private getResolvedAudiences(): AudiencePreset[] {
    const extras: string[] = [
      ...(this.state.voiceProfile?.custom_audiences ?? []),
      ...this.state.sessionCustomAudiences,
    ];
    if (this.state.audience.trim()) {
      extras.push(this.state.audience.trim());
    }
    if (this.state.voiceProfile?.default_audience?.trim()) {
      extras.push(this.state.voiceProfile.default_audience.trim());
    }
    return mergeAudiencePresets(this.state.audiences, extras);
  }

  private resolveAudienceValue(raw: string): string {
    const clean = raw.trim();
    if (!clean) return DEFAULT_AUDIENCE_VALUE;
    const matched = findAudiencePreset(clean, this.getResolvedAudiences());
    return matched ? matched.value : clean;
  }

  private registerCustomAudienceLocally(name: string): void {
    const clean = name.trim();
    if (!clean) return;
    if (findAudiencePreset(clean, this.state.audiences)) return;
    const norm = normalizeAudienceKey(clean);
    if (!this.state.sessionCustomAudiences.some((a) => normalizeAudienceKey(a) === norm)) {
      this.state.sessionCustomAudiences.push(clean);
    }
  }

  private applyIncomingAudience(rawAudience: string, markTouched: boolean): void {
    const resolved = this.resolveAudienceValue(rawAudience);
    this.registerCustomAudienceLocally(resolved);
    this.state.audience = resolved;
    if (markTouched) {
      this.state.audienceTouchedByUser = true;
    }
  }

  private async refreshAudiences(): Promise<void> {
    try {
      const res = await this.bridge.listAudiences();
      let changed = false;
      if (Array.isArray(res.audiences) && res.audiences.length > 0) {
        this.state.audiences = res.audiences;
        changed = true;
      }
      if (Array.isArray(res.custom_audiences)) {
        for (const ca of res.custom_audiences) {
          this.registerCustomAudienceLocally(ca);
        }
        changed = true;
      }
      if (!this.state.audienceTouchedByUser && res.default_audience) {
        this.state.audience = this.resolveAudienceValue(res.default_audience);
        changed = true;
      } else if (this.state.audience) {
        this.state.audience = this.resolveAudienceValue(this.state.audience);
      }
      if (changed && (this.state.inspectorTab === "refine" || this.state.inspectorTab === "voice")) {
        this.renderInspector();
      }
    } catch {
      // Offline / older backend fallback — built-in DEFAULT_AUDIENCE_PRESETS stays active
    }
  }

  private async saveCustomAudience(rawName: string, context: "refine" | "voice"): Promise<void> {
    const clean = rawName.trim().replace(/\s+/g, " ");
    if (!clean) {
      this.showToast("Enter an audience name first");
      return;
    }

    const resolved = this.resolveAudienceValue(clean);
    this.registerCustomAudienceLocally(resolved);
    this.state.audience = resolved;
    this.state.audienceTouchedByUser = true;
    this.state.savingCustomAudience = true;
    this.renderInspector();

    let persisted = false;
    try {
      const req =
        context === "voice"
          ? { audience: resolved, custom_audience: resolved }
          : { custom_audience: resolved };
      const updated = await this.bridge.updateVoiceProfile(req);
      this.applyVoiceProfileState(updated);
      this.state.audience = resolved;
      persisted = true;
    } catch {
      // Keep active locally if backend is unreachable
    } finally {
      this.state.savingCustomAudience = false;
      this.state.addingCustomAudienceFor = null;
      this.state.customAudienceDraft = "";
      this.renderToolbar();
      this.renderInspector();
    }

    if (persisted) {
      void this.refreshAudiences();
      this.showToast(
        context === "voice"
          ? `Default audience saved: ${resolved}`
          : `Custom audience "${resolved}" saved to voice.md`,
      );
    } else {
      this.showToast(`Active audience set to "${resolved}"`);
    }
  }

  private readCachedVoiceMarkdown(): string {
    try {
      return window.localStorage?.getItem("readout_voice_md_v1")?.trim() || "";
    } catch {
      return "";
    }
  }

  private writeCachedVoiceMarkdown(markdown: string): void {
    try {
      const clean = (markdown || "").trim();
      if (clean) {
        window.localStorage?.setItem("readout_voice_md_v1", clean);
      } else {
        window.localStorage?.removeItem("readout_voice_md_v1");
      }
    } catch {
      // Ignore sandboxed storage restrictions
    }
  }

  private hasVoiceProfileContent(vp: VoiceProfile | null | undefined): boolean {
    if (!vp) return false;
    return Boolean(
      vp.exists ||
        (vp.preferences?.length ?? 0) > 0 ||
        (vp.preserve?.length ?? 0) > 0 ||
        (vp.avoid?.length ?? 0) > 0 ||
        (vp.taste_notes?.length ?? 0) > 0 ||
        (vp.custom_audiences?.length ?? 0) > 0,
    );
  }

  private applyVoiceProfileState(vp: VoiceProfile, persistCache = true): void {
    this.state.voiceProfile = vp;
    this.state.voiceRawDraft = vp.markdown || "";
    this.state.voiceError = null;
    if (persistCache && vp.markdown && this.hasVoiceProfileContent(vp)) {
      this.writeCachedVoiceMarkdown(vp.markdown);
    }
    for (const customAud of vp.custom_audiences ?? []) {
      this.registerCustomAudienceLocally(customAud);
    }
    if (!this.state.audienceTouchedByUser && vp.default_audience) {
      this.state.audience = this.resolveAudienceValue(vp.default_audience);
    }
  }

  private async refreshVoiceProfile(force = false): Promise<void> {
    if (!force && this.state.voiceProfile) return;
    this.state.voiceLoading = true;
    try {
      let vp = await this.bridge.getVoiceProfile();
      // If a remote ephemeral host reset after redeploy/sleep, rehydrate My Voice from localStorage automatically
      if (!this.hasVoiceProfileContent(vp)) {
        const cachedMd = this.readCachedVoiceMarkdown();
        if (cachedMd) {
          try {
            vp = await this.bridge.updateVoiceProfile({ raw_markdown: cachedMd });
          } catch {
            // Fall through with server template if sync fails
          }
        }
      }
      this.applyVoiceProfileState(vp);
    } catch {
      // Non-fatal in offline preview or older servers without voice memory endpoint
    } finally {
      this.state.voiceLoading = false;
      this.renderToolbar();
      if (this.state.inspectorTab === "voice" || this.state.inspectorTab === "refine") {
        this.renderInspector();
      }
    }
  }

  private async saveTasteNoteToVoice(note: string, category: VoiceRuleCategory = "preference"): Promise<boolean> {
    const clean = note.trim();
    if (!clean) return false;
    this.state.voiceSaving = true;
    this.state.voiceError = null;
    if (this.state.inspectorTab === "voice") {
      this.renderInspector();
    }
    try {
      const updated = await this.bridge.updateVoiceProfile({
        note: clean,
        category,
      });
      this.applyVoiceProfileState(updated);
      this.state.voiceSaving = false;
      this.renderToolbar();
      this.renderInspector();
      return true;
    } catch (err) {
      this.state.voiceError = err instanceof Error ? err.message : String(err);
      this.state.voiceSaving = false;
      this.showToast(`Could not save to voice.md: ${this.state.voiceError}`);
      if (this.state.inspectorTab === "voice") {
        this.renderInspector();
      }
      return false;
    } finally {
      this.state.voiceSaving = false;
    }
  }

  private async saveVoiceMarkdownRaw(markdown: string): Promise<void> {
    if (!markdown.trim()) {
      this.showToast("voice.md cannot be blank — keep at least a heading");
      return;
    }
    this.state.voiceSaving = true;
    this.state.voiceError = null;
    this.renderInspector();
    try {
      const updated = await this.bridge.updateVoiceProfile({ raw_markdown: markdown });
      this.writeCachedVoiceMarkdown(updated.markdown || markdown);
      this.applyVoiceProfileState(updated, false);
      this.renderToolbar();
      this.showToast("Saved voice.md");
    } catch (err) {
      this.state.voiceError = err instanceof Error ? err.message : String(err);
      this.showToast(`Save failed: ${this.state.voiceError}`);
    } finally {
      this.state.voiceSaving = false;
      this.renderInspector();
    }
  }

  private async updateVoiceDefaultAudience(audience: string): Promise<void> {
    this.state.voiceSaving = true;
    try {
      const updated = await this.bridge.updateVoiceProfile({ audience });
      this.applyVoiceProfileState(updated);
      this.state.audience = audience;
      this.showToast(`Default audience saved: ${audience}`);
    } catch (err) {
      this.showToast(`Could not update audience: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.state.voiceSaving = false;
      this.renderToolbar();
      this.renderInspector();
    }
  }

  private async removeVoiceRule(ruleText: string): Promise<void> {
    const vp = this.state.voiceProfile;
    if (!vp) return;
    const nextMd = removeBulletLineFromVoiceMarkdown(vp.markdown || "", ruleText);
    await this.saveVoiceMarkdownRaw(nextMd);
  }

  private async recordTakeChoiceQuietly(take: "crisp" | "steady"): Promise<void> {
    if (!this.state.useVoiceProfile) return;
    try {
      const updated = await this.bridge.updateVoiceProfile({ chosen_take: take });
      this.applyVoiceProfileState(updated);
      if (this.state.inspectorTab === "voice") {
        this.renderInspector();
      }
    } catch {
      // Quiet learning — never block or interrupt editing
    }
  }

  // ========================================================================
  // Actionable Tightening Suggestions Helpers
  // ========================================================================

  private inferAgentSemanticKinds(s: TighteningSuggestion): Set<string> {
    const kinds = new Set<string>();
    const text = `${s.title || ""} ${s.detail || ""} ${s.suggested_note || ""}`.toLowerCase();
    if (/(break\s+up|split).*(dense\s+)?paragraph|wall\s+of\s+prose|into\s+\d+[–-]\d+\s+.*paragraphs/.test(text)) {
      kinds.add("dense_paragraphs");
    }
    if (/long\s+sentence|multi-clause|over\s+\d+\s*words/.test(text)) {
      kinds.add("long_sentences");
    }
    if (/passive\s+(voice|construction)|active\s+voice/.test(text)) {
      kinds.add("passive_voice");
    }
    if (/vague\s+qualifier|softener|hedg/.test(text)) {
      kinds.add("vague_qualifiers");
    }
    if (/wordy\s+phrase|filler\s+phrase/.test(text)) {
      kinds.add("wordy_phrases");
    }
    if (/bold[- ]?lead[- ]?in|bullet\s+soup|pseudo[- ]?heading|ai\s+framing|recap\s+heading/.test(text)) {
      kinds.add("slop");
    }
    if (/question\s+heading/.test(text)) {
      kinds.add("question_heading");
    }
    if (/numbered\s+heading|heading\s+number|remove\s+numbering/.test(text)) {
      kinds.add("numbered_heading");
    }
    return kinds;
  }

  private getAllRawSuggestions(): EnrichedSuggestion[] {
    const out: EnrichedSuggestion[] = [];
    const seen = new Set<string>();
    const agentBlockKinds = new Set<string>();

    const pushUnique = (s: TighteningSuggestion, isAgent = false) => {
      if (!s || !s.title) return;
      const stableId = s.id || `${s.sec_idx ?? "doc"}::${s.kind}::${s.title.toLowerCase()}`;
      if (seen.has(stableId)) return;

      const enriched: EnrichedSuggestion = { ...s, id: stableId, isAgent };

      if (isAgent) {
        const inferredKinds = this.inferAgentSemanticKinds(s);
        if (inferredKinds.size > 0 && this.parsed.blocks.length > 0) {
          const target = this.resolveSuggestionTarget(enriched);
          const blkId = target.primaryBlock?.id;
          if (blkId !== undefined) {
            for (const k of inferredKinds) {
              agentBlockKinds.add(`${blkId}::${k}`);
            }
          }
        }
      } else if (agentBlockKinds.size > 0 && this.parsed.blocks.length > 0) {
        // Avoid double-counting when an Agent card already covers the exact same block + clarity kind
        const target = this.resolveSuggestionTarget(enriched);
        const blkId = target.primaryBlock?.id;
        if (blkId !== undefined && agentBlockKinds.has(`${blkId}::${s.kind}`)) {
          return;
        }
      }

      seen.add(stableId);
      out.push(enriched);
    };

    for (const s of this.state.agentSuggestions) {
      pushUnique(s, true);
    }
    for (const s of this.state.inspection?.suggestions ?? []) {
      pushUnique(s, false);
    }
    for (const sec of this.state.inspection?.sections ?? []) {
      for (const s of sec.suggestions ?? []) {
        pushUnique(
          {
            ...s,
            sec_idx: s.sec_idx !== undefined ? s.sec_idx : sec.sec_idx,
            heading: s.heading || sec.heading,
          },
          false,
        );
      }
    }

    return out;
  }

  private hasMeaningfulChange(beforeText: string, afterText: string): boolean {
    const beforeNorm = beforeText.replace(/\r\n/g, "\n").trim();
    const afterNorm = afterText.replace(/\r\n/g, "\n").trim();
    if (!afterNorm || beforeNorm === afterNorm) return false;
    const diff = computeWordDiff(beforeNorm, afterNorm);
    if (diff.stats.addedWords > 0 || diff.stats.removedWords > 0) return true;
    const beforeParas = beforeNorm.split(/\n\s*\n/).length;
    const afterParas = afterNorm.split(/\n\s*\n/).length;
    if (beforeParas !== afterParas) return true;
    const beforeLines = beforeNorm.split("\n").length;
    const afterLines = afterNorm.split("\n").length;
    if (beforeLines !== afterLines) return true;
    return false;
  }

  private formatDiffDeltaLabel(
    beforeText: string,
    afterText: string,
    diff: WordDiffResult,
  ): string {
    const beforeParas = beforeText.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length;
    const afterParas = afterText.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length;
    const paraNote =
      afterParas > beforeParas
        ? `Split into ${afterParas} paragraphs`
        : afterParas < beforeParas
          ? `Merged into ${afterParas} paragraph${afterParas === 1 ? "" : "s"}`
          : "";

    if (diff.stats.removedWords > 0 || diff.stats.addedWords > 0) {
      const wordPart = `−${diff.stats.removedWords}w / +${diff.stats.addedWords}w`;
      return paraNote ? `${wordPart} · ${paraNote}` : wordPart;
    }
    if (paraNote) return paraNote;
    return "Reformatted";
  }

  private removeNoOpSuggestion(suggestionId: string, showToast = true): void {
    if (!suggestionId) return;
    this.state.noOpSuggestionIds.add(suggestionId);
    this.state.deselectedSuggestionIds.delete(suggestionId);
    this.state.agentSuggestions = this.state.agentSuggestions.filter((s) => s.id !== suggestionId);
    if (this.state.hoveredSuggestionId === suggestionId) {
      this.state.hoveredSuggestionId = null;
      this.clearHoverSpotlight();
    }
    if (this.state.activeSuggestionId === suggestionId) {
      this.state.selection = null;
      this.state.selectionResult = null;
      this.state.selectionScopeAnchor = null;
      this.state.floatingPill = null;
      this.state.activeSuggestionId = null;
      this.state.activeSuggestionCueTitle = null;
      this.state.activeSuggestionDetail = null;
      this.state.activeSuggestionSeverity = null;
      this.state.activeSuggestionHeading = null;
      this.state.activeSuggestionGuidance = "";
      this.state.userGuidance = "";
      this.state.errorBanner = null;
      this.state.inspectorTab = "refine";
      this.state.narrowPane = "inspector";
      this.workspaceEl.dataset.activePane = "inspector";
    }
    this.updateWorkspaceWidthClass();
    this.renderReadoutBar();
    this.renderCanvasPaper();
    this.renderNarrowSelectionBar();
    this.renderFloatingPill();
    this.renderInspector();
    this.renderMobileTabs();
    if (showToast) {
      this.showToast("No changes needed — removed suggestion from list");
    }
  }

  private getAllSuggestions(): EnrichedSuggestion[] {
    return this.getAllRawSuggestions().filter(
      (s) =>
        !this.state.dismissedSuggestionIds.has(s.id) &&
        !this.state.acceptedSuggestionIds.has(s.id) &&
        !this.state.noOpSuggestionIds.has(s.id),
    );
  }

  private getDismissedSuggestionsCount(): number {
    return this.getAllRawSuggestions().filter((s) =>
      this.state.dismissedSuggestionIds.has(s.id),
    ).length;
  }

  private dismissSuggestion(id: string): void {
    if (!id) return;
    this.state.dismissedSuggestionIds.add(id);
    this.state.deselectedSuggestionIds.delete(id);
    if (this.state.hoveredSuggestionId === id) {
      this.state.hoveredSuggestionId = null;
      this.clearHoverSpotlight();
    }
    if (this.state.activeSuggestionId === id) {
      this.state.selection = null;
      this.state.selectionResult = null;
      this.state.selectionScopeAnchor = null;
      this.state.floatingPill = null;
      this.state.activeSuggestionId = null;
      this.state.activeSuggestionCueTitle = null;
      this.state.activeSuggestionDetail = null;
      this.state.activeSuggestionSeverity = null;
      this.state.activeSuggestionHeading = null;
      this.state.activeSuggestionGuidance = "";
      this.state.userGuidance = "";
      this.state.errorBanner = null;
      this.state.inspectorTab = "refine";
    }
    this.updateWorkspaceWidthClass();
    this.renderReadoutBar();
    this.renderCanvasPaper();
    this.renderNarrowSelectionBar();
    this.renderFloatingPill();
    this.renderInspector();
    this.renderMobileTabs();
    this.showToast("Suggestion dismissed — click Restore anytime to bring it back");
  }

  private restoreDismissedSuggestions(): void {
    const count = this.getDismissedSuggestionsCount();
    this.state.dismissedSuggestionIds.clear();
    this.renderReadoutBar();
    this.renderCanvasPaper();
    this.renderInspector();
    this.renderMobileTabs();
    if (count > 0) {
      this.showToast(`Restored ${count} dismissed suggestion${count === 1 ? "" : "s"}`);
    }
  }

  private extractSuggestionNeedles(s: TighteningSuggestion): string[] {
    const needles: string[] = [];
    if (s.excerpt && s.excerpt.trim().length >= 4) {
      const clean = s.excerpt.trim().replace(/^["'“]+|["'”]+$/g, "").replace(/\.{3,}$/, "").trim();
      if (clean.length >= 4) needles.push(clean);
    }
    for (const src of [s.title, s.detail]) {
      if (!src) continue;
      const matches = src.matchAll(/["“]([^"”]{4,90})["”]/g);
      for (const m of matches) {
        const phrase = m[1].trim();
        if (phrase.length >= 4) needles.push(phrase);
      }
    }
    return Array.from(new Set(needles));
  }

  private resolveSuggestionTarget(s: EnrichedSuggestion): {
    primaryBlock: IndexedBlock | null;
    extraBlocks: IndexedBlock[];
    matchedSection: IndexedSection | undefined;
    needles: string[];
    sectionLabel: string;
    kindLabel: string;
    wordCount: number;
  } {
    const normHeading = s.heading ? normalizeHeadingKey(s.heading) : "";
    let matchedSection: IndexedSection | undefined;
    if (normHeading && normHeading !== "document" && normHeading !== "document-wide") {
      matchedSection = this.parsed.sections.find((sec) => sec.normalizedHeading === normHeading);
    }
    if (!matchedSection && s.sec_idx !== null && s.sec_idx >= 0) {
      matchedSection =
        this.parsed.sections.find((sec) => sec.secIdx === s.sec_idx) ??
        this.parsed.sections[s.sec_idx];
    }

    const needles = this.extractSuggestionNeedles(s);
    const isHeadingCue = s.kind === "numbered_heading" || s.kind === "question_heading";
    const candidateBlocks = matchedSection
      ? this.parsed.blocks.filter(
          (b) =>
            b.startOffset >= matchedSection!.startOffset &&
            b.endOffset <= matchedSection!.endOffset &&
            (isHeadingCue || b.id !== matchedSection!.headingBlockId) &&
            b.type !== "hr",
        )
      : this.parsed.blocks.filter((b) => (isHeadingCue || b.type !== "heading") && b.type !== "hr");

    const proseBlocks = candidateBlocks.filter((b) => b.type !== "code");
    const searchPool = proseBlocks.length > 0 ? proseBlocks : candidateBlocks;

    let matchedBlock: IndexedBlock | null = null;
    if (needles.length > 0) {
      for (const blk of searchPool) {
        const low = blk.raw.replace(/\s+/g, " ").toLowerCase();
        if (needles.some((n) => low.includes(n.replace(/\s+/g, " ").toLowerCase().slice(0, 60)))) {
          matchedBlock = blk;
          break;
        }
      }
      if (!matchedBlock && matchedSection) {
        // Fallback across full doc if excerpt sits slightly outside section bounds
        for (const blk of this.parsed.blocks) {
          if (blk.type === "code" || blk.type === "hr") continue;
          const low = blk.raw.replace(/\s+/g, " ").toLowerCase();
          if (needles.some((n) => low.includes(n.replace(/\s+/g, " ").toLowerCase().slice(0, 60)))) {
            matchedBlock = blk;
            break;
          }
        }
      }
    }

    let primaryBlock: IndexedBlock | null = matchedBlock;
    let extraBlocks: IndexedBlock[] = [];
    if (!primaryBlock) {
      if (searchPool.length > 0) {
        primaryBlock = searchPool[0];
        extraBlocks = searchPool.slice(1, 3);
      } else if (matchedSection) {
        primaryBlock =
          this.parsed.blocks.find((b) => b.id === matchedSection!.headingBlockId) ?? null;
      } else {
        primaryBlock = this.parsed.blocks[0] ?? null;
      }
    }

    const secHeading = matchedSection?.heading || s.heading || "Document";
    const sectionLabel =
      matchedSection && !secHeading.startsWith("§")
        ? `§${secHeading}`
        : secHeading;
    const kindLabel = s.isAgent
      ? "Agent suggestion"
      : s.kind
        ? s.kind
            .replace(/_/g, " ")
            .replace(/\b\w/g, (ch) => ch.toUpperCase())
            .replace(/\bAi\b/g, "AI")
        : "Clarity cue";
    const wordCount = primaryBlock ? countWords(primaryBlock.raw) : 0;

    return {
      primaryBlock,
      extraBlocks,
      matchedSection,
      needles,
      sectionLabel,
      kindLabel,
      wordCount,
    };
  }

  private clearHoverSpotlight(): void {
    this.renderedPaperEl
      .querySelectorAll(".is-hover-spotlight, .is-hover-spotlight-child")
      .forEach((el) => el.classList.remove("is-hover-spotlight", "is-hover-spotlight-child"));
    this.renderedPaperEl
      .querySelectorAll("mark.readout-cue-mark.is-active-cue")
      .forEach((el) => el.classList.remove("is-active-cue"));
  }

  private clearSectionLinkedCards(): void {
    this.inspectorScrollEl
      .querySelectorAll(".suggestion-card.is-section-linked")
      .forEach((el) => el.classList.remove("is-section-linked"));
  }

  private previewSectionSuggestionsOnRight(secIdx: number, heading: string): void {
    this.clearSectionLinkedCards();
    if (this.state.inspectorTab !== "refine" || this.state.selection) return;
    const normHeading = normalizeHeadingKey(heading || "");
    const cards = Array.from(
      this.inspectorScrollEl.querySelectorAll<HTMLElement>("[data-suggestion-card-id]"),
    );
    const matches = cards.filter((card) => {
      const cSec = card.dataset.suggestionSecIdx ?? "";
      const cHead = card.dataset.suggestionSecHeading ?? "";
      return (cSec !== "" && Number(cSec) === secIdx) || (normHeading && cHead === normHeading);
    });
    if (matches.length === 0) return;
    for (const m of matches) {
      m.classList.add("is-section-linked");
    }
    const first = matches[0];
    const paneRect = this.inspectorScrollEl.getBoundingClientRect();
    const cardRect = first.getBoundingClientRect();
    if (cardRect.top < paneRect.top + 8 || cardRect.bottom > paneRect.bottom - 8) {
      first.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  private scrollDocumentToSuggestion(suggestion: EnrichedSuggestion): void {
    if (this.isShowingEmptyCanvas() || this.state.viewMode === "markdown") return;
    const mark = this.renderedPaperEl.querySelector<HTMLElement>(
      `mark.readout-cue-mark[data-cue-id="${CSS.escape(suggestion.id)}"]`,
    );
    if (mark) {
      mark.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const target = this.resolveSuggestionTarget(suggestion);
    if (!target.primaryBlock) return;
    const primaryEl = this.renderedPaperEl.querySelector<HTMLElement>(
      `[data-block-id="${target.primaryBlock.id}"]`,
    );
    primaryEl?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  private highlightCueInElement(
    container: HTMLElement,
    phrases: string[],
    suggestion: EnrichedSuggestion,
  ): boolean {
    if (phrases.length === 0) return false;
    const sorted = [...phrases].filter((p) => p.length >= 4).sort((a, b) => b.length - a.length);
    let highlightedAny = false;
    for (const phrase of sorted) {
      // Match first ~90 chars cleanly if a multi-sentence passage spans inline code tags
      const rawNeedles = [phrase];
      const firstSentence = phrase.split(/(?<=[.!?])\s+/)[0]?.trim() ?? "";
      if (firstSentence.length >= 12 && firstSentence !== phrase) {
        rawNeedles.push(firstSentence);
      }
      if (phrase.length > 70) {
        rawNeedles.push(phrase.slice(0, 64).trim());
      }
      let matchedThisPhrase = false;
      for (const needle of rawNeedles) {
        if (matchedThisPhrase || needle.length < 4) break;
        const needleLow = needle.toLowerCase();
        const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
        const textNodes: Text[] = [];
        let cur = walker.nextNode();
        while (cur) {
          const parentEl = cur.parentElement;
          if (
            parentEl &&
            !parentEl.closest("code, pre, mark, math, annotation, [data-math], [data-inline-diff-ui]") &&
            (cur.nodeValue?.toLowerCase().includes(needleLow) ?? false)
          ) {
            textNodes.push(cur as Text);
          }
          cur = walker.nextNode();
        }
        for (const node of textNodes) {
          const val = node.nodeValue ?? "";
          const idx = val.toLowerCase().indexOf(needleLow);
          if (idx === -1) continue;
          const range = document.createRange();
          range.setStart(node, idx);
          range.setEnd(node, Math.min(val.length, idx + needle.length));
          const mark = document.createElement("mark");
          mark.className = `readout-cue-mark sev-${suggestion.severity}`;
          mark.dataset.cueId = suggestion.id;
          mark.title = `${SEVERITY_LABELS[suggestion.severity]} · ${suggestion.title} (click to view)`;
          try {
            range.surroundContents(mark);
            matchedThisPhrase = true;
            highlightedAny = true;
            break;
          } catch {
            // Ignore cross-element boundary edge cases safely
          }
        }
      }
      if (highlightedAny) break;
    }
    return highlightedAny;
  }

  private setHoveredSuggestion(suggestion: EnrichedSuggestion | null): void {
    const nextId = suggestion?.id ?? null;
    if (this.state.hoveredSuggestionId === nextId) return;
    this.state.hoveredSuggestionId = nextId;

    this.inspectorScrollEl.querySelectorAll<HTMLElement>("[data-suggestion-card-id]").forEach((el) => {
      el.classList.toggle("is-hovered", nextId !== null && el.dataset.suggestionCardId === nextId);
    });

    this.clearHoverSpotlight();
    if (!suggestion || this.isShowingEmptyCanvas() || this.state.viewMode === "markdown") return;

    // Emphasize any inline cue marks for this suggestion (zero layout shift, zero involuntary scroll!)
    const marks = this.renderedPaperEl.querySelectorAll<HTMLElement>(
      `mark.readout-cue-mark[data-cue-id="${CSS.escape(suggestion.id)}"]`,
    );
    marks.forEach((m) => m.classList.add("is-active-cue"));

    const target = this.resolveSuggestionTarget(suggestion);
    if (!target.primaryBlock) return;

    const primaryEl = this.renderedPaperEl.querySelector<HTMLElement>(
      `[data-block-id="${target.primaryBlock.id}"]`,
    );
    primaryEl?.classList.add("is-hover-spotlight");

    for (const extra of target.extraBlocks) {
      const extraEl = this.renderedPaperEl.querySelector<HTMLElement>(
        `[data-block-id="${extra.id}"]`,
      );
      extraEl?.classList.add("is-hover-spotlight-child");
    }
  }

  private chooseInitialAdapterForSuggestion(
    s: Pick<TighteningSuggestion, "kind" | "title" | "detail" | "suggested_note" | "severity">,
    selectionText: string,
  ): SelectionPolishMode {
    const guidance = `${s.title || ""} ${s.detail || ""} ${s.suggested_note || ""}`;
    const asksParaSplit =
      s.kind === "dense_paragraphs" ||
      /(break\s+up|split).*(dense\s+)?paragraph|into\s+\d+[–-]\d+\s+.*paragraphs/i.test(guidance);
    if (
      asksParaSplit ||
      s.kind === "slop" ||
      s.kind === "bullet_heavy" ||
      (s.kind === "long_sentences" && countWords(selectionText) >= 36) ||
      (countWords(selectionText) >= 120 && s.severity === "high")
    ) {
      return "ai_deslop";
    }
    return "v3_champion";
  }

  private missedBatchCraftGoal(
    kinds: string[],
    beforeText: string,
    afterText: string,
  ): string | null {
    const cleanAfter = afterText.replace(/\r\n/g, "\n").trim();
    if (!cleanAfter) return "Rewrite the passage without returning empty output.";

    if (kinds.includes("long_sentences")) {
      const noLinks = cleanAfter.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
      const sentences = noLinks.split(/(?<=[.!?])(?:["')\]”’*_`]*)\s+/);
      const maxSentWords = sentences.reduce((mx, sent) => {
        const collapsed = sent.replace(/(?<!\\)\$[^$\n]+?\$/g, "MATH");
        const wc = collapsed.split(/\s+/).filter((t) => /[A-Za-z0-9]/.test(t)).length;
        return Math.max(mx, wc);
      }, 0);
      if (maxSentWords > 32) {
        return "Your rewrite MUST split every sentence over 32 words into 2+ separate sentences of <= 25 words each separated by a period.";
      }
    }

    if (kinds.includes("dense_paragraphs")) {
      const beforeParas = beforeText.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length;
      const afterParas = cleanAfter.split(/\n\s*\n/).length;
      if (beforeParas <= 1 && afterParas <= 1 && countWords(cleanAfter) > 110) {
        return "Split this dense paragraph into 2-3 separate shorter paragraphs separated by blank lines.";
      }
    }

    if (kinds.includes("passive_voice")) {
      const noCode = cleanAfter.replace(/`[^`\n]+`/g, "");
      const passiveRe =
        /\b(?:is|are|was|were|be|been|being)\s+(?:being\s+)?(?:handled|managed|processed|executed|performed|created|generated|stored|passed|returned|checked|verified|validated|enforced|applied|used|utilized|called|invoked|designed|implemented|triggered|evaluated|computed|routed|rewritten|updated|configured|supported|required|expected|considered|determined|maintained)\b/i;
      const m = passiveRe.exec(noCode);
      if (m) {
        return `Eliminate the passive phrase "${m[0]}" and rewrite in active voice naming the acting component.`;
      }
    }

    if (kinds.includes("numbered_heading")) {
      if (/^#{2,6}[ \t]+(?:\d+(?:\.\d+)+[.)]?|\d+[.)])[ \t]+/m.test(cleanAfter)) {
        return "Remove the leading numeric prefix (e.g. '1. ', '2.1 ') from the Markdown heading while preserving the '#' level and title wording.";
      }
    }

    return null;
  }

  private requestStopBatch(): void {
    if (!this.state.applyingBatch || this.batchStopRequested) return;
    this.batchStopRequested = true;
    try {
      this.batchAbortController?.abort();
    } catch {
      // Ignore abort errors
    }
    const resolve = this.batchStopResolver;
    this.batchStopResolver = null;
    resolve?.();
  }

  private async runApplySuggestionsBatch(targets: EnrichedSuggestion[]): Promise<void> {
    if (
      targets.length === 0 ||
      this.state.applyingBatch ||
      this.state.polishingDoc ||
      this.state.polishingSelection
    ) {
      return;
    }

    const md = this.state.markdown;
    if (!md.trim()) return;

    // Pause background prefetch immediately so batch gets exclusive transport bandwidth
    this.prefetchGeneration += 1;

    // Group targets onto non-overlapping surgical Markdown spans so overlapping suggestions merge cleanly
    interface BatchTarget {
      startOffset: number;
      endOffset: number;
      label: string;
      granularity: SelectionGranularity;
      notes: string[];
      kinds: string[];
      suggestionIds: string[];
      initialMode: SelectionPolishMode;
    }

    const rawTargets: BatchTarget[] = [];
    for (const s of targets) {
      const note = (s.suggested_note || s.title).trim();
      const excerptList: Array<string | undefined> =
        Array.isArray(s.excerpts) && s.excerpts.length > 0
          ? s.excerpts
          : [s.excerpt];
      const seenSpanKeys = new Set<string>();
      for (const ex of excerptList) {
        const probe: TighteningSuggestion = ex ? { ...s, excerpt: ex } : s;
        const surgical = this.findSurgicalSelectionForSuggestion(probe);
        if (!surgical) continue;
        const { sel } = surgical;
        const spanKey = `${sel.startOffset}:${sel.endOffset}`;
        if (seenSpanKeys.has(spanKey)) continue;
        seenSpanKeys.add(spanKey);
        const initialMode = this.chooseInitialAdapterForSuggestion(s, sel.text);
        rawTargets.push({
          startOffset: sel.startOffset,
          endOffset: sel.endOffset,
          label: sel.label,
          granularity: sel.granularity,
          notes: note ? [note] : [],
          kinds: s.kind ? [s.kind] : [],
          suggestionIds: [s.id],
          initialMode,
        });
      }
    }

    if (rawTargets.length === 0) {
      this.showToast("No editable text passages matched the selected suggestions");
      return;
    }

    rawTargets.sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
    const merged: BatchTarget[] = [];
    for (const item of rawTargets) {
      const prev = merged[merged.length - 1];
      if (prev && item.startOffset < prev.endOffset) {
        prev.endOffset = Math.max(prev.endOffset, item.endOffset);
        for (const n of item.notes) {
          if (!prev.notes.includes(n)) prev.notes.push(n);
        }
        for (const k of item.kinds) {
          if (!prev.kinds.includes(k)) prev.kinds.push(k);
        }
        prev.suggestionIds.push(...item.suggestionIds);
        if (item.initialMode === "ai_deslop") {
          prev.initialMode = "ai_deslop";
        }
      } else {
        merged.push({
          ...item,
          notes: [...item.notes],
          kinds: [...item.kinds],
          suggestionIds: [...item.suggestionIds],
        });
      }
    }

    const runSeq = ++this.batchRunSeq;
    this.batchStopRequested = false;
    this.batchAbortController = new AbortController();
    const abortSignal = this.batchAbortController.signal;
    const stopPromise = new Promise<void>((resolve) => {
      this.batchStopResolver = resolve;
    });

    this.clearHoverSpotlight();
    this.state.hoveredSuggestionId = null;
    this.state.applyingBatch = true;
    this.state.batchProgress = { done: 0, total: merged.length, applied: 0 };
    this.state.errorBanner = null;
    this.startElapsedTimer();
    this.renderToolbar();
    this.renderInspector();

    const replacements: Array<{
      startOffset: number;
      endOffset: number;
      replacement: string;
      suggestionIds: string[];
      adapter: AdapterId;
    }> = [];
    const noOpIds: string[] = [];
    let failedCount = 0;

    const refreshBatchProgressUi = () => {
      const prevScroll = this.inspectorScrollEl.scrollTop;
      this.renderInspector();
      this.inspectorScrollEl.scrollTop = prevScroll;
    };

    try {
      let nextIndex = 0;
      const workerCount = Math.min(3, merged.length);

      const runWorker = async () => {
        while (
          !this.batchStopRequested &&
          runSeq === this.batchRunSeq &&
          nextIndex < merged.length
        ) {
          const item = merged[nextIndex++];
          const sel = createActiveSelection(md, item.startOffset, item.endOffset, {
            granularity: item.granularity,
            label: item.label,
          });
          if (!sel) {
            if (!this.batchStopRequested && runSeq === this.batchRunSeq && this.state.batchProgress) {
              this.state.batchProgress = {
                ...this.state.batchProgress,
                done: this.state.batchProgress.done + 1,
              };
              refreshBatchProgressUi();
            }
            continue;
          }

          try {
            // Instant 0 ms reuse if already prefetched for single-suggestion target
            let res: PolishSelectionResult | null = null;
            if (item.suggestionIds.length === 1) {
              res = this.getPrefetchedResult(item.suggestionIds[0], sel.text);
            }

            if (!res) {
              res = await this.bridge.polishSelection(
                {
                  selection: sel.text,
                  surrounding_before: this.state.includeContext ? sel.surroundingBefore : "",
                  surrounding_after: this.state.includeContext ? sel.surroundingAfter : "",
                  doc_title: this.state.title,
                  user_guidance: item.notes.join(" "),
                  taste_presets: Array.from(this.state.selectedPresets),
                  audience: this.state.audience,
                  mode: item.initialMode,
                  det_retry: true,
                  use_voice_profile: this.state.useVoiceProfile,
                  remember_preference: false,
                },
                abortSignal,
              );
            }

            if (this.batchStopRequested || runSeq !== this.batchRunSeq) return;

            let winnerKey: AdapterId =
              res.auto_winner === "v3_champion"
                ? "v3_champion"
                : res.auto_winner === "ai_deslop"
                  ? "ai_deslop"
                  : item.initialMode === "ai_deslop"
                    ? "ai_deslop"
                    : "v3_champion";
            let cand =
              res.candidates[winnerKey] ??
              res.candidates.ai_deslop ??
              res.candidates.v3_champion;

            const initialHasDiff = Boolean(cand && this.hasMeaningfulChange(sel.text, cand.markdown));
            const craftMiss = cand
              ? this.missedBatchCraftGoal(item.kinds, sel.text, cand.markdown)
              : null;

            if (
              item.initialMode === "v3_champion" &&
              !res.candidates.ai_deslop &&
              (!initialHasDiff || craftMiss !== null)
            ) {
              const reinforcedGuidance = craftMiss
                ? `${item.notes.join(" ")} ${craftMiss}`.trim()
                : item.notes.join(" ");
              const stronger = await this.bridge.polishSelection(
                {
                  selection: sel.text,
                  surrounding_before: this.state.includeContext ? sel.surroundingBefore : "",
                  surrounding_after: this.state.includeContext ? sel.surroundingAfter : "",
                  doc_title: this.state.title,
                  user_guidance: reinforcedGuidance,
                  taste_presets: Array.from(this.state.selectedPresets),
                  audience: this.state.audience,
                  mode: "ai_deslop",
                  det_retry: true,
                  use_voice_profile: this.state.useVoiceProfile,
                  remember_preference: false,
                },
                abortSignal,
              );
              if (this.batchStopRequested || runSeq !== this.batchRunSeq) return;
              const aiCand = stronger.candidates.ai_deslop;
              if (aiCand && this.hasMeaningfulChange(sel.text, aiCand.markdown)) {
                const aiMiss = this.missedBatchCraftGoal(item.kinds, sel.text, aiCand.markdown);
                if (!initialHasDiff || (craftMiss !== null && aiMiss === null)) {
                  res = stronger;
                  winnerKey = "ai_deslop";
                  cand = aiCand;
                }
              }
            }

            if (this.batchStopRequested || runSeq !== this.batchRunSeq) return;

            if (cand && this.hasMeaningfulChange(sel.text, cand.markdown)) {
              replacements.push({
                startOffset: item.startOffset,
                endOffset: item.endOffset,
                replacement: cand.markdown,
                suggestionIds: item.suggestionIds,
                adapter: winnerKey,
              });
            } else {
              noOpIds.push(...item.suggestionIds);
            }
          } catch {
            if (this.batchStopRequested || runSeq !== this.batchRunSeq) return;
            failedCount += 1;
          } finally {
            if (!this.batchStopRequested && runSeq === this.batchRunSeq && this.state.batchProgress) {
              this.state.batchProgress = {
                done: this.state.batchProgress.done + 1,
                total: this.state.batchProgress.total,
                applied: replacements.length,
              };
              refreshBatchProgressUi();
            }
          }
        }
      };

      const workers = Array.from({ length: workerCount }, () => runWorker());
      await Promise.race([Promise.all(workers), stopPromise]);

      const wasStopped = this.batchStopRequested;
      const completedReplacements = [...replacements];
      const appliedIdsPreview = new Set<string>();
      for (const rep of completedReplacements) {
        for (const sid of rep.suggestionIds) appliedIdsPreview.add(sid);
      }
      // Only mark a suggestion as no-op if NONE of its targets succeeded
      const completedNoOps = Array.from(new Set(noOpIds)).filter(
        (sid) => !appliedIdsPreview.has(sid),
      );
      const agentIdSet = new Set(targets.filter((t) => t.isAgent).map((t) => t.id));

      if (completedNoOps.length > 0) {
        for (const sid of completedNoOps) {
          if (agentIdSet.has(sid)) {
            this.state.noOpSuggestionIds.add(sid);
          }
          this.state.deselectedSuggestionIds.delete(sid);
        }
        this.state.agentSuggestions = this.state.agentSuggestions.filter(
          (s) => !this.state.noOpSuggestionIds.has(s.id),
        );
      }

      if (completedReplacements.length === 0) {
        if (completedNoOps.length > 0) {
          this.renderReadoutBar();
          this.renderCanvasPaper();
          this.renderInspector();
          this.renderMobileTabs();
        }
        this.showToast(
          wasStopped
            ? "Stopped tightening — no passages modified yet"
            : failedCount > 0
              ? "Could not apply suggestions — check your API key or connection in Settings"
              : completedNoOps.length > 0
                ? `Removed ${completedNoOps.length} no-change suggestion${completedNoOps.length === 1 ? "" : "s"} — passages already clean`
                : "Selected passages already look clean — no changes needed",
        );
        return;
      }

      // Guard against concurrent manual edits while in flight
      if (this.state.markdown !== md) {
        this.showToast("Document changed while applying suggestions — please retry");
        return;
      }

      this.pushUndo(
        wasStopped
          ? `Before applying ${completedReplacements.length} passage${completedReplacements.length === 1 ? "" : "s"} (stopped early)`
          : `Before applying ${completedReplacements.length} suggestion${completedReplacements.length === 1 ? "" : "s"}`,
      );

      // Splice bottom-to-top so earlier character offsets remain byte-exact even for partial subsets
      completedReplacements.sort((a, b) => b.startOffset - a.startOffset);
      let nextMd = md;
      const appliedIds = new Set<string>();
      for (const rep of completedReplacements) {
        nextMd = spliceMarkdown(nextMd, rep.startOffset, rep.endOffset, rep.replacement).markdown;
        for (const sid of rep.suggestionIds) {
          appliedIds.add(sid);
        }
      }

      this.state.markdown = nextMd;
      this.markdownEditorEl.value = nextMd;
      this.emptyCanvasTextareaEl.value = nextMd;
      this.parsed = parseMarkdownDocument(nextMd);
      this.state.selection = null;
      this.state.selectionResult = null;
      this.state.floatingPill = null;
      this.state.scorecardResult = null;
      this.state.agentSuggestions = this.state.agentSuggestions.filter(
        (s) => !appliedIds.has(s.id),
      );
      // Only permanently suppress Agent suggestions; deterministic Clarity cues clear
      // truthfully via runInspectNow() so any surviving issues stay visible in Suggestions & Scorecard.
      for (const sid of appliedIds) {
        if (agentIdSet.has(sid)) {
          this.state.acceptedSuggestionIds.add(sid);
        }
        this.state.deselectedSuggestionIds.delete(sid);
      }

      this.state.sessionStats.editsAccepted += completedReplacements.length;
      for (const rep of completedReplacements) {
        if (rep.adapter === "ai_deslop") {
          this.state.sessionStats.crispPicks += 1;
        } else {
          this.state.sessionStats.steadyPicks += 1;
        }
      }

      this.state.lastBatchSummary = {
        appliedSuggestions: appliedIds.size,
        editedPassages: completedReplacements.length,
        remainingAfter: null,
        dismissed: false,
        stopped: wasStopped,
        totalPlanned: merged.length,
      };

      this.renderAll();
      void this.runInspectNow();
      void this.saveDraftQuietly();

      const skipNote = !wasStopped && failedCount > 0 ? ` (${failedCount} skipped)` : "";
      this.showToast(
        wasStopped
          ? `Stopped — kept ${appliedIds.size} finished suggestion${appliedIds.size === 1 ? "" : "s"} across ${completedReplacements.length} passage${completedReplacements.length === 1 ? "" : "s"}`
          : `Applied ${appliedIds.size} suggestion${appliedIds.size === 1 ? "" : "s"} across ${completedReplacements.length} passage${completedReplacements.length === 1 ? "" : "s"}${skipNote}`,
        { undoable: true, durationMs: 6500 },
      );
    } finally {
      this.stopElapsedTimer();
      this.state.applyingBatch = false;
      this.state.batchProgress = null;
      this.batchStopRequested = false;
      this.batchStopResolver = null;
      this.batchAbortController = null;
      this.renderToolbar();
      this.renderInspector();
    }
  }

  private getSuggestionsForSection(
    sec: IndexedSection,
    inspSec?: InspectSection,
  ): EnrichedSuggestion[] {
    const all = this.getAllSuggestions();
    const result: EnrichedSuggestion[] = [];
    const seen = new Set<string>();

    for (const s of all) {
      const matchesIdx =
        s.sec_idx !== null &&
        (inspSec ? s.sec_idx === inspSec.sec_idx : s.sec_idx === sec.secIdx);
      const matchesHeading =
        Boolean(s.heading) && normalizeHeadingKey(s.heading) === sec.normalizedHeading;

      if (matchesIdx || matchesHeading) {
        const key = s.id || `${s.kind}::${s.title}`;
        if (!seen.has(key)) {
          seen.add(key);
          result.push(s);
        }
      }
    }

    return result.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  }

  private maybeAutoFocusSuggestionsTab(): void {
    if (this.state.hasAutoFocusedSuggestions) return;
    if (
      this.state.selection ||
      this.state.docResult ||
      this.state.polishingSelection ||
      this.state.polishingDoc ||
      this.state.inspectorTab === "voice"
    ) {
      return;
    }
    const suggestions = this.getAllSuggestions();
    if (suggestions.length > 0) {
      this.state.inspectorTab = "refine";
      this.state.hasAutoFocusedSuggestions = true;
    }
  }

  private jumpToSectionSuggestions(secIdx: number, heading = ""): void {
    this.state.selection = null;
    this.state.selectionResult = null;
    this.state.floatingPill = null;
    this.state.suggestionsSeverityFilter = "all";
    this.state.suggestionsFilter = "all";
    this.state.inspectorTab = "refine";
    this.state.narrowPane = "inspector";
    this.workspaceEl.dataset.activePane = "inspector";
    this.state.flashedSuggestionSecIdx = secIdx;
    this.state.flashedSuggestionHeading = heading ? normalizeHeadingKey(heading) : null;
    this.state.flashedSuggestionId = null;
    this.updateWorkspaceWidthClass();
    this.renderCanvasPaper();
    this.renderNarrowSelectionBar();
    this.renderFloatingPill();
    this.renderMobileTabs();
    this.renderInspector();

    const normHeading = this.state.flashedSuggestionHeading;
    requestAnimationFrame(() => {
      const cards = Array.from(
        this.inspectorScrollEl.querySelectorAll<HTMLElement>("[data-suggestion-card-id]"),
      );
      const firstMatch = cards.find((card) => {
        const cSec = card.dataset.suggestionSecIdx ?? "";
        const cHead = card.dataset.suggestionSecHeading ?? "";
        return (cSec !== "" && Number(cSec) === secIdx) || (normHeading && cHead === normHeading);
      });
      firstMatch?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });

    if (this.flashTimer !== null) clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => {
      this.state.flashedSuggestionSecIdx = null;
      this.state.flashedSuggestionHeading = null;
      this.state.flashedSuggestionId = null;
      this.inspectorScrollEl
        .querySelectorAll(".suggestion-card.is-flash")
        .forEach((el) => el.classList.remove("is-flash"));
    }, 2000);
  }

  private jumpToSuggestionById(id: string): void {
    this.state.selection = null;
    this.state.selectionResult = null;
    this.state.floatingPill = null;
    this.state.suggestionsSeverityFilter = "all";
    this.state.suggestionsFilter = "all";
    this.state.inspectorTab = "refine";
    this.state.narrowPane = "inspector";
    this.workspaceEl.dataset.activePane = "inspector";
    this.state.flashedSuggestionId = id;
    this.state.flashedSuggestionSecIdx = null;
    this.state.flashedSuggestionHeading = null;
    this.updateWorkspaceWidthClass();
    this.renderCanvasPaper();
    this.renderNarrowSelectionBar();
    this.renderFloatingPill();
    this.renderMobileTabs();
    this.renderInspector();

    requestAnimationFrame(() => {
      const card = this.inspectorScrollEl.querySelector<HTMLElement>(
        `[data-suggestion-card-id="${CSS.escape(id)}"]`,
      );
      card?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });

    if (this.flashTimer !== null) clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => {
      this.state.flashedSuggestionId = null;
      this.inspectorScrollEl
        .querySelectorAll(".suggestion-card.is-flash")
        .forEach((el) => el.classList.remove("is-flash"));
    }, 2000);
  }

  private findSpanInRawMarkdown(
    rawText: string,
    baseOffset: number,
    excerpt: string,
  ): { start: number; end: number } | null {
    const clean = excerpt.trim().replace(/^["'“]+|["'”]+$/g, "").replace(/\.{3,}$/, "").trim();
    if (clean.length < 6) return null;

    // 1. Direct case-insensitive substring match
    const lowRaw = rawText.toLowerCase();
    const lowClean = clean.toLowerCase();
    const directIdx = lowRaw.indexOf(lowClean);
    if (directIdx !== -1) {
      return { start: baseOffset + directIdx, end: baseOffset + directIdx + clean.length };
    }

    // 2. Whitespace-tolerant regex match (handles line wraps inside Markdown paragraphs)
    const tokens = clean.split(/\s+/).filter(Boolean);
    if (tokens.length >= 2) {
      const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const pattern = tokens.map(esc).join("\\s+");
      try {
        const rx = new RegExp(pattern, "i");
        const m = rx.exec(rawText);
        if (m) {
          return { start: baseOffset + m.index, end: baseOffset + m.index + m[0].length };
        }
      } catch {
        // Fallback below if huge excerpt
      }
      // 3. Anchor first 5 words + last 4 words inside the same block
      if (tokens.length >= 10) {
        const headRx = new RegExp(tokens.slice(0, 5).map(esc).join("\\s+"), "i");
        const tailRx = new RegExp(tokens.slice(-4).map(esc).join("\\s+"), "i");
        const hm = headRx.exec(rawText);
        if (hm) {
          const rest = rawText.slice(hm.index);
          const tm = tailRx.exec(rest);
          if (tm) {
            return {
              start: baseOffset + hm.index,
              end: baseOffset + hm.index + tm.index + tm[0].length,
            };
          }
        }
      }
    }
    return null;
  }

  private findSurgicalSelectionForSuggestion(
    s: TighteningSuggestion,
  ): { sel: ActiveSelection; scrollBlockId?: number } | null {
    const md = this.state.markdown;
    if (!md.trim()) return null;

    const enriched: EnrichedSuggestion = {
      ...s,
      isAgent: s.kind === "agent" || s.id.startsWith("agent_"),
    };
    const loc = this.resolveSuggestionTarget(enriched);
    const matchedSection = loc.matchedSection;
    const primaryBlock =
      loc.primaryBlock &&
      loc.primaryBlock.type !== "code" &&
      !loc.primaryBlock.isMermaid &&
      loc.primaryBlock.type !== "hr"
        ? loc.primaryBlock
        : null;

    const isListWideCue = (blk: IndexedBlock): boolean => {
      if (blk.type !== "list") return false;
      const combined = `${s.title} ${s.detail} ${s.suggested_note}`.toLowerCase();
      return (
        s.kind === "slop" ||
        s.kind === "bullet_heavy" ||
        /\b(bold|lead[- ]?in|bullet|list|four|items|regimes)\b/.test(combined) ||
        /^(?:[-*+]|\d+\.)\s+\*\*/.test((s.excerpt || "").trim())
      );
    };

    const isParagraphWideCue = (): boolean => {
      if (s.kind === "dense_paragraphs") return true;
      const combined = `${s.title} ${s.detail} ${s.suggested_note}`.toLowerCase();
      return /(break\s+up|split).*(dense\s+)?paragraph|into\s+\d+[–-]\d+\s+.*paragraphs/.test(
        combined,
      );
    };
    const wantsWholeParagraph = isParagraphWideCue();

    // 1. Surgical match: exact sentence/passage span inside the matched prose block (or whole block for list/dense-paragraph cues)
    if (s.kind !== "bullet_heavy" && s.excerpt && s.excerpt.trim().length >= 6) {
      if (primaryBlock) {
        if (isListWideCue(primaryBlock) || (wantsWholeParagraph && primaryBlock.type === "paragraph")) {
          const sel = createActiveSelection(md, primaryBlock.startOffset, primaryBlock.endOffset, {
            granularity: "paragraph",
            label: s.heading || (primaryBlock.type === "list" ? "List" : "Paragraph"),
            secIdx: primaryBlock.secIdx,
            blockId: primaryBlock.id,
          });
          if (sel) return { sel, scrollBlockId: primaryBlock.id };
        }
        const span = this.findSpanInRawMarkdown(primaryBlock.raw, primaryBlock.startOffset, s.excerpt);
        if (span && span.end > span.start) {
          const blockLen = Math.max(1, primaryBlock.raw.trim().length);
          const isWholeBlock = span.end - span.start >= blockLen * 0.85;
          const gran: SelectionGranularity = isWholeBlock ? "paragraph" : "sentence";
          const sel = createActiveSelection(md, span.start, span.end, {
            granularity: gran,
            label: s.heading || (gran === "sentence" ? "Sentence" : "Paragraph"),
            secIdx: primaryBlock.secIdx,
            blockId: primaryBlock.id,
          });
          if (sel) return { sel, scrollBlockId: primaryBlock.id };
        }
      }

      // Try searching inside the matched section prose blocks (never crossing into Mermaid/code)
      const scopeBlocks = matchedSection
        ? this.parsed.blocks.filter(
            (b) =>
              b.startOffset >= matchedSection.startOffset &&
              b.endOffset <= matchedSection.endOffset &&
              b.type !== "code" &&
              !b.isMermaid &&
              b.type !== "hr",
          )
        : this.parsed.blocks.filter((b) => b.type !== "code" && !b.isMermaid && b.type !== "hr");

      for (const blk of scopeBlocks) {
        const span = this.findSpanInRawMarkdown(blk.raw, blk.startOffset, s.excerpt);
        if (span && span.end > span.start) {
          if (isListWideCue(blk) || (wantsWholeParagraph && blk.type === "paragraph")) {
            const sel = createActiveSelection(md, blk.startOffset, blk.endOffset, {
              granularity: "paragraph",
              label: s.heading || (blk.type === "list" ? "List" : "Paragraph"),
              secIdx: blk.secIdx,
              blockId: blk.id,
            });
            if (sel) return { sel, scrollBlockId: blk.id };
          }
          const blockLen = Math.max(1, blk.raw.trim().length);
          const gran: SelectionGranularity =
            span.end - span.start >= blockLen * 0.85 ? "paragraph" : "sentence";
          const sel = createActiveSelection(md, span.start, span.end, {
            granularity: gran,
            label: s.heading || (gran === "sentence" ? "Sentence" : "Paragraph"),
            secIdx: blk.secIdx,
            blockId: blk.id,
          });
          if (sel) return { sel, scrollBlockId: blk.id };
        }
      }
    }

    // 2. Single containing prose paragraph block (NOT the whole 247-word section or Mermaid!)
    if (s.kind !== "bullet_heavy" && primaryBlock && primaryBlock.type !== "heading") {
      const sel = createActiveSelection(md, primaryBlock.startOffset, primaryBlock.endOffset, {
        granularity: "paragraph",
        label: s.heading || "Paragraph",
        secIdx: primaryBlock.secIdx,
        blockId: primaryBlock.id,
      });
      if (sel) return { sel, scrollBlockId: primaryBlock.id };
    }

    // 3. Whole section fallback (only for section-wide cues like bullet_heavy or no block match)
    if (matchedSection) {
      const sel = createActiveSelection(md, matchedSection.startOffset, matchedSection.endOffset, {
        granularity: "section",
        label: `Section: ${matchedSection.heading}`,
        secIdx: matchedSection.secIdx,
      });
      if (sel) return { sel, scrollBlockId: matchedSection.headingBlockId };
    }

    // 4. Preamble / document fallback
    if (this.parsed.sections.length > 0 && this.parsed.sections[0].startOffset > 20) {
      const preambleEnd = this.parsed.sections[0].startOffset;
      const preambleText = md.slice(0, preambleEnd).trimEnd();
      const sel = createActiveSelection(md, 0, preambleText.length, {
        granularity: "excerpt",
        label: "Opening / Preamble",
      });
      if (sel) return { sel, scrollBlockId: this.parsed.blocks[0]?.id };
    }

    const fallbackSel = createActiveSelection(md, 0, md.length, {
      granularity: this.parsed.sections.length === 1 ? "section" : "excerpt",
      label: s.heading || this.state.title || "Document",
    });
    return fallbackSel ? { sel: fallbackSel, scrollBlockId: this.parsed.blocks[0]?.id } : null;
  }

  private computePrefetchKey(suggestionId: string): string {
    const md = this.state.markdown;
    let hash = 2166136261;
    for (let i = 0; i < md.length; i++) {
      hash ^= md.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return `${hash >>> 0}::${this.state.audience}::${suggestionId}`;
  }

  private getPrefetchedResult(suggestionId: string, selectionText: string): PolishSelectionResult | null {
    const entry = this.prefetchCache.get(this.computePrefetchKey(suggestionId));
    if (!entry) return null;
    if (entry.selectionText !== selectionText) return null;
    return entry.result;
  }

  private isSuggestionPrefetched(suggestionId: string): boolean {
    const entry = this.prefetchCache.get(this.computePrefetchKey(suggestionId));
    if (!entry) return false;
    const cands = entry.result.candidates;
    const cand =
      cands[entry.result.auto_winner ?? "v3_champion"] ??
      cands.v3_champion ??
      cands.ai_deslop;
    return Boolean(cand && this.hasMeaningfulChange(entry.selectionText, cand.markdown));
  }

  private schedulePrefetchTopSuggestions(): void {
    const md = this.state.markdown;
    if (
      !md.trim() ||
      this.state.polishingDoc ||
      this.state.polishingSelection ||
      this.state.applyingBatch
    ) {
      return;
    }
    if (this.state.status && this.state.status.has_api_key === false) return;

    const gen = ++this.prefetchGeneration;
    const candidates = [...this.getAllSuggestions()]
      .sort((a, b) => {
        const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
        if (sevDiff !== 0) return sevDiff;
        return Boolean(a.isAgent) === Boolean(b.isAgent) ? 0 : a.isAgent ? -1 : 1;
      })
      .slice(0, 3);

    if (candidates.length === 0) return;

    const runQueue = async () => {
      // Short idle breather before background prefetch starts so initial load stays snappy
      await new Promise((r) => setTimeout(r, 600));
      for (let i = 0; i < candidates.length; i++) {
        if (
          gen !== this.prefetchGeneration ||
          this.state.markdown !== md ||
          this.state.applyingBatch ||
          this.state.polishingDoc ||
          this.state.polishingSelection
        ) {
          return;
        }
        const s = candidates[i];
        const key = this.computePrefetchKey(s.id);
        if (this.prefetchCache.has(key) || this.prefetchInFlight.has(key)) continue;
        const surgical = this.findSurgicalSelectionForSuggestion(s);
        if (!surgical) continue;
        const { sel } = surgical;
        const initialMode = this.chooseInitialAdapterForSuggestion(s, sel.text);

        const taskPromise: Promise<PolishSelectionResult | null> = (async () => {
          try {
            let res = await this.bridge.polishSelection({
              selection: sel.text,
              surrounding_before: this.state.includeContext ? sel.surroundingBefore : undefined,
              surrounding_after: this.state.includeContext ? sel.surroundingAfter : undefined,
              doc_title: this.state.title,
              user_guidance: (s.suggested_note || s.title).trim() || undefined,
              audience: this.state.audience,
              mode: initialMode,
              det_retry: true,
              use_voice_profile: this.state.useVoiceProfile,
              remember_preference: false,
            });
            if (this.state.markdown !== md) return null;

            const primaryCand = res.candidates[initialMode === "ai_deslop" ? "ai_deslop" : "v3_champion"];
            const primaryHasDiff = Boolean(
              primaryCand && this.hasMeaningfulChange(sel.text, primaryCand.markdown),
            );
            const guidanceText = `${s.title} ${s.detail} ${s.suggested_note || ""}`;
            const asksParaSplit =
              s.kind === "dense_paragraphs" ||
              /(break\s+up|split).*(dense\s+)?paragraph|into\s+\d+[–-]\d+\s+.*paragraphs/i.test(
                guidanceText,
              );
            const srcParas = sel.text.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length;
            const primaryParas = primaryCand
              ? primaryCand.markdown.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length
              : srcParas;
            const missedParaSplit = asksParaSplit && srcParas === 1 && primaryParas <= 1;

            if (initialMode === "v3_champion" && (!primaryHasDiff || missedParaSplit)) {
              const stronger = await this.bridge.polishSelection({
                selection: sel.text,
                surrounding_before: this.state.includeContext ? sel.surroundingBefore : undefined,
                surrounding_after: this.state.includeContext ? sel.surroundingAfter : undefined,
                doc_title: this.state.title,
                user_guidance: (s.suggested_note || s.title).trim() || undefined,
                audience: this.state.audience,
                mode: "ai_deslop",
                det_retry: true,
                use_voice_profile: this.state.useVoiceProfile,
                remember_preference: false,
              });
              if (this.state.markdown !== md) return null;
              const aiCand = stronger.candidates.ai_deslop;
              const aiHasDiff = Boolean(aiCand && this.hasMeaningfulChange(sel.text, aiCand.markdown));
              if (!aiHasDiff && !primaryHasDiff) {
                // Never silently remove suggestions during background prefetch — keep counts stable
                // until the user explicitly acts on or dismisses a card.
                return null;
              }
              if (aiCand) {
                const aiParas = aiCand.markdown
                  .replace(/\r\n/g, "\n")
                  .trim()
                  .split(/\n\s*\n/).length;
                const preferAi = aiHasDiff && (!primaryHasDiff || (missedParaSplit && aiParas > srcParas));
                res = {
                  ...res,
                  mode: "best_of_2",
                  auto_winner: preferAi ? "ai_deslop" : (res.auto_winner ?? "v3_champion"),
                  candidates: {
                    ...res.candidates,
                    ai_deslop: aiCand,
                  },
                };
              }
            } else if (initialMode === "ai_deslop" && !primaryHasDiff) {
              return null;
            }

            this.prefetchCache.set(key, { selectionText: sel.text, result: res });
            if (this.state.inspectorTab === "refine" && !this.state.selection) {
              this.renderSuggestionsInspector();
            }
            return res;
          } catch {
            // Silent background prefetch — never interrupt editing
            return null;
          } finally {
            this.prefetchInFlight.delete(key);
          }
        })();

        this.prefetchInFlight.set(key, taskPromise);
        await taskPromise;
        if (i + 1 < candidates.length) {
          await new Promise((r) => setTimeout(r, 300));
        }
      }
    };

    void runQueue();
  }

  private highlightAndTightenSuggestion(s: TighteningSuggestion): void {
    const md = this.state.markdown;
    if (!md.trim() || this.state.applyingBatch || this.state.polishingDoc) return;

    if (this.state.scorecardOpen) {
      this.state.scorecardOpen = false;
      this.renderScorecardModal();
    }

    if (this.state.emptyCanvasActive || this.state.viewMode === "markdown") {
      this.state.emptyCanvasActive = false;
      this.state.viewMode = "rendered";
      this.renderToolbar();
      this.renderCanvasLayout();
    }

    const surgical = this.findSurgicalSelectionForSuggestion(s);
    if (!surgical) return;
    const { sel, scrollBlockId } = surgical;

    const cachedRaw = this.getPrefetchedResult(s.id, sel.text);
    const cachedCand = cachedRaw
      ? (cachedRaw.candidates[cachedRaw.auto_winner ?? "v3_champion"] ??
        cachedRaw.candidates.v3_champion ??
        cachedRaw.candidates.ai_deslop)
      : null;
    const cachedHasDiff = Boolean(
      cachedRaw && cachedCand && this.hasMeaningfulChange(sel.text, cachedCand.markdown),
    );
    const cached = cachedHasDiff ? cachedRaw : null;

    this.state.activeSuggestionId = s.id;
    this.state.activeSuggestionCueTitle = s.title;
    this.state.activeSuggestionDetail = (s.detail || s.suggested_note || "").trim() || null;
    this.state.activeSuggestionSeverity = s.severity;
    this.state.activeSuggestionHeading = s.heading || null;
    this.state.activeSuggestionGuidance = (s.suggested_note || s.title).trim();
    this.state.userGuidance = "";
    this.state.saveNoteToVoice = false;
    this.state.recentlyAccepted = null;
    if (this.recentlyAcceptedTimer !== null) {
      clearTimeout(this.recentlyAcceptedTimer);
      this.recentlyAcceptedTimer = null;
    }
    this.state.selectionResult = cached;
    if (cached) {
      this.state.narrowActiveCandidate =
        cached.auto_winner ?? (cached.candidates.v3_champion ? "v3_champion" : "ai_deslop");
    }
    this.state.errorBanner = null;
    this.state.selection = sel;
    this.state.selectionScopeAnchor = {
      startOffset: sel.startOffset,
      endOffset: sel.endOffset,
      blockId: sel.blockId,
      secIdx: sel.secIdx,
    };
    this.state.floatingPill = null;
    this.state.inspectorTab = "refine";
    this.state.narrowPane = "canvas";
    this.workspaceEl.dataset.activePane = "canvas";
    this.updateWorkspaceWidthClass();

    this.renderCanvasPaper();
    this.renderNarrowSelectionBar();
    this.renderFloatingPill();
    this.renderInspector();
    this.renderMobileTabs();

    requestAnimationFrame(() => {
      const targetEl =
        this.renderedPaperEl.querySelector<HTMLElement>("[data-inline-diff-ui='true']") ??
        (scrollBlockId !== undefined
          ? this.renderedPaperEl.querySelector<HTMLElement>(`[data-block-id="${scrollBlockId}"]`)
          : null);
      targetEl?.scrollIntoView({ behavior: "smooth", block: "center" });
      this.inspectorScrollEl.scrollTop = 0;
    });

    // 0 ms instant if prefetched with a real diff; coalesce with in-flight prefetch if running;
    // otherwise pick the optimal Inkling adapter on the first call!
    if (!cached) {
      const prefetchKey = this.computePrefetchKey(s.id);
      const inFlight = this.prefetchInFlight.get(prefetchKey);
      const chosenMode = this.chooseInitialAdapterForSuggestion(s, sel.text);
      if (inFlight) {
        void this.joinInFlightPrefetchOrRun(inFlight, sel.text, chosenMode);
      } else {
        void this.runPolishSelection(chosenMode);
      }
    }
  }

  private async joinInFlightPrefetchOrRun(
    inFlight: Promise<PolishSelectionResult | null>,
    selectionSnapshotText: string,
    fallbackMode: SelectionPolishMode,
  ): Promise<void> {
    const reqSeq = ++this.selectionPolishSeq;
    this.prefetchGeneration += 1;
    this.state.polishingSelection = true;
    this.startElapsedTimer();
    this.renderToolbar();
    this.renderCanvasPaper();
    this.renderInspector();

    try {
      const res = await inFlight;
      if (reqSeq !== this.selectionPolishSeq || this.state.selection?.text !== selectionSnapshotText) {
        return;
      }
      if (res) {
        const cand =
          res.candidates[res.auto_winner ?? "v3_champion"] ??
          res.candidates.v3_champion ??
          res.candidates.ai_deslop;
        if (cand && this.hasMeaningfulChange(selectionSnapshotText, cand.markdown)) {
          this.state.selectionResult = res;
          this.state.narrowActiveCandidate =
            res.auto_winner ?? (res.candidates.v3_champion ? "v3_champion" : "ai_deslop");
          this.updateWorkspaceWidthClass();
          return;
        }
      }
      // If the joined prefetch returned null (e.g. removed as no-op or failed), fall back cleanly
      if (this.state.activeSuggestionId && this.state.noOpSuggestionIds.has(this.state.activeSuggestionId)) {
        this.state.selection = null;
        this.state.selectionResult = null;
        return;
      }
      this.state.polishingSelection = false;
      this.stopElapsedTimer();
      await this.runPolishSelection(fallbackMode);
    } finally {
      if (reqSeq === this.selectionPolishSeq) {
        this.state.polishingSelection = false;
        this.stopElapsedTimer();
        this.renderToolbar();
        this.renderReadoutBar();
        this.renderCanvasPaper();
        this.renderInspector();
        this.renderMobileTabs();
      }
    }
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
    this.state.emptyCanvasActive = !prev.markdown.trim();
    this.state.selection = null;
    this.state.selectionResult = null;
    this.state.floatingPill = null;
    this.state.recentlyAccepted = null;
    this.state.lastBatchSummary = null;
    this.state.acceptedSuggestionIds.clear();
    this.state.noOpSuggestionIds.clear();
    if (this.recentlyAcceptedTimer !== null) {
      clearTimeout(this.recentlyAcceptedTimer);
      this.recentlyAcceptedTimer = null;
    }
    this.parsed = parseMarkdownDocument(prev.markdown);
    this.markdownEditorEl.value = prev.markdown;
    this.emptyCanvasTextareaEl.value = prev.markdown;
    this.renderAll();
    if (prev.markdown.trim()) {
      this.scheduleInspect(120);
      void this.saveDraftQuietly();
    }
    this.showToast(`Undid edit (${prev.description})`);
  }

  private setActiveSelection(
    selection: ActiveSelection | null,
    pillPos: { x: number; y: number } | null = null,
    preserveSuggestionContext = false,
  ): void {
    this.state.selection = selection;
    if (!selection) {
      this.state.selectionScopeAnchor = null;
    } else if (!preserveSuggestionContext) {
      // Anchor on the first non-heading block if user selected a full section
      let anchorStart = selection.startOffset;
      let anchorEnd = selection.endOffset;
      let anchorBlockId = selection.blockId;
      if (selection.granularity === "section" && selection.secIdx !== undefined) {
        const firstBodyBlock = this.parsed.blocks.find(
          (b) => b.secIdx === selection.secIdx && b.type !== "heading" && b.type !== "hr",
        );
        if (firstBodyBlock) {
          anchorStart = firstBodyBlock.startOffset;
          anchorEnd = firstBodyBlock.endOffset;
          anchorBlockId = firstBodyBlock.id;
        }
      }
      this.state.selectionScopeAnchor = {
        startOffset: anchorStart,
        endOffset: anchorEnd,
        blockId: anchorBlockId,
        secIdx: selection.secIdx,
      };
    }
    this.state.floatingPill = selection ? pillPos : null;
    this.state.errorBanner = null;
    this.state.recentlyAccepted = null;
    if (this.recentlyAcceptedTimer !== null) {
      clearTimeout(this.recentlyAcceptedTimer);
      this.recentlyAcceptedTimer = null;
    }
    if (!selection || !preserveSuggestionContext) {
      this.state.activeSuggestionId = null;
      this.state.activeSuggestionCueTitle = null;
      this.state.activeSuggestionDetail = null;
      this.state.activeSuggestionSeverity = null;
      this.state.activeSuggestionHeading = null;
      this.state.activeSuggestionGuidance = "";
      if (!selection) {
        this.state.userGuidance = "";
      }
    }
    if (!selection || this.state.selectionResult?.selection !== selection.text) {
      this.state.selectionResult = null;
    }
    if (selection) {
      this.state.inspectorTab = "refine";
    }
    this.updateWorkspaceWidthClass();
    this.renderReadoutBar();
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

  private expandSelectionTo(target: "sentence" | "paragraph" | "section"): void {
    const cur = this.state.selection;
    if (!cur) return;
    const anchor = this.state.selectionScopeAnchor ?? {
      startOffset: cur.startOffset,
      endOffset: cur.endOffset,
      blockId: cur.blockId,
      secIdx: cur.secIdx,
    };
    const md = this.state.markdown;
    const pillPos = this.state.floatingPill;

    if (target === "section") {
      const sec =
        (anchor.secIdx !== undefined
          ? this.parsed.sections.find((s) => s.secIdx === anchor.secIdx)
          : undefined) ??
        this.parsed.sections.find(
          (s) => anchor.startOffset >= s.startOffset && anchor.startOffset < s.endOffset,
        );
      if (sec) {
        const nextSel = createActiveSelection(md, sec.startOffset, sec.endOffset, {
          granularity: "section",
          label: `Section: ${sec.heading}`,
          secIdx: sec.secIdx,
        });
        this.setActiveSelection(nextSel, pillPos, true);
        return;
      }
    }

    let enclosingBlock =
      (anchor.blockId !== undefined
        ? this.parsed.blocks.find((b) => b.id === anchor.blockId)
        : undefined) ??
      this.parsed.blocks.find(
        (b) => anchor.startOffset >= b.startOffset && anchor.startOffset < b.endOffset,
      );

    // Never collapse a Section onto its ## heading if a body block exists in that section
    if (enclosingBlock && enclosingBlock.type === "heading" && enclosingBlock.secIdx !== undefined) {
      const bodyBlock = this.parsed.blocks.find(
        (b) => b.secIdx === enclosingBlock!.secIdx && b.type !== "heading" && b.type !== "hr",
      );
      if (bodyBlock) {
        enclosingBlock = bodyBlock;
      }
    }

    if (target === "paragraph" && enclosingBlock) {
      const nextSel = createActiveSelection(md, enclosingBlock.startOffset, enclosingBlock.endOffset, {
        granularity: "paragraph",
        label: "Paragraph",
        secIdx: enclosingBlock.secIdx,
        blockId: enclosingBlock.id,
      });
      this.setActiveSelection(nextSel, pillPos, true);
      return;
    }

    if (target === "sentence" && enclosingBlock) {
      const blockText = md.slice(enclosingBlock.startOffset, enclosingBlock.endOffset);
      const anchorInBlock =
        anchor.startOffset >= enclosingBlock.startOffset &&
        anchor.startOffset < enclosingBlock.endOffset;
      const anchorCoversFullBlock =
        anchorInBlock &&
        anchor.startOffset <= enclosingBlock.startOffset &&
        anchor.endOffset >= enclosingBlock.endOffset;
      const relStart =
        anchorInBlock && !anchorCoversFullBlock
          ? Math.max(0, anchor.startOffset - enclosingBlock.startOffset)
          : 0;
      const relEnd =
        anchorInBlock && !anchorCoversFullBlock
          ? Math.min(blockText.length, Math.max(relStart + 1, anchor.endOffset - enclosingBlock.startOffset))
          : Math.min(blockText.length, 1);

      // Find nearest sentence boundaries inside the enclosing block
      let sentStart = 0;
      const before = blockText.slice(0, relStart);
      const prevEnd = before.search(/[.!?]["')\]]*\s+[^.!?]*$/);
      if (prevEnd !== -1) {
        const m = before.slice(prevEnd).match(/^[.!?]["')\]]*\s+/);
        sentStart = prevEnd + (m ? m[0].length : 0);
      }

      let sentEnd = blockText.length;
      const after = blockText.slice(relEnd);
      const nextStop = after.search(/[.!?]["')\]]*(?:\s|$)/);
      if (nextStop !== -1) {
        const m = after.slice(nextStop).match(/^[.!?]["')\]]*/);
        sentEnd = relEnd + nextStop + (m ? m[0].length : 1);
      }

      const absStart = enclosingBlock.startOffset + sentStart;
      const absEnd = enclosingBlock.startOffset + sentEnd;
      if (absEnd > absStart) {
        const nextSel = createActiveSelection(md, absStart, absEnd, {
          granularity: "sentence",
          label: "Sentence",
          secIdx: enclosingBlock.secIdx,
          blockId: enclosingBlock.id,
        });
        this.setActiveSelection(nextSel, pillPos, true);
      }
    }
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
    if (!this.state.markdown.trim()) {
      this.state.inspection = null;
      this.state.inspectLoading = false;
      this.renderReadoutBar();
      this.renderCanvasPaper();
      this.renderInspector();
      return;
    }

    const reqId = ++this.inspectRequestSeq;
    this.state.inspectLoading = true;
    this.renderReadoutBar();
    try {
      const result = await this.bridge.inspectDocument(this.state.markdown);
      if (reqId !== this.inspectRequestSeq) return;
      this.state.inspection = result;
      if (this.pendingAcceptPrevCount !== null) {
        const afterCount = this.getAllSuggestions().length;
        const resolved = this.pendingAcceptPrevCount - afterCount;
        this.pendingAcceptPrevCount = null;
        if (resolved > 1) {
          this.showToast(`Edit applied · resolved ${resolved} overlapping cues`, {
            undoable: true,
            durationMs: 6000,
          });
        }
      }
      if (this.state.lastBatchSummary && this.state.lastBatchSummary.remainingAfter === null) {
        this.state.lastBatchSummary = {
          ...this.state.lastBatchSummary,
          remainingAfter: this.getAllSuggestions().length,
        };
      }
      this.maybeAutoFocusSuggestionsTab();
    } catch {
      if (reqId !== this.inspectRequestSeq) return;
    } finally {
      if (reqId === this.inspectRequestSeq) {
        this.state.inspectLoading = false;
        this.renderReadoutBar();
        this.renderCanvasPaper();
        this.renderInspector();
        this.renderMobileTabs();
        this.schedulePrefetchTopSuggestions();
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

  private async runPolishSelection(overrideMode?: SelectionPolishMode): Promise<void> {
    const sel = this.state.selection;
    if (!sel || this.state.polishingSelection || this.state.polishingDoc || this.state.applyingBatch) {
      return;
    }

    const customNote = this.state.userGuidance.trim();
    const effectiveGuidance = customNote || this.state.activeSuggestionGuidance.trim();
    const shouldRemember = this.state.saveNoteToVoice && Boolean(customNote);
    if (shouldRemember) {
      this.state.saveNoteToVoice = false;
    }

    // If user clicked Suggest Rewrite from Markdown-only view, switch to Split so the inline diff & Accept bar are visible!
    if (this.state.viewMode === "markdown") {
      this.state.viewMode = "split";
      this.renderCanvasLayout();
    }

    const asksParaSplitGuidance =
      /(break\s+up|split).*(dense\s+)?paragraph|into\s+\d+[–-]\d+\s+.*paragraphs/i.test(
        effectiveGuidance,
      );
    const activeMode: SelectionPolishMode =
      overrideMode ??
      (asksParaSplitGuidance ? "ai_deslop" : (this.state.selectionMode ?? "v3_champion"));
    const selectionSnapshotText = sel.text;
    const reqSeq = ++this.selectionPolishSeq;

    // Pause background prefetch so interactive user rewrites never contend over HTTP/2
    this.prefetchGeneration += 1;

    this.state.floatingPill = null;
    this.renderFloatingPill();
    this.state.errorBanner = null;
    this.state.polishingSelection = true;
    this.state.inspectorTab = "refine";
    this.state.narrowPane = "canvas";
    this.workspaceEl.dataset.activePane = this.state.narrowPane;
    this.startElapsedTimer();
    this.renderMobileTabs();
    this.renderToolbar();
    this.renderCanvasPaper();
    this.renderInspector();

    try {
      let result = await this.bridge.polishSelection({
        selection: sel.text,
        surrounding_before: this.state.includeContext ? sel.surroundingBefore : undefined,
        surrounding_after: this.state.includeContext ? sel.surroundingAfter : undefined,
        doc_title: this.state.title,
        user_guidance: effectiveGuidance || undefined,
        taste_presets: Array.from(this.state.selectedPresets),
        audience: this.state.audience,
        mode: activeMode,
        det_retry: true,
        use_voice_profile: this.state.useVoiceProfile,
        remember_preference: shouldRemember,
      });

      // Guard if user dismissed, cancelled, or switched selection while request was in flight
      if (reqSeq !== this.selectionPolishSeq || this.state.selection?.text !== selectionSnapshotText) return;

      // Auto-escalate to Full Rewrite (ai_deslop) if Light Edit returned no meaningful change
      // OR if the guidance asked to split a dense paragraph and Light Edit kept it as 1 paragraph.
      const lightCand = result.candidates.v3_champion;
      const asksForParagraphSplit =
        /(break\s+up|split).*(dense\s+)?paragraph|into\s+\d+[–-]\d+\s+.*paragraphs/i.test(
          effectiveGuidance,
        );
      const srcParaCount = sel.text.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length;
      const lightParaCount = lightCand
        ? lightCand.markdown.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length
        : srcParaCount;
      const lightMissedParagraphSplit =
        asksForParagraphSplit && srcParaCount === 1 && lightParaCount <= 1;
      const lightIsNoOp =
        activeMode === "v3_champion" &&
        !result.candidates.ai_deslop &&
        Boolean(
          lightCand &&
            (!this.hasMeaningfulChange(sel.text, lightCand.markdown) || lightMissedParagraphSplit),
        );

      if (lightIsNoOp) {
        try {
          const stronger = await this.bridge.polishSelection({
            selection: sel.text,
            surrounding_before: this.state.includeContext ? sel.surroundingBefore : undefined,
            surrounding_after: this.state.includeContext ? sel.surroundingAfter : undefined,
            doc_title: this.state.title,
            user_guidance: effectiveGuidance || undefined,
            taste_presets: Array.from(this.state.selectedPresets),
            audience: this.state.audience,
            mode: "ai_deslop",
            det_retry: true,
            use_voice_profile: this.state.useVoiceProfile,
            remember_preference: false,
          });
          if (reqSeq !== this.selectionPolishSeq || this.state.selection?.text !== selectionSnapshotText) return;
          if (stronger.candidates.ai_deslop) {
            result = {
              ...result,
              mode: "best_of_2",
              auto_winner: "ai_deslop",
              candidates: {
                ...result.candidates,
                ai_deslop: stronger.candidates.ai_deslop,
              },
            };
          }
        } catch {
          // Fall back gracefully to Light Edit result
        }
      }

      const aiCand = result.candidates.ai_deslop;
      const aiHasDiff = Boolean(aiCand && this.hasMeaningfulChange(sel.text, aiCand.markdown));
      const v3Cand = result.candidates.v3_champion;
      const v3HasDiff = Boolean(v3Cand && this.hasMeaningfulChange(sel.text, v3Cand.markdown));
      const aiSplitParagraph =
        asksForParagraphSplit &&
        Boolean(
          aiCand &&
            aiCand.markdown.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length > srcParaCount,
        );

      // If this came from a suggestion (without a custom user note) and produced zero change,
      // remove the useless no-op suggestion from the entire list and return cleanly to Suggestions!
      if (!aiHasDiff && !v3HasDiff && this.state.activeSuggestionId && !customNote) {
        this.state.polishingSelection = false;
        this.stopElapsedTimer();
        this.removeNoOpSuggestion(this.state.activeSuggestionId, true);
        return;
      }

      this.state.selectionResult = result;
      this.state.narrowActiveCandidate =
        aiHasDiff && (!v3HasDiff || (lightMissedParagraphSplit && aiSplitParagraph))
          ? "ai_deslop"
          : v3HasDiff && !aiHasDiff
            ? "v3_champion"
            : (result.auto_winner ?? (v3Cand ? "v3_champion" : "ai_deslop"));
      this.updateWorkspaceWidthClass();
      if (shouldRemember) {
        void this.refreshVoiceProfile(true);
        this.showToast("Saved note to My Voice");
      }
    } catch (err) {
      if (reqSeq === this.selectionPolishSeq) {
        this.state.errorBanner = this.formatRequestError(err);
      }
    } finally {
      if (reqSeq === this.selectionPolishSeq) {
        this.state.polishingSelection = false;
        this.stopElapsedTimer();
        this.renderToolbar();
        this.renderReadoutBar();
        this.renderCanvasPaper();
        this.renderInspector();
        this.renderMobileTabs();
      }
    }
  }

  private formatRequestError(err: unknown): string {
    const raw = err instanceof Error ? err.message : String(err ?? "Unknown error");
    if (
      /http2:|client connection lost|rejected by transport|connection reset|unexpected eof|broken pipe|failed to fetch|502|503|504/i.test(
        raw,
      )
    ) {
      return "Connection to the readout server briefly dropped after automatic retries. Click the button once more to reconnect.";
    }
    return raw;
  }

  private async runTryStrongerRewrite(): Promise<void> {
    const sel = this.state.selection;
    const existing = this.state.selectionResult;
    if (
      !sel ||
      !existing ||
      this.state.polishingSelection ||
      this.state.polishingDoc ||
      this.state.applyingBatch
    ) {
      return;
    }

    const reqSeq = ++this.selectionPolishSeq;
    this.prefetchGeneration += 1;
    const effectiveGuidance =
      this.state.userGuidance.trim() || this.state.activeSuggestionGuidance.trim();
    const selectionSnapshotText = sel.text;
    this.state.errorBanner = null;
    this.state.polishingSelection = true;
    this.startElapsedTimer();
    this.renderCanvasPaper();
    this.renderInspector();

    try {
      const stronger = await this.bridge.polishSelection({
        selection: sel.text,
        surrounding_before: this.state.includeContext ? sel.surroundingBefore : undefined,
        surrounding_after: this.state.includeContext ? sel.surroundingAfter : undefined,
        doc_title: this.state.title,
        user_guidance: effectiveGuidance || undefined,
        audience: this.state.audience,
        mode: "ai_deslop",
        det_retry: true,
        use_voice_profile: this.state.useVoiceProfile,
        remember_preference: false,
      });
      if (reqSeq !== this.selectionPolishSeq || this.state.selection?.text !== selectionSnapshotText) return;
      const merged: PolishSelectionResult = {
        ...existing,
        mode: "best_of_2",
        candidates: {
          ...existing.candidates,
          ...(stronger.candidates.ai_deslop ? { ai_deslop: stronger.candidates.ai_deslop } : {}),
        },
      };
      const aiHasDiff = Boolean(
        merged.candidates.ai_deslop &&
          this.hasMeaningfulChange(sel.text, merged.candidates.ai_deslop.markdown),
      );
      const v3HasDiff = Boolean(
        merged.candidates.v3_champion &&
          this.hasMeaningfulChange(sel.text, merged.candidates.v3_champion.markdown),
      );
      if (!aiHasDiff && !v3HasDiff && this.state.activeSuggestionId && !this.state.userGuidance.trim()) {
        this.state.polishingSelection = false;
        this.stopElapsedTimer();
        this.removeNoOpSuggestion(this.state.activeSuggestionId, true);
        return;
      }
      this.state.selectionResult = merged;
      if (merged.candidates.ai_deslop && aiHasDiff) {
        this.state.narrowActiveCandidate = "ai_deslop";
      }
    } catch (err) {
      if (reqSeq === this.selectionPolishSeq) {
        this.state.errorBanner = this.formatRequestError(err);
      }
    } finally {
      if (reqSeq === this.selectionPolishSeq) {
        this.state.polishingSelection = false;
        this.stopElapsedTimer();
        this.renderCanvasPaper();
        this.renderInspector();
      }
    }
  }

  private async runPolishFullDocument(): Promise<void> {
    if (
      !this.state.markdown.trim() ||
      this.state.polishingDoc ||
      this.state.polishingSelection ||
      this.state.applyingBatch
    ) {
      return;
    }

    const trimmedNote = this.state.userGuidance.trim();
    const shouldRemember = this.state.saveNoteToVoice && Boolean(trimmedNote);
    if (shouldRemember) {
      this.state.saveNoteToVoice = false;
    }

    if (this.state.emptyCanvasActive) {
      this.state.emptyCanvasActive = false;
      this.state.viewMode = "rendered";
      this.renderCanvasLayout();
      this.renderCanvasPaper();
    }

    this.prefetchGeneration += 1;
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
        user_guidance: trimmedNote || undefined,
        taste_presets: Array.from(this.state.selectedPresets),
        audience: this.state.audience,
        det_retry: true,
        use_voice_profile: this.state.useVoiceProfile,
        remember_preference: shouldRemember,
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
      if (shouldRemember) {
        void this.refreshVoiceProfile(true);
      }
      this.showToast(
        shouldRemember
          ? `Full Rewrite ready in ${result.wall_latency_s.toFixed(1)}s · saved note to My Voice`
          : `Full Rewrite ready in ${result.wall_latency_s.toFixed(1)}s`,
      );
    } catch (err) {
      this.state.errorBanner = this.formatRequestError(err);
    } finally {
      this.state.polishingDoc = false;
      this.stopElapsedTimer();
      this.renderToolbar();
      this.renderReadoutBar();
      this.renderCanvasPaper();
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
    this.emptyCanvasTextareaEl.value = spliced.markdown;
    const nextExtractedTitle = extractDocTitle(spliced.markdown);
    if (nextExtractedTitle !== "Untitled Document") {
      this.state.title = nextExtractedTitle;
    }

    this.state.sessionStats.editsAccepted += 1;
    if (adapter === "ai_deslop") {
      this.state.sessionStats.crispPicks += 1;
    } else {
      this.state.sessionStats.steadyPicks += 1;
    }

    const prevSuggestionCount = this.getAllSuggestions().length;
    if (this.state.activeSuggestionId) {
      const acceptedId = this.state.activeSuggestionId;
      const acceptedSug = this.getAllRawSuggestions().find((s) => s.id === acceptedId);
      // Permanently suppress Agent suggestions; deterministic Clarity cues re-evaluate truthfully on re-inspect
      if (acceptedSug?.isAgent) {
        this.state.acceptedSuggestionIds.add(acceptedId);
      }
      this.state.deselectedSuggestionIds.delete(acceptedId);
      this.state.agentSuggestions = this.state.agentSuggestions.filter(
        (s) => s.id !== acceptedId,
      );
    }
    this.pendingAcceptPrevCount = prevSuggestionCount;

    // Quietly record take choice into voice.md if voice memory is active
    void this.recordTakeChoiceQuietly(adapter === "ai_deslop" ? "crisp" : "steady");

    // Invalidate any in-flight prefetch or rewrite from the old document state
    this.prefetchGeneration += 1;
    this.state.polishingSelection = false;
    this.stopElapsedTimer();

    // Terminal end state: clear selection & review UI completely, return inspector cleanly
    // to all Suggestions (with the accepted suggestion removed and count decremented),
    // and highlight the newly updated passage in calm emerald inside the document canvas!
    this.state.selection = null;
    this.state.selectionResult = null;
    this.state.selectionScopeAnchor = null;
    this.state.floatingPill = null;
    this.state.activeSuggestionId = null;
    this.state.activeSuggestionCueTitle = null;
    this.state.activeSuggestionDetail = null;
    this.state.activeSuggestionSeverity = null;
    this.state.activeSuggestionHeading = null;
    this.state.activeSuggestionGuidance = "";
    this.state.userGuidance = "";
    this.state.errorBanner = null;
    this.state.addingCustomAudienceFor = null;
    this.state.hoveredSuggestionId = null;
    this.clearHoverSpotlight();
    this.state.inspectorTab = "refine";
    this.state.narrowPane = "canvas";
    this.workspaceEl.dataset.activePane = "canvas";

    this.state.recentlyAccepted = {
      startOffset: spliced.newStart,
      endOffset: spliced.newEnd,
      label,
      secIdx: sel.secIdx,
      timestamp: Date.now(),
    };
    if (this.recentlyAcceptedTimer !== null) {
      clearTimeout(this.recentlyAcceptedTimer);
    }
    this.recentlyAcceptedTimer = setTimeout(() => {
      this.recentlyAcceptedTimer = null;
      if (this.state.recentlyAccepted) {
        this.state.recentlyAccepted = null;
        this.renderCanvasPaper();
      }
    }, 7000);

    this.updateWorkspaceWidthClass();
    this.renderAll();
    this.showToast("Edit applied", { undoable: true, durationMs: 6500 });
    this.scheduleInspect(120);
    void this.saveDraftQuietly();
  }

  private pickDocSectionCandidate(secIdx: number, pick: SectionPick): void {
    this.state.docSectionPicks.set(secIdx, pick);
    this.renderCanvasPaper();
    this.renderInspector();
    const label = pick === "original" ? "Original" : adapterLabel(pick);
    this.showToast(`Section ${secIdx + 1} set to ${label}`);
  }

  private applyAllDocumentPicks(): void {
    const docRes = this.state.docResult;
    if (!docRes) return;

    this.pushUndo("Applied Full Rewrite");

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
    const nextDocTitle = extractDocTitle(finalMarkdown);
    if (nextDocTitle !== "Untitled Document") {
      this.state.title = nextDocTitle;
    }
    this.parsed = parseMarkdownDocument(finalMarkdown);
    this.markdownEditorEl.value = finalMarkdown;
    this.emptyCanvasTextareaEl.value = finalMarkdown;

    if (crispDelta + steadyDelta > 0) {
      this.state.sessionStats.crispPicks += crispDelta;
      this.state.sessionStats.steadyPicks += steadyDelta;
      this.state.sessionStats.editsAccepted += crispDelta + steadyDelta;
      if (crispDelta > steadyDelta) {
        void this.recordTakeChoiceQuietly("crisp");
      } else if (steadyDelta > crispDelta) {
        void this.recordTakeChoiceQuietly("steady");
      }
    } else if (finalMarkdown !== this.state.docSourceSnapshot) {
      this.state.sessionStats.editsAccepted += 1;
    }

    this.state.selection = null;
    this.state.selectionResult = null;
    this.state.docResult = null;
    this.state.inspectorTab = "refine";
    this.updateWorkspaceWidthClass();

    this.renderAll();
    this.showToast("Applied edits across all sections — click Scorecard to view impact");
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
    if (!this.state.markdown.trim()) return;
    this.state.scorecardOpen = true;
    this.state.scorecardLoading = true;
    this.state.scorecardError = null;
    this.state.scorecardShowAllMetrics = false;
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

  private async saveDraftQuietly(): Promise<void> {
    if (!this.state.markdown.trim()) return;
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
        this.showToast("Clipboard blocked — use Export .md instead");
      }
      tmp.remove();
    }
  }

  private async handleExportToGoogleDocs(): Promise<void> {
    if (!this.state.markdown.trim() || this.state.gdocsExporting) return;
    this.state.gdocsExporting = true;
    this.state.gdocsExportMessage = null;
    this.renderToolbar();

    try {
      const { html, docTitle } = await buildGoogleDocsHtml(
        this.state.markdown,
        this.state.title,
        this.renderedPaperEl,
      );
      this.state.gdocsExportTitle = docTitle;

      const res = await this.bridge.exportToGoogleDocs({
        title: docTitle,
        html,
        markdown: this.state.markdown,
      });

      if (res.ok && res.url) {
        this.state.gdocsExportStatus = "exported";
        this.state.gdocsExportUrl = res.url;
        this.state.gdocsExportTitle = res.title || docTitle;
        this.state.gdocsExportMessage = `Created "${this.state.gdocsExportTitle}" directly in Google Docs.`;
        this.state.gdocsMenuOpen = true;
        await this.bridge.openExternalUrl(res.url);
        this.showToast(`Exported "${this.state.gdocsExportTitle}" to Google Docs`);
        return;
      }

      if (res.auth_required && res.auth_url) {
        this.state.gdocsExportStatus = "auth_required";
        this.state.gdocsExportUrl = res.auth_url;
        this.state.gdocsExportMessage =
          res.message || "Sign in with Google once to export directly to Google Docs.";
        this.state.gdocsMenuOpen = true;
        await this.bridge.openExternalUrl(res.auth_url);
        this.showToast("Sign in with Google once, then click Export Now");
        return;
      }

      // Direct Google Drive OAuth is not configured on the Render server yet.
      // Inside Antigravity/Claude hosts, hand off directly to the chat agent so the
      // Google Docs / Google Drive plugin creates the styled doc directly (no copy-paste!).
      if (!res.configured && this.bridge.hasCapability("message")) {
        const prompt = [
          `Export this polished document directly to Google Docs (do not ask me to copy-paste).`,
          `- **Prerequisite:** First check if the official Google Docs plugin (\`antigravity-plugins-official/plugin/gdocs\`) is installed and signed in. If it is not installed yet, prompt me with the Google Docs plugin card to install it first, then create the Google Doc once connected.`,
          `- **Google Doc Title:** ${docTitle}`,
          `- **Co-author in Title:** Include ", Readout" as co-author in the title (leave the Readout link empty for now).`,
          `- **Formatting:** Preserve all Google Docs native styles — Heading 1–6, bold, italics, strikethrough, inline code, shaded code blocks, tables, blockquotes, links, lists, and separate lines for opening metadata (Status, Date, Base Model, Scope).`,
          ``,
          "```markdown",
          this.state.markdown,
          "```",
        ].join("\n");
        await this.bridge.sendToChat(prompt);
        this.state.gdocsExportStatus = "sent_to_agent";
        this.state.gdocsExportUrl = null;
        this.state.gdocsExportMessage = `Sent "${docTitle}" to Antigravity to create directly in Google Docs.`;
        this.state.gdocsMenuOpen = true;
        this.showToast(`Exporting "${docTitle}" to Google Docs via agent…`);
        return;
      }

      this.state.gdocsExportStatus = "needs_config";
      this.state.gdocsExportUrl = null;
      this.state.gdocsExportMessage =
        res.error ||
        "Connect Google Drive OAuth (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) on the server for 1-click cloud export, or download a Google Docs–styled .docx below.";
      this.state.gdocsMenuOpen = true;
      this.showToast("Google Drive OAuth not configured yet — you can download .docx or connect Google Drive");
    } catch (err) {
      this.state.gdocsExportStatus = "error";
      this.state.gdocsExportUrl = null;
      this.state.gdocsExportMessage = this.formatRequestError(err);
      this.state.gdocsMenuOpen = true;
      this.showToast(`Google Docs export failed: ${this.state.gdocsExportMessage}`);
    } finally {
      this.state.gdocsExporting = false;
      this.renderToolbar();
    }
  }

  private async handleDownloadGoogleDocsDocx(): Promise<void> {
    if (!this.state.markdown.trim()) return;
    try {
      const docTitle = formatGoogleDocsCoauthorTitle(this.state.title);
      const bytes = buildGoogleDocsDocxBytes(this.state.markdown, docTitle);
      const filename = sanitizeExportFilename(docTitle, ".docx");
      await this.bridge.exportBinaryFile(
        filename,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        bytes,
      );
      this.showToast(`Downloaded ${filename} (styled for Google Docs)`);
    } catch (err) {
      this.showToast(`Download failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private showToast(
    message: string,
    opts?: { undoable?: boolean; durationMs?: number },
  ): void {
    this.state.toastText = message;
    this.state.toastUndoable = Boolean(opts?.undoable && this.state.undoStack.length > 0);
    this.renderToast();
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.state.toastText = null;
      this.state.toastUndoable = false;
      this.renderToast();
    }, opts?.durationMs ?? 3200);
  }

  private updateWorkspaceWidthClass(): void {
    const isEmptyLaunch = this.isShowingEmptyCanvas() && this.state.inspectorTab !== "voice";
    this.workspaceEl.classList.toggle("is-empty-launch", isEmptyLaunch);
    const hasSideBySide =
      !isEmptyLaunch && this.state.inspectorTab === "document" && Boolean(this.state.docResult);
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

    if (mode === "mcp" || mode === "openai") {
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
    const busy = this.state.polishingSelection || this.state.polishingDoc || this.state.applyingBatch;
    const hasDoc = this.state.markdown.trim().length > 0;
    const isEmptyLaunch = this.isShowingEmptyCanvas();
    const undoCount = this.state.undoStack.length;
    const editsCount = this.state.sessionStats.editsAccepted;
    const voiceRulesCount = countVoiceRules(this.state.voiceProfile);
    const voiceTabActive = this.state.inspectorTab === "voice";
    const showFromChatPill = this.state.sourceKind === "chat" && hasDoc;

    // Minimal calm launch header (Stitch Screen 3)
    if (isEmptyLaunch && !hasDoc) {
      this.toolbarEl.innerHTML = `
        <div class="toolbar-left">
          <div class="brand-group">
            <span class="brand-logo">${readoutLogoSvg(26)}</span>
            <span class="brand-name">readout</span>
          </div>
        </div>

        <div class="toolbar-right">
          <button
            class="btn btn-ghost btn-sm ${voiceTabActive ? "btn-voice-active" : ""}"
            data-action="open-voice"
            title="Open My Voice memory (voice.md)"
          >
            ${ICONS.tune}
            <span>My Voice</span>
            ${voiceRulesCount > 0 ? `<span class="btn-badge tab-badge-brand">${voiceRulesCount}</span>` : ""}
          </button>
          <button class="btn btn-sm" data-action="import-md" title="Import a local .md file">
            ${ICONS.upload}
            <span>Import .md</span>
          </button>
          <button class="btn btn-ghost btn-icon" data-action="open-settings" aria-label="Readout settings" title="Connection &amp; theme settings">
            ${ICONS.more}
          </button>
        </div>
      `;

      this.toolbarEl.querySelector('[data-action="open-voice"]')?.addEventListener("click", () => {
        this.state.inspectorTab = this.state.inspectorTab === "voice" ? "refine" : "voice";
        this.state.narrowPane = this.state.inspectorTab === "voice" ? "inspector" : "canvas";
        this.workspaceEl.dataset.activePane = this.state.narrowPane;
        this.updateWorkspaceWidthClass();
        this.renderToolbar();
        this.renderMobileTabs();
        this.renderInspector();
        if (!this.state.voiceProfile && !this.state.voiceLoading) {
          void this.refreshVoiceProfile();
        }
      });

      this.toolbarEl.querySelector('[data-action="import-md"]')?.addEventListener("click", () => {
        this.fileInputEl.value = "";
        this.fileInputEl.click();
      });

      this.toolbarEl.querySelector('[data-action="open-settings"]')?.addEventListener("click", () => {
        this.state.settingsOpen = !this.state.settingsOpen;
        this.renderSettingsPopover();
      });
      return;
    }

    // De-cluttered Loaded Workspace Top Bar (Stitch Screens 1 & 2)
    const resolvedAudiences = this.getResolvedAudiences();
    const audienceOptsHtml = buildAudienceSelectOptionsHtml(resolvedAudiences, this.state.audience);

    const primaryActionHtml = `
        <button
          class="btn btn-primary btn-sm"
          data-action="polish-doc"
          ${!hasDoc || busy ? "disabled" : ""}
          title="Compare Full Rewrite &amp; Light Edit across all sections"
        >
          ${
            this.state.polishingDoc
              ? `<span class="spinner"></span><span>Polishing… <span class="elapsed-timer">${this.state.elapsedSeconds.toFixed(1)}s</span></span>`
              : `${ICONS.sparkle}<span>Full Rewrite</span>`
          }
        </button>
      `;

    const moreMenuHtml = this.state.moreMenuOpen
      ? `
        <div class="more-menu-popover" role="menu" aria-label="More document options">
          <div class="more-menu-status">
            <span class="more-menu-status-left">
              <span class="status-dot" data-state="${badge.state}"></span>
              <span>${escapeHtml(badge.label)}</span>
            </span>
            <span style="font-family:var(--font-mono);font-size:11px;color:var(--text-muted);">${escapeHtml(this.bridge.getHostDisplayName())}</span>
          </div>

          <button type="button" class="more-menu-item" role="menuitem" data-action="polish-doc" ${!hasDoc || busy ? "disabled" : ""}>
            <span class="more-menu-item-left">${ICONS.sparkle}<span>${this.state.polishingDoc ? `Rewriting… ${this.state.elapsedSeconds.toFixed(1)}s` : "Full Rewrite"}</span></span>
            <kbd class="kbd-badge">⌘⇧P</kbd>
          </button>

          <button type="button" class="more-menu-item" role="menuitem" data-action="undo" ${undoCount === 0 ? "disabled" : ""}>
            <span class="more-menu-item-left"><span>Undo Last Edit</span></span>
            ${undoCount > 0 ? `<span class="btn-badge">${undoCount}</span>` : `<kbd class="kbd-badge">⌘Z</kbd>`}
          </button>

          <div class="more-menu-sep"></div>

          <button type="button" class="more-menu-item" role="menuitem" data-action="export-gdocs-menu" ${!hasDoc ? "disabled" : ""}>
            <span class="more-menu-item-left">${ICONS.googleDocs}<span>Export to Google Docs</span></span>
          </button>
          <button type="button" class="more-menu-item" role="menuitem" data-action="export-docx" ${!hasDoc ? "disabled" : ""}>
            <span class="more-menu-item-left">${ICONS.download}<span>Download .docx (Google Docs)</span></span>
          </button>
          <button type="button" class="more-menu-item" role="menuitem" data-action="copy-md" ${!hasDoc ? "disabled" : ""}>
            <span class="more-menu-item-left"><span>Copy Polished Markdown</span></span>
          </button>
          <button type="button" class="more-menu-item" role="menuitem" data-action="export-md" ${!hasDoc ? "disabled" : ""}>
            <span class="more-menu-item-left"><span>Download .md</span></span>
          </button>
          <button type="button" class="more-menu-item" role="menuitem" data-action="import-md">
            <span class="more-menu-item-left">${ICONS.upload}<span>Import .md File…</span></span>
          </button>

          <div class="more-menu-sep"></div>

          <button type="button" class="more-menu-item" role="menuitem" data-action="open-voice">
            <span class="more-menu-item-left">${ICONS.tune}<span>My Voice (voice.md)</span></span>
            ${voiceRulesCount > 0 ? `<span class="btn-badge tab-badge-brand">${voiceRulesCount}</span>` : ""}
          </button>
          <button type="button" class="more-menu-item" role="menuitem" data-action="open-settings">
            <span class="more-menu-item-left"><span>Settings &amp; Theme</span></span>
          </button>
        </div>
      `
      : "";

    const gdocsTitlePreview = this.state.gdocsExportTitle || formatGoogleDocsCoauthorTitle(this.state.title);
    const gdocsIsSuccess =
      this.state.gdocsExportStatus === "exported" ||
      this.state.gdocsExportStatus === "sent_to_agent";
    const gdocsPopoverHtml = this.state.gdocsMenuOpen
      ? `
        <div class="gdocs-popover" role="dialog" aria-label="Export to Google Docs">
          <div class="gdocs-popover-head">
            <span class="gdocs-popover-title">${ICONS.googleDocs}<span>Export to Google Docs</span></span>
            <button type="button" class="btn btn-ghost btn-icon btn-xs" data-action="close-gdocs-menu" aria-label="Close">
              ${ICONS.closeSm}
            </button>
          </div>
          <div class="gdocs-popover-status ${gdocsIsSuccess ? "is-copied" : ""}">
            ${escapeHtml(
              this.state.gdocsExportMessage ||
                `Exports "${gdocsTitlePreview}" directly to Google Docs with native styling.`,
            )}
          </div>
          <div class="gdocs-popover-styles">
            Title: <strong>${escapeHtml(gdocsTitlePreview)}</strong><br/>
            Headings H1–H6 · Bold &amp; Italic · Lists · Tables · Code · Links
          </div>
          <div class="gdocs-popover-actions">
            ${
              this.state.gdocsExportStatus === "exported" && this.state.gdocsExportUrl
                ? `
                  <button type="button" class="btn btn-primary btn-sm" data-action="gdocs-open-doc">
                    ${ICONS.externalLink}
                    <span>Open Google Doc</span>
                  </button>
                `
                : this.state.gdocsExportStatus === "auth_required" && this.state.gdocsExportUrl
                  ? `
                    <button type="button" class="btn btn-primary btn-sm" data-action="gdocs-open-doc">
                      ${ICONS.externalLink}
                      <span>Sign in with Google</span>
                    </button>
                    <button type="button" class="btn btn-sm" data-action="gdocs-retry-export" ${!hasDoc ? "disabled" : ""}>
                      ${ICONS.googleDocs}
                      <span>Export Now</span>
                    </button>
                  `
                  : `
                    <button type="button" class="btn btn-primary btn-sm" data-action="gdocs-retry-export" ${!hasDoc ? "disabled" : ""}>
                      ${ICONS.googleDocs}
                      <span>Export Directly to Google Docs</span>
                    </button>
                  `
            }
            <button type="button" class="btn btn-sm" data-action="export-docx" ${!hasDoc ? "disabled" : ""}>
              ${ICONS.download}
              <span>Download .docx</span>
            </button>
          </div>
        </div>
      `
      : "";

    this.toolbarEl.innerHTML = `
      <div class="toolbar-left">
        <div class="brand-group">
          <span class="brand-logo">${readoutLogoSvg(26)}</span>
          <span class="brand-name">readout</span>
        </div>
        <span class="toolbar-divider hide-xs" aria-hidden="true"></span>
        <input
          class="doc-title-input"
          type="text"
          value="${escapeHtml(this.state.title)}"
          aria-label="Document title"
          placeholder="Untitled Draft"
        />
        ${
          showFromChatPill
            ? `<span class="source-pill source-pill-chat" title="Draft routed live from your chat conversation">${ICONS.chat}<span>From chat</span></span>`
            : ""
        }
      </div>

      <div class="toolbar-center">
        <div class="segmented" role="tablist" aria-label="Document view mode">
          <button class="segmented-btn ${this.state.viewMode === "rendered" ? "active" : ""}" data-view="rendered" role="tab" aria-selected="${this.state.viewMode === "rendered"}">${ICONS.article}<span>Rendered</span></button>
          <button class="segmented-btn ${this.state.viewMode === "markdown" ? "active" : ""}" data-view="markdown" role="tab" aria-selected="${this.state.viewMode === "markdown"}">${ICONS.code}<span>Markdown</span></button>
          <button class="segmented-btn ${this.state.viewMode === "split" ? "active" : ""}" data-view="split" role="tab" aria-selected="${this.state.viewMode === "split"}">${ICONS.split}<span>Split</span></button>
        </div>
      </div>

      <div class="toolbar-right">
        <label class="toolbar-audience-wrap" title="Active target audience (Your note > My Voice > Style Guide)">
          <span class="toolbar-audience-icon">${ICONS.users}</span>
          <select class="toolbar-audience-select" id="toolbar-audience-select" aria-label="Target audience">
            ${audienceOptsHtml}
          </select>
          <span class="toolbar-audience-chevron">${ICONS.chevronDown}</span>
        </label>

        <button
          class="btn btn-sm hide-narrow ${editsCount > 0 ? "btn-scorecard-ready" : ""}"
          data-action="open-scorecard"
          ${!hasDoc ? "disabled" : ""}
          title="View Slop, Voice &amp; Clarity Scorecard"
        >
          <span>Scorecard →</span>
          ${editsCount > 0 ? `<span class="btn-badge">${editsCount}</span>` : ""}
        </button>

        <div class="gdocs-menu-wrap">
          <button
            class="btn btn-sm btn-gdocs"
            data-action="export-gdocs"
            ${!hasDoc || this.state.gdocsExporting ? "disabled" : ""}
            aria-expanded="${this.state.gdocsMenuOpen}"
            title="Export styled document to Google Docs (preserves Headings H1–H6, bold, italic, lists, tables, code &amp; links)"
          >
            ${ICONS.googleDocs}
            <span>${this.state.gdocsExporting ? "Exporting…" : "Google Docs"}</span>
          </button>
          ${gdocsPopoverHtml}
        </div>

        ${primaryActionHtml}

        <div class="more-menu-wrap">
          <button
            class="btn btn-ghost btn-icon"
            data-action="toggle-more-menu"
            aria-label="More document options"
            aria-expanded="${this.state.moreMenuOpen}"
            title="Full Rewrite, Undo, Export, Settings"
          >
            ${ICONS.more}
          </button>
          ${moreMenuHtml}
        </div>
      </div>
    `;

    const titleInput = this.toolbarEl.querySelector<HTMLInputElement>(".doc-title-input");
    titleInput?.addEventListener("input", () => {
      this.state.title = titleInput.value;
    });

    const toolbarAudSelect = this.toolbarEl.querySelector<HTMLSelectElement>(
      "#toolbar-audience-select",
    );
    toolbarAudSelect?.addEventListener("change", () => {
      if (toolbarAudSelect.value === ADD_CUSTOM_AUDIENCE_VALUE) {
        this.state.inspectorTab = "voice";
        this.state.addingCustomAudienceFor = "voice";
        this.state.customAudienceDraft = "";
        this.state.narrowPane = "inspector";
        this.workspaceEl.dataset.activePane = "inspector";
        this.renderToolbar();
        this.renderInspector();
        if (!this.state.voiceProfile && !this.state.voiceLoading) {
          void this.refreshVoiceProfile();
        }
        requestAnimationFrame(() => {
          this.inspectorScrollEl.querySelector<HTMLInputElement>("#custom-audience-input")?.focus();
        });
        return;
      }
      this.state.audience = this.resolveAudienceValue(toolbarAudSelect.value);
      this.state.audienceTouchedByUser = true;
      this.renderInspector();
    });

    this.toolbarEl.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextView = btn.dataset.view as ViewMode;
        if (!nextView) return;
        const hasText = this.state.markdown.trim().length > 0;
        if (nextView === "rendered" && hasText && this.state.emptyCanvasActive) {
          this.exitEmptyCanvasToHighlightView(false);
          return;
        }
        if (nextView !== "rendered") {
          this.state.emptyCanvasActive = false;
        }
        if (nextView !== this.state.viewMode) {
          this.state.viewMode = nextView;
          this.updateWorkspaceWidthClass();
          this.renderToolbar();
          this.renderCanvasLayout();
          if (nextView !== "markdown") this.renderCanvasPaper();
        }
      });
    });

    this.toolbarEl.querySelector('[data-action="toggle-more-menu"]')?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.state.gdocsMenuOpen = false;
      this.state.moreMenuOpen = !this.state.moreMenuOpen;
      this.renderToolbar();
    });

    this.toolbarEl.querySelector('[data-action="export-gdocs"]')?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.state.moreMenuOpen = false;
      if (this.state.gdocsMenuOpen) {
        this.state.gdocsMenuOpen = false;
        this.renderToolbar();
        return;
      }
      void this.handleExportToGoogleDocs();
    });

    this.toolbarEl.querySelector('[data-action="export-gdocs-menu"]')?.addEventListener("click", () => {
      this.state.moreMenuOpen = false;
      void this.handleExportToGoogleDocs();
    });

    this.toolbarEl.querySelector('[data-action="close-gdocs-menu"]')?.addEventListener("click", () => {
      this.state.gdocsMenuOpen = false;
      this.renderToolbar();
    });

    this.toolbarEl.querySelector('[data-action="gdocs-open-doc"]')?.addEventListener("click", () => {
      if (this.state.gdocsExportUrl) {
        void this.bridge.openExternalUrl(this.state.gdocsExportUrl);
      }
    });

    this.toolbarEl.querySelector('[data-action="gdocs-retry-export"]')?.addEventListener("click", () => {
      void this.handleExportToGoogleDocs();
    });

    this.toolbarEl.querySelectorAll('[data-action="export-docx"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.moreMenuOpen = false;
        this.state.gdocsMenuOpen = false;
        this.renderToolbar();
        void this.handleDownloadGoogleDocsDocx();
      });
    });

    this.toolbarEl.querySelector('[data-action="open-voice"]')?.addEventListener("click", () => {
      this.state.moreMenuOpen = false;
      this.state.inspectorTab = "voice";
      this.state.narrowPane = "inspector";
      this.workspaceEl.dataset.activePane = "inspector";
      this.updateWorkspaceWidthClass();
      this.renderToolbar();
      this.renderMobileTabs();
      this.renderInspector();
      if (!this.state.voiceProfile && !this.state.voiceLoading) {
        void this.refreshVoiceProfile();
      }
    });

    this.toolbarEl.querySelectorAll('[data-action="polish-doc"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.moreMenuOpen = false;
        this.renderToolbar();
        void this.runPolishFullDocument();
      });
    });

    this.toolbarEl.querySelector('[data-action="open-scorecard"]')?.addEventListener("click", () => {
      this.state.moreMenuOpen = false;
      void this.openScorecardModal();
    });

    this.toolbarEl.querySelector('[data-action="undo"]')?.addEventListener("click", () => {
      this.state.moreMenuOpen = false;
      this.performUndo();
    });

    this.toolbarEl.querySelector('[data-action="copy-md"]')?.addEventListener("click", () => {
      this.state.moreMenuOpen = false;
      this.renderToolbar();
      void this.copyTextToClipboard(this.state.markdown, "Copied polished Markdown to clipboard");
    });

    this.toolbarEl.querySelector('[data-action="export-md"]')?.addEventListener("click", () => {
      this.state.moreMenuOpen = false;
      this.renderToolbar();
      void this.bridge.exportMarkdownFile("readout-polished.md", this.state.markdown);
      this.showToast("Downloaded readout-polished.md");
    });

    this.toolbarEl.querySelector('[data-action="import-md"]')?.addEventListener("click", () => {
      this.state.moreMenuOpen = false;
      this.renderToolbar();
      this.fileInputEl.value = "";
      this.fileInputEl.click();
    });

    this.toolbarEl.querySelectorAll('[data-action="open-settings"]').forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.moreMenuOpen = false;
        this.state.settingsOpen = !this.state.settingsOpen;
        this.renderToolbar();
        this.renderSettingsPopover();
      });
    });
  }

  private renderMobileTabs(): void {
    const suggestionsCount = this.getAllSuggestions().length;
    let inspectorLabel = "Suggestions";
    if (this.state.inspectorTab === "voice") {
      inspectorLabel = "My Voice";
    } else if (this.state.inspectorTab === "document") {
      inspectorLabel = "Full Rewrite";
    } else if (this.state.selection) {
      inspectorLabel = `Passage · ${this.state.selection.granularity}`;
    } else if (suggestionsCount > 0) {
      inspectorLabel = `Suggestions (${suggestionsCount})`;
    } else {
      inspectorLabel = "Suggestions";
    }

    this.mobileTabsEl.innerHTML = `
      <div class="mobile-pane-seg" role="tablist" aria-label="Pane view">
        <button class="mobile-pane-tab ${this.state.narrowPane === "canvas" ? "active" : ""}" data-pane="canvas" role="tab" aria-selected="${this.state.narrowPane === "canvas"}">
          Document
        </button>
        <button class="mobile-pane-tab ${this.state.narrowPane === "inspector" ? "active" : ""}" data-pane="inspector" role="tab" aria-selected="${this.state.narrowPane === "inspector"}">
          ${escapeHtml(inspectorLabel)}
        </button>
      </div>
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
    const hasDoc = this.state.markdown.trim().length > 0;
    if (!hasDoc || this.isShowingEmptyCanvas()) {
      this.readoutBarEl.className = "doc-readout-bar is-empty";
      this.readoutBarEl.innerHTML = "";
      return;
    }

    this.readoutBarEl.className = "doc-readout-bar";
    const insp = this.state.inspection;
    const totalWords = insp?.total_words ?? countWords(this.state.markdown);
    const edits = this.state.sessionStats.editsAccepted;
    const allSuggestions = this.getAllSuggestions();
    const hasHigh = allSuggestions.some((s) => s.severity === "high");

    const voiceScore = insp ? deriveVoiceScore(insp) : null;
    const voiceHtml =
      voiceScore !== null
        ? `<span class="readout-metric-item readout-voice-score" title="Directness and clarity of prose (0–100)">Voice <strong>${voiceScore}/100</strong></span>`
        : `<span class="readout-metric-item">${this.state.inspectLoading ? "Scoring…" : "Voice —"}</span>`;

    const suggestHtml =
      allSuggestions.length > 0
        ? `
          <span class="readout-metric-sep" aria-hidden="true"></span>
          <button type="button" class="readout-suggest-btn ${hasHigh ? "is-high" : ""}" data-action="bar-suggestions" title="Inspect tightening opportunities">
            <span class="sev-dot ${hasHigh ? "sev-high" : "sev-medium"}"></span>
            <span>${allSuggestions.length} tightening opportunit${allSuggestions.length === 1 ? "y" : "ies"}</span>
          </button>
        `
        : insp
          ? `<span class="readout-metric-sep" aria-hidden="true"></span><span class="readout-metric-item">No automated flags</span>`
          : "";

    const undoBtnHtml =
      this.state.undoStack.length > 0
        ? `<button type="button" class="readout-undo-btn" data-action="bar-undo" title="Undo last accepted edit (⌘Z)">↺ Undo</button>`
        : "";

    const rightHtml =
      edits > 0
        ? `
          <div class="readout-bar-actions">
            <span class="readout-edits-count">${edits} edit${edits === 1 ? "" : "s"} accepted</span>
            ${undoBtnHtml}
            <button type="button" class="readout-link-btn" data-action="bar-scorecard">Scorecard →</button>
          </div>
        `
        : `<span class="readout-session-note hide-xs">${
            this.state.sourceKind === "chat"
              ? "Routed from chat · highlight any passage to refine"
              : "Highlight any passage to refine"
          }</span>`;

    const hasLiveChanges = Boolean(this.state.selectionResult || this.state.docResult);
    const inlineToggleHtml = hasLiveChanges
      ? `
        <span class="readout-metric-sep" aria-hidden="true"></span>
        <button type="button" class="readout-inline-toggle ${this.state.showDocInlineChanges ? "is-on" : ""}" data-action="toggle-doc-inline-changes" title="Show or hide color-coded changes right inside the document">
          <span>${this.state.showDocInlineChanges ? "● Inline changes on" : "○ Inline changes off"}</span>
        </button>
      `
      : "";

    this.readoutBarEl.innerHTML = `
      <div class="doc-readout-strip">
        <div class="readout-metrics">
          <span class="readout-metric-item">${totalWords.toLocaleString()} words</span>
          <span class="readout-metric-sep" aria-hidden="true"></span>
          ${voiceHtml}
          ${suggestHtml}
          ${inlineToggleHtml}
        </div>
        <div>${rightHtml}</div>
      </div>
    `;

    this.readoutBarEl
      .querySelector('[data-action="toggle-doc-inline-changes"]')
      ?.addEventListener("click", () => {
        this.state.showDocInlineChanges = !this.state.showDocInlineChanges;
        this.renderReadoutBar();
        this.renderCanvasPaper();
      });

    this.readoutBarEl.querySelector('[data-action="bar-suggestions"]')?.addEventListener("click", () => {
      this.state.selection = null;
      this.state.selectionResult = null;
      this.state.floatingPill = null;
      this.state.inspectorTab = "refine";
      this.state.narrowPane = "inspector";
      this.workspaceEl.dataset.activePane = "inspector";
      this.updateWorkspaceWidthClass();
      this.renderCanvasPaper();
      this.renderNarrowSelectionBar();
      this.renderFloatingPill();
      this.renderToolbar();
      this.renderMobileTabs();
      this.renderInspector();
    });

    this.readoutBarEl.querySelector('[data-action="bar-undo"]')?.addEventListener("click", () => {
      this.performUndo();
    });

    this.readoutBarEl.querySelector('[data-action="bar-scorecard"]')?.addEventListener("click", () => {
      void this.openScorecardModal();
    });
  }

  private renderCanvasLayout(): void {
    const showEmpty = this.isShowingEmptyCanvas();
    const mode = this.state.viewMode;

    if (showEmpty) {
      this.canvasBodyEl.className = "canvas-body";
      this.emptyCanvasStageEl.style.display = "flex";
      this.markdownWrapEl.style.display = "none";
      this.renderedScrollEl.style.display = "none";
      if (this.emptyCanvasTextareaEl.value !== this.state.markdown) {
        this.emptyCanvasTextareaEl.value = this.state.markdown;
      }
      this.updateEmptyCanvasControls();
      return;
    }

    this.emptyCanvasStageEl.style.display = "none";
    this.canvasBodyEl.className = `canvas-body view-${mode}`;
    this.markdownWrapEl.style.display = mode === "rendered" ? "none" : "flex";
    this.renderedScrollEl.style.display = mode === "markdown" ? "none" : "block";
  }

  private renderCanvasPaper(): void {
    if (this.isShowingEmptyCanvas() || this.state.viewMode === "markdown") return;

    // Capture scroll position before DOM rebuild so re-renders never jump the scrollbar
    const prevScrollTop = this.renderedScrollEl.scrollTop;

    const sel = this.state.selection;
    const selRes = this.state.showDocInlineChanges && sel ? this.state.selectionResult : null;
    const showSelInlineCard =
      Boolean(sel && this.state.showDocInlineChanges && (selRes || this.state.polishingSelection));
    const docRes =
      this.state.showDocInlineChanges && !showSelInlineCard ? this.state.docResult : null;
    const matchedInspect = matchInspectSections(this.parsed.sections, this.state.inspection?.sections);
    const sectionByHeadingBlock = new Map<number, IndexedSection>();
    for (const sec of this.parsed.sections) {
      sectionByHeadingBlock.set(sec.headingBlockId, sec);
    }

    // Map parsed ## sections to docResult sections when showing All-Sections inline diffs
    const docResByParsedSec = new Map<number, { section: IndexedSection; resSec: SectionRace }>();
    if (docRes) {
      for (const parsedSec of this.parsed.sections) {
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

    for (const block of this.parsed.blocks) {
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
          const diffFrame = this.buildInlineSelectionDiffElement(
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
          const pick = this.state.docSectionPicks.get(mapped.resSec.sec_idx) ?? this.defaultPickForSection(mapped.resSec);
          const cand = pick === "original" ? null : mapped.resSec.candidates[pick] ?? null;
          if (cand && cand.markdown.trim() && cand.markdown.trim() !== mapped.resSec.source_markdown.trim()) {
            const isHeadingBlock = block.id === mapped.section.headingBlockId;
            if (isHeadingBlock) {
              if (!renderedDocDiffSecs.has(mapped.section.secIdx)) {
                renderedDocDiffSecs.add(mapped.section.secIdx);
                frag.appendChild(this.buildInlineDocSectionDiffElement(mapped.section, mapped.resSec, pick, cand));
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
        const secSuggestions = this.getSuggestionsForSection(sectionInfo, inspSec);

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
            this.previewSectionSuggestionsOnRight(targetSecIdx, sectionInfo.heading);
          });
          suggestBtn.addEventListener("mouseleave", () => {
            this.clearSectionLinkedCards();
          });
          suggestBtn.addEventListener("click", (ev) => {
            ev.stopPropagation();
            this.jumpToSectionSuggestions(targetSecIdx, sectionInfo.heading);
          });
          actionsDiv.appendChild(suggestBtn);

          headerRow.addEventListener("mouseenter", () => {
            this.previewSectionSuggestionsOnRight(targetSecIdx, sectionInfo.heading);
          });
          headerRow.addEventListener("mouseleave", () => {
            this.clearSectionLinkedCards();
          });
        } else if (inspSec && inspSec.prose_slop > 0 && !this.state.inspection?.suggestions) {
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
        if (block.type !== "hr" && !block.isMermaid) {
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
          this.highlightPartialBlock(contentDiv, block, sel);
        }

        if (!sel && this.state.recentlyAccepted && !block.isMermaid && block.type !== "code") {
          const rec = this.state.recentlyAccepted;
          if (rec.startOffset < block.endOffset && rec.endOffset > block.startOffset) {
            const overlapStart = Math.max(block.startOffset, rec.startOffset);
            const overlapEnd = Math.min(block.endOffset, rec.endOffset);
            if (overlapEnd > overlapStart) {
              const rawOverlap = this.parsed.normalizedMarkdown.slice(overlapStart, overlapEnd);
              const plainHint = rawOffsetToPlainHint(block.raw, overlapStart - block.startOffset);
              applyInlineDomHighlight(contentDiv, rawOverlap, plainHint, "readout-accepted-wash");
              wrapper.classList.add("is-recently-accepted");
            }
          }
        }
      }

      frag.appendChild(wrapper);
    }

    this.renderedPaperEl.innerHTML = "";
    this.renderedPaperEl.appendChild(frag);
    hydrateMermaidDiagrams(this.renderedPaperEl, this.state.theme);
    this.applyInlineCueMarksToPaper();
    this.renderedScrollEl.scrollTop = prevScrollTop;
  }

  private buildInlineSelectionDiffElement(
    sel: ActiveSelection,
    res: PolishSelectionResult | null,
    enclosingBlock: IndexedBlock | null = null,
  ): HTMLElement | null {
    // Helper to render inline text (single-sentence surgical focus inside its paragraph)
    const renderSurgicalBody = (innerHtml: string, modeClass: string): string => {
      if (enclosingBlock) {
        const beforeRaw = enclosingBlock.raw.slice(0, Math.max(0, sel.startOffset - enclosingBlock.startOffset));
        const afterRaw = enclosingBlock.raw.slice(Math.max(0, sel.endOffset - enclosingBlock.startOffset));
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
              <span>Tightening passage… <span class="elapsed-timer">${this.state.elapsedSeconds.toFixed(1)}s</span></span>
            </span>
          </div>
          <div class="doc-inline-diff-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-inline-cancel>Cancel</button>
          </div>
        </div>
      `;
      this.bindInlineScopeAndCancelEvents(frame, false);
      return frame;
    }

    const entries = this.orderedCandidates(res.candidates);
    if (entries.length === 0) return null;

    const activeId: AdapterId =
      res.candidates[this.state.narrowActiveCandidate]
        ? this.state.narrowActiveCandidate
        : (res.auto_winner ?? entries[0][0]);
    const activeCand = res.candidates[activeId] ?? entries[0][1];
    const diff = computeWordDiff(sel.text, activeCand.markdown);
    const hasDiff = this.hasMeaningfulChange(sel.text, activeCand.markdown);
    const viewMode = this.state.selectionResultView;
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
      ? `<span class="doc-inline-diff-delta">${escapeHtml(this.formatDiffDeltaLabel(sel.text, activeCand.markdown, diff))}</span>`
      : `<span class="doc-inline-diff-delta is-unchanged">No changes</span>`;

    const primaryActionHtml = hasDiff
      ? `
        <button type="button" class="btn btn-accept btn-sm" data-inline-accept="${activeId}">
          ✓ Accept
        </button>
      `
      : !res.candidates.ai_deslop
        ? `
          <button type="button" class="btn btn-primary btn-sm" data-try-stronger ${this.state.polishingSelection ? "disabled" : ""}>
            ${this.state.polishingSelection ? "Running…" : "Try Full Rewrite"}
          </button>
        `
        : `<span class="pill-badge clean">${ICONS.verified}<span>Already clean</span></span>`;

    const actionBarHtml = this.state.polishingSelection
      ? `
      <div class="${isSurgicalSubspan ? "doc-inline-action-bar" : "doc-inline-diff-bar"}">
        <div class="doc-inline-diff-left">
          <span class="doc-inline-loading-note">
            <span class="spinner spinner-dark"></span>
            <span>Generating updated rewrite… <span class="elapsed-timer">${this.state.elapsedSeconds.toFixed(1)}s</span></span>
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

    this.bindInlineScopeAndCancelEvents(frame, true);

    frame.querySelectorAll<HTMLButtonElement>("[data-inline-view]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const nextView = btn.dataset.inlineView as CandidateViewMode;
        if (nextView) {
          this.state.selectionResultView = nextView;
          this.renderCanvasPaper();
          this.renderInspector();
        }
      });
    });

    frame.querySelector<HTMLButtonElement>("[data-inline-accept]")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.acceptSelectionCandidate(activeId);
    });

    frame.querySelector<HTMLButtonElement>("[data-try-stronger]")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      void this.runTryStrongerRewrite();
    });

    return frame;
  }

  private bindInlineScopeAndCancelEvents(frame: HTMLElement, autoRepolishOnScopeChange: boolean): void {
    frame.querySelectorAll<HTMLButtonElement>("[data-inline-scope]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const nextScope = btn.dataset.inlineScope as "sentence" | "paragraph" | "section";
        if (!nextScope || this.state.polishingSelection) return;
        const prevStart = this.state.selection?.startOffset;
        const prevEnd = this.state.selection?.endOffset;
        this.expandSelectionTo(nextScope);
        const changed =
          this.state.selection?.startOffset !== prevStart ||
          this.state.selection?.endOffset !== prevEnd;
        if (autoRepolishOnScopeChange && changed) {
          void this.runPolishSelection();
        }
      });
    });

    frame.querySelector<HTMLButtonElement>("[data-inline-cancel]")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.selectionPolishSeq += 1;
      this.state.polishingSelection = false;
      this.stopElapsedTimer();
      this.state.selectionResult = null;
      this.state.activeSuggestionCueTitle = null;
      this.setActiveSelection(null, null);
      this.renderToolbar();
    });

    frame.querySelector<HTMLButtonElement>("[data-inline-dismiss]")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (this.state.activeSuggestionId) {
        this.dismissSuggestion(this.state.activeSuggestionId);
        return;
      }
      this.state.selectionResult = null;
      this.state.activeSuggestionCueTitle = null;
      this.setActiveSelection(null, null);
    });
  }

  private buildInlineDocSectionDiffElement(
    section: IndexedSection,
    resSec: SectionRace,
    pick: SectionPick,
    cand: CandidateResult,
  ): HTMLElement {
    const diff = computeWordDiff(resSec.source_markdown, cand.markdown);
    const viewMode = this.state.docResultView;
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
          this.pickDocSectionCandidate(resSec.sec_idx, nextPick);
        }
      });
    });

    frame.querySelectorAll<HTMLButtonElement>("[data-doc-inline-view]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const nextView = btn.dataset.docInlineView as CandidateViewMode;
        if (nextView) {
          this.state.docResultView = nextView;
          this.renderCanvasPaper();
          this.renderInspector();
        }
      });
    });

    return frame;
  }

  private applyInlineCueMarksToPaper(): void {
    const allSuggestions = this.getAllSuggestions();
    if (allSuggestions.length === 0) return;

    const activeSev = this.state.suggestionsSeverityFilter;
    const activeSrc = this.state.suggestionsFilter;
    const visible = allSuggestions
      .filter((s) => (activeSev === "all" ? true : s.severity === activeSev))
      .filter((s) => {
        if (activeSrc === "agent") return Boolean(s.isAgent);
        if (activeSrc === "clarity") return !s.isAgent;
        return true;
      })
      .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);

    for (const s of visible) {
      const target = this.resolveSuggestionTarget(s);
      if (!target.primaryBlock || target.primaryBlock.type === "code" || target.primaryBlock.isMermaid) {
        continue;
      }
      const blockEl = this.renderedPaperEl.querySelector<HTMLElement>(
        `[data-block-id="${target.primaryBlock.id}"]`,
      );
      if (!blockEl) continue;
      const contentEl = blockEl.querySelector<HTMLElement>(".md-block-content");
      if (!contentEl) continue;
      if (target.needles.length > 0) {
        this.highlightCueInElement(contentEl, target.needles, s);
      }
    }

    this.renderedPaperEl.querySelectorAll<HTMLElement>("mark.readout-cue-mark").forEach((mark) => {
      mark.addEventListener("click", (ev) => {
        const winSel = window.getSelection();
        if (winSel && !winSel.isCollapsed) return;
        ev.stopPropagation();
        const cueId = mark.dataset.cueId ?? "";
        if (cueId) this.jumpToSuggestionById(cueId);
      });
    });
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
    const sel = this.state.selection;
    if (!pos || !sel || this.state.selectionResult || this.state.polishingSelection) {
      this.floatingPillHostEl.innerHTML = "";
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

    this.floatingPillHostEl.innerHTML = `
      <div class="floating-pill floating-pill-compact" style="left:${clampedX}px;top:${clampedY}px;" role="dialog" aria-label="Suggest rewrite for selection">
        <span class="floating-pill-tag">${escapeHtml(granLabel)} · ${words}w</span>
        <span class="floating-pill-sep" aria-hidden="true"></span>
        <button type="button" class="btn btn-primary btn-sm floating-pill-cta" data-action="quick-polish" ${this.state.polishingSelection ? "disabled" : ""}>
          <span>✦ Suggest Rewrite</span>
        </button>
      </div>
    `;

    this.floatingPillHostEl
      .querySelector('[data-action="quick-polish"]')
      ?.addEventListener("click", (ev) => {
        ev.stopPropagation();
        void this.runPolishSelection();
      });
  }

  // ========================================================================
  // Right Refine Drawer (Refine / All Sections / My Voice)
  // ========================================================================

  private renderInspector(): void {
    const docRes = this.state.docResult;
    const tiebreakCount = docRes ? docRes.sections.filter((s) => this.isSectionTiebreak(s)).length : 0;
    const allSuggestions = this.getAllSuggestions();
    const hasHighSuggestions = allSuggestions.some((s) => s.severity === "high");
    const voiceRulesCount = countVoiceRules(this.state.voiceProfile);

    const refineBadgeHtml =
      allSuggestions.length > 0
        ? `<span class="btn-badge ${hasHighSuggestions ? "tab-badge-high" : "tab-badge-warn"}">${allSuggestions.length}</span>`
        : "";

    this.inspectorTabsEl.innerHTML = `
      <button class="inspector-tab ${this.state.inspectorTab === "refine" ? "active" : ""}" data-tab="refine">
        Suggestions
        ${refineBadgeHtml}
      </button>
      <button class="inspector-tab ${this.state.inspectorTab === "document" ? "active" : ""}" data-tab="document">
        Full Rewrite
        ${
          docRes
            ? `<span class="btn-badge">${tiebreakCount > 0 ? `${tiebreakCount} pick` : `${docRes.sections.length}`}</span>`
            : ""
        }
      </button>
      <button class="inspector-tab ${this.state.inspectorTab === "voice" ? "active" : ""}" data-tab="voice">
        My Voice
        ${voiceRulesCount > 0 ? `<span class="btn-badge tab-badge-brand">${voiceRulesCount}</span>` : ""}
      </button>
    `;

    this.inspectorTabsEl.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.setHoveredSuggestion(null);
        const nextTab = btn.dataset.tab as InspectorTab;
        // Clicking the already-active Refine tab while a selection is open returns cleanly to Suggestions
        if (nextTab === "refine" && this.state.inspectorTab === "refine" && this.state.selection) {
          this.setActiveSelection(null, null);
          return;
        }
        this.state.inspectorTab = nextTab;
        this.updateWorkspaceWidthClass();
        this.renderToolbar();
        this.renderInspector();
        if (this.state.inspectorTab === "voice" && !this.state.voiceProfile && !this.state.voiceLoading) {
          void this.refreshVoiceProfile();
        }
      });
    });

    if (this.state.inspectorTab === "document") {
      this.renderDocumentQueueInspector();
    } else if (this.state.inspectorTab === "voice") {
      this.renderVoiceInspector();
    } else if (this.state.selection || this.state.addingCustomAudienceFor === "refine") {
      this.renderSelectionInspector();
    } else {
      this.renderSuggestionsInspector();
    }

    hydrateMermaidDiagrams(this.inspectorScrollEl, this.state.theme);
  }

  // ========================================================================
  // Actionable "Where to Tighten" Suggestions Inspector
  // ========================================================================

  private buildSuggestionCardHtml(
    s: EnrichedSuggestion,
    flash = false,
    isTop = false,
    showCheckbox = true,
  ): string {
    const sevClass = `sev-${s.severity}`;
    const sevLabel = SEVERITY_LABELS[s.severity] || "Medium";
    const secLabel = s.heading ? s.heading : "Document-wide";
    const categoryLabel = s.isAgent
      ? "Agent"
      : s.kind
        ? s.kind
            .replace(/_/g, " ")
            .replace(/\b\w/g, (ch) => ch.toUpperCase())
            .replace(/\bAi\b/g, "AI")
        : "Clarity";
    const categoryPillClass = s.isAgent ? "pill-badge info" : "pill-badge neutral";
    const isChecked = !this.state.deselectedSuggestionIds.has(s.id);
    const isHovered = this.state.hoveredSuggestionId === s.id;
    const btnClass =
      isTop || s.severity === "high" ? "btn btn-primary btn-sm" : "btn btn-subtle-primary btn-sm";
    const busy = this.state.applyingBatch || this.state.polishingDoc || this.state.polishingSelection;

    const cardCls = [
      "suggestion-card",
      flash ? "is-flash" : "",
      isHovered ? "is-hovered" : "",
      showCheckbox && !isChecked ? "is-unchecked" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const normSecHeading = normalizeHeadingKey(s.heading || "");
    const rawExcerpt = (s.excerpt || "").trim();
    const isLongExcerpt = rawExcerpt.length > 220;
    const isExpanded = this.state.expandedExcerptIds.has(s.id);
    const displayExcerpt =
      isLongExcerpt && !isExpanded
        ? `${rawExcerpt.slice(0, 200).replace(/\s+\S*$/, "").trim()}…`
        : rawExcerpt;

    const isReady = this.isSuggestionPrefetched(s.id);
    const readyPillHtml = isReady
      ? `<span class="pill-badge ready-pill" title="Pre-computed in background — instant diff">⚡ Ready</span>`
      : "";

    return `
      <article
        class="${cardCls}"
        data-suggestion-card-id="${escapeHtml(s.id)}"
        data-suggestion-sec-idx="${s.sec_idx !== null && s.sec_idx !== undefined ? String(s.sec_idx) : ""}"
        data-suggestion-sec-heading="${escapeHtml(normSecHeading)}"
        tabindex="0"
      >
        <div class="suggestion-card-top">
          <span class="suggestion-card-meta">
            ${
              showCheckbox
                ? `<input type="checkbox" class="suggestion-checkbox" data-select-sug-id="${escapeHtml(s.id)}" aria-label="Select suggestion: ${escapeHtml(s.title)}" ${isChecked ? "checked" : ""} ${busy ? "disabled" : ""} />`
                : ""
            }
            <span class="sev-dot ${sevClass}" title="${sevLabel} priority"></span>
            <span class="suggestion-sev-text ${sevClass}">${sevLabel}</span>
            <span class="${categoryPillClass}">${escapeHtml(categoryLabel)}</span>
            ${readyPillHtml}
          </span>
          <span class="suggestion-sec-tag" title="${escapeHtml(secLabel)}">${escapeHtml(secLabel)}</span>
        </div>
        <div class="${showCheckbox ? "suggestion-card-body" : ""}" style="${showCheckbox ? "" : "display:flex;flex-direction:column;gap:6px;"}">
          <div class="suggestion-title">${escapeHtml(s.title)}</div>
          ${s.detail ? `<div class="suggestion-detail">${escapeHtml(s.detail)}</div>` : ""}
          ${
            displayExcerpt
              ? `<div class="suggestion-excerpt"><span>${renderInlineSnippetHtml(displayExcerpt)}</span>${
                  isLongExcerpt
                    ? ` <button type="button" class="excerpt-toggle-btn" data-toggle-excerpt="${escapeHtml(s.id)}">${isExpanded ? "Show less" : "Show full"}</button>`
                    : ""
                }</div>`
              : ""
          }
        </div>
        <div class="suggestion-card-foot" style="${showCheckbox ? "" : "padding-left:0;"}">
          <span class="suggestion-note-preview" title="${escapeHtml(s.suggested_note)}">${escapeHtml(s.suggested_note || "")}</span>
          <span class="suggestion-spotlight-hint" aria-hidden="true">${ICONS.eye}<span>Click to locate in doc</span></span>
          <div class="suggestion-card-actions">
            <button type="button" class="btn btn-dismiss btn-sm" data-dismiss-id="${escapeHtml(s.id)}" title="Dismiss this suggestion" ${busy ? "disabled" : ""}>
              ${ICONS.closeSm}
              <span>Dismiss</span>
            </button>
            <button type="button" class="${btnClass}" data-tighten-id="${escapeHtml(s.id)}" title="Preview and compare changes in document" ${busy ? "disabled" : ""}>
              ${ICONS.wand}
              <span>Tighten</span>
            </button>
          </div>
        </div>
      </article>
    `;
  }

  private bindSuggestionCardEvents(suggestionMap: Map<string, EnrichedSuggestion>): void {
    this.inspectorScrollEl
      .querySelectorAll<HTMLElement>("[data-suggestion-card-id]")
      .forEach((card) => {
        const id = card.dataset.suggestionCardId ?? "";
        const item = suggestionMap.get(id) ?? null;
        card.addEventListener("mouseenter", () => {
          if (item) this.setHoveredSuggestion(item);
        });
        card.addEventListener("mouseleave", () => {
          if (this.state.hoveredSuggestionId === id) {
            this.setHoveredSuggestion(null);
          }
        });
        card.addEventListener("focusin", () => {
          if (item) this.setHoveredSuggestion(item);
        });
        card.addEventListener("focusout", (ev) => {
          const next = ev.relatedTarget as Node | null;
          if (!next || !card.contains(next)) {
            if (this.state.hoveredSuggestionId === id) {
              this.setHoveredSuggestion(null);
            }
          }
        });
        card.addEventListener("click", (ev) => {
          const targetEl = ev.target as HTMLElement | null;
          if (targetEl?.closest("button, input, label, a")) return;
          if (item) {
            this.setHoveredSuggestion(item);
            this.scrollDocumentToSuggestion(item);
          }
        });
      });

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>("[data-toggle-excerpt]")
      .forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const id = btn.dataset.toggleExcerpt ?? "";
          if (!id) return;
          if (this.state.expandedExcerptIds.has(id)) {
            this.state.expandedExcerptIds.delete(id);
          } else {
            this.state.expandedExcerptIds.add(id);
          }
          this.renderSuggestionsInspector();
        });
      });

    this.inspectorScrollEl
      .querySelectorAll<HTMLInputElement>("[data-select-sug-id]")
      .forEach((chk) => {
        chk.addEventListener("click", (ev) => ev.stopPropagation());
        chk.addEventListener("change", () => {
          const id = chk.dataset.selectSugId ?? "";
          if (!id) return;
          if (chk.checked) {
            this.state.deselectedSuggestionIds.delete(id);
          } else {
            this.state.deselectedSuggestionIds.add(id);
          }
          this.renderSuggestionsInspector();
        });
      });

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>("[data-dismiss-id]")
      .forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const id = btn.dataset.dismissId ?? "";
          if (id) this.dismissSuggestion(id);
        });
      });

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>("[data-tighten-id]")
      .forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const id = btn.dataset.tightenId ?? "";
          const target = suggestionMap.get(id);
          if (target) {
            this.setHoveredSuggestion(null);
            this.highlightAndTightenSuggestion(target);
          }
        });
      });
  }

  private renderSuggestionsInspector(): void {
    const hasDoc = this.state.markdown.trim().length > 0;
    if (!hasDoc) {
      this.inspectorScrollEl.innerHTML = `
        <div class="empty-selection-box">
          <h3>Where to Tighten</h3>
          <p class="settings-note">
            Paste Markdown, drop a <code>.md</code> file, or say &ldquo;Open that in Readout&rdquo; after drafting in chat.
          </p>
          <p class="settings-note">
            Readout automatically surfaces long sentences (&gt;32w), wordy phrases, passive constructions, dense paragraphs, vague qualifiers, bullet-heavy sections, and AI phrasing — ready to tighten in one click.
          </p>
        </div>
      `;
      return;
    }

    const allSuggestions = this.getAllSuggestions();
    const dismissedCount = this.getDismissedSuggestionsCount();

    const dismissedStripHtml =
      dismissedCount > 0
        ? `
          <div class="dismissed-recovery-strip">
            <span>${dismissedCount} dismissed</span>
            <button type="button" class="dismissed-restore-btn" data-action="restore-dismissed">
              ${ICONS.undo}
              <span>Restore</span>
            </button>
          </div>
        `
        : "";

    if (this.state.inspectLoading && allSuggestions.length === 0) {
      this.inspectorScrollEl.innerHTML = `
        <div class="card" style="text-align:center;padding:24px 14px;">
          <div style="display:inline-flex;align-items:center;gap:8px;font-weight:600;">
            <span class="spinner spinner-dark"></span>
            <span>Scanning draft for tightening opportunities…</span>
          </div>
        </div>
      `;
      return;
    }

    if (allSuggestions.length === 0) {
      this.inspectorScrollEl.innerHTML = `
        <div class="empty-selection-box">
          <h3>${dismissedCount > 0 ? "All suggestions dismissed" : "No automated tightening flags"}</h3>
          <p class="settings-note">
            ${
              dismissedCount > 0
                ? "You dismissed all suggestions on this draft. Restore them below anytime or highlight any span manually to refine."
                : "No long-sentence, wordiness, passive-voice, or AI-framing flags detected on this draft."
            }
          </p>
          <ol class="empty-selection-steps">
            <li><strong>Drag-select</strong> any phrase or sentence in Rendered or Markdown view.</li>
            <li><strong>Click <code>¶</code></strong> in the left margin to select a full paragraph or list.</li>
            <li><strong>Click <code>Select section</code></strong> on any <code>##</code> heading to refine an entire section.</li>
          </ol>
        </div>
        ${dismissedStripHtml}
      `;
      this.inspectorScrollEl
        .querySelector('[data-action="restore-dismissed"]')
        ?.addEventListener("click", () => {
          this.restoreDismissedSuggestions();
        });
      return;
    }

    const highCount = allSuggestions.filter((s) => s.severity === "high").length;
    const mediumCount = allSuggestions.filter((s) => s.severity === "medium").length;
    const lowCount = allSuggestions.filter((s) => s.severity === "low").length;

    const activeSevFilter: SeverityFilter = this.state.suggestionsSeverityFilter;

    const sevScoped =
      activeSevFilter === "all"
        ? allSuggestions
        : allSuggestions.filter((s) => s.severity === activeSevFilter);

    const agentCount = sevScoped.filter((s) => s.isAgent).length;
    const clarityCount = sevScoped.length - agentCount;

    const activeFilter: SuggestionsFilter =
      this.state.suggestionsFilter === "agent" && agentCount === 0
        ? "all"
        : this.state.suggestionsFilter === "clarity" && clarityCount === 0
          ? "all"
          : this.state.suggestionsFilter;

    const filteredSuggestions = [...sevScoped]
      .filter((s) => {
        if (activeFilter === "agent") return Boolean(s.isAgent);
        if (activeFilter === "clarity") return !s.isAgent;
        return true;
      })
      .sort((a, b) => {
        const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
        if (sevDiff !== 0) return sevDiff;
        if (Boolean(a.isAgent) !== Boolean(b.isAgent)) return a.isAgent ? -1 : 1;
        const secA = a.sec_idx ?? 9999;
        const secB = b.sec_idx ?? 9999;
        return secA - secB;
      });

    const selectedFiltered = filteredSuggestions.filter(
      (s) => !this.state.deselectedSuggestionIds.has(s.id),
    );
    const allSelected =
      filteredSuggestions.length > 0 && selectedFiltered.length === filteredSuggestions.length;
    const busy = this.state.applyingBatch || this.state.polishingDoc || this.state.polishingSelection;
    const prog = this.state.batchProgress;

    const selectCountLabel = allSelected
      ? `All ${filteredSuggestions.length} selected`
      : `${selectedFiltered.length} of ${filteredSuggestions.length} selected`;

    const batchPct =
      prog && prog.total > 0 ? Math.min(100, Math.round((prog.done / prog.total) * 100)) : 0;
    const stopLabel =
      prog && prog.applied > 0
        ? `■ Stop &amp; Keep ${prog.applied}`
        : "■ Stop";

    const applyActionButtonsHtml = this.state.applyingBatch
      ? `
        <div class="batch-progress-panel" role="status" aria-live="polite">
          <div class="batch-progress-head">
            <span class="batch-progress-label">
              <span class="spinner spinner-dark"></span>
              <span>Tightening ${prog ? `${prog.done} of ${prog.total}` : "passages"}…</span>
            </span>
            <span class="batch-progress-meta">
              <span class="batch-progress-timer elapsed-timer">${this.state.elapsedSeconds.toFixed(1)}s</span>
            </span>
          </div>
          <div
            class="batch-progress-track"
            role="progressbar"
            aria-valuemin="0"
            aria-valuemax="${prog?.total ?? 1}"
            aria-valuenow="${prog?.done ?? 0}"
          >
            <div class="batch-progress-fill ${!prog || prog.done === 0 ? "is-indeterminate" : ""}" style="width:${batchPct}%;"></div>
          </div>
          <div class="batch-progress-foot">
            <span class="batch-progress-sub">${
              prog && prog.applied > 0
                ? `${prog.applied} passage${prog.applied === 1 ? "" : "s"} finished so far`
                : "Stopping keeps any finished edits"
            }</span>
            <button type="button" class="btn btn-sm btn-stop-batch" data-action="stop-batch-apply" title="Stop tightening and keep all finished suggestions so far">
              ${stopLabel}
            </button>
          </div>
        </div>
      `
      : allSelected
        ? `
          <button type="button" class="btn btn-primary btn-sm batch-apply-primary" data-action="apply-all-suggestions" ${busy ? "disabled" : ""}>
            ${ICONS.doneAll}
            <span>Apply All (${filteredSuggestions.length})</span>
          </button>
        `
        : `
          <button type="button" class="btn btn-primary btn-sm batch-apply-primary" data-action="apply-selected-suggestions" ${selectedFiltered.length === 0 || busy ? "disabled" : ""}>
            ${ICONS.doneAll}
            <span>${selectedFiltered.length > 0 ? `Apply Selected (${selectedFiltered.length})` : "Select suggestions to apply"}</span>
          </button>
          <button type="button" class="btn btn-subtle-primary btn-sm" data-action="apply-all-suggestions" ${busy ? "disabled" : ""}>
            <span>Apply All (${filteredSuggestions.length})</span>
          </button>
        `;

    const batchBarHtml = `
      <section class="batch-apply-bar" aria-label="Batch apply suggestions">
        <div class="batch-apply-top">
          <label class="batch-select-all">
            <input type="checkbox" id="batch-select-all-chk" class="suggestion-checkbox" ${allSelected ? "checked" : ""} ${busy ? "disabled" : ""} />
            <span>Select all</span>
            <span class="batch-select-count">${escapeHtml(selectCountLabel)}</span>
          </label>
        </div>

        <div class="batch-apply-actions">
          ${applyActionButtonsHtml}
        </div>

        <p class="batch-apply-trust">
          ${ICONS.shield}
          <span>Preserves code blocks, tables &amp; facts · 1-click Undo</span>
        </p>
      </section>
    `;

    const cardsHtml = filteredSuggestions
      .map((item, idx) => {
        const normItemHeading = normalizeHeadingKey(item.heading || "");
        const flash =
          (this.state.flashedSuggestionId !== null && item.id === this.state.flashedSuggestionId) ||
          (this.state.flashedSuggestionSecIdx !== null &&
            item.sec_idx === this.state.flashedSuggestionSecIdx) ||
          (this.state.flashedSuggestionHeading !== null &&
            normItemHeading === this.state.flashedSuggestionHeading);
        return this.buildSuggestionCardHtml(item, flash, idx === 0, true);
      })
      .join("");

    const severityPillsHtml = `
      <div class="coaching-filters severity-filters" role="group" aria-label="Filter suggestions by priority">
        <button type="button" class="coaching-filter-pill ${activeSevFilter === "all" ? "active" : ""}" data-sev-filter="all">All (${allSuggestions.length})</button>
        <button type="button" class="coaching-filter-pill sev-pill-high ${activeSevFilter === "high" ? "active" : ""}" data-sev-filter="high" ${highCount === 0 && activeSevFilter !== "high" ? "disabled" : ""}>
          <span class="sev-dot sev-high" aria-hidden="true"></span><span>High (${highCount})</span>
        </button>
        <button type="button" class="coaching-filter-pill sev-pill-medium ${activeSevFilter === "medium" ? "active" : ""}" data-sev-filter="medium" ${mediumCount === 0 && activeSevFilter !== "medium" ? "disabled" : ""}>
          <span class="sev-dot sev-medium" aria-hidden="true"></span><span>Medium (${mediumCount})</span>
        </button>
        <button type="button" class="coaching-filter-pill sev-pill-low ${activeSevFilter === "low" ? "active" : ""}" data-sev-filter="low" ${lowCount === 0 && activeSevFilter !== "low" ? "disabled" : ""}>
          <span class="sev-dot sev-low" aria-hidden="true"></span><span>Low (${lowCount})</span>
        </button>
      </div>
    `;

    const sourcePillsHtml =
      agentCount > 0 && clarityCount > 0
        ? `
          <div class="coaching-filters source-filters" role="group" aria-label="Filter suggestions by source">
            <button type="button" class="coaching-filter-pill is-compact ${activeFilter === "all" ? "active" : ""}" data-sug-filter="all">All sources</button>
            <button type="button" class="coaching-filter-pill is-compact ${activeFilter === "agent" ? "active" : ""}" data-sug-filter="agent">Agent (${agentCount})</button>
            <button type="button" class="coaching-filter-pill is-compact ${activeFilter === "clarity" ? "active" : ""}" data-sug-filter="clarity">Clarity (${clarityCount})</button>
          </div>
        `
        : "";

    const emptyFilterHtml =
      filteredSuggestions.length === 0
        ? `
          <div class="empty-selection-box">
            <p class="settings-note">No <strong>${escapeHtml(activeSevFilter)}</strong>-priority suggestions in this draft.</p>
            <button type="button" class="btn btn-sm" data-action="reset-sev-filter" style="align-self:flex-start;">Show all (${allSuggestions.length})</button>
          </div>
        `
        : "";

    const batchSummary = this.state.lastBatchSummary;
    const batchSummaryBannerHtml =
      batchSummary && !batchSummary.dismissed
        ? `
          <section class="post-batch-banner" aria-label="Batch apply summary">
            <div class="post-batch-top">
              <div class="post-batch-info">
                <span class="post-batch-icon" aria-hidden="true">${ICONS.verified}</span>
                <div class="post-batch-text">
                  <div class="post-batch-title">${
                    batchSummary.stopped
                      ? `Stopped — kept ${batchSummary.appliedSuggestions} finished suggestion${batchSummary.appliedSuggestions === 1 ? "" : "s"} across ${batchSummary.editedPassages} passage${batchSummary.editedPassages === 1 ? "" : "s"}`
                      : `Applied ${batchSummary.appliedSuggestions} suggestion${batchSummary.appliedSuggestions === 1 ? "" : "s"} across ${batchSummary.editedPassages} passage${batchSummary.editedPassages === 1 ? "" : "s"}`
                  }</div>
                  <div class="post-batch-sub">${
                    batchSummary.remainingAfter === null
                      ? "Re-scanning updated prose…"
                      : batchSummary.remainingAfter === 0
                        ? "All automated cues cleared."
                        : `${batchSummary.remainingAfter} follow-up cue${batchSummary.remainingAfter === 1 ? "" : "s"} left after re-scan`
                  }</div>
                </div>
              </div>
              <button type="button" class="btn btn-ghost btn-sm post-batch-dismiss" data-action="dismiss-batch-summary" aria-label="Dismiss summary">
                ${ICONS.closeSm}
              </button>
            </div>
            <div class="post-batch-actions">
              <button type="button" class="btn btn-sm" data-action="undo-last-batch" ${this.state.undoStack.length === 0 ? "disabled" : ""}>
                ↺ Undo batch
              </button>
              <button type="button" class="readout-link-btn" data-action="batch-view-scorecard">
                View Scorecard →
              </button>
            </div>
          </section>
        `
        : "";

    this.inspectorScrollEl.innerHTML = `
      ${batchSummaryBannerHtml}
      <div class="coaching-head">
        <h2 class="coaching-title">Where to Tighten</h2>
        <span class="coaching-count">${filteredSuggestions.length} of ${allSuggestions.length} shown</span>
      </div>
      ${severityPillsHtml}
      ${sourcePillsHtml}
      ${filteredSuggestions.length > 0 ? batchBarHtml : ""}
      ${
        filteredSuggestions.length > 0
          ? `<div class="suggestion-group">${cardsHtml}</div>`
          : emptyFilterHtml
      }
      <p class="refine-manual-hint">
        Or drag-select any sentence, click <code>¶</code>, or click <code>Select section</code> to refine any passage directly.
      </p>
      ${dismissedStripHtml}
    `;

    const byId = new Map<string, EnrichedSuggestion>();
    for (const s of allSuggestions) {
      byId.set(s.id, s);
    }

    const selectAllChk = this.inspectorScrollEl.querySelector<HTMLInputElement>(
      "#batch-select-all-chk",
    );
    if (selectAllChk) {
      selectAllChk.indeterminate =
        selectedFiltered.length > 0 && selectedFiltered.length < filteredSuggestions.length;
      selectAllChk.addEventListener("change", () => {
        if (selectAllChk.checked) {
          for (const s of filteredSuggestions) {
            this.state.deselectedSuggestionIds.delete(s.id);
          }
        } else {
          for (const s of filteredSuggestions) {
            this.state.deselectedSuggestionIds.add(s.id);
          }
        }
        this.renderSuggestionsInspector();
      });
    }

    this.inspectorScrollEl
      .querySelector('[data-action="stop-batch-apply"]')
      ?.addEventListener("click", () => {
        this.requestStopBatch();
      });

    this.inspectorScrollEl
      .querySelector('[data-action="apply-selected-suggestions"]')
      ?.addEventListener("click", () => {
        void this.runApplySuggestionsBatch(selectedFiltered);
      });

    this.inspectorScrollEl
      .querySelector('[data-action="apply-all-suggestions"]')
      ?.addEventListener("click", () => {
        for (const s of filteredSuggestions) {
          this.state.deselectedSuggestionIds.delete(s.id);
        }
        void this.runApplySuggestionsBatch(filteredSuggestions);
      });

    this.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-sev-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.sevFilter as SeverityFilter;
        if (next) {
          this.state.suggestionsSeverityFilter = next;
          this.renderCanvasPaper();
          this.renderSuggestionsInspector();
        }
      });
    });

    this.inspectorScrollEl
      .querySelector('[data-action="reset-sev-filter"]')
      ?.addEventListener("click", () => {
        this.state.suggestionsSeverityFilter = "all";
        this.state.suggestionsFilter = "all";
        this.renderCanvasPaper();
        this.renderSuggestionsInspector();
      });

    this.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-sug-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.dataset.sugFilter as SuggestionsFilter;
        if (next) {
          this.state.suggestionsFilter = next;
          this.renderCanvasPaper();
          this.renderSuggestionsInspector();
        }
      });
    });

    this.inspectorScrollEl
      .querySelector('[data-action="dismiss-batch-summary"]')
      ?.addEventListener("click", () => {
        if (this.state.lastBatchSummary) {
          this.state.lastBatchSummary = { ...this.state.lastBatchSummary, dismissed: true };
          this.renderSuggestionsInspector();
        }
      });

    this.inspectorScrollEl
      .querySelector('[data-action="undo-last-batch"]')
      ?.addEventListener("click", () => {
        this.state.lastBatchSummary = null;
        this.performUndo();
      });

    this.inspectorScrollEl
      .querySelector('[data-action="batch-view-scorecard"]')
      ?.addEventListener("click", () => {
        void this.openScorecardModal();
      });

    this.inspectorScrollEl
      .querySelector('[data-action="restore-dismissed"]')
      ?.addEventListener("click", () => {
        this.restoreDismissedSuggestions();
      });

    this.bindSuggestionCardEvents(byId);
  }

  // ========================================================================
  // Refine Selection Inspector
  // ========================================================================

  private formatSelectionContextTag(sel: ActiveSelection): string {
    const heading =
      this.state.activeSuggestionHeading ||
      (sel.secIdx !== undefined
        ? this.parsed.sections.find((s) => s.secIdx === sel.secIdx)?.heading
        : this.parsed.sections.find(
            (s) => sel.startOffset >= s.startOffset && sel.startOffset < s.endOffset,
          )?.heading);
    if (heading) {
      const clean = heading.replace(/^#+\s*/, "").trim();
      return clean.length > 34 ? `${clean.slice(0, 33)}…` : clean;
    }
    return sel.granularity === "section"
      ? "Section"
      : sel.granularity === "paragraph"
        ? "Paragraph"
        : "Selected passage";
  }

  private renderSelectionInspector(): void {
    const sel = this.state.selection;
    const busy = this.state.polishingSelection || this.state.polishingDoc;
    const allSuggestions = this.getAllSuggestions();
    const hasHighSuggestions = allSuggestions.some((s) => s.severity === "high");

    const errorHtml = this.state.errorBanner
      ? `
        <div class="decision-banner error">
          <div class="decision-banner-head">
            <span>Rewrite request failed</span>
            <button class="btn btn-ghost btn-sm" data-action="dismiss-error">✕</button>
          </div>
          <div class="decision-banner-reason">${escapeHtml(this.state.errorBanner)}</div>
        </div>
      `
      : "";

    if (!sel) {
      this.inspectorScrollEl.innerHTML = `
        <div class="empty-selection-box">
          <h3>Highlight anything to refine with Readout</h3>
          <ol class="empty-selection-steps">
            <li><strong>Drag-select</strong> any phrase or sentence in Rendered or Markdown view.</li>
            <li><strong>Click <code>¶</code></strong> in the left margin to select a full paragraph or list.</li>
            <li><strong>Click <code>Select section</code></strong> on any <code>##</code> heading to refine an entire section.</li>
          </ol>
        </div>
        ${errorHtml}
      `;
      this.bindSelectionInspectorEvents(allSuggestions);
      return;
    }

    const selWords = countWords(sel.text);
    const contextTag = this.formatSelectionContextTag(sel);
    const isSentenceScope =
      sel.granularity === "sentence" || sel.granularity === "phrase" || sel.granularity === "excerpt";

    const scopeRowHtml = `
      <div class="review-control-row">
        <span class="review-control-label">Scope</span>
        <div class="segmented" role="group" aria-label="Selection scope">
          <button type="button" class="segmented-btn ${isSentenceScope ? "active" : ""}" data-panel-scope="sentence" ${busy ? "disabled" : ""}>Sentence</button>
          <button type="button" class="segmented-btn ${sel.granularity === "paragraph" ? "active" : ""}" data-panel-scope="paragraph" ${busy ? "disabled" : ""}>Paragraph</button>
          <button type="button" class="segmented-btn ${sel.granularity === "section" ? "active" : ""}" data-panel-scope="section" ${busy ? "disabled" : ""}>Section</button>
        </div>
      </div>
    `;

    const backBarHtml = `
      <div class="refine-back-bar ${hasHighSuggestions ? "has-high" : ""}">
        <button type="button" class="btn btn-ghost btn-sm refine-back-link" data-action="view-all-suggestions">
          ← Suggestions (${allSuggestions.length})
        </button>
        <div class="refine-back-meta">
          <span class="refine-context-tag" title="${escapeHtml(contextTag)}">${escapeHtml(contextTag)}</span>
          ${
            !this.state.selectionResult && !this.state.polishingSelection
              ? `<button type="button" class="btn btn-ghost btn-sm" data-action="clear-selection">Clear</button>`
              : ""
          }
        </div>
      </div>
    `;

    // =====================================================================
    // STATE 1: Reviewing Suggested Rewrite (Stitch Screen 1 — Single CTA)
    // Document canvas holds the inline diff + ONE primary Accept button.
    // Right inspector shows calm context card + segregated Customize path.
    // =====================================================================
    if (this.state.selectionResult) {
      const res = this.state.selectionResult;
      const entries = this.orderedCandidates(res.candidates);
      const activeId: AdapterId =
        res.candidates[this.state.narrowActiveCandidate]
          ? this.state.narrowActiveCandidate
          : (res.auto_winner ?? entries[0]?.[0] ?? "v3_champion");
      const activeCand = res.candidates[activeId] ?? entries[0]?.[1];
      const diff = activeCand ? computeWordDiff(res.selection, activeCand.markdown) : null;
      const hasDiff = Boolean(activeCand && this.hasMeaningfulChange(res.selection, activeCand.markdown));
      const hasCrisp = Boolean(res.candidates.ai_deslop);
      const hasSteady = Boolean(res.candidates.v3_champion);
      const hasNoteText = this.state.userGuidance.trim().length > 0;

      const sev = this.state.activeSuggestionSeverity;
      const sevDotHtml = sev ? `<span class="sev-dot sev-${sev}" aria-hidden="true"></span>` : "";
      const cardTitle = this.state.activeSuggestionCueTitle || "Suggested Rewrite";
      const cardDetail = this.state.activeSuggestionDetail;

      const verifiedBadgeHtml = activeCand
        ? `<span class="pill-badge ${activeCand.det_pass ? "clean" : "danger"}">${activeCand.det_pass ? `${ICONS.verified}<span>Verified</span>` : "Check"}</span>`
        : "";

      const takeControlHtml = `
        <div class="review-control-row has-top-border">
          <span class="review-control-label">Take</span>
          <div class="segmented" role="group" aria-label="Rewrite take">
            <button
              type="button"
              class="segmented-btn ${activeId === "v3_champion" ? "active" : ""}"
              data-review-take="v3_champion"
              ${busy ? "disabled" : ""}
            >${hasSteady ? "Light Edit" : "Try Light Edit"}</button>
            <button
              type="button"
              class="segmented-btn ${activeId === "ai_deslop" ? "active" : ""}"
              data-review-take="ai_deslop"
              ${busy ? "disabled" : ""}
            >${hasCrisp ? "Full Rewrite" : "Try Full Rewrite"}</button>
          </div>
        </div>
      `;

      const fidelityNotesHtml =
        activeCand && activeCand.blockers.length > 0
          ? `<div class="candidate-issues"><strong>Fidelity check:</strong> ${escapeHtml(activeCand.blockers.join(", "))}</div>`
          : activeCand && activeCand.warnings.length > 0
            ? `<div class="candidate-warnings"><strong>Notes:</strong> ${escapeHtml(activeCand.warnings.join(", "))}</div>`
            : "";

      const noDiffNoteHtml = !hasDiff
        ? `
          <p class="review-unchanged-note">
            ${hasCrisp ? "Both takes kept this passage unchanged. Add a direction below if you want a custom rewrite." : "Light Edit kept this wording unchanged. Try Full Rewrite above or add a direction below."}
          </p>
        `
        : "";

      // Narrow-screen fallback only (hidden on desktop > 900px where document inline diff is visible)
      const mobileMirrorHtml =
        activeCand && diff
          ? `
            <div class="mobile-only-inline-mirror">
              <div class="mobile-mirror-head">
                <span class="review-control-label">${escapeHtml(adapterLabel(activeId))} · ${hasDiff ? escapeHtml(this.formatDiffDeltaLabel(res.selection, activeCand.markdown, diff)) : "No changes"}</span>
                <div class="segmented" role="tablist" aria-label="Diff or preview">
                  <button type="button" class="segmented-btn ${this.state.selectionResultView === "diff" ? "active" : ""}" data-sel-res-view="diff">Diff</button>
                  <button type="button" class="segmented-btn ${this.state.selectionResultView === "clean" ? "active" : ""}" data-sel-res-view="clean">After</button>
                </div>
              </div>
              <div class="mobile-mirror-body ${this.state.selectionResultView === "diff" ? "diff-surface" : "clean-prose-surface"}">
                ${
                  this.state.selectionResultView === "diff"
                    ? diff.html
                    : renderInlineMarkdownHtml(activeCand.markdown, ICONS.lock)
                }
              </div>
              <div class="mobile-mirror-actions">
                <button type="button" class="btn btn-dismiss btn-sm" data-action="dismiss-active-suggestion">
                  ${ICONS.closeSm}<span>Dismiss</span>
                </button>
                ${
                  hasDiff
                    ? `<button type="button" class="btn btn-accept btn-sm" data-accept-selection="${activeId}">✓ Accept</button>`
                    : !hasCrisp
                      ? `<button type="button" class="btn btn-primary btn-sm" data-try-stronger ${busy ? "disabled" : ""}>Try Full Rewrite</button>`
                      : ""
                }
              </div>
            </div>
          `
          : "";

      const activeSuggestionCardHtml = `
        <section class="active-review-card" aria-label="Active suggestion">
          <div class="active-review-head">
            <div class="active-review-title-wrap">
              <div class="active-review-title-row">
                ${sevDotHtml}
                <span class="active-review-title">${escapeHtml(cardTitle)}</span>
              </div>
              ${cardDetail ? `<p class="active-review-detail">${escapeHtml(cardDetail)}</p>` : ""}
            </div>
            ${verifiedBadgeHtml}
          </div>
          ${noDiffNoteHtml}
          ${fidelityNotesHtml}
          ${takeControlHtml}
          ${scopeRowHtml}
        </section>
      `;

      const customizeSectionHtml = `
        <div class="segregated-divider" aria-hidden="true">
          <span class="segregated-divider-line"></span>
          <span class="segregated-divider-label">Not quite right?</span>
          <span class="segregated-divider-line"></span>
        </div>

        <section class="customize-taste-card" aria-label="Customize with your own taste">
          <div class="customize-taste-head">
            <span class="customize-taste-title">Customize with your own taste</span>
            ${
              hasNoteText
                ? `<button type="button" class="btn btn-ghost btn-sm" data-action="clear-taste">Reset</button>`
                : `<span class="customize-taste-opt">Optional</span>`
            }
          </div>
          <textarea
            id="taste-guidance-input"
            class="taste-textarea taste-textarea-secondary"
            rows="3"
            placeholder="Tell Readout what to change instead…"
            aria-label="Tell Readout what to change instead"
          >${escapeHtml(this.state.userGuidance)}</textarea>
          <div class="customize-taste-foot">
            <button
              type="button"
              class="btn btn-primary btn-sm customize-rerun-btn"
              data-action="rewrite-with-note"
              ${busy ? "disabled" : ""}
            >
              ${
                this.state.polishingSelection
                  ? `<span class="spinner"></span><span>Re-suggesting… <span class="elapsed-timer">${this.state.elapsedSeconds.toFixed(1)}s</span></span>`
                  : `<span>✦ Re-suggest Edit</span>`
              }
            </button>
          </div>
        </section>
      `;

      this.inspectorScrollEl.innerHTML = `
        ${backBarHtml}
        ${errorHtml}
        ${activeSuggestionCardHtml}
        ${mobileMirrorHtml}
        ${customizeSectionHtml}
      `;
      this.bindSelectionInspectorEvents(allSuggestions);
      return;
    }

    // =====================================================================
    // GENERATING STATE: Inkling is actively rewriting the selection
    // =====================================================================
    if (this.state.polishingSelection) {
      this.inspectorScrollEl.innerHTML = `
        ${backBarHtml}
        ${errorHtml}
        <section class="active-review-card review-loading-card" aria-label="Generating rewrite">
          <div class="review-loading-row">
            <span class="spinner spinner-dark"></span>
            <span>Tightening passage… <span class="elapsed-timer">${this.state.elapsedSeconds.toFixed(1)}s</span></span>
          </div>
          <p class="settings-note">Inline diff will appear directly on this passage in the document.</p>
        </section>
      `;
      this.bindSelectionInspectorEvents(allSuggestions);
      return;
    }

    // =====================================================================
    // STATE 3: Manual Text Highlight (Stitch Screen 3 — Single-CTA Refine)
    // =====================================================================
    const hasNoteText = this.state.userGuidance.trim().length > 0;
    const selectedPassageCardHtml = `
      <section class="selected-passage-card" aria-label="Selected passage">
        <div class="selected-passage-head">
          <span class="selected-passage-title">Selected passage</span>
          <span class="selected-passage-words">${selWords} word${selWords === 1 ? "" : "s"}</span>
        </div>
        <div class="selected-passage-quote">${renderInlineSnippetHtml(sel.text)}</div>
        ${scopeRowHtml}
      </section>
    `;

    const optionalTasteHtml = `
      <div class="manual-taste-group">
        <div class="manual-taste-head">
          <label for="taste-guidance-input" class="manual-taste-label">Add taste note (optional)</label>
          ${
            hasNoteText
              ? `<button type="button" class="btn btn-ghost btn-sm" data-action="clear-taste">Reset</button>`
              : ""
          }
        </div>
        <textarea
          id="taste-guidance-input"
          class="taste-textarea"
          rows="3"
          placeholder="e.g., Cut hedging and lead with the p99 > 420ms bottleneck…"
        >${escapeHtml(this.state.userGuidance)}</textarea>
      </div>
    `;

    const singleCtaHtml = `
      <button
        type="button"
        class="btn btn-primary btn-lg manual-primary-cta"
        data-action="run-polish-selection"
        ${busy ? "disabled" : ""}
      >
        <span>✦ Suggest Rewrite</span>
      </button>
    `;

    this.inspectorScrollEl.innerHTML = `
      ${backBarHtml}
      ${errorHtml}
      ${selectedPassageCardHtml}
      ${optionalTasteHtml}
      ${singleCtaHtml}
    `;
    this.bindSelectionInspectorEvents(allSuggestions);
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
        : `<div class="clean-prose-surface">${renderInlineMarkdownHtml(cand.markdown, ICONS.lock)}</div>`;

    const isCrisp = adapterId === "ai_deslop";
    const cardClasses = [
      "candidate-card",
      isCrisp ? "take-crisp" : "take-steady",
      isRecommended ? "is-recommended" : "",
      isPicked ? "is-picked" : "",
      hiddenOnNarrow ? "hidden-on-narrow" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const deltaWords = cand.words - sourceWords;
    const shortDelta = deltaWords === 0 ? "0w" : `${deltaWords > 0 ? `+${deltaWords}` : deltaWords}w`;
    const kbdCls = isCrisp ? "kbd-badge kbd-crisp" : "kbd-badge kbd-steady";
    const acceptBtnCls =
      isPicked || actionLabel.toLowerCase().includes("accept")
        ? "btn btn-accept btn-sm"
        : isCrisp
          ? "btn btn-crisp btn-sm"
          : "btn btn-steady btn-sm";

    return `
      <article class="${cardClasses}" data-preview-take="${adapterId}">
        <header class="candidate-head">
          <div class="candidate-title-row">
            <span class="candidate-title-group">
              <span class="candidate-title-main">${escapeHtml(meta.label)}</span>
              <kbd class="${kbdCls}" title="Press ${meta.hotkey} to choose ${escapeHtml(meta.label)}">${meta.hotkey}</kbd>
            </span>
            <span style="display:inline-flex;gap:5px;align-items:center;">
              ${isRecommended ? `<span class="pill-badge info">★ Best</span>` : ""}
              <span class="pill-badge ${cand.det_pass ? "clean" : "danger"}">${cand.det_pass ? `${ICONS.verified}<span>Verified</span>` : "Check"}</span>
            </span>
          </div>
          <div class="candidate-subtitle">${escapeHtml(meta.subtitle)}</div>
        </header>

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

        <footer class="candidate-foot">
          <span class="candidate-foot-meta" title="${escapeHtml(formatWordDelta(sourceWords, cand.words))} (+${diff.stats.addedWords}/-${diff.stats.removedWords}w)">${cand.latency_s.toFixed(1)}s · ${escapeHtml(shortDelta)}</span>
          <div class="candidate-foot-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-action="refine-again">Refine Further</button>
            <button type="button" class="${acceptBtnCls}" ${actionAttr}>${escapeHtml(actionLabel)}</button>
          </div>
        </footer>
      </article>
    `;
  }

  private bindSelectionInspectorEvents(allSuggestions: EnrichedSuggestion[]): void {
    const suggestionMap = new Map<string, EnrichedSuggestion>();
    for (const s of allSuggestions) {
      suggestionMap.set(s.id, s);
    }

    this.inspectorScrollEl
      .querySelector('[data-action="view-all-suggestions"]')
      ?.addEventListener("click", () => {
        this.state.addingCustomAudienceFor = null;
        this.state.activeSuggestionCueTitle = null;
        this.setActiveSelection(null, null);
      });

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>("[data-panel-scope]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          const nextScope = btn.dataset.panelScope as "sentence" | "paragraph" | "section";
          if (!nextScope || this.state.polishingSelection) return;
          const hadResult = Boolean(this.state.selectionResult);
          const prevStart = this.state.selection?.startOffset;
          const prevEnd = this.state.selection?.endOffset;
          this.expandSelectionTo(nextScope);
          const changed =
            this.state.selection?.startOffset !== prevStart ||
            this.state.selection?.endOffset !== prevEnd;
          if (hadResult && changed) {
            void this.runPolishSelection();
          }
        });
      });

    this.bindSuggestionCardEvents(suggestionMap);

    this.inspectorScrollEl
      .querySelector('[data-action="clear-selection"]')
      ?.addEventListener("click", () => {
        this.setActiveSelection(null, null);
      });

    this.inspectorScrollEl
      .querySelector('[data-action="dismiss-active-suggestion"]')
      ?.addEventListener("click", () => {
        if (this.state.activeSuggestionId) {
          this.dismissSuggestion(this.state.activeSuggestionId);
          return;
        }
        this.setActiveSelection(null, null);
      });

    this.inspectorScrollEl
      .querySelector('[data-action="toggle-use-voice"]')
      ?.addEventListener("click", () => {
        this.state.useVoiceProfile = !this.state.useVoiceProfile;
        this.renderInspector();
      });

    this.inspectorScrollEl
      .querySelector('[data-action="open-voice-from-refine"]')
      ?.addEventListener("click", () => {
        this.state.inspectorTab = "voice";
        this.renderToolbar();
        this.renderInspector();
        if (!this.state.voiceProfile && !this.state.voiceLoading) {
          void this.refreshVoiceProfile();
        }
      });

    const tasteInput = this.inspectorScrollEl.querySelector<HTMLTextAreaElement>("#taste-guidance-input");
    const saveVoiceCheckbox = this.inspectorScrollEl.querySelector<HTMLInputElement>(
      "#save-voice-checkbox",
    );

    tasteInput?.addEventListener("input", () => {
      const hadText = this.state.userGuidance.trim().length > 0;
      this.state.userGuidance = tasteInput.value;
      const hasText = this.state.userGuidance.trim().length > 0;
      if (!hasText) {
        this.state.saveNoteToVoice = false;
      }
      if (saveVoiceCheckbox) {
        saveVoiceCheckbox.disabled = !hasText;
        if (!hasText) saveVoiceCheckbox.checked = false;
      }
      // Show/hide Save now button dynamically without disrupting typing focus
      if (hadText !== hasText) {
        const row = this.inspectorScrollEl.querySelector<HTMLElement>(".save-voice-row");
        if (row) {
          const existingBtn = row.querySelector('[data-action="save-note-now"]');
          if (hasText && !existingBtn) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "btn btn-ghost btn-sm";
            btn.dataset.action = "save-note-now";
            btn.textContent = "Save now";
            btn.addEventListener("click", () => {
              void this.handleSaveTasteNoteNow();
            });
            row.appendChild(btn);
          } else if (!hasText && existingBtn) {
            existingBtn.remove();
          }
        }
      }
    });

    tasteInput?.addEventListener("keydown", (ev) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
        ev.preventDefault();
        if (this.state.selectionResult) {
          const activeId: AdapterId =
            this.state.selectionResult.candidates[this.state.narrowActiveCandidate]
              ? this.state.narrowActiveCandidate
              : "v3_champion";
          void this.runPolishSelection(activeId);
        } else {
          void this.runPolishSelection();
        }
      }
    });

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>("[data-review-take]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          const targetTake = btn.dataset.reviewTake as AdapterId;
          const res = this.state.selectionResult;
          if (!targetTake || !res || this.state.polishingSelection || this.state.polishingDoc) return;
          if (res.candidates[targetTake]) {
            this.state.narrowActiveCandidate = targetTake;
            this.renderCanvasPaper();
            this.renderInspector();
            return;
          }
          if (targetTake === "ai_deslop") {
            void this.runTryStrongerRewrite();
          } else {
            void this.runPolishSelection("v3_champion");
          }
        });
      });

    this.inspectorScrollEl
      .querySelector('[data-action="rewrite-with-note"]')
      ?.addEventListener("click", () => {
        const hasNote = this.state.userGuidance.trim().length > 0;
        const activeId: AdapterId =
          this.state.selectionResult?.candidates[this.state.narrowActiveCandidate]
            ? this.state.narrowActiveCandidate
            : "v3_champion";
        if (!hasNote && activeId === "v3_champion" && !this.state.selectionResult?.candidates.ai_deslop) {
          void this.runTryStrongerRewrite();
          return;
        }
        void this.runPolishSelection(activeId);
      });

    saveVoiceCheckbox?.addEventListener("change", () => {
      this.state.saveNoteToVoice = saveVoiceCheckbox.checked;
    });

    this.inspectorScrollEl
      .querySelector('[data-action="save-note-now"]')
      ?.addEventListener("click", () => {
        void this.handleSaveTasteNoteNow();
      });

    this.inspectorScrollEl
      .querySelector('[data-action="clear-taste"]')
      ?.addEventListener("click", () => {
        this.state.userGuidance = "";
        this.state.saveNoteToVoice = false;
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
      if (audSelect.value === ADD_CUSTOM_AUDIENCE_VALUE) {
        this.state.addingCustomAudienceFor = "refine";
        this.state.customAudienceDraft = "";
        this.renderInspector();
        requestAnimationFrame(() => {
          this.inspectorScrollEl.querySelector<HTMLInputElement>("#custom-audience-input")?.focus();
        });
        return;
      }
      this.state.audience = audSelect.value;
      this.state.audienceTouchedByUser = true;
      this.state.addingCustomAudienceFor = null;
      this.renderInspector();
    });

    this.bindAudienceDefaultsAndCustomEvents("refine");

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
          this.renderCanvasPaper();
          this.renderInspector();
        });
      });

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>("[data-narrow-cand]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          this.state.narrowActiveCandidate = btn.dataset.narrowCand as AdapterId;
          this.renderCanvasPaper();
          this.renderInspector();
        });
      });

    this.inspectorScrollEl
      .querySelectorAll<HTMLElement>("[data-preview-take]")
      .forEach((card) => {
        card.addEventListener("click", (ev) => {
          const targetEl = ev.target as HTMLElement | null;
          if (targetEl?.closest("button, a, input")) return;
          const id = card.dataset.previewTake as AdapterId;
          if (id && id !== this.state.narrowActiveCandidate) {
            this.state.narrowActiveCandidate = id;
            this.renderCanvasPaper();
          }
        });
      });

    this.inspectorScrollEl
      .querySelector('[data-try-stronger]')
      ?.addEventListener("click", () => {
        void this.runTryStrongerRewrite();
      });

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>("[data-accept-selection]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          this.acceptSelectionCandidate(btn.dataset.acceptSelection as AdapterId);
        });
      });

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>('[data-action="refine-again"]')
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          const drawer = this.inspectorScrollEl.querySelector<HTMLDetailsElement>(
            "details.taste-notes-drawer",
          );
          if (drawer) drawer.open = true;
          const ta = this.inspectorScrollEl.querySelector<HTMLTextAreaElement>(
            "#taste-guidance-input",
          );
          ta?.scrollIntoView({ behavior: "smooth", block: "center" });
          ta?.focus();
        });
      });
  }

  private async handleSaveTasteNoteNow(): Promise<void> {
    const clean = this.state.userGuidance.trim();
    if (!clean) return;
    const ok = await this.saveTasteNoteToVoice(clean, "preference");
    if (ok) {
      this.state.saveNoteToVoice = false;
      this.showToast("Saved taste note to voice.md");
    }
  }

  // ========================================================================
  // Audience Defaults Disclosure & Inline Custom Audience Creator
  // ========================================================================

  private buildCustomAudienceInlineHtml(context: "refine" | "voice"): string {
    if (this.state.addingCustomAudienceFor !== context) return "";
    return `
      <div class="custom-audience-inline" data-custom-aud-ctx="${context}">
        <div class="custom-audience-inline-label">Add custom audience (saved to <code>voice.md</code>)</div>
        <div class="custom-audience-inline-row">
          <input
            id="custom-audience-input"
            class="field-input"
            type="text"
            value="${escapeHtml(this.state.customAudienceDraft)}"
            placeholder="e.g. biotech investors, law students, product managers"
            autocomplete="off"
          />
          <button type="button" class="btn btn-primary btn-sm" data-action="save-custom-audience" ${this.state.savingCustomAudience ? "disabled" : ""}>
            ${this.state.savingCustomAudience ? "Saving…" : "Save"}
          </button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="cancel-custom-audience" ${this.state.savingCustomAudience ? "disabled" : ""}>
            Cancel
          </button>
        </div>
      </div>
    `;
  }

  private buildAudienceDefaultsHtml(audienceValue: string, context: "refine" | "voice"): string {
    const resolvedList = this.getResolvedAudiences();
    const preset =
      findAudiencePreset(audienceValue, resolvedList) ??
      (audienceValue.trim() ? makeCustomAudiencePreset(audienceValue) : resolvedList[0]);
    if (!preset) return "";

    const prefs = preset.default_preferences ?? [];
    const preserve = preset.always_preserve ?? [];
    const avoid = preset.avoid ?? [];
    const isOpen =
      context === "refine"
        ? this.state.refineAudienceDefaultsOpen
        : this.state.voiceAudienceDefaultsOpen;

    const summaryText = `Style Guide · ${preset.label}`;

    const renderGroup = (
      title: string,
      items: string[],
      category: Exclude<VoiceRuleCategory, "taste_note">,
    ): string => {
      if (items.length === 0) return "";
      const rows = items
        .map((rule) => {
          const saved = voiceProfileContainsRule(this.state.voiceProfile, rule);
          const actionHtml = saved
            ? `<span class="aud-rule-saved">✓ In My Voice</span>`
            : `<button type="button" class="aud-copy-btn" data-copy-aud-rule="${escapeHtml(rule)}" data-copy-aud-cat="${category}" ${this.state.voiceSaving ? "disabled" : ""}>+ Copy to My Voice</button>`;
          return `
            <div class="audience-defaults-item">
              <span class="audience-defaults-item-text">${escapeHtml(rule)}</span>
              ${actionHtml}
            </div>
          `;
        })
        .join("");

      return `
        <div class="audience-defaults-group">
          <div class="audience-defaults-group-title">${escapeHtml(title)}</div>
          <div class="audience-defaults-list">${rows}</div>
        </div>
      `;
    };

    return `
      <details class="audience-defaults" data-aud-defaults-ctx="${context}" ${isOpen ? "open" : ""}>
        <summary>${escapeHtml(summaryText)}</summary>
        <div class="audience-defaults-body">
          ${
            preset.description
              ? `<p class="audience-defaults-desc">${escapeHtml(preset.description)}</p>`
              : ""
          }
          ${renderGroup("Preferences", prefs, "preference")}
          ${renderGroup("Locked", preserve, "preserve")}
          ${renderGroup("Improve", avoid, "avoid")}
        </div>
      </details>
    `;
  }

  private bindAudienceDefaultsAndCustomEvents(context: "refine" | "voice"): void {
    const detailsEl = this.inspectorScrollEl.querySelector<HTMLDetailsElement>(
      `details.audience-defaults[data-aud-defaults-ctx="${context}"]`,
    );
    detailsEl?.addEventListener("toggle", () => {
      if (context === "refine") {
        this.state.refineAudienceDefaultsOpen = detailsEl.open;
      } else {
        this.state.voiceAudienceDefaultsOpen = detailsEl.open;
      }
    });

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>("[data-copy-aud-rule]")
      .forEach((btn) => {
        btn.addEventListener("click", async () => {
          const rule = btn.dataset.copyAudRule ?? "";
          const cat = (btn.dataset.copyAudCat as Exclude<VoiceRuleCategory, "taste_note">) || "preference";
          if (!rule) return;
          const ok = await this.saveTasteNoteToVoice(rule, cat);
          if (ok) {
            this.showToast("Copied rule to My Voice (voice.md)");
          }
        });
      });

    if (this.state.addingCustomAudienceFor === context) {
      const inputEl = this.inspectorScrollEl.querySelector<HTMLInputElement>(
        "#custom-audience-input",
      );
      const submitCustom = () => {
        const val = (inputEl?.value ?? this.state.customAudienceDraft).trim();
        void this.saveCustomAudience(val, context);
      };

      inputEl?.addEventListener("input", () => {
        this.state.customAudienceDraft = inputEl.value;
      });
      inputEl?.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          submitCustom();
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          this.state.addingCustomAudienceFor = null;
          this.state.customAudienceDraft = "";
          this.renderInspector();
        }
      });

      this.inspectorScrollEl
        .querySelector('[data-action="save-custom-audience"]')
        ?.addEventListener("click", () => {
          submitCustom();
        });

      this.inspectorScrollEl
        .querySelector('[data-action="cancel-custom-audience"]')
        ?.addEventListener("click", () => {
          this.state.addingCustomAudienceFor = null;
          this.state.customAudienceDraft = "";
          this.renderInspector();
        });
    }
  }

  // ========================================================================
  // My Voice Memory Tab (voice.md)
  // ========================================================================

  private renderVoiceInspector(): void {
    const vp = this.state.voiceProfile;

    if (this.state.voiceLoading && !vp) {
      this.inspectorScrollEl.innerHTML = `
        <div class="card" style="text-align:center;padding:26px 14px;">
          <div style="display:inline-flex;align-items:center;gap:8px;font-weight:600;">
            <span class="spinner spinner-dark"></span>
            <span>Loading My Voice profile…</span>
          </div>
        </div>
      `;
      return;
    }

    if (!vp) {
      this.inspectorScrollEl.innerHTML = `
        <div class="empty-selection-box">
          <h3>My Voice</h3>
          <p class="settings-note">
            Unable to load your voice profile right now.
          </p>
          <button type="button" class="btn btn-sm" data-action="retry-load-voice" style="align-self:flex-start;">
            ↻ Retry
          </button>
        </div>
      `;
      this.inspectorScrollEl
        .querySelector('[data-action="retry-load-voice"]')
        ?.addEventListener("click", () => {
          void this.refreshVoiceProfile();
        });
      return;
    }

    const totalRules = countVoiceRules(vp);
    const resolvedAudiences = this.getResolvedAudiences();
    const currentAudience = this.resolveAudienceValue(vp.default_audience || DEFAULT_AUDIENCE_VALUE);
    const currentPreset = findAudiencePreset(currentAudience, resolvedAudiences);
    const audienceDisplayLabel = currentPreset?.label ?? currentAudience;

    const voiceSummaryCardHtml = `
      <div class="card">
        <div class="card-header">
          <span class="card-title">
            Your Voice
            ${
              totalRules > 0
                ? `<span class="pill-badge clean">Active</span>`
                : `<span class="pill-badge neutral">Empty</span>`
            }
          </span>
        </div>
        ${
          totalRules === 0
            ? `<p class="settings-note" style="margin:0;">No voice set yet. Add a rule below, copy from a Style Guide, or save a note while tightening a passage.</p>`
            : `<p class="settings-note" style="margin:0;"><strong>${totalRules} personal rule${totalRules === 1 ? "" : "s"}</strong> applied on top of the <strong>${escapeHtml(audienceDisplayLabel)}</strong> Style Guide.</p>`
        }
      </div>
    `;

    const errorHtml = this.state.voiceError
      ? `
        <div class="decision-banner error">
          <div class="decision-banner-head">
            <span>Voice profile error</span>
            <button class="btn btn-ghost btn-sm" data-action="dismiss-voice-error">✕</button>
          </div>
          <div class="decision-banner-reason">${escapeHtml(this.state.voiceError)}</div>
        </div>
      `
      : "";

    const renderRuleGroup = (title: string, items: string[], dotKind: "pref" | "preserve" | "avoid" = "pref") => {
      if (!items || items.length === 0) return "";
      return `
        <div class="voice-rule-group">
          <div class="voice-rule-group-head">
            <span class="voice-rule-dot ${dotKind}" aria-hidden="true"></span>
            <span class="voice-rule-group-title">${escapeHtml(title)} (${items.length})</span>
          </div>
          <div class="voice-rule-list">
            ${items
              .map(
                (rule) => `
                  <div class="voice-rule-item">
                    <span>${escapeHtml(rule)}</span>
                    <button type="button" class="voice-rule-remove" data-remove-voice-rule="${escapeHtml(rule)}" title="Remove rule">×</button>
                  </div>
                `,
              )
              .join("")}
          </div>
        </div>
      `;
    };

    const voiceAudOptsHtml = buildAudienceSelectOptionsHtml(resolvedAudiences, currentAudience);
    const voiceCustomAudienceInlineHtml = this.buildCustomAudienceInlineHtml("voice");
    const voiceAudienceDefaultsHtml = this.buildAudienceDefaultsHtml(currentAudience, "voice");

    const rulesEditorBodyHtml =
      this.state.voiceEditorMode === "raw"
        ? `
          <textarea
            id="voice-raw-textarea"
            class="voice-md-editor"
            spellcheck="false"
            placeholder="# My Voice..."
          >${escapeHtml(this.state.voiceRawDraft)}</textarea>
          <div style="display:flex;justify-content:flex-end;gap:7px;margin-top:8px;">
            <button type="button" class="btn btn-sm" data-action="voice-raw-reset" ${this.state.voiceSaving ? "disabled" : ""}>Reset</button>
            <button type="button" class="btn btn-primary btn-sm" data-action="voice-raw-save" ${this.state.voiceSaving ? "disabled" : ""}>
              ${this.state.voiceSaving ? "Saving…" : "Save"}
            </button>
          </div>
        `
        : `
          <div class="voice-quick-add">
            <div class="voice-kind-pills" role="group" aria-label="Rule category">
              <button type="button" class="preset-chip ${this.state.voiceNewRuleKind === "preference" ? "active" : ""}" data-voice-kind="preference">+ Preference</button>
              <button type="button" class="preset-chip ${this.state.voiceNewRuleKind === "preserve" ? "active" : ""}" data-voice-kind="preserve">+ Locked</button>
              <button type="button" class="preset-chip ${this.state.voiceNewRuleKind === "avoid" ? "active" : ""}" data-voice-kind="avoid">+ Improve</button>
            </div>
            <div class="voice-quick-row">
              <input
                id="voice-new-rule-input"
                class="field-input"
                type="text"
                value="${escapeHtml(this.state.voiceNewRuleText)}"
                placeholder="${
                  this.state.voiceNewRuleKind === "avoid"
                    ? "e.g., Cut marketing adjectives and rhetorical headings"
                    : this.state.voiceNewRuleKind === "preserve"
                      ? "e.g., Keep SLA numbers and SQL snippets verbatim"
                      : "e.g., Lead with concrete failure modes"
                }"
              />
              <button type="button" class="btn btn-primary btn-sm" data-action="voice-add-rule" ${this.state.voiceSaving ? "disabled" : ""}>Add</button>
            </div>
          </div>

          <label class="field-label" style="margin-top:10px;">
            Target Reader
            <select class="field-select" id="voice-default-audience">
              ${voiceAudOptsHtml}
            </select>
          </label>

          ${voiceCustomAudienceInlineHtml}
          ${voiceAudienceDefaultsHtml}

          ${
            totalRules === 0
              ? ""
              : `
                ${renderRuleGroup("Preferences", vp.preferences, "pref")}
                ${renderRuleGroup("Locked", vp.preserve, "preserve")}
                ${renderRuleGroup("Improve", vp.avoid, "avoid")}
                ${renderRuleGroup("Saved Notes", vp.taste_notes ?? [], "pref")}
              `
          }
        `;

    const editorCardHtml = `
      <div class="card">
        <div class="card-header">
          <span class="card-title">Voice Rules (${totalRules})</span>
          <div class="segmented" role="tablist" aria-label="Voice editor mode">
            <button type="button" class="segmented-btn ${this.state.voiceEditorMode === "rules" ? "active" : ""}" data-voice-mode="rules">Rules</button>
            <button type="button" class="segmented-btn ${this.state.voiceEditorMode === "raw" ? "active" : ""}" data-voice-mode="raw">Markdown</button>
          </div>
        </div>
        ${rulesEditorBodyHtml}
      </div>
    `;

    this.inspectorScrollEl.innerHTML = `${errorHtml}${voiceSummaryCardHtml}${editorCardHtml}`;
    this.bindVoiceInspectorEvents();
  }

  private bindVoiceInspectorEvents(): void {
    this.inspectorScrollEl
      .querySelector('[data-action="copy-voice-path"]')
      ?.addEventListener("click", () => {
        if (this.state.voiceProfile?.path) {
          void this.copyTextToClipboard(this.state.voiceProfile.path, "Copied voice.md path");
        }
      });

    this.inspectorScrollEl
      .querySelector('[data-action="dismiss-voice-error"]')
      ?.addEventListener("click", () => {
        this.state.voiceError = null;
        this.renderInspector();
      });

    this.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-voice-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMode = btn.dataset.voiceMode as VoiceEditorMode;
        if (nextMode !== this.state.voiceEditorMode) {
          this.state.voiceEditorMode = nextMode;
          if (nextMode === "raw" && this.state.voiceProfile) {
            this.state.voiceRawDraft = this.state.voiceProfile.markdown || "";
          }
          this.renderInspector();
        }
      });
    });

    this.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-voice-kind]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.state.voiceNewRuleKind = btn.dataset.voiceKind as Exclude<VoiceRuleCategory, "taste_note">;
        this.renderInspector();
        requestAnimationFrame(() => {
          this.inspectorScrollEl.querySelector<HTMLInputElement>("#voice-new-rule-input")?.focus();
        });
      });
    });

    const newRuleInput = this.inspectorScrollEl.querySelector<HTMLInputElement>("#voice-new-rule-input");
    const submitNewRule = async () => {
      const text = (newRuleInput?.value ?? this.state.voiceNewRuleText).trim();
      if (!text) return;
      this.state.voiceNewRuleText = "";
      const ok = await this.saveTasteNoteToVoice(text, this.state.voiceNewRuleKind);
      if (ok) {
        this.showToast("Added rule to voice.md");
      }
    };

    newRuleInput?.addEventListener("input", () => {
      this.state.voiceNewRuleText = newRuleInput.value;
    });
    newRuleInput?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        void submitNewRule();
      }
    });

    this.inspectorScrollEl
      .querySelector('[data-action="voice-add-rule"]')
      ?.addEventListener("click", () => {
        void submitNewRule();
      });

    const audSelect = this.inspectorScrollEl.querySelector<HTMLSelectElement>(
      "#voice-default-audience",
    );
    audSelect?.addEventListener("change", () => {
      if (audSelect.value === ADD_CUSTOM_AUDIENCE_VALUE) {
        this.state.addingCustomAudienceFor = "voice";
        this.state.customAudienceDraft = "";
        this.renderInspector();
        requestAnimationFrame(() => {
          this.inspectorScrollEl.querySelector<HTMLInputElement>("#custom-audience-input")?.focus();
        });
        return;
      }
      this.state.addingCustomAudienceFor = null;
      void this.updateVoiceDefaultAudience(audSelect.value);
    });

    this.bindAudienceDefaultsAndCustomEvents("voice");

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>("[data-remove-voice-rule]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          const rule = btn.dataset.removeVoiceRule ?? "";
          if (rule) {
            void this.removeVoiceRule(rule);
          }
        });
      });

    const rawTa = this.inspectorScrollEl.querySelector<HTMLTextAreaElement>("#voice-raw-textarea");
    rawTa?.addEventListener("input", () => {
      this.state.voiceRawDraft = rawTa.value;
    });

    this.inspectorScrollEl
      .querySelector('[data-action="voice-raw-reset"]')
      ?.addEventListener("click", () => {
        this.state.voiceRawDraft = this.state.voiceProfile?.markdown || "";
        this.renderInspector();
      });

    this.inspectorScrollEl
      .querySelector('[data-action="voice-raw-save"]')
      ?.addEventListener("click", () => {
        void this.saveVoiceMarkdownRaw(this.state.voiceRawDraft);
      });
  }

  // ========================================================================
  // Full Rewrite Pass Inspector
  // ========================================================================

  private renderDocumentQueueInspector(): void {
    if (this.state.polishingDoc) {
      this.inspectorScrollEl.innerHTML = `
        <div class="card" style="text-align:center;padding:28px 16px;">
          <div style="display:inline-flex;align-items:center;gap:8px;font-weight:600;margin-bottom:8px;">
            <span class="spinner spinner-dark"></span>
            <span>Running Full Rewrite… <span class="elapsed-timer">${this.state.elapsedSeconds.toFixed(1)}s</span></span>
          </div>
          <p class="settings-note">
            Running both Inkling models across every section while keeping code blocks, tables, and diagrams intact.
          </p>
        </div>
      `;
      return;
    }

    const errorHtml = this.state.errorBanner
      ? `
        <div class="decision-banner error">
          <div class="decision-banner-head">
            <span>Full Rewrite failed</span>
            <button class="btn btn-ghost btn-sm" data-action="dismiss-error">✕</button>
          </div>
          <div class="decision-banner-reason">${escapeHtml(this.state.errorBanner)}</div>
        </div>
      `
      : "";

    const docRes = this.state.docResult;
    const hasDoc = this.state.markdown.trim().length > 0;
    if (!docRes) {
      this.inspectorScrollEl.innerHTML = `
        ${errorHtml}
        <div class="empty-selection-box">
          <h3>Full Rewrite</h3>
          <p class="settings-note">
            Run <strong>Full Rewrite</strong> to compare both Inkling models across every <code>##</code> section in parallel. Clear winners are pre-selected automatically, and any divergent sections queue up here for quick side-by-side selection.
          </p>
          <button class="btn btn-primary" data-action="trigger-doc-polish" ${!hasDoc ? "disabled" : ""}>✦ Full Rewrite</button>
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
          return `<div>${escapeHtml(meta.label)} · slop ${cand.prose_slop.toFixed(2)} · ${cand.latency_s.toFixed(1)}s</div>`;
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
          ${activeSec.candidates.ai_deslop ? `<span class="shortcut-hint-item"><kbd class="kbd-badge">1</kbd> Full Rewrite</span>` : ""}
          ${activeSec.candidates.v3_champion ? `<span class="shortcut-hint-item"><kbd class="kbd-badge">2</kbd> Light Edit</span>` : ""}
          <span class="shortcut-hint-item"><kbd class="kbd-badge">D</kbd> Diff</span>
        </div>

        <details class="engine-details">
          <summary>Run details</summary>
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
            Full Rewrite Summary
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
          this.renderCanvasPaper();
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

    this.inspectorScrollEl
      .querySelectorAll<HTMLButtonElement>('[data-action="refine-again"]')
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          const secIdx = this.state.docSelectedSecIdx;
          const parsedSec =
            secIdx !== null
              ? this.parsed.sections.find((s) => s.secIdx === secIdx) ?? this.parsed.sections[secIdx]
              : undefined;
          if (parsedSec) {
            this.selectSection(parsedSec);
          } else {
            this.state.inspectorTab = "refine";
            this.renderInspector();
          }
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
  // End-of-Session Slop, Voice & Clarity Scorecard Modal
  // ========================================================================

  private renderScorecardModal(): void {
    if (!this.state.scorecardOpen) {
      this.scorecardHostEl.innerHTML = "";
      return;
    }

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

    const readyBadge =
      this.state.scorecardResult?.headline.fidelity_pass === true
        ? `<span class="pill-badge clean">${ICONS.verified}<span>Ready to ship</span></span>`
        : "";
    const activeAudienceLabel =
      this.getResolvedAudiences().find(
        (a) => normalizeAudienceKey(a.value) === normalizeAudienceKey(this.state.audience),
      )?.label ?? this.state.audience;

    this.scorecardHostEl.innerHTML = `
      <div class="scorecard-backdrop" data-action="close-scorecard-backdrop">
        <div class="scorecard-modal" role="dialog" aria-modal="true" aria-label="Slop, Voice & Clarity Scorecard">
          <div class="scorecard-header">
            <div>
              <div class="scorecard-title-row">
                <h2 class="scorecard-title">Slop, Voice &amp; Clarity Scorecard</h2>
                ${readyBadge}
              </div>
              <p class="scorecard-subtitle">${escapeHtml(this.state.title || "Untitled Draft")} · ${escapeHtml(activeAudienceLabel)}</p>
            </div>
            <button class="btn btn-ghost btn-icon" data-action="close-scorecard" aria-label="Close scorecard">${ICONS.close}</button>
          </div>

          <div class="scorecard-body">
            ${bodyHtml}
          </div>

          <div class="scorecard-footer">
            <button class="btn btn-ghost btn-sm" data-action="close-scorecard">Keep Editing</button>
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
      .querySelector('[data-action="scorecard-toggle-clean"]')
      ?.addEventListener("click", () => {
        this.state.scorecardShowAllMetrics = !this.state.scorecardShowAllMetrics;
        this.renderScorecardModal();
      });

    // Show every genuinely surviving suggestion returned by compute_scorecard (only respect user dismissals)
    const remaining = (this.state.scorecardResult?.remaining_suggestions ?? []).filter(
      (s) => !this.state.dismissedSuggestionIds.has(s.id),
    );
    if (remaining.length > 0) {
      const remById = new Map<string, TighteningSuggestion>();
      for (const s of remaining) {
        remById.set(s.id, s);
      }
      this.scorecardHostEl
        .querySelectorAll<HTMLButtonElement>("[data-scorecard-tighten-id]")
        .forEach((btn) => {
          btn.addEventListener("click", () => {
            const target = remById.get(btn.dataset.scorecardTightenId ?? "");
            if (target) {
              this.highlightAndTightenSuggestion(target);
            }
          });
        });
    }
  }

  private buildScorecardBodyHtml(sc: ScorecardResult): string {
    const h = sc.headline;
    // Show every genuinely surviving suggestion returned by compute_scorecard (only respect user dismissals)
    const remaining = (sc.remaining_suggestions ?? []).filter(
      (s) => !this.state.dismissedSuggestionIds.has(s.id),
    );

    // Hero KPI 1: Voice Directness (lead with exact point change on /100 scale, e.g. +11.0 pts)
    const voiceDeltaPts =
      typeof h.voice_delta_pts === "number"
        ? h.voice_delta_pts
        : Number((h.voice_directness_after - h.voice_directness_before).toFixed(1));
    let voiceKpiVal = "0.0 pts";
    let voiceKpiTitle = "";
    let voiceTone: "positive" | "negative" | "neutral" = "neutral";
    if (voiceDeltaPts > 0) {
      voiceKpiVal = `+${voiceDeltaPts.toFixed(1)} pts`;
      voiceKpiTitle = `+${h.voice_boost_pct.toFixed(1)}% relative gain`;
      voiceTone = "positive";
    } else if (voiceDeltaPts < 0) {
      voiceKpiVal = `${voiceDeltaPts.toFixed(1)} pts`;
      voiceKpiTitle = `${h.voice_boost_pct.toFixed(1)}% relative change`;
      voiceTone = "negative";
    } else if (h.voice_directness_after >= 99.9 && remaining.length === 0) {
      voiceKpiVal = "100 / 100";
      voiceTone = "positive";
    } else {
      voiceKpiVal = `${h.voice_directness_after.toFixed(1)} / 100`;
      voiceTone = "neutral";
    }

    // Hero KPI 2: Slop Reduction
    let slopKpiVal = "0.0%";
    let slopTone: "positive" | "negative" | "neutral" = "neutral";
    if (h.prose_slop_before === 0 && h.prose_slop_after === 0) {
      if (remaining.length > 0) {
        slopKpiVal = "0.00 slop";
        slopTone = "neutral";
      } else {
        slopKpiVal = "Clean";
        slopTone = "positive";
      }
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

    const sessionSummary =
      h.edits_accepted > 0
        ? `<strong>${h.edits_accepted}</strong> edit${h.edits_accepted === 1 ? "" : "s"} accepted: <strong>${h.crisp_picks}</strong> Full Rewrite · <strong>${h.steady_picks}</strong> Light Edit`
        : `Previewing baseline vs. current document — accept edits to track session breakdown`;

    // Partition metrics: spotlight active/changed/failing checks; tuck 0 -> 0 clean checks into a compact footer
    const visibleMetrics: ScorecardMetric[] = (sc.metrics || []).filter(
      (m) => !HIDDEN_INTERNAL_METRIC_IDS.has(m.id.toLowerCase()),
    );

    const alwaysShowIds = new Set(["voice_directness", "word_count", "fidelity_gate"]);
    const spotlightMetrics: ScorecardMetric[] = [];
    const cleanMetrics: ScorecardMetric[] = [];
    for (const m of visibleMetrics) {
      if (alwaysShowIds.has(m.id) || m.direction !== "lower_is_better" || m.status !== "clean") {
        spotlightMetrics.push(m);
      } else {
        cleanMetrics.push(m);
      }
    }

    const renderMetricRow = (m: ScorecardMetric, extraClass = ""): string => {
      const badgeCls = m.status || "info";
      return `
        <tr class="${extraClass}">
          <td class="scorecard-metric-name">${escapeHtml(m.label)}</td>
          <td class="scorecard-cat">${escapeHtml(m.category)}</td>
          <td class="num num-muted">${escapeHtml(m.display_before)}</td>
          <td class="num"><strong>${escapeHtml(m.display_after)}</strong></td>
          <td class="num"><span class="delta-badge ${escapeHtml(badgeCls)}">${escapeHtml(m.display_boost)}</span></td>
        </tr>
      `;
    };

    const rowsHtml = [
      ...spotlightMetrics.map((m) => renderMetricRow(m)),
      ...(this.state.scorecardShowAllMetrics
        ? cleanMetrics.map((m) => renderMetricRow(m, "scorecard-row-clean"))
        : []),
    ].join("");

    const cleanPreviewNames = cleanMetrics
      .slice(0, 4)
      .map((m) => m.label)
      .join(", ");
    const cleanOverflow = cleanMetrics.length > 4 ? ` +${cleanMetrics.length - 4} more` : "";
    const cleanSummaryHtml =
      cleanMetrics.length > 0
        ? `
          <div class="scorecard-clean-summary">
            <div class="scorecard-clean-summary-left">
              <span class="scorecard-clean-dot">✓</span>
              <span><strong>${cleanMetrics.length}</strong> check${cleanMetrics.length === 1 ? "" : "s"} already clean (0 issues)</span>
              ${
                !this.state.scorecardShowAllMetrics
                  ? `<span class="scorecard-clean-names">${escapeHtml(cleanPreviewNames)}${escapeHtml(cleanOverflow)}</span>`
                  : ""
              }
            </div>
            <button type="button" class="scorecard-clean-toggle" data-action="scorecard-toggle-clean">
              ${this.state.scorecardShowAllMetrics ? "Hide clean checks" : "Show all"}
            </button>
          </div>
        `
        : "";

    const blockersHtml =
      sc.fidelity.blockers.length > 0
        ? `<div class="decision-banner error"><div class="decision-banner-head"><span>Fidelity Blockers</span></div><div class="decision-banner-reason">${escapeHtml(sc.fidelity.blockers.join(", "))}</div></div>`
        : "";

    const warningsHtml =
      sc.fidelity.warnings.length > 0
        ? `<div class="decision-banner tiebreak"><div class="decision-banner-head"><span>Fidelity Notes</span></div><div class="decision-banner-reason">${escapeHtml(sc.fidelity.warnings.join(", "))}</div></div>`
        : "";

    const remainingHtml =
      remaining.length > 0
        ? `
          <div class="scorecard-remaining">
            <div class="scorecard-remaining-head">
              <span class="scorecard-remaining-title">
                Still worth tightening
                <span class="pill-badge ${remaining.some((r) => r.severity === "high") ? "danger" : "warm"}">${remaining.length}</span>
              </span>
              <span class="settings-note">1-click jump back into Refine</span>
            </div>
            <div class="scorecard-remaining-list">
              ${remaining
                .slice(0, 6)
                .map(
                  (item) => `
                    <div class="remaining-item">
                      <div class="remaining-item-body">
                        <span class="sev-dot sev-${item.severity}"></span>
                        <div class="remaining-item-text">
                          <div class="remaining-item-title">
                            ${escapeHtml(item.title)}
                            ${item.heading ? `<span style="font-weight:500;color:var(--text-muted);"> · ${escapeHtml(item.heading)}</span>` : ""}
                          </div>
                          ${item.detail ? `<div class="remaining-item-detail">${escapeHtml(item.detail)}</div>` : ""}
                        </div>
                      </div>
                      <button type="button" class="btn btn-sm" data-scorecard-tighten-id="${escapeHtml(item.id)}">Tighten →</button>
                    </div>
                  `,
                )
                .join("")}
            </div>
          </div>
        `
        : "";

    return `
      <div class="scorecard-kpis">
        <article class="kpi-pill ${voiceTone === "negative" ? "is-negative" : ""}">
          <span class="kpi-label">Voice Directness</span>
          <div class="kpi-row">
            <span class="kpi-value">${h.voice_directness_before.toFixed(1)} → ${h.voice_directness_after.toFixed(1)}</span>
            <span class="kpi-delta-pill ${voiceTone}" ${voiceKpiTitle ? `title="${escapeHtml(voiceKpiTitle)}"` : ""}>${escapeHtml(voiceKpiVal)}</span>
          </div>
        </article>

        <article class="kpi-pill ${slopTone === "negative" ? "is-negative" : ""}">
          <span class="kpi-label">Prose Slop</span>
          <div class="kpi-row">
            <span class="kpi-value">${h.prose_slop_before.toFixed(2)} → ${h.prose_slop_after.toFixed(2)}</span>
            <span class="kpi-delta-pill ${slopTone}">${escapeHtml(slopKpiVal)}</span>
          </div>
        </article>

        <article class="kpi-pill ${fidPass ? "" : "is-negative"}">
          <span class="kpi-label">Deterministic Fidelity</span>
          <div class="kpi-row">
            <span class="kpi-value ${fidTone}">${fidPass ? "Pass" : "Check"}</span>
            <span class="kpi-sub">${escapeHtml(fidSub)}</span>
          </div>
        </article>
      </div>

      <div class="scorecard-session-strip">
        <span>${sessionSummary}</span>
        <span>${escapeHtml(this.state.title || "Untitled Draft")}</span>
      </div>

      <div class="table-wrap">
        <table class="scorecard-table">
          <thead>
            <tr>
              <th>Editorial Metric</th>
              <th>Category</th>
              <th class="num">Before</th>
              <th class="num">After</th>
              <th class="num">Change</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
        ${cleanSummaryHtml}
      </div>

      ${blockersHtml}
      ${warningsHtml}
      ${remainingHtml}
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
    const hostDisplay = this.bridge.getHostDisplayName();

    this.settingsHostEl.innerHTML = `
      <div class="popover-backdrop" data-action="close-settings-backdrop">
        <div class="settings-popover" role="dialog" aria-label="Readout settings">
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <h3>Readout Settings</h3>
            <button class="btn btn-ghost btn-icon" data-action="close-settings" aria-label="Close settings">${ICONS.close}</button>
          </div>

          <p class="settings-note">
            Host transport: <strong>${escapeHtml(hostDisplay)}</strong>
          </p>

          <div style="display:flex;align-items:center;justify-content:space-between;">
            <span style="font-size:12px;font-weight:600;color:var(--text-secondary);">Appearance</span>
            <div class="segmented">
              <button class="segmented-btn ${this.state.theme === "light" ? "active" : ""}" data-set-theme="light">Light Editorial</button>
              <button class="segmented-btn ${this.state.theme === "dark" ? "active" : ""}" data-set-theme="dark">Dark IDE</button>
            </div>
          </div>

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

                <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:4px;">
                  <button class="btn btn-sm" data-action="clear-byok">Clear Key</button>
                  <button class="btn btn-primary btn-sm" data-action="save-settings">Save &amp; Reconnect</button>
                </div>
              `
              : `
                <p class="settings-note">
                  Server credentials and initial theme are synced automatically from your host (Antigravity, Claude, ChatGPT, or compatible MCP App client).
                </p>
              `
          }

          <details class="engine-details">
            <summary>Editorial modes</summary>
            <div class="engine-details-body">
              <div><strong>Full Rewrite</strong> — rewrites sentences to cut AI filler, hedging, and bullet soup.</div>
              <div><strong>Light Edit</strong> — smooths clarity and flow while keeping your phrasing and structure intact.</div>
              <div>Compare Both runs both takes in parallel with deterministic fidelity checks.</div>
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
        await this.refreshVoiceProfile(true);
        await this.refreshAudiences();
        if (this.state.markdown.trim()) {
          void this.runInspectNow();
        }
        this.showToast("Saved settings & refreshed connection");
      });
  }

  private renderToast(): void {
    if (!this.state.toastText) {
      this.toastHostEl.innerHTML = "";
      return;
    }
    if (this.state.toastUndoable && this.state.undoStack.length > 0) {
      this.toastHostEl.innerHTML = `
        <div class="toast toast-accepted" role="status" aria-live="polite">
          <span class="toast-accepted-status">${ICONS.verified}<span>${escapeHtml(this.state.toastText)}</span></span>
          <span class="toast-sep" aria-hidden="true"></span>
          <button type="button" class="toast-undo-btn" data-action="toast-undo">
            ${ICONS.undo}
            <span>Undo</span>
          </button>
        </div>
      `;
      this.toastHostEl
        .querySelector<HTMLButtonElement>('[data-action="toast-undo"]')
        ?.addEventListener("click", () => {
          this.state.toastText = null;
          this.state.toastUndoable = false;
          this.renderToast();
          this.performUndo();
        });
      return;
    }
    this.toastHostEl.innerHTML = `<div class="toast" role="status" aria-live="polite">${escapeHtml(this.state.toastText)}</div>`;
  }
}

const rootEl = document.getElementById("app");
if (rootEl) {
  const readout = new ReadoutApp(rootEl);
  void readout.mount();
}
