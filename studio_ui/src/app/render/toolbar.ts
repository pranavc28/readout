import { escapeHtml } from "../../diff";
import { formatGoogleDocsCoauthorTitle } from "../../gdocsExport";
import { ICONS, readoutLogoSvg } from "../../icons";
import { countWords } from "../../markdown";
import type { ViewMode } from "../../types";
import type { AppContext } from "../context";
import {
  buildAudienceSelectOptionsHtml,
  computeStatusBadge,
  countVoiceRules,
  deriveVoiceScore,
  findAudiencePreset,
} from "../helpers";
import { ADD_CUSTOM_AUDIENCE_VALUE, type NarrowPane } from "../state";

export function renderToolbar(ctx: AppContext): void {
  const { state, dom, bridge, render, actions } = ctx;
  const badge = computeStatusBadge(bridge, state.status, state.statusError);
  const busy = state.polishingSelection || state.polishingDoc || state.applyingBatch;
  const hasDoc = state.markdown.trim().length > 0;
  const isEmptyLaunch = actions.isShowingEmptyCanvas();
  const undoCount = state.undoStack.length;
  const editsCount = state.sessionStats.editsAccepted;
  const voiceRulesCount = countVoiceRules(state.voiceProfile);
  const voiceTabActive = state.inspectorTab === "voice";
  const showFromChatPill = state.sourceKind === "chat" && hasDoc;

  // Minimal calm launch header (Stitch Screen 3)
  if (isEmptyLaunch && !hasDoc) {
    dom.toolbarEl.innerHTML = `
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

    dom.toolbarEl.querySelector('[data-action="open-voice"]')?.addEventListener("click", () => {
      state.inspectorTab = state.inspectorTab === "voice" ? "refine" : "voice";
      state.narrowPane = state.inspectorTab === "voice" ? "inspector" : "canvas";
      dom.workspaceEl.dataset.activePane = state.narrowPane;
      actions.updateWorkspaceWidthClass();
      render.renderToolbar();
      render.renderMobileTabs();
      render.renderInspector();
      if (!state.voiceProfile && !state.voiceLoading) {
        void actions.refreshVoiceProfile();
      }
    });

    dom.toolbarEl.querySelector('[data-action="import-md"]')?.addEventListener("click", () => {
      dom.fileInputEl.value = "";
      dom.fileInputEl.click();
    });

    dom.toolbarEl.querySelector('[data-action="open-settings"]')?.addEventListener("click", () => {
      state.settingsOpen = !state.settingsOpen;
      render.renderSettingsPopover();
    });
    return;
  }

  // De-cluttered Loaded Workspace Top Bar (4 calm groups: Brand/Title, View, Unified Style & Voice, Export/More)
  const resolvedAudiences = actions.getResolvedAudiences();
  const audienceOptsHtml = buildAudienceSelectOptionsHtml(resolvedAudiences, state.audience);
  const activeAudienceLabel =
    findAudiencePreset(state.audience, resolvedAudiences)?.label ?? state.audience;
  const stylePillMeta =
    voiceRulesCount > 0 ? `${voiceRulesCount} rule${voiceRulesCount === 1 ? "" : "s"}` : "My Voice";

  const stylePopoverHtml = state.styleMenuOpen
    ? `
        <div class="style-popover" role="dialog" aria-label="Target audience and My Voice">
          <div class="style-popover-head">
            <span class="style-popover-title">${ICONS.tune}<span>Style &amp; Voice</span></span>
            <button type="button" class="btn btn-ghost btn-icon btn-xs" data-action="close-style-menu" aria-label="Close">
              ${ICONS.closeSm}
            </button>
          </div>
          <label class="field-label">
            Target Reader
            <select class="field-select" id="toolbar-audience-select" aria-label="Target audience">
              ${audienceOptsHtml}
            </select>
          </label>
          <div class="style-popover-voice-row">
            <div class="style-popover-voice-info">
              <strong>My Voice (voice.md)</strong>
              <span>${
                voiceRulesCount > 0
                  ? `${voiceRulesCount} personal rule${voiceRulesCount === 1 ? "" : "s"} active`
                  : "No personal rules saved yet"
              }</span>
            </div>
            <button type="button" class="btn btn-sm" data-action="open-voice">
              Edit →
            </button>
          </div>
        </div>
      `
    : "";

  const moreMenuHtml = state.moreMenuOpen
    ? `
        <div class="more-menu-popover" role="menu" aria-label="More document options">
          <div class="more-menu-status">
            <span class="more-menu-status-left">
              <span class="status-dot" data-state="${badge.state}"></span>
              <span>${escapeHtml(badge.label)}</span>
            </span>
            <span style="font-family:var(--font-mono);font-size:11px;color:var(--text-muted);">${escapeHtml(bridge.getHostDisplayName())}</span>
          </div>

          <button type="button" class="more-menu-item" role="menuitem" data-action="polish-doc" ${!hasDoc || busy ? "disabled" : ""}>
            <span class="more-menu-item-left">${ICONS.sparkle}<span>${state.polishingDoc ? `Polishing… ${state.elapsedSeconds.toFixed(1)}s` : "Polish Full Document"}</span></span>
            <kbd class="kbd-badge">⌘⇧P</kbd>
          </button>

          <button type="button" class="more-menu-item" role="menuitem" data-action="open-scorecard" ${!hasDoc ? "disabled" : ""}>
            <span class="more-menu-item-left"><span>Slop &amp; Voice Scorecard</span></span>
            ${editsCount > 0 ? `<span class="btn-badge">${editsCount}</span>` : ""}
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

  const gdocsTitlePreview = state.gdocsExportTitle || formatGoogleDocsCoauthorTitle(state.title);
  const gdocsIsSuccess =
    state.gdocsExportStatus === "exported" || state.gdocsExportStatus === "sent_to_agent";
  const gdocsPopoverHtml = state.gdocsMenuOpen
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
              state.gdocsExportMessage ||
                `Exports "${gdocsTitlePreview}" directly to Google Docs with native styling.`,
            )}
          </div>
          <div class="gdocs-popover-styles">
            Title: <strong>${escapeHtml(gdocsTitlePreview)}</strong><br/>
            Headings H1–H6 · Bold &amp; Italic · Lists · Tables · Code · Links
          </div>
          <div class="gdocs-popover-actions">
            ${
              state.gdocsExportStatus === "exported" && state.gdocsExportUrl
                ? `
                  <button type="button" class="btn btn-primary btn-sm" data-action="gdocs-open-doc">
                    ${ICONS.externalLink}
                    <span>Open Google Doc</span>
                  </button>
                `
                : state.gdocsExportStatus === "auth_required" && state.gdocsExportUrl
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

  dom.toolbarEl.innerHTML = `
      <div class="toolbar-left">
        <div class="brand-group">
          <span class="brand-logo">${readoutLogoSvg(26)}</span>
          <span class="brand-name">readout</span>
        </div>
        <span class="toolbar-divider hide-xs" aria-hidden="true"></span>
        <input
          class="doc-title-input"
          type="text"
          value="${escapeHtml(state.title)}"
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
          <button class="segmented-btn ${state.viewMode === "rendered" ? "active" : ""}" data-view="rendered" role="tab" aria-selected="${state.viewMode === "rendered"}">${ICONS.article}<span>Rendered</span></button>
          <button class="segmented-btn ${state.viewMode === "markdown" ? "active" : ""}" data-view="markdown" role="tab" aria-selected="${state.viewMode === "markdown"}">${ICONS.code}<span>Markdown</span></button>
          <button class="segmented-btn ${state.viewMode === "split" ? "active" : ""}" data-view="split" role="tab" aria-selected="${state.viewMode === "split"}">${ICONS.split}<span>Split</span></button>
        </div>
      </div>

      <div class="toolbar-right">
        <div class="style-menu-wrap">
          <button
            type="button"
            class="btn btn-sm style-pill-btn ${state.styleMenuOpen || voiceTabActive ? "is-open" : ""}"
            data-action="toggle-style-menu"
            aria-expanded="${state.styleMenuOpen}"
            title="Target audience &amp; My Voice rules (Your note > My Voice > Style Guide)"
          >
            <span class="toolbar-audience-icon">${ICONS.users}</span>
            <span class="style-pill-audience">${escapeHtml(activeAudienceLabel)}</span>
            <span class="style-pill-dot" aria-hidden="true">·</span>
            <span class="style-pill-meta">${escapeHtml(stylePillMeta)}</span>
            <span class="toolbar-audience-chevron">${ICONS.chevronDown}</span>
          </button>
          ${stylePopoverHtml}
        </div>

        <div class="gdocs-menu-wrap">
          <button
            class="btn btn-sm btn-gdocs"
            data-action="export-gdocs"
            ${!hasDoc || state.gdocsExporting ? "disabled" : ""}
            aria-expanded="${state.gdocsMenuOpen}"
            title="Export styled document to Google Docs (preserves Headings H1–H6, bold, italic, lists, tables, code &amp; links)"
          >
            ${ICONS.googleDocs}
            <span>${state.gdocsExporting ? "Exporting…" : "Google Docs"}</span>
          </button>
          ${gdocsPopoverHtml}
        </div>

        <div class="more-menu-wrap">
          <button
            class="btn btn-ghost btn-icon"
            data-action="toggle-more-menu"
            aria-label="More document options"
            aria-expanded="${state.moreMenuOpen}"
            title="Polish Full Document, Scorecard, Undo, Export, Settings"
          >
            ${ICONS.more}
          </button>
          ${moreMenuHtml}
        </div>
      </div>
    `;

  const titleInput = dom.toolbarEl.querySelector<HTMLInputElement>(".doc-title-input");
  titleInput?.addEventListener("input", () => {
    state.title = titleInput.value;
  });

  dom.toolbarEl
    .querySelector('[data-action="toggle-style-menu"]')
    ?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      state.moreMenuOpen = false;
      state.gdocsMenuOpen = false;
      state.styleMenuOpen = !state.styleMenuOpen;
      render.renderToolbar();
    });

  dom.toolbarEl
    .querySelector('[data-action="close-style-menu"]')
    ?.addEventListener("click", () => {
      state.styleMenuOpen = false;
      render.renderToolbar();
    });

  const toolbarAudSelect = dom.toolbarEl.querySelector<HTMLSelectElement>(
    "#toolbar-audience-select",
  );
  toolbarAudSelect?.addEventListener("change", () => {
    if (toolbarAudSelect.value === ADD_CUSTOM_AUDIENCE_VALUE) {
      state.styleMenuOpen = false;
      state.inspectorTab = "voice";
      state.addingCustomAudienceFor = "voice";
      state.customAudienceDraft = "";
      state.narrowPane = "inspector";
      dom.workspaceEl.dataset.activePane = "inspector";
      render.renderToolbar();
      render.renderInspector();
      if (!state.voiceProfile && !state.voiceLoading) {
        void actions.refreshVoiceProfile();
      }
      requestAnimationFrame(() => {
        dom.inspectorScrollEl.querySelector<HTMLInputElement>("#custom-audience-input")?.focus();
      });
      return;
    }
    state.audience = actions.resolveAudienceValue(toolbarAudSelect.value);
    state.audienceTouchedByUser = true;
    state.styleMenuOpen = false;
    render.renderToolbar();
    render.renderInspector();
  });

  dom.toolbarEl.querySelectorAll<HTMLButtonElement>("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextView = btn.dataset.view as ViewMode;
      if (!nextView) return;
      const hasText = state.markdown.trim().length > 0;
      if (nextView === "rendered" && hasText && state.emptyCanvasActive) {
        actions.exitEmptyCanvasToHighlightView(false);
        return;
      }
      if (nextView !== "rendered") {
        state.emptyCanvasActive = false;
      }
      if (nextView !== state.viewMode) {
        state.viewMode = nextView;
        actions.updateWorkspaceWidthClass();
        render.renderToolbar();
        render.renderCanvasLayout();
        if (nextView !== "markdown") render.renderCanvasPaper();
      }
    });
  });

  dom.toolbarEl
    .querySelector('[data-action="toggle-more-menu"]')
    ?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      state.gdocsMenuOpen = false;
      state.styleMenuOpen = false;
      state.moreMenuOpen = !state.moreMenuOpen;
      render.renderToolbar();
    });

  dom.toolbarEl.querySelector('[data-action="export-gdocs"]')?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    state.moreMenuOpen = false;
    state.styleMenuOpen = false;
    if (state.gdocsMenuOpen) {
      state.gdocsMenuOpen = false;
      render.renderToolbar();
      return;
    }
    void actions.handleExportToGoogleDocs();
  });

  dom.toolbarEl.querySelector('[data-action="export-gdocs-menu"]')?.addEventListener("click", () => {
    state.moreMenuOpen = false;
    void actions.handleExportToGoogleDocs();
  });

  dom.toolbarEl
    .querySelector('[data-action="close-gdocs-menu"]')
    ?.addEventListener("click", () => {
      state.gdocsMenuOpen = false;
      render.renderToolbar();
    });

  dom.toolbarEl.querySelector('[data-action="gdocs-open-doc"]')?.addEventListener("click", () => {
    if (state.gdocsExportUrl) {
      void bridge.openExternalUrl(state.gdocsExportUrl);
    }
  });

  dom.toolbarEl
    .querySelector('[data-action="gdocs-retry-export"]')
    ?.addEventListener("click", () => {
      void actions.handleExportToGoogleDocs();
    });

  dom.toolbarEl.querySelectorAll('[data-action="export-docx"]').forEach((btn) => {
    btn.addEventListener("click", () => {
      state.moreMenuOpen = false;
      state.gdocsMenuOpen = false;
      render.renderToolbar();
      void actions.handleDownloadGoogleDocsDocx();
    });
  });

  dom.toolbarEl.querySelectorAll('[data-action="open-voice"]').forEach((btn) => {
    btn.addEventListener("click", () => {
      state.moreMenuOpen = false;
      state.styleMenuOpen = false;
      state.inspectorTab = "voice";
      state.narrowPane = "inspector";
      dom.workspaceEl.dataset.activePane = "inspector";
      actions.updateWorkspaceWidthClass();
      render.renderToolbar();
      render.renderMobileTabs();
      render.renderInspector();
      if (!state.voiceProfile && !state.voiceLoading) {
        void actions.refreshVoiceProfile();
      }
    });
  });

  dom.toolbarEl.querySelectorAll('[data-action="polish-doc"]').forEach((btn) => {
    btn.addEventListener("click", () => {
      state.moreMenuOpen = false;
      render.renderToolbar();
      void actions.runPolishFullDocument();
    });
  });

  dom.toolbarEl.querySelector('[data-action="open-scorecard"]')?.addEventListener("click", () => {
    state.moreMenuOpen = false;
    void actions.openScorecardModal();
  });

  dom.toolbarEl.querySelector('[data-action="undo"]')?.addEventListener("click", () => {
    state.moreMenuOpen = false;
    actions.performUndo();
  });

  dom.toolbarEl.querySelector('[data-action="copy-md"]')?.addEventListener("click", () => {
    state.moreMenuOpen = false;
    render.renderToolbar();
    void actions.copyTextToClipboard(state.markdown, "Copied polished Markdown to clipboard");
  });

  dom.toolbarEl.querySelector('[data-action="export-md"]')?.addEventListener("click", () => {
    state.moreMenuOpen = false;
    render.renderToolbar();
    void bridge.exportMarkdownFile("readout-polished.md", state.markdown);
    actions.showToast("Downloaded readout-polished.md");
  });

  dom.toolbarEl.querySelector('[data-action="import-md"]')?.addEventListener("click", () => {
    state.moreMenuOpen = false;
    render.renderToolbar();
    dom.fileInputEl.value = "";
    dom.fileInputEl.click();
  });

  dom.toolbarEl.querySelectorAll('[data-action="open-settings"]').forEach((btn) => {
    btn.addEventListener("click", () => {
      state.moreMenuOpen = false;
      state.settingsOpen = !state.settingsOpen;
      render.renderToolbar();
      render.renderSettingsPopover();
    });
  });
}

