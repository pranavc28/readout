import "./styles.css";
import { ReadoutBridge } from "./bridge";
import { parseMarkdownDocument } from "./markdown";
import { hydrateMermaidDiagrams } from "./mermaidRenderer";
import {
  applyIncomingAudience,
  applyVoiceProfileState,
  getResolvedAudiences,
  recordTakeChoiceQuietly,
  refreshAudiences,
  refreshVoiceProfile,
  registerCustomAudienceLocally,
  removeVoiceRule,
  resolveAudienceValue,
  saveCustomAudience,
  saveTasteNoteToVoice,
  saveVoiceMarkdownRaw,
  updateVoiceDefaultAudience,
} from "./app/audienceVoice";
import {
  chooseInitialAdapterForSuggestion,
  requestStopBatch,
  runApplySuggestionsBatch,
} from "./app/batchApply";
import type { AppActions, AppContext, AppRenderers } from "./app/context";
import {
  exitEmptyCanvasToHighlightView,
  handleDroppedOrSelectedFile,
  isShowingEmptyCanvas,
  renderEmptyAudienceChips,
  updateEmptyCanvasControls,
} from "./app/emptyCanvas";
import {
  closeScorecardModal,
  copyTextToClipboard,
  handleDownloadGoogleDocsDocx,
  handleExportToGoogleDocs,
  openScorecardModal,
  saveDraftQuietly,
  showToast,
  updateWorkspaceWidthClass,
} from "./app/exports";
import {
  acceptSelectionCandidate,
  applyAllDocumentPicks,
  expandSelectionTo,
  focusTasteComposerIfDesktop,
  handleOpenPayload,
  handleToolInput,
  loadDocument,
  performUndo,
  pickDocSectionCandidate,
  pushUndo,
  refreshStatus,
  runInspectNow,
  runPolishFullDocument,
  runPolishSelection,
  runTryStrongerRewrite,
  scheduleInspect,
  selectBlock,
  selectSection,
  setActiveSelection,
  startElapsedTimer,
  stopElapsedTimer,
} from "./app/polishActions";
import {
  renderCanvasLayout,
  renderCanvasPaper,
  renderFloatingPill,
  renderNarrowSelectionBar,
} from "./app/render/canvas";
import { renderDocumentQueueInspector } from "./app/render/documentInspector";
import { renderInspector } from "./app/render/inspector";
import { renderScorecardModal } from "./app/render/scorecardModal";
import { renderSelectionInspector } from "./app/render/selectionInspector";
import { renderSettingsPopover, renderToast } from "./app/render/settingsPopover";
import { renderSuggestionsInspector } from "./app/render/suggestionsInspector";
import { renderMobileTabs, renderReadoutBar, renderToolbar } from "./app/render/toolbar";
import { renderVoiceInspector } from "./app/render/voiceInspector";
import { bindGlobalEvents, buildShellDom } from "./app/shell";
import { createInitialRuntime, createInitialState } from "./app/state";
import {
  clearHoverSpotlight,
  clearSectionLinkedCards,
  computePrefetchKey,
  dismissSuggestion,
  findSurgicalSelectionForSuggestion,
  getAllRawSuggestions,
  getAllSuggestions,
  getDismissedSuggestionsCount,
  getPrefetchedResult,
  getSuggestionsForSection,
  highlightAndTightenSuggestion,
  highlightCueInElement,
  isSuggestionPrefetched,
  jumpToSectionSuggestions,
  jumpToSuggestionById,
  maybeAutoFocusSuggestionsTab,
  previewSectionSuggestionsOnRight,
  removeNoOpSuggestion,
  resolveSuggestionTarget,
  restoreDismissedSuggestions,
  schedulePrefetchTopSuggestions,
  scrollDocumentToSuggestion,
  setHoveredSuggestion,
} from "./app/suggestions";

class ReadoutApp {
  private ctx: AppContext;

