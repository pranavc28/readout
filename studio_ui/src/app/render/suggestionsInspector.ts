import { escapeHtml } from "../../diff";
import { ICONS } from "../../icons";
import { normalizeHeadingKey, renderInlineSnippetHtml } from "../../markdown";
import type { AppContext } from "../context";
import { deriveVoiceScore } from "../helpers";
import {
  SEVERITY_LABELS,
  SEVERITY_ORDER,
  type EnrichedSuggestion,
  type SeverityFilter,
  type SuggestionsFilter,
} from "../state";

export function buildSuggestionCardHtml(
  ctx: AppContext,
  s: EnrichedSuggestion,
  flash = false,
  isTop = false,
  showCheckbox = true,
): string {
  const { state, actions } = ctx;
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
  const isChecked = !state.deselectedSuggestionIds.has(s.id);
  const isHovered = state.hoveredSuggestionId === s.id;
  const btnClass =
    isTop || s.severity === "high" ? "btn btn-primary btn-sm" : "btn btn-subtle-primary btn-sm";
  const busy = state.applyingBatch || state.polishingDoc || state.polishingSelection;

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
  const isExpanded = state.expandedExcerptIds.has(s.id);
  const displayExcerpt =
    isLongExcerpt && !isExpanded
      ? `${rawExcerpt.slice(0, 200).replace(/\s+\S*$/, "").trim()}…`
      : rawExcerpt;

  const isReady = actions.isSuggestionPrefetched(s.id);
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

export function bindSuggestionCardEvents(
  ctx: AppContext,
  suggestionMap: Map<string, EnrichedSuggestion>,
): void {
  const { state, dom, actions, render } = ctx;

  dom.inspectorScrollEl.querySelectorAll<HTMLElement>("[data-suggestion-card-id]").forEach((card) => {
    const id = card.dataset.suggestionCardId ?? "";
    const item = suggestionMap.get(id) ?? null;
    card.addEventListener("mouseenter", () => {
      if (item) actions.setHoveredSuggestion(item);
    });
    card.addEventListener("mouseleave", () => {
      if (state.hoveredSuggestionId === id) {
        actions.setHoveredSuggestion(null);
      }
    });
    card.addEventListener("focusin", () => {
      if (item) actions.setHoveredSuggestion(item);
    });
    card.addEventListener("focusout", (ev) => {
      const next = ev.relatedTarget as Node | null;
      if (!next || !card.contains(next)) {
        if (state.hoveredSuggestionId === id) {
          actions.setHoveredSuggestion(null);
        }
      }
    });
    card.addEventListener("click", (ev) => {
      const targetEl = ev.target as HTMLElement | null;
      if (targetEl?.closest("button, input, label, a")) return;
      if (item) {
        actions.setHoveredSuggestion(item);
        actions.scrollDocumentToSuggestion(item);
      }
    });
  });

  dom.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-toggle-excerpt]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const id = btn.dataset.toggleExcerpt ?? "";
      if (!id) return;
      if (state.expandedExcerptIds.has(id)) {
        state.expandedExcerptIds.delete(id);
      } else {
        state.expandedExcerptIds.add(id);
      }
      render.renderSuggestionsInspector();
    });
  });

  dom.inspectorScrollEl.querySelectorAll<HTMLInputElement>("[data-select-sug-id]").forEach((chk) => {
    chk.addEventListener("click", (ev) => ev.stopPropagation());
    chk.addEventListener("change", () => {
      const id = chk.dataset.selectSugId ?? "";
      if (!id) return;
      if (chk.checked) {
        state.deselectedSuggestionIds.delete(id);
      } else {
        state.deselectedSuggestionIds.add(id);
      }
      render.renderSuggestionsInspector();
    });
  });

  dom.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-dismiss-id]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const id = btn.dataset.dismissId ?? "";
      if (id) actions.dismissSuggestion(id);
    });
  });

  dom.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-tighten-id]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const id = btn.dataset.tightenId ?? "";
      const target = suggestionMap.get(id);
      if (target) {
        actions.setHoveredSuggestion(null);
        actions.highlightAndTightenSuggestion(target);
      }
    });
  });
}