export function renderMobileTabs(ctx: AppContext): void {
  const { state, dom, actions, render } = ctx;
  const suggestionsCount = actions.getAllSuggestions().length;
  let inspectorLabel = "Suggestions";
  if (state.inspectorTab === "voice") {
    inspectorLabel = "My Voice";
  } else if (state.inspectorTab === "document") {
    inspectorLabel = "Full Rewrite";
  } else if (state.selection) {
    inspectorLabel = `Passage · ${state.selection.granularity}`;
  } else if (suggestionsCount > 0) {
    inspectorLabel = `Suggestions (${suggestionsCount})`;
  } else {
    inspectorLabel = "Suggestions";
  }

  dom.mobileTabsEl.innerHTML = `
      <div class="mobile-pane-seg" role="tablist" aria-label="Pane view">
        <button class="mobile-pane-tab ${state.narrowPane === "canvas" ? "active" : ""}" data-pane="canvas" role="tab" aria-selected="${state.narrowPane === "canvas"}">
          Document
        </button>
        <button class="mobile-pane-tab ${state.narrowPane === "inspector" ? "active" : ""}" data-pane="inspector" role="tab" aria-selected="${state.narrowPane === "inspector"}">
          ${escapeHtml(inspectorLabel)}
        </button>
      </div>
    `;

  dom.mobileTabsEl.querySelectorAll<HTMLButtonElement>("[data-pane]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.narrowPane = btn.dataset.pane as NarrowPane;
      dom.workspaceEl.dataset.activePane = state.narrowPane;
      render.renderMobileTabs();
    });
  });
}