  constructor(root: HTMLElement) {
    const state = createInitialState();
    const runtime = createInitialRuntime();
    const parsed = parseMarkdownDocument("");

    const bridge = new ReadoutBridge({
      onOpenPayload: (payload) => this.ctx.actions.handleOpenPayload(payload),
      onToolInput: (args) => this.ctx.actions.handleToolInput(args),
      onThemeChanged: (theme) => {
        this.ctx.state.theme = theme;
        this.ctx.render.renderSettingsPopover();
        hydrateMermaidDiagrams(this.ctx.dom.renderedPaperEl, theme);
        hydrateMermaidDiagrams(this.ctx.dom.inspectorScrollEl, theme);
      },
    });

    const render: AppRenderers = {
      renderAll: () => {
        this.ctx.actions.updateWorkspaceWidthClass();
        render.renderToolbar();
        render.renderMobileTabs();
        render.renderReadoutBar();
        render.renderCanvasLayout();
        render.renderCanvasPaper();
        render.renderNarrowSelectionBar();
        render.renderInspector();
        render.renderFloatingPill();
        render.renderScorecardModal();
        render.renderSettingsPopover();
        render.renderToast();
      },
      renderToolbar: () => renderToolbar(this.ctx),
      renderMobileTabs: () => renderMobileTabs(this.ctx),
      renderReadoutBar: () => renderReadoutBar(this.ctx),
      renderCanvasLayout: () => renderCanvasLayout(this.ctx),
      renderCanvasPaper: () => renderCanvasPaper(this.ctx),
      renderNarrowSelectionBar: () => renderNarrowSelectionBar(this.ctx),
      renderFloatingPill: () => renderFloatingPill(this.ctx),
      renderInspector: () => renderInspector(this.ctx),
      renderSuggestionsInspector: () => renderSuggestionsInspector(this.ctx),
      renderSelectionInspector: () => renderSelectionInspector(this.ctx),
      renderVoiceInspector: () => renderVoiceInspector(this.ctx),
      renderDocumentQueueInspector: () => renderDocumentQueueInspector(this.ctx),
      renderScorecardModal: () => renderScorecardModal(this.ctx),
      renderSettingsPopover: () => renderSettingsPopover(this.ctx),
      renderToast: () => renderToast(this.ctx),
    };

    const actions: AppActions = {
      // Empty canvas & files
      isShowingEmptyCanvas: () => isShowingEmptyCanvas(this.ctx),
      updateEmptyCanvasControls: () => updateEmptyCanvasControls(this.ctx),
      renderEmptyAudienceChips: () => renderEmptyAudienceChips(this.ctx),
      exitEmptyCanvasToHighlightView: (autoSwitched) =>
        exitEmptyCanvasToHighlightView(this.ctx, autoSwitched),
      handleDroppedOrSelectedFile: (file) => handleDroppedOrSelectedFile(this.ctx, file),

      // MCP payloads & document loading
      handleToolInput: (args) => handleToolInput(this.ctx, args),
      handleOpenPayload: (payload) => handleOpenPayload(this.ctx, payload),
      loadDocument: (md, title, draftId, push, reset, agentSugs, skip) =>
        loadDocument(this.ctx, md, title, draftId, push, reset, agentSugs, skip),

      // Audiences & voice.md
      getResolvedAudiences: () => getResolvedAudiences(this.ctx),
      resolveAudienceValue: (raw) => resolveAudienceValue(this.ctx, raw),
      registerCustomAudienceLocally: (name) => registerCustomAudienceLocally(this.ctx, name),
      applyIncomingAudience: (raw, markTouched) =>
        applyIncomingAudience(this.ctx, raw, markTouched),
      refreshAudiences: () => refreshAudiences(this.ctx),
      saveCustomAudience: (rawName, context) => saveCustomAudience(this.ctx, rawName, context),
      applyVoiceProfileState: (vp, persistCache) =>
        applyVoiceProfileState(this.ctx, vp, persistCache),
      refreshVoiceProfile: (force) => refreshVoiceProfile(this.ctx, force),
      saveTasteNoteToVoice: (note, category) => saveTasteNoteToVoice(this.ctx, note, category),
      saveVoiceMarkdownRaw: (md) => saveVoiceMarkdownRaw(this.ctx, md),
      updateVoiceDefaultAudience: (aud) => updateVoiceDefaultAudience(this.ctx, aud),
      removeVoiceRule: (ruleText) => removeVoiceRule(this.ctx, ruleText),
      recordTakeChoiceQuietly: (take) => recordTakeChoiceQuietly(this.ctx, take),

      // Suggestions & prefetch
      getAllRawSuggestions: () => getAllRawSuggestions(this.ctx),
      getAllSuggestions: () => getAllSuggestions(this.ctx),
      getDismissedSuggestionsCount: () => getDismissedSuggestionsCount(this.ctx),
      removeNoOpSuggestion: (id, showToastFlag) =>
        removeNoOpSuggestion(this.ctx, id, showToastFlag),
      dismissSuggestion: (id) => dismissSuggestion(this.ctx, id),
      restoreDismissedSuggestions: () => restoreDismissedSuggestions(this.ctx),
      resolveSuggestionTarget: (s) => resolveSuggestionTarget(this.ctx, s),
      clearHoverSpotlight: () => clearHoverSpotlight(this.ctx),
      clearSectionLinkedCards: () => clearSectionLinkedCards(this.ctx),
      previewSectionSuggestionsOnRight: (secIdx, heading) =>
        previewSectionSuggestionsOnRight(this.ctx, secIdx, heading),
      scrollDocumentToSuggestion: (s) => scrollDocumentToSuggestion(this.ctx, s),
      highlightCueInElement: (container, phrases, suggestion) =>
        highlightCueInElement(container, phrases, suggestion),
      setHoveredSuggestion: (s) => setHoveredSuggestion(this.ctx, s),
      getSuggestionsForSection: (sec, inspSec) => getSuggestionsForSection(this.ctx, sec, inspSec),
      maybeAutoFocusSuggestionsTab: () => maybeAutoFocusSuggestionsTab(this.ctx),
      jumpToSectionSuggestions: (secIdx, heading) =>
        jumpToSectionSuggestions(this.ctx, secIdx, heading),
      jumpToSuggestionById: (id) => jumpToSuggestionById(this.ctx, id),
      findSurgicalSelectionForSuggestion: (s) => findSurgicalSelectionForSuggestion(this.ctx, s),
      computePrefetchKey: (id) => computePrefetchKey(this.ctx, id),
      getPrefetchedResult: (id, selectionText) => getPrefetchedResult(this.ctx, id, selectionText),
      isSuggestionPrefetched: (id) => isSuggestionPrefetched(this.ctx, id),
      schedulePrefetchTopSuggestions: () => schedulePrefetchTopSuggestions(this.ctx),
      highlightAndTightenSuggestion: (s) => highlightAndTightenSuggestion(this.ctx, s),

      // Batch apply
      chooseInitialAdapterForSuggestion: (s, selectionText) =>
        chooseInitialAdapterForSuggestion(s, selectionText),
      requestStopBatch: () => requestStopBatch(this.ctx),
      runApplySuggestionsBatch: (targets) => runApplySuggestionsBatch(this.ctx, targets),

      // Selection, polishing & document actions
      pushUndo: (desc) => pushUndo(this.ctx, desc),
      performUndo: () => performUndo(this.ctx),
      setActiveSelection: (sel, pillPos, preserve) =>
        setActiveSelection(this.ctx, sel, pillPos, preserve),
      selectBlock: (block) => selectBlock(this.ctx, block),
      selectSection: (section) => selectSection(this.ctx, section),
      expandSelectionTo: (target) => expandSelectionTo(this.ctx, target),
      focusTasteComposerIfDesktop: () => focusTasteComposerIfDesktop(this.ctx),
      refreshStatus: () => refreshStatus(this.ctx),
      scheduleInspect: (delayMs) => scheduleInspect(this.ctx, delayMs),
      runInspectNow: () => runInspectNow(this.ctx),
      startElapsedTimer: () => startElapsedTimer(this.ctx),
      stopElapsedTimer: () => stopElapsedTimer(this.ctx),
      runPolishSelection: (overrideMode) => runPolishSelection(this.ctx, overrideMode),
      runTryStrongerRewrite: () => runTryStrongerRewrite(this.ctx),
      runPolishFullDocument: () => runPolishFullDocument(this.ctx),
      acceptSelectionCandidate: (adapter) => acceptSelectionCandidate(this.ctx, adapter),
      pickDocSectionCandidate: (secIdx, pick) => pickDocSectionCandidate(this.ctx, secIdx, pick),
      applyAllDocumentPicks: () => applyAllDocumentPicks(this.ctx),

      // Exports, scorecard, workspace & toast
      openScorecardModal: () => openScorecardModal(this.ctx),
      closeScorecardModal: () => closeScorecardModal(this.ctx),
      saveDraftQuietly: () => saveDraftQuietly(this.ctx),
      copyTextToClipboard: (text, label) => copyTextToClipboard(this.ctx, text, label),
      handleExportToGoogleDocs: () => handleExportToGoogleDocs(this.ctx),
      handleDownloadGoogleDocsDocx: () => handleDownloadGoogleDocsDocx(this.ctx),
      showToast: (msg, opts) => showToast(this.ctx, msg, opts),
      updateWorkspaceWidthClass: () => updateWorkspaceWidthClass(this.ctx),
    };

    const dom = buildShellDom(root, state);

    this.ctx = {
      root,
      bridge,
      state,
      dom,
      runtime,
      parsed,
      render,
      actions,
    };
  }

  async mount(): Promise<void> {
    bindGlobalEvents(this.ctx);
    this.ctx.render.renderAll();

    await this.ctx.bridge.init();
    this.ctx.state.theme = this.ctx.bridge.getSavedTheme();

    await Promise.all([
      this.ctx.actions.refreshStatus(),
      this.ctx.actions.refreshVoiceProfile(),
      this.ctx.actions.refreshAudiences(),
    ]);

    this.ctx.render.renderToolbar();
    this.ctx.render.renderInspector();
    if (this.ctx.state.markdown.trim() && !this.ctx.state.inspection) {
      void this.ctx.actions.runInspectNow();
    }
  }
}

const rootEl = document.getElementById("app");
if (rootEl) {
  const readout = new ReadoutApp(rootEl);
  void readout.mount();
}
