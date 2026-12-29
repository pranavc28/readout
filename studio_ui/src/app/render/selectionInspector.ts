import { computeWordDiff, escapeHtml } from "../../diff";
import { ICONS } from "../../icons";
import { countWords, renderInlineMarkdownHtml, renderInlineSnippetHtml } from "../../markdown";
import type {
  ActiveSelection,
  AdapterId,
  CandidateResult,
  SelectionPolishMode,
} from "../../types";
import type { AppContext } from "../context";
import {
  adapterLabel,
  formatDiffDeltaLabel,
  formatWordDelta,
  hasMeaningfulChange,
  orderedCandidates,
} from "../helpers";
import {
  ADD_CUSTOM_AUDIENCE_VALUE,
  EDITORIAL_MODE_META,
  type CandidateViewMode,
  type EnrichedSuggestion,
} from "../state";
import { bindSuggestionCardEvents } from "./suggestionsInspector";
import { bindAudienceDefaultsAndCustomEvents } from "./voiceInspector";

function formatSelectionContextTag(ctx: AppContext, sel: ActiveSelection): string {
  const heading =
    ctx.state.activeSuggestionHeading ||
    (sel.secIdx !== undefined
      ? ctx.parsed.sections.find((s) => s.secIdx === sel.secIdx)?.heading
      : ctx.parsed.sections.find(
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

export function buildCandidateCardHtml(opts: {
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

export function renderSelectionInspector(ctx: AppContext): void {
  const { state, dom, actions } = ctx;
  const sel = state.selection;
  const busy = state.polishingSelection || state.polishingDoc;
  const allSuggestions = actions.getAllSuggestions();
  const hasHighSuggestions = allSuggestions.some((s) => s.severity === "high");

  const errorHtml = state.errorBanner
    ? `
        <div class="decision-banner error">
          <div class="decision-banner-head">
            <span>Rewrite request failed</span>
            <button class="btn btn-ghost btn-sm" data-action="dismiss-error">✕</button>
          </div>
          <div class="decision-banner-reason">${escapeHtml(state.errorBanner)}</div>
        </div>
      `
    : "";

  if (!sel) {
    dom.inspectorScrollEl.innerHTML = `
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
    bindSelectionInspectorEvents(ctx, allSuggestions);
    return;
  }

  const selWords = countWords(sel.text);
  const contextTag = formatSelectionContextTag(ctx, sel);
  const isSentenceScope =
    sel.granularity === "sentence" ||
    sel.granularity === "phrase" ||
    sel.granularity === "excerpt";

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
            !state.selectionResult && !state.polishingSelection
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
  if (state.selectionResult) {
    const res = state.selectionResult;
    const entries = orderedCandidates(res.candidates);
    const activeId: AdapterId = res.candidates[state.narrowActiveCandidate]
      ? state.narrowActiveCandidate
      : (res.auto_winner ?? entries[0]?.[0] ?? "v3_champion");
    const activeCand = res.candidates[activeId] ?? entries[0]?.[1];
    const diff = activeCand ? computeWordDiff(res.selection, activeCand.markdown) : null;
    const hasDiff = Boolean(activeCand && hasMeaningfulChange(res.selection, activeCand.markdown));
    const hasCrisp = Boolean(res.candidates.ai_deslop);
    const hasSteady = Boolean(res.candidates.v3_champion);
    const hasNoteText = state.userGuidance.trim().length > 0;

    const sev = state.activeSuggestionSeverity;
    const sevDotHtml = sev ? `<span class="sev-dot sev-${sev}" aria-hidden="true"></span>` : "";
    const cardTitle = state.activeSuggestionCueTitle || "Suggested Rewrite";
    const cardDetail = state.activeSuggestionDetail;

    const verifiedBadgeHtml = activeCand
      ? `<span class="pill-badge ${activeCand.det_pass ? "clean" : "danger"}">${activeCand.det_pass ? `${ICONS.verified}<span>Verified</span>` : "Check"}</span>`
      : "";

    const hasBothTakes = hasCrisp && hasSteady;
    const quietEscapeHtml = hasBothTakes
      ? `
        <div class="quiet-escape-row has-top-border">
          <span class="review-control-label">Compare</span>
          <div class="quiet-escape-links" role="group" aria-label="Switch rewrite intensity">
            <button
              type="button"
              class="quiet-escape-link ${activeId === "v3_champion" ? "is-current" : ""}"
              data-review-take="v3_champion"
              ${busy ? "disabled" : ""}
            >Light Edit</button>
            <span class="quiet-escape-sep" aria-hidden="true">·</span>
            <button
              type="button"
              class="quiet-escape-link ${activeId === "ai_deslop" ? "is-current" : ""}"
              data-review-take="ai_deslop"
              ${busy ? "disabled" : ""}
            >Full Rewrite</button>
          </div>
        </div>
      `
      : !hasCrisp
        ? `
          <div class="quiet-escape-row has-top-border">
            <span class="quiet-escape-hint">Want a bolder edit?</span>
            <button
              type="button"
              class="btn btn-ghost btn-xs quiet-escape-btn"
              data-review-take="ai_deslop"
              ${busy ? "disabled" : ""}
            >↻ Stronger rewrite</button>
          </div>
        `
        : `
          <div class="quiet-escape-row has-top-border">
            <span class="quiet-escape-hint">Want a lighter touch?</span>
            <button
              type="button"
              class="btn btn-ghost btn-xs quiet-escape-btn"
              data-review-take="v3_champion"
              ${busy ? "disabled" : ""}
            >↻ Lighter edit</button>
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
                <span class="review-control-label">${escapeHtml(adapterLabel(activeId))} · ${hasDiff ? escapeHtml(formatDiffDeltaLabel(res.selection, activeCand.markdown, diff)) : "No changes"}</span>
                <div class="segmented" role="tablist" aria-label="Diff or preview">
                  <button type="button" class="segmented-btn ${state.selectionResultView === "diff" ? "active" : ""}" data-sel-res-view="diff">Diff</button>
                  <button type="button" class="segmented-btn ${state.selectionResultView === "clean" ? "active" : ""}" data-sel-res-view="clean">After</button>
                </div>
              </div>
              <div class="mobile-mirror-body ${state.selectionResultView === "diff" ? "diff-surface" : "clean-prose-surface"}">
                ${
                  state.selectionResultView === "diff"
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
          ${scopeRowHtml}
          ${quietEscapeHtml}
        </section>
      `;

    const customizeOpen = state.customizeOpen || hasNoteText;
    const customizeSectionHtml = `
        <details class="customize-disclosure" ${customizeOpen ? "open" : ""}>
          <summary class="customize-disclosure-summary">
            <span>Add custom direction…</span>
            ${hasNoteText ? `<span class="btn-badge tab-badge-brand">Note</span>` : `<span class="customize-taste-opt">Optional</span>`}
          </summary>
          <div class="customize-disclosure-body">
            <div class="customize-taste-head">
              <span class="customize-taste-title">Tell Readout what to change</span>
              ${
                hasNoteText
                  ? `<button type="button" class="btn btn-ghost btn-sm" data-action="clear-taste">Reset</button>`
                  : ""
              }
            </div>
            <textarea
              id="taste-guidance-input"
              class="taste-textarea taste-textarea-secondary"
              rows="3"
              placeholder="e.g., Cut hedging, keep the p99 latency figure, or split into two short sentences…"
              aria-label="Tell Readout what to change instead"
            >${escapeHtml(state.userGuidance)}</textarea>
            <div class="customize-taste-foot">
              <button
                type="button"
                class="btn btn-primary btn-sm customize-rerun-btn"
                data-action="rewrite-with-note"
                ${busy ? "disabled" : ""}
              >
                ${
                  state.polishingSelection
                    ? `<span class="spinner"></span><span>Re-suggesting… <span class="elapsed-timer">${state.elapsedSeconds.toFixed(1)}s</span></span>`
                    : `<span>✦ Re-suggest Edit</span>`
                }
              </button>
            </div>
          </div>
        </details>
      `;

    dom.inspectorScrollEl.innerHTML = `
        ${backBarHtml}
        ${errorHtml}
        ${activeSuggestionCardHtml}
        ${mobileMirrorHtml}
        ${customizeSectionHtml}
      `;
    bindSelectionInspectorEvents(ctx, allSuggestions);
    return;
  }

  // =====================================================================
  // GENERATING STATE: Inkling is actively rewriting the selection
  // =====================================================================
  if (state.polishingSelection) {
    dom.inspectorScrollEl.innerHTML = `
        ${backBarHtml}
        ${errorHtml}
        <section class="active-review-card review-loading-card" aria-label="Generating rewrite">
          <div class="review-loading-row">
            <span class="spinner spinner-dark"></span>
            <span>Tightening passage… <span class="elapsed-timer">${state.elapsedSeconds.toFixed(1)}s</span></span>
          </div>
          <p class="settings-note">Inline diff will appear directly on this passage in the document.</p>
        </section>
      `;
    bindSelectionInspectorEvents(ctx, allSuggestions);
    return;
  }

  // =====================================================================
  // STATE 3: Manual Text Highlight (Stitch Screen 3 — Single-CTA Refine)
  // =====================================================================
  const hasNoteText = state.userGuidance.trim().length > 0;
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
        >${escapeHtml(state.userGuidance)}</textarea>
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

  dom.inspectorScrollEl.innerHTML = `
      ${backBarHtml}
      ${errorHtml}
      ${selectedPassageCardHtml}
      ${optionalTasteHtml}
      ${singleCtaHtml}
    `;
  bindSelectionInspectorEvents(ctx, allSuggestions);
}

async function handleSaveTasteNoteNow(ctx: AppContext): Promise<void> {
  const clean = ctx.state.userGuidance.trim();
  if (!clean) return;
  const ok = await ctx.actions.saveTasteNoteToVoice(clean, "preference");
  if (ok) {
    ctx.state.saveNoteToVoice = false;
    ctx.actions.showToast("Saved taste note to voice.md");
  }
}

function bindSelectionInspectorEvents(ctx: AppContext, allSuggestions: EnrichedSuggestion[]): void {
  const { state, dom, actions, render } = ctx;
  const suggestionMap = new Map<string, EnrichedSuggestion>();
  for (const s of allSuggestions) {
    suggestionMap.set(s.id, s);
  }

  dom.inspectorScrollEl
    .querySelector('[data-action="view-all-suggestions"]')
    ?.addEventListener("click", () => {
      state.addingCustomAudienceFor = null;
      state.activeSuggestionCueTitle = null;
      actions.setActiveSelection(null, null);
    });

  dom.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-panel-scope]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextScope = btn.dataset.panelScope as "sentence" | "paragraph" | "section";
      if (!nextScope || state.polishingSelection) return;
      const hadResult = Boolean(state.selectionResult);
      const prevStart = state.selection?.startOffset;
      const prevEnd = state.selection?.endOffset;
      actions.expandSelectionTo(nextScope);
      const changed =
        state.selection?.startOffset !== prevStart || state.selection?.endOffset !== prevEnd;
      if (hadResult && changed) {
        void actions.runPolishSelection();
      }
    });
  });

  bindSuggestionCardEvents(ctx, suggestionMap);

  dom.inspectorScrollEl
    .querySelector('[data-action="clear-selection"]')
    ?.addEventListener("click", () => {
      actions.setActiveSelection(null, null);
    });

  dom.inspectorScrollEl
    .querySelector('[data-action="dismiss-active-suggestion"]')
    ?.addEventListener("click", () => {
      if (state.activeSuggestionId) {
        actions.dismissSuggestion(state.activeSuggestionId);
        return;
      }
      actions.setActiveSelection(null, null);
    });

  dom.inspectorScrollEl
    .querySelector('[data-action="toggle-use-voice"]')
    ?.addEventListener("click", () => {
      state.useVoiceProfile = !state.useVoiceProfile;
      render.renderInspector();
    });

  dom.inspectorScrollEl
    .querySelector('[data-action="open-voice-from-refine"]')
    ?.addEventListener("click", () => {
      state.inspectorTab = "voice";
      render.renderToolbar();
      render.renderInspector();
      if (!state.voiceProfile && !state.voiceLoading) {
        void actions.refreshVoiceProfile();
      }
    });

  const customizeDisclosure =
    dom.inspectorScrollEl.querySelector<HTMLDetailsElement>("details.customize-disclosure");
  customizeDisclosure?.addEventListener("toggle", () => {
    state.customizeOpen = customizeDisclosure.open;
  });

  const tasteInput =
    dom.inspectorScrollEl.querySelector<HTMLTextAreaElement>("#taste-guidance-input");
  const saveVoiceCheckbox =
    dom.inspectorScrollEl.querySelector<HTMLInputElement>("#save-voice-checkbox");

  tasteInput?.addEventListener("input", () => {
    const hadText = state.userGuidance.trim().length > 0;
    state.userGuidance = tasteInput.value;
    const hasText = state.userGuidance.trim().length > 0;
    if (!hasText) {
      state.saveNoteToVoice = false;
    }
    if (saveVoiceCheckbox) {
      saveVoiceCheckbox.disabled = !hasText;
      if (!hasText) saveVoiceCheckbox.checked = false;
    }
    // Show/hide Save now button dynamically without disrupting typing focus
    if (hadText !== hasText) {
      const row = dom.inspectorScrollEl.querySelector<HTMLElement>(".save-voice-row");
      if (row) {
        const existingBtn = row.querySelector('[data-action="save-note-now"]');
        if (hasText && !existingBtn) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "btn btn-ghost btn-sm";
          btn.dataset.action = "save-note-now";
          btn.textContent = "Save now";
          btn.addEventListener("click", () => {
            void handleSaveTasteNoteNow(ctx);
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
      if (state.selectionResult) {
        const activeId: AdapterId = state.selectionResult.candidates[state.narrowActiveCandidate]
          ? state.narrowActiveCandidate
          : "v3_champion";
        void actions.runPolishSelection(activeId);
      } else {
        void actions.runPolishSelection();
      }
    }
  });

  dom.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-review-take]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetTake = btn.dataset.reviewTake as AdapterId;
      const res = state.selectionResult;
      if (!targetTake || !res || state.polishingSelection || state.polishingDoc) return;
      if (res.candidates[targetTake]) {
        state.narrowActiveCandidate = targetTake;
        render.renderCanvasPaper();
        render.renderInspector();
        return;
      }
      if (targetTake === "ai_deslop") {
        void actions.runTryStrongerRewrite();
      } else {
        void actions.runPolishSelection("v3_champion");
      }
    });
  });

  dom.inspectorScrollEl
    .querySelector('[data-action="rewrite-with-note"]')
    ?.addEventListener("click", () => {
      const hasNote = state.userGuidance.trim().length > 0;
      const activeId: AdapterId = state.selectionResult?.candidates[state.narrowActiveCandidate]
        ? state.narrowActiveCandidate
        : "v3_champion";
      if (!hasNote && activeId === "v3_champion" && !state.selectionResult?.candidates.ai_deslop) {
        void actions.runTryStrongerRewrite();
        return;
      }
      void actions.runPolishSelection(activeId);
    });

  saveVoiceCheckbox?.addEventListener("change", () => {
    state.saveNoteToVoice = saveVoiceCheckbox.checked;
  });

  dom.inspectorScrollEl
    .querySelector('[data-action="save-note-now"]')
    ?.addEventListener("click", () => {
      void handleSaveTasteNoteNow(ctx);
    });

  dom.inspectorScrollEl
    .querySelector('[data-action="clear-taste"]')
    ?.addEventListener("click", () => {
      state.userGuidance = "";
      state.saveNoteToVoice = false;
      state.selectedPresets.clear();
      render.renderInspector();
    });

  dom.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-preset]").forEach((chip) => {
    chip.addEventListener("click", () => {
      const preset = chip.dataset.preset ?? "";
      if (!preset) return;
      if (state.selectedPresets.has(preset)) {
        state.selectedPresets.delete(preset);
        chip.classList.remove("active");
      } else {
        state.selectedPresets.add(preset);
        chip.classList.add("active");
      }
    });
  });

  const audSelect = dom.inspectorScrollEl.querySelector<HTMLSelectElement>("#audience-select");
  audSelect?.addEventListener("change", () => {
    if (audSelect.value === ADD_CUSTOM_AUDIENCE_VALUE) {
      state.addingCustomAudienceFor = "refine";
      state.customAudienceDraft = "";
      render.renderInspector();
      requestAnimationFrame(() => {
        dom.inspectorScrollEl.querySelector<HTMLInputElement>("#custom-audience-input")?.focus();
      });
      return;
    }
    state.audience = audSelect.value;
    state.audienceTouchedByUser = true;
    state.addingCustomAudienceFor = null;
    render.renderInspector();
  });

  bindAudienceDefaultsAndCustomEvents(ctx, "refine");

  const modeSelect = dom.inspectorScrollEl.querySelector<HTMLSelectElement>("#mode-select");
  modeSelect?.addEventListener("change", () => {
    state.selectionMode = modeSelect.value as SelectionPolishMode;
  });

  const ctxCheckbox = dom.inspectorScrollEl.querySelector<HTMLInputElement>("#context-checkbox");
  ctxCheckbox?.addEventListener("change", () => {
    state.includeContext = ctxCheckbox.checked;
  });

  dom.inspectorScrollEl
    .querySelector('[data-action="run-polish-selection"]')
    ?.addEventListener("click", () => {
      void actions.runPolishSelection();
    });

  dom.inspectorScrollEl
    .querySelector('[data-action="dismiss-error"]')
    ?.addEventListener("click", () => {
      state.errorBanner = null;
      render.renderInspector();
    });

  dom.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-sel-res-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectionResultView = btn.dataset.selResView as CandidateViewMode;
      render.renderCanvasPaper();
      render.renderInspector();
    });
  });

  dom.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-narrow-cand]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.narrowActiveCandidate = btn.dataset.narrowCand as AdapterId;
      render.renderCanvasPaper();
      render.renderInspector();
    });
  });

  dom.inspectorScrollEl.querySelectorAll<HTMLElement>("[data-preview-take]").forEach((card) => {
    card.addEventListener("click", (ev) => {
      const targetEl = ev.target as HTMLElement | null;
      if (targetEl?.closest("button, a, input")) return;
      const id = card.dataset.previewTake as AdapterId;
      if (id && id !== state.narrowActiveCandidate) {
        state.narrowActiveCandidate = id;
        render.renderCanvasPaper();
      }
    });
  });

  dom.inspectorScrollEl.querySelector("[data-try-stronger]")?.addEventListener("click", () => {
    void actions.runTryStrongerRewrite();
  });

  dom.inspectorScrollEl
    .querySelectorAll<HTMLButtonElement>("[data-accept-selection]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        actions.acceptSelectionCandidate(btn.dataset.acceptSelection as AdapterId);
      });
    });

  dom.inspectorScrollEl
    .querySelectorAll<HTMLButtonElement>('[data-action="refine-again"]')
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        const drawer = dom.inspectorScrollEl.querySelector<HTMLDetailsElement>(
          "details.taste-notes-drawer",
        );
        if (drawer) drawer.open = true;
        const ta =
          dom.inspectorScrollEl.querySelector<HTMLTextAreaElement>("#taste-guidance-input");
        ta?.scrollIntoView({ behavior: "smooth", block: "center" });
        ta?.focus();
      });
    });
}
