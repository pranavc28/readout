import type { ReadoutBridge } from "../bridge";
import type { IndexedBlock, IndexedSection, ParsedDocument } from "../markdown";
import type {
  ActiveSelection,
  AdapterId,
  AudiencePreset,
  InspectSection,
  OpenReadoutPayload,
  PolishSelectionResult,
  SelectionPolishMode,
  TighteningSuggestion,
  VoiceProfile,
  VoiceRuleCategory,
} from "../types";
import type {
  AppDomRefs,
  AppRuntimeRefs,
  EnrichedSuggestion,
  ReadoutState,
  SectionPick,
} from "./state";

export interface AppRenderers {
  renderAll: () => void;
  renderToolbar: () => void;
  renderMobileTabs: () => void;
  renderReadoutBar: () => void;
  renderCanvasLayout: () => void;
  renderCanvasPaper: () => void;
  renderNarrowSelectionBar: () => void;
  renderFloatingPill: () => void;
  renderInspector: () => void;
  renderSuggestionsInspector: () => void;
  renderSelectionInspector: () => void;
  renderVoiceInspector: () => void;
  renderDocumentQueueInspector: () => void;
  renderScorecardModal: () => void;
  renderSettingsPopover: () => void;
  renderToast: () => void;
}

export interface SuggestionTargetResolution {
  primaryBlock: IndexedBlock | null;
  extraBlocks: IndexedBlock[];
  matchedSection: IndexedSection | undefined;
  needles: string[];
  sectionLabel: string;
  kindLabel: string;
  wordCount: number;
}

export interface AppActions {
  // Empty canvas & files
  isShowingEmptyCanvas: () => boolean;
  updateEmptyCanvasControls: () => void;
  renderEmptyAudienceChips: () => void;
  exitEmptyCanvasToHighlightView: (autoSwitched: boolean) => void;
  handleDroppedOrSelectedFile: (file: File) => Promise<void>;

  // MCP payloads & document loading
  handleToolInput: (args: Record<string, unknown>) => void;
  handleOpenPayload: (payload: OpenReadoutPayload) => void;
  loadDocument: (
    markdown: string,
    title?: string,
    draftId?: string,
    pushUndo?: boolean,
    resetBaseline?: boolean,
    agentSuggestions?: TighteningSuggestion[],
    skipInspect?: boolean,
  ) => void;

  // Audiences & voice.md
  getResolvedAudiences: () => AudiencePreset[];
  resolveAudienceValue: (raw: string) => string;
  registerCustomAudienceLocally: (name: string) => void;
  applyIncomingAudience: (rawAudience: string, markTouched: boolean) => void;
  refreshAudiences: () => Promise<void>;
  saveCustomAudience: (rawName: string, context: "refine" | "voice") => Promise<void>;
  applyVoiceProfileState: (vp: VoiceProfile, persistCache?: boolean) => void;
  refreshVoiceProfile: (force?: boolean) => Promise<void>;
  saveTasteNoteToVoice: (note: string, category?: VoiceRuleCategory) => Promise<boolean>;
  saveVoiceMarkdownRaw: (markdown: string) => Promise<void>;
  updateVoiceDefaultAudience: (audience: string) => Promise<void>;
  removeVoiceRule: (ruleText: string) => Promise<void>;
  recordTakeChoiceQuietly: (take: "crisp" | "steady") => Promise<void>;

  // Suggestions & prefetch
  getAllRawSuggestions: () => EnrichedSuggestion[];
  getAllSuggestions: () => EnrichedSuggestion[];
  getDismissedSuggestionsCount: () => number;
  removeNoOpSuggestion: (suggestionId: string, showToast?: boolean) => void;
  dismissSuggestion: (id: string) => void;
  restoreDismissedSuggestions: () => void;
  resolveSuggestionTarget: (s: EnrichedSuggestion) => SuggestionTargetResolution;
  clearHoverSpotlight: () => void;
  clearSectionLinkedCards: () => void;
  previewSectionSuggestionsOnRight: (secIdx: number, heading: string) => void;
  scrollDocumentToSuggestion: (suggestion: EnrichedSuggestion) => void;
  highlightCueInElement: (
    container: HTMLElement,
    phrases: string[],
    suggestion: EnrichedSuggestion,
  ) => boolean;
  setHoveredSuggestion: (suggestion: EnrichedSuggestion | null) => void;
  getSuggestionsForSection: (
    sec: IndexedSection,
    inspSec?: InspectSection,
  ) => EnrichedSuggestion[];
  maybeAutoFocusSuggestionsTab: () => void;
  jumpToSectionSuggestions: (secIdx: number, heading?: string) => void;
  jumpToSuggestionById: (id: string) => void;
  findSurgicalSelectionForSuggestion: (
    s: TighteningSuggestion,
  ) => { sel: ActiveSelection; scrollBlockId?: number } | null;
  computePrefetchKey: (suggestionId: string) => string;
  getPrefetchedResult: (
    suggestionId: string,
    selectionText: string,
  ) => PolishSelectionResult | null;
  isSuggestionPrefetched: (suggestionId: string) => boolean;
  schedulePrefetchTopSuggestions: () => void;
  highlightAndTightenSuggestion: (s: TighteningSuggestion) => void;

  // Batch apply
  chooseInitialAdapterForSuggestion: (
    s: Pick<TighteningSuggestion, "kind" | "title" | "detail" | "suggested_note" | "severity">,
    selectionText: string,
  ) => SelectionPolishMode;
  requestStopBatch: () => void;
  runApplySuggestionsBatch: (targets: EnrichedSuggestion[]) => Promise<void>;

  // Selection, polishing & document actions
  pushUndo: (description: string) => void;
  performUndo: () => void;
  setActiveSelection: (
    selection: ActiveSelection | null,
    pillPos?: { x: number; y: number } | null,
    preserveSuggestionContext?: boolean,
  ) => void;
  selectBlock: (block: IndexedBlock) => void;
  selectSection: (section: IndexedSection) => void;
  expandSelectionTo: (target: "sentence" | "paragraph" | "section") => void;
  focusTasteComposerIfDesktop: () => void;
  refreshStatus: () => Promise<void>;
  scheduleInspect: (delayMs?: number) => void;
  runInspectNow: () => Promise<void>;
  startElapsedTimer: () => void;
  stopElapsedTimer: () => void;
  runPolishSelection: (overrideMode?: SelectionPolishMode) => Promise<void>;
  runTryStrongerRewrite: () => Promise<void>;
  runPolishFullDocument: () => Promise<void>;
  acceptSelectionCandidate: (adapter: AdapterId) => void;
  pickDocSectionCandidate: (secIdx: number, pick: SectionPick) => void;
  applyAllDocumentPicks: () => void;

  // Exports, scorecard, workspace & toast
  openScorecardModal: () => Promise<void>;
  closeScorecardModal: () => void;
  saveDraftQuietly: () => Promise<void>;
  copyTextToClipboard: (text: string, successLabel: string) => Promise<void>;
  handleExportToGoogleDocs: () => Promise<void>;
  handleDownloadGoogleDocsDocx: () => Promise<void>;
  showToast: (message: string, opts?: { undoable?: boolean; durationMs?: number }) => void;
  updateWorkspaceWidthClass: () => void;
}

export interface AppContext {
  root: HTMLElement;
  bridge: ReadoutBridge;
  state: ReadoutState;
  dom: AppDomRefs;
  runtime: AppRuntimeRefs;
  parsed: ParsedDocument;
  render: AppRenderers;
  actions: AppActions;
}