export function renderReadoutBar(ctx: AppContext): void {
  const { state, dom, actions, render } = ctx;
  const hasDoc = state.markdown.trim().length > 0;
  if (!hasDoc || actions.isShowingEmptyCanvas()) {
    dom.readoutBarEl.className = "doc-readout-bar is-empty";
    dom.readoutBarEl.innerHTML = "";
    return;
  }

  dom.readoutBarEl.className = "doc-readout-bar";
  const insp = state.inspection;
  const totalWords = insp?.total_words ?? countWords(state.markdown);
  const edits = state.sessionStats.editsAccepted;
  const allSuggestions = actions.getAllSuggestions();
  const hasHigh = allSuggestions.some((s) => s.severity === "high");

  const voiceScore = insp ? deriveVoiceScore(insp) : null;
  const voiceHtml =
    voiceScore !== null
      ? `<span class="readout-metric-item readout-voice-score" title="Directness and clarity of prose (0–100)">Voice <strong>${voiceScore}/100</strong></span>`
      : `<span class="readout-metric-item">${state.inspectLoading ? "Scoring…" : "Voice —"}</span>`;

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
    state.undoStack.length > 0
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
          state.sourceKind === "chat"
            ? "Routed from chat · highlight any passage to refine"
            : "Highlight any passage to refine"
        }</span>`;

  const hasLiveChanges = Boolean(state.selectionResult || state.docResult);
  const inlineToggleHtml = hasLiveChanges
    ? `
        <span class="readout-metric-sep" aria-hidden="true"></span>
        <button type="button" class="readout-inline-toggle ${state.showDocInlineChanges ? "is-on" : ""}" data-action="toggle-doc-inline-changes" title="Show or hide color-coded changes right inside the document">
          <span>${state.showDocInlineChanges ? "● Inline changes on" : "○ Inline changes off"}</span>
        </button>
      `
    : "";

  dom.readoutBarEl.innerHTML = `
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

  dom.readoutBarEl
    .querySelector('[data-action="toggle-doc-inline-changes"]')
    ?.addEventListener("click", () => {
      state.showDocInlineChanges = !state.showDocInlineChanges;
      render.renderReadoutBar();
      render.renderCanvasPaper();
    });

  dom.readoutBarEl.querySelector('[data-action="bar-suggestions"]')?.addEventListener("click", () => {
    state.selection = null;
    state.selectionResult = null;
    state.floatingPill = null;
    state.inspectorTab = "refine";
    state.narrowPane = "inspector";
    dom.workspaceEl.dataset.activePane = "inspector";
    actions.updateWorkspaceWidthClass();
    render.renderCanvasPaper();
    render.renderNarrowSelectionBar();
    render.renderFloatingPill();
    render.renderToolbar();
    render.renderMobileTabs();
    render.renderInspector();
  });

  dom.readoutBarEl.querySelector('[data-action="bar-undo"]')?.addEventListener("click", () => {
    actions.performUndo();
  });

  dom.readoutBarEl.querySelector('[data-action="bar-scorecard"]')?.addEventListener("click", () => {
    void actions.openScorecardModal();
  });
}