export function renderSuggestionsInspector(ctx: AppContext): void {
  const { state, dom, actions, render } = ctx;
  const hasDoc = state.markdown.trim().length > 0;
  if (!hasDoc) {
    dom.inspectorScrollEl.innerHTML = `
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

  const allSuggestions = actions.getAllSuggestions();
  const dismissedCount = actions.getDismissedSuggestionsCount();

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

  if (state.inspectLoading && allSuggestions.length === 0) {
    dom.inspectorScrollEl.innerHTML = `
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
    dom.inspectorScrollEl.innerHTML = `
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
    dom.inspectorScrollEl
      .querySelector('[data-action="restore-dismissed"]')
      ?.addEventListener("click", () => {
        actions.restoreDismissedSuggestions();
      });
    return;
  }

  const highCount = allSuggestions.filter((s) => s.severity === "high").length;
  const mediumCount = allSuggestions.filter((s) => s.severity === "medium").length;
  const lowCount = allSuggestions.filter((s) => s.severity === "low").length;

  const selectMode = state.batchSelectMode;
  const activeSevFilter: SeverityFilter = selectMode ? state.suggestionsSeverityFilter : "all";

  const sevScoped =
    activeSevFilter === "all"
      ? allSuggestions
      : allSuggestions.filter((s) => s.severity === activeSevFilter);

  const agentCount = sevScoped.filter((s) => s.isAgent).length;
  const clarityCount = sevScoped.length - agentCount;

  const activeFilter: SuggestionsFilter = !selectMode
    ? "all"
    : state.suggestionsFilter === "agent" && agentCount === 0
      ? "all"
      : state.suggestionsFilter === "clarity" && clarityCount === 0
        ? "all"
        : state.suggestionsFilter;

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
    (s) => !state.deselectedSuggestionIds.has(s.id),
  );
  const allSelected =
    filteredSuggestions.length > 0 && selectedFiltered.length === filteredSuggestions.length;
  const busy = state.applyingBatch || state.polishingDoc || state.polishingSelection;
  const prog = state.batchProgress;

  const selectCountLabel = allSelected
    ? `All ${filteredSuggestions.length} selected`
    : `${selectedFiltered.length} of ${filteredSuggestions.length} selected`;

  const batchPct =
    prog && prog.total > 0 ? Math.min(100, Math.round((prog.done / prog.total) * 100)) : 0;
  const stopLabel = prog && prog.applied > 0 ? `■ Stop &amp; Keep ${prog.applied}` : "■ Stop";
  const batchProgressHeadline = prog
    ? prog.suggestions > 0 && prog.suggestions !== prog.total
      ? `Tightening ${prog.suggestions} suggestion${prog.suggestions === 1 ? "" : "s"} · ${prog.done}/${prog.total} passage${prog.total === 1 ? "" : "s"}…`
      : `Tightening ${prog.done} of ${prog.total} passage${prog.total === 1 ? "" : "s"}…`
    : "Tightening passages…";

  const applyActionButtonsHtml = state.applyingBatch
    ? `
        <div class="batch-progress-panel" role="status" aria-live="polite">
          <div class="batch-progress-head">
            <span class="batch-progress-label">
              <span class="spinner spinner-dark"></span>
              <span>${batchProgressHeadline}</span>
            </span>
            <span class="batch-progress-meta">
              <span class="batch-progress-timer elapsed-timer">${state.elapsedSeconds.toFixed(1)}s</span>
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
    : !selectMode || allSelected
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
      <section class="batch-apply-bar ${selectMode ? "" : "is-calm"}" aria-label="Batch apply suggestions">
        ${
          selectMode
            ? `
              <div class="batch-apply-top">
                <label class="batch-select-all">
                  <input type="checkbox" id="batch-select-all-chk" class="suggestion-checkbox" ${allSelected ? "checked" : ""} ${busy ? "disabled" : ""} />
                  <span>Select all</span>
                  <span class="batch-select-count">${escapeHtml(selectCountLabel)}</span>
                </label>
              </div>
            `
            : ""
        }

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
        (state.flashedSuggestionId !== null && item.id === state.flashedSuggestionId) ||
        (state.flashedSuggestionSecIdx !== null && item.sec_idx === state.flashedSuggestionSecIdx) ||
        (state.flashedSuggestionHeading !== null &&
          normItemHeading === state.flashedSuggestionHeading);
      return buildSuggestionCardHtml(ctx, item, flash, idx === 0, selectMode);
    })
    .join("");

  const severityPillsHtml = `
      <div class="coaching-filters severity-filters" role="group" aria-label="Filter suggestions by priority">
        <button type="button" class="coaching-filter-pill ${activeSevFilter === "all" ? "active" : ""}" data-sev-filter="all" ${state.applyingBatch ? "disabled" : ""}>All (${allSuggestions.length})</button>
        <button type="button" class="coaching-filter-pill sev-pill-high ${activeSevFilter === "high" ? "active" : ""}" data-sev-filter="high" ${state.applyingBatch || (highCount === 0 && activeSevFilter !== "high") ? "disabled" : ""}>
          <span class="sev-dot sev-high" aria-hidden="true"></span><span>High (${highCount})</span>
        </button>
        <button type="button" class="coaching-filter-pill sev-pill-medium ${activeSevFilter === "medium" ? "active" : ""}" data-sev-filter="medium" ${state.applyingBatch || (mediumCount === 0 && activeSevFilter !== "medium") ? "disabled" : ""}>
          <span class="sev-dot sev-medium" aria-hidden="true"></span><span>Medium (${mediumCount})</span>
        </button>
        <button type="button" class="coaching-filter-pill sev-pill-low ${activeSevFilter === "low" ? "active" : ""}" data-sev-filter="low" ${state.applyingBatch || (lowCount === 0 && activeSevFilter !== "low") ? "disabled" : ""}>
          <span class="sev-dot sev-low" aria-hidden="true"></span><span>Low (${lowCount})</span>
        </button>
      </div>
    `;

  const sourcePillsHtml =
    agentCount > 0 && clarityCount > 0
      ? `
          <div class="coaching-filters source-filters" role="group" aria-label="Filter suggestions by source">
            <button type="button" class="coaching-filter-pill is-compact ${activeFilter === "all" ? "active" : ""}" data-sug-filter="all" ${state.applyingBatch ? "disabled" : ""}>All sources</button>
            <button type="button" class="coaching-filter-pill is-compact ${activeFilter === "agent" ? "active" : ""}" data-sug-filter="agent" ${state.applyingBatch ? "disabled" : ""}>Agent (${agentCount})</button>
            <button type="button" class="coaching-filter-pill is-compact ${activeFilter === "clarity" ? "active" : ""}" data-sug-filter="clarity" ${state.applyingBatch ? "disabled" : ""}>Clarity (${clarityCount})</button>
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

  const batchSummary = state.lastBatchSummary;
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
              <button type="button" class="btn btn-sm" data-action="undo-last-batch" ${state.undoStack.length === 0 ? "disabled" : ""}>
                ↺ Undo batch
              </button>
              <button type="button" class="readout-link-btn" data-action="batch-view-scorecard">
                View Scorecard →
              </button>
            </div>
          </section>
        `
      : "";

  const voiceScore = state.inspection ? deriveVoiceScore(state.inspection) : null;
  const editsCount = state.sessionStats.editsAccepted;
  const scorecardFooterHtml = `
      <button type="button" class="scorecard-rail-footer ${editsCount > 0 ? "has-edits" : ""}" data-action="rail-open-scorecard" title="View before/after Slop, Voice &amp; Clarity Scorecard">
        <span class="scorecard-rail-left">
          <span class="scorecard-rail-label">Scorecard</span>
          ${voiceScore !== null ? `<span class="scorecard-rail-metric">Voice ${voiceScore}/100</span>` : ""}
          ${editsCount > 0 ? `<span class="btn-badge">${editsCount} edit${editsCount === 1 ? "" : "s"}</span>` : ""}
        </span>
        <span class="scorecard-rail-arrow">View →</span>
      </button>
    `;

  dom.inspectorScrollEl.innerHTML = `
      ${batchSummaryBannerHtml}
      <div class="coaching-head">
        <div class="coaching-head-title-group">
          <h2 class="coaching-title">Where to Tighten</h2>
          <span class="btn-badge ${highCount > 0 ? "tab-badge-high" : "tab-badge-warn"}">${allSuggestions.length}</span>
        </div>
        <div class="coaching-head-actions">
          <button type="button" class="btn btn-ghost btn-xs ${selectMode ? "is-active-filter" : ""}" data-action="toggle-batch-select" title="Filter by priority/source or pick specific suggestions" ${state.applyingBatch ? "disabled" : ""}>
            ${selectMode ? "Done" : "Filter & Select"}
          </button>
        </div>
      </div>
      ${selectMode ? severityPillsHtml : ""}
      ${selectMode ? sourcePillsHtml : ""}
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
      ${scorecardFooterHtml}
    `;

  dom.inspectorScrollEl
    .querySelector('[data-action="toggle-batch-select"]')
    ?.addEventListener("click", () => {
      state.batchSelectMode = !state.batchSelectMode;
      if (!state.batchSelectMode) {
        state.suggestionsSeverityFilter = "all";
        state.suggestionsFilter = "all";
        render.renderCanvasPaper();
      }
      render.renderSuggestionsInspector();
    });

  dom.inspectorScrollEl
    .querySelector('[data-action="rail-open-scorecard"]')
    ?.addEventListener("click", () => {
      void actions.openScorecardModal();
    });

  const byId = new Map<string, EnrichedSuggestion>();
  for (const s of allSuggestions) {
    byId.set(s.id, s);
  }

  const selectAllChk =
    dom.inspectorScrollEl.querySelector<HTMLInputElement>("#batch-select-all-chk");
  if (selectAllChk) {
    selectAllChk.indeterminate =
      selectedFiltered.length > 0 && selectedFiltered.length < filteredSuggestions.length;
    selectAllChk.addEventListener("change", () => {
      if (selectAllChk.checked) {
        for (const s of filteredSuggestions) {
          state.deselectedSuggestionIds.delete(s.id);
        }
      } else {
        for (const s of filteredSuggestions) {
          state.deselectedSuggestionIds.add(s.id);
        }
      }
      render.renderSuggestionsInspector();
    });
  }

  dom.inspectorScrollEl
    .querySelector('[data-action="stop-batch-apply"]')
    ?.addEventListener("click", () => {
      actions.requestStopBatch();
    });

  dom.inspectorScrollEl
    .querySelector('[data-action="apply-selected-suggestions"]')
    ?.addEventListener("click", () => {
      void actions.runApplySuggestionsBatch(selectedFiltered);
    });

  dom.inspectorScrollEl
    .querySelector('[data-action="apply-all-suggestions"]')
    ?.addEventListener("click", () => {
      for (const s of filteredSuggestions) {
        state.deselectedSuggestionIds.delete(s.id);
      }
      void actions.runApplySuggestionsBatch(filteredSuggestions);
    });

  dom.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-sev-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.sevFilter as SeverityFilter;
      if (next) {
        state.suggestionsSeverityFilter = next;
        render.renderCanvasPaper();
        render.renderSuggestionsInspector();
      }
    });
  });

  dom.inspectorScrollEl
    .querySelector('[data-action="reset-sev-filter"]')
    ?.addEventListener("click", () => {
      state.suggestionsSeverityFilter = "all";
      state.suggestionsFilter = "all";
      render.renderCanvasPaper();
      render.renderSuggestionsInspector();
    });

  dom.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-sug-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.sugFilter as SuggestionsFilter;
      if (next) {
        state.suggestionsFilter = next;
        render.renderCanvasPaper();
        render.renderSuggestionsInspector();
      }
    });
  });

  dom.inspectorScrollEl
    .querySelector('[data-action="dismiss-batch-summary"]')
    ?.addEventListener("click", () => {
      if (state.lastBatchSummary) {
        state.lastBatchSummary = { ...state.lastBatchSummary, dismissed: true };
        render.renderSuggestionsInspector();
      }
    });

  dom.inspectorScrollEl
    .querySelector('[data-action="undo-last-batch"]')
    ?.addEventListener("click", () => {
      state.lastBatchSummary = null;
      actions.performUndo();
    });

  dom.inspectorScrollEl
    .querySelector('[data-action="batch-view-scorecard"]')
    ?.addEventListener("click", () => {
      void actions.openScorecardModal();
    });

  dom.inspectorScrollEl
    .querySelector('[data-action="restore-dismissed"]')
    ?.addEventListener("click", () => {
      actions.restoreDismissedSuggestions();
    });

  bindSuggestionCardEvents(ctx, byId);
}
