import { escapeHtml } from "../../diff";
import type { VoiceRuleCategory } from "../../types";
import type { AppContext } from "../context";
import {
  buildAudienceSelectOptionsHtml,
  countVoiceRules,
  findAudiencePreset,
  makeCustomAudiencePreset,
  voiceProfileContainsRule,
} from "../helpers";
import {
  ADD_CUSTOM_AUDIENCE_VALUE,
  DEFAULT_AUDIENCE_VALUE,
  type VoiceEditorMode,
} from "../state";

export function buildCustomAudienceInlineHtml(ctx: AppContext, context: "refine" | "voice"): string {
  const { state } = ctx;
  if (state.addingCustomAudienceFor !== context) return "";
  return `
      <div class="custom-audience-inline" data-custom-aud-ctx="${context}">
        <div class="custom-audience-inline-label">Add custom audience (saved to <code>voice.md</code>)</div>
        <div class="custom-audience-inline-row">
          <input
            id="custom-audience-input"
            class="field-input"
            type="text"
            value="${escapeHtml(state.customAudienceDraft)}"
            placeholder="e.g. biotech investors, law students, product managers"
            autocomplete="off"
          />
          <button type="button" class="btn btn-primary btn-sm" data-action="save-custom-audience" ${state.savingCustomAudience ? "disabled" : ""}>
            ${state.savingCustomAudience ? "Saving…" : "Save"}
          </button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="cancel-custom-audience" ${state.savingCustomAudience ? "disabled" : ""}>
            Cancel
          </button>
        </div>
      </div>
    `;
}

export function buildAudienceDefaultsHtml(
  ctx: AppContext,
  audienceValue: string,
  context: "refine" | "voice",
): string {
  const { state, actions } = ctx;
  const resolvedList = actions.getResolvedAudiences();
  const preset =
    findAudiencePreset(audienceValue, resolvedList) ??
    (audienceValue.trim() ? makeCustomAudiencePreset(audienceValue) : resolvedList[0]);
  if (!preset) return "";

  const prefs = preset.default_preferences ?? [];
  const preserve = preset.always_preserve ?? [];
  const avoid = preset.avoid ?? [];
  const isOpen =
    context === "refine" ? state.refineAudienceDefaultsOpen : state.voiceAudienceDefaultsOpen;

  const summaryText = `Style Guide · ${preset.label}`;

  const renderGroup = (
    title: string,
    items: string[],
    category: Exclude<VoiceRuleCategory, "taste_note">,
  ): string => {
    if (items.length === 0) return "";
    const rows = items
      .map((rule) => {
        const saved = voiceProfileContainsRule(state.voiceProfile, rule);
        const actionHtml = saved
          ? `<span class="aud-rule-saved">✓ In My Voice</span>`
          : `<button type="button" class="aud-copy-btn" data-copy-aud-rule="${escapeHtml(rule)}" data-copy-aud-cat="${category}" ${state.voiceSaving ? "disabled" : ""}>+ Copy to My Voice</button>`;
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

export function bindAudienceDefaultsAndCustomEvents(
  ctx: AppContext,
  context: "refine" | "voice",
): void {
  const { state, dom, actions, render } = ctx;
  const detailsEl = dom.inspectorScrollEl.querySelector<HTMLDetailsElement>(
    `details.audience-defaults[data-aud-defaults-ctx="${context}"]`,
  );
  detailsEl?.addEventListener("toggle", () => {
    if (context === "refine") {
      state.refineAudienceDefaultsOpen = detailsEl.open;
    } else {
      state.voiceAudienceDefaultsOpen = detailsEl.open;
    }
  });

  dom.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-copy-aud-rule]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const rule = btn.dataset.copyAudRule ?? "";
      const cat =
        (btn.dataset.copyAudCat as Exclude<VoiceRuleCategory, "taste_note">) || "preference";
      if (!rule) return;
      const ok = await actions.saveTasteNoteToVoice(rule, cat);
      if (ok) {
        actions.showToast("Copied rule to My Voice (voice.md)");
      }
    });
  });

  if (state.addingCustomAudienceFor === context) {
    const inputEl = dom.inspectorScrollEl.querySelector<HTMLInputElement>("#custom-audience-input");
    const submitCustom = () => {
      const val = (inputEl?.value ?? state.customAudienceDraft).trim();
      void actions.saveCustomAudience(val, context);
    };

    inputEl?.addEventListener("input", () => {
      state.customAudienceDraft = inputEl.value;
    });
    inputEl?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        submitCustom();
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        state.addingCustomAudienceFor = null;
        state.customAudienceDraft = "";
        render.renderInspector();
      }
    });

    dom.inspectorScrollEl
      .querySelector('[data-action="save-custom-audience"]')
      ?.addEventListener("click", () => {
        submitCustom();
      });

    dom.inspectorScrollEl
      .querySelector('[data-action="cancel-custom-audience"]')
      ?.addEventListener("click", () => {
        state.addingCustomAudienceFor = null;
        state.customAudienceDraft = "";
        render.renderInspector();
      });
  }
}

