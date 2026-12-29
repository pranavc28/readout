import {
  DEFAULT_AUDIENCE_PRESETS,
  type ActiveSelection,
  type AdapterId,
  type AudiencePreset,
  type InspectResult,
  type PolishDocumentResult,
  type PolishSelectionResult,
  type ScorecardResult,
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
} from "../types";

export const DEFAULT_AUDIENCE_VALUE = DEFAULT_AUDIENCE_PRESETS[0].value;
export const ADD_CUSTOM_AUDIENCE_VALUE = "__readout_add_custom_audience__";

export const AUDIENCE_LEGACY_ALIASES: Record<string, string> = {
  "oss contributors": "external OSS contributors",
  "external contributors": "external OSS contributors",
  "peer engineers": "peer software engineers",
  "staff & principal": "staff & principal engineers",
  "staff and principal engineers": "staff & principal engineers",
  "eng leadership": "engineering leadership",
  undergrad: "students",
  "grad students": "students",
  "students (undergrad / grad)": "students",
  phd: "PhD students in engineering",
  "phd students": "PhD students in engineering",
  "med students": "medical students",
  "medical students & clinical trainees": "medical students",
  "clinical trainees": "medical students",
};

export const EDITORIAL_MODE_META: Record<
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

export const HIDDEN_INTERNAL_METRIC_IDS = new Set([
  "s_ai",
  "s_rfc",
  "s_adj",
  "s_ai_adj",
  "ai_signal",
]);

export const SEVERITY_ORDER: Record<SuggestionSeverity, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export const SEVERITY_LABELS: Record<SuggestionSeverity, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

export type CandidateViewMode = "diff" | "clean";
export type InspectorTab = "refine" | "document" | "voice";
export type NarrowPane = "canvas" | "inspector";
export type SectionPick = AdapterId | "original";
export type VoiceEditorMode = "rules" | "raw";
export type SuggestionsFilter = "all" | "agent" | "clarity";
export type SeverityFilter = "all" | SuggestionSeverity;

export interface EnrichedSuggestion extends TighteningSuggestion {
  isAgent?: boolean;
}

export interface ReadoutState {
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
  batchProgress: { done: number; total: number; applied: number; suggestions: number } | null;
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
  styleMenuOpen: boolean;
  batchSelectMode: boolean;
  customizeOpen: boolean;
  gdocsMenuOpen: boolean;
  gdocsExporting: boolean;
  gdocsExportStatus:
    | "idle"
    | "exported"
    | "auth_required"
    | "sent_to_agent"
    | "needs_config"
    | "error";
  gdocsExportUrl: string | null;
  gdocsExportTitle: string | null;
  gdocsExportMessage: string | null;
  settingsOpen: boolean;
  showByokPlaintext: boolean;
  floatingPill: { x: number; y: number } | null;
  toastText: string | null;
  toastUndoable: boolean;
}

export interface AppDomRefs {
  toolbarEl: HTMLElement;
  mobileTabsEl: HTMLElement;
  workspaceEl: HTMLElement;
  canvasPaneEl: HTMLElement;
  readoutBarEl: HTMLElement;
  canvasBodyEl: HTMLElement;
  emptyCanvasStageEl: HTMLElement;
  emptyCanvasTextareaEl: HTMLTextAreaElement;
  emptySwitchBtnEl: HTMLButtonElement;
  emptyStartBtnEl: HTMLButtonElement;
  emptyWordHintEl: HTMLElement;
  emptyAudienceEl: HTMLElement;
  fileInputEl: HTMLInputElement;
  renderedScrollEl: HTMLElement;
  renderedPaperEl: HTMLElement;
  markdownWrapEl: HTMLElement;
  markdownEditorEl: HTMLTextAreaElement;
  narrowSelectionBarEl: HTMLElement;
  inspectorTabsEl: HTMLElement;
  inspectorScrollEl: HTMLElement;
  floatingPillHostEl: HTMLElement;
  scorecardHostEl: HTMLElement;
  settingsHostEl: HTMLElement;
  toastHostEl: HTMLElement;
}

export interface AppRuntimeRefs {
  inspectDebounceTimer: ReturnType<typeof setTimeout> | null;
  elapsedTimerInterval: ReturnType<typeof setInterval> | null;
  toastTimer: ReturnType<typeof setTimeout> | null;
  flashTimer: ReturnType<typeof setTimeout> | null;
  recentlyAcceptedTimer: ReturnType<typeof setTimeout> | null;
  inspectRequestSeq: number;
  selectionPolishSeq: number;
  batchRunSeq: number;
  batchStopRequested: boolean;
  batchStopResolver: (() => void) | null;
  batchAbortController: AbortController | null;
  prefetchCache: Map<string, { selectionText: string; result: PolishSelectionResult }>;
  prefetchGeneration: number;
  prefetchInFlight: Map<string, Promise<PolishSelectionResult | null>>;
  pendingAcceptPrevCount: number | null;
}

export function createInitialState(): ReadoutState {
  return {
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
    styleMenuOpen: false,
    batchSelectMode: false,
    customizeOpen: false,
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
}

export function createInitialRuntime(): AppRuntimeRefs {
  return {
    inspectDebounceTimer: null,
    elapsedTimerInterval: null,
    toastTimer: null,
    flashTimer: null,
    recentlyAcceptedTimer: null,
    inspectRequestSeq: 0,
    selectionPolishSeq: 0,
    batchRunSeq: 0,
    batchStopRequested: false,
    batchStopResolver: null,
    batchAbortController: null,
    prefetchCache: new Map(),
    prefetchGeneration: 0,
    prefetchInFlight: new Map(),
    pendingAcceptPrevCount: null,
  };
}