export function renderVoiceInspector(ctx: AppContext): void {
  const { state, dom, actions } = ctx;
  const vp = state.voiceProfile;

  if (state.voiceLoading && !vp) {
    dom.inspectorScrollEl.innerHTML = `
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
    dom.inspectorScrollEl.innerHTML = `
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
    dom.inspectorScrollEl
      .querySelector('[data-action="retry-load-voice"]')
      ?.addEventListener("click", () => {
        void actions.refreshVoiceProfile();
      });
    return;
  }

  const totalRules = countVoiceRules(vp);
  const resolvedAudiences = actions.getResolvedAudiences();
  const currentAudience = actions.resolveAudienceValue(
    vp.default_audience || DEFAULT_AUDIENCE_VALUE,
  );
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

  const errorHtml = state.voiceError
    ? `
        <div class="decision-banner error">
          <div class="decision-banner-head">
            <span>Voice profile error</span>
            <button class="btn btn-ghost btn-sm" data-action="dismiss-voice-error">✕</button>
          </div>
          <div class="decision-banner-reason">${escapeHtml(state.voiceError)}</div>
        </div>
      `
    : "";

  const renderRuleGroup = (
    title: string,
    items: string[],
    dotKind: "pref" | "preserve" | "avoid" = "pref",
  ) => {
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
  const voiceCustomAudienceInlineHtml = buildCustomAudienceInlineHtml(ctx, "voice");
  const voiceAudienceDefaultsHtml = buildAudienceDefaultsHtml(ctx, currentAudience, "voice");

  const rulesEditorBodyHtml =
    state.voiceEditorMode === "raw"
      ? `
          <textarea
            id="voice-raw-textarea"
            class="voice-md-editor"
            spellcheck="false"
            placeholder="# My Voice..."
          >${escapeHtml(state.voiceRawDraft)}</textarea>
          <div style="display:flex;justify-content:flex-end;gap:7px;margin-top:8px;">
            <button type="button" class="btn btn-sm" data-action="voice-raw-reset" ${state.voiceSaving ? "disabled" : ""}>Reset</button>
            <button type="button" class="btn btn-primary btn-sm" data-action="voice-raw-save" ${state.voiceSaving ? "disabled" : ""}>
              ${state.voiceSaving ? "Saving…" : "Save"}
            </button>
          </div>
        `
      : `
          <div class="voice-quick-add">
            <div class="voice-kind-pills" role="group" aria-label="Rule category">
              <button type="button" class="preset-chip ${state.voiceNewRuleKind === "preference" ? "active" : ""}" data-voice-kind="preference">+ Preference</button>
              <button type="button" class="preset-chip ${state.voiceNewRuleKind === "preserve" ? "active" : ""}" data-voice-kind="preserve">+ Locked</button>
              <button type="button" class="preset-chip ${state.voiceNewRuleKind === "avoid" ? "active" : ""}" data-voice-kind="avoid">+ Improve</button>
            </div>
            <div class="voice-quick-row">
              <input
                id="voice-new-rule-input"
                class="field-input"
                type="text"
                value="${escapeHtml(state.voiceNewRuleText)}"
                placeholder="${
                  state.voiceNewRuleKind === "avoid"
                    ? "e.g., Cut marketing adjectives and rhetorical headings"
                    : state.voiceNewRuleKind === "preserve"
                      ? "e.g., Keep SLA numbers and SQL snippets verbatim"
                      : "e.g., Lead with concrete failure modes"
                }"
              />
              <button type="button" class="btn btn-primary btn-sm" data-action="voice-add-rule" ${state.voiceSaving ? "disabled" : ""}>Add</button>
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
            <button type="button" class="segmented-btn ${state.voiceEditorMode === "rules" ? "active" : ""}" data-voice-mode="rules">Rules</button>
            <button type="button" class="segmented-btn ${state.voiceEditorMode === "raw" ? "active" : ""}" data-voice-mode="raw">Markdown</button>
          </div>
        </div>
        ${rulesEditorBodyHtml}
      </div>
    `;

  dom.inspectorScrollEl.innerHTML = `${errorHtml}${voiceSummaryCardHtml}${editorCardHtml}`;
  bindVoiceInspectorEvents(ctx);
}

function bindVoiceInspectorEvents(ctx: AppContext): void {
  const { state, dom, actions, render } = ctx;

  dom.inspectorScrollEl
    .querySelector('[data-action="copy-voice-path"]')
    ?.addEventListener("click", () => {
      if (state.voiceProfile?.path) {
        void actions.copyTextToClipboard(state.voiceProfile.path, "Copied voice.md path");
      }
    });

  dom.inspectorScrollEl
    .querySelector('[data-action="dismiss-voice-error"]')
    ?.addEventListener("click", () => {
      state.voiceError = null;
      render.renderInspector();
    });

  dom.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-voice-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextMode = btn.dataset.voiceMode as VoiceEditorMode;
      if (nextMode !== state.voiceEditorMode) {
        state.voiceEditorMode = nextMode;
        if (nextMode === "raw" && state.voiceProfile) {
          state.voiceRawDraft = state.voiceProfile.markdown || "";
        }
        render.renderInspector();
      }
    });
  });

  dom.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-voice-kind]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.voiceNewRuleKind = btn.dataset.voiceKind as Exclude<VoiceRuleCategory, "taste_note">;
      render.renderInspector();
      requestAnimationFrame(() => {
        dom.inspectorScrollEl.querySelector<HTMLInputElement>("#voice-new-rule-input")?.focus();
      });
    });
  });

  const newRuleInput =
    dom.inspectorScrollEl.querySelector<HTMLInputElement>("#voice-new-rule-input");
  const submitNewRule = async () => {
    const text = (newRuleInput?.value ?? state.voiceNewRuleText).trim();
    if (!text) return;
    state.voiceNewRuleText = "";
    const ok = await actions.saveTasteNoteToVoice(text, state.voiceNewRuleKind);
    if (ok) {
      actions.showToast("Added rule to voice.md");
    }
  };

  newRuleInput?.addEventListener("input", () => {
    state.voiceNewRuleText = newRuleInput.value;
  });
  newRuleInput?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      void submitNewRule();
    }
  });

  dom.inspectorScrollEl
    .querySelector('[data-action="voice-add-rule"]')
    ?.addEventListener("click", () => {
      void submitNewRule();
    });

  const audSelect =
    dom.inspectorScrollEl.querySelector<HTMLSelectElement>("#voice-default-audience");
  audSelect?.addEventListener("change", () => {
    if (audSelect.value === ADD_CUSTOM_AUDIENCE_VALUE) {
      state.addingCustomAudienceFor = "voice";
      state.customAudienceDraft = "";
      render.renderInspector();
      requestAnimationFrame(() => {
        dom.inspectorScrollEl.querySelector<HTMLInputElement>("#custom-audience-input")?.focus();
      });
      return;
    }
    state.addingCustomAudienceFor = null;
    void actions.updateVoiceDefaultAudience(audSelect.value);
  });

  bindAudienceDefaultsAndCustomEvents(ctx, "voice");

  dom.inspectorScrollEl
    .querySelectorAll<HTMLButtonElement>("[data-remove-voice-rule]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        const rule = btn.dataset.removeVoiceRule ?? "";
        if (rule) {
          void actions.removeVoiceRule(rule);
        }
      });
    });

  const rawTa = dom.inspectorScrollEl.querySelector<HTMLTextAreaElement>("#voice-raw-textarea");
  rawTa?.addEventListener("input", () => {
    state.voiceRawDraft = rawTa.value;
  });

  dom.inspectorScrollEl
    .querySelector('[data-action="voice-raw-reset"]')
    ?.addEventListener("click", () => {
      state.voiceRawDraft = state.voiceProfile?.markdown || "";
      render.renderInspector();
    });

  dom.inspectorScrollEl
    .querySelector('[data-action="voice-raw-save"]')
    ?.addEventListener("click", () => {
      void actions.saveVoiceMarkdownRaw(state.voiceRawDraft);
    });
}
