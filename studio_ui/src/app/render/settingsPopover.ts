import { escapeHtml } from "../../diff";
import { ICONS } from "../../icons";
import type { ThemeMode } from "../../types";
import type { AppContext } from "../context";

export function renderSettingsPopover(ctx: AppContext): void {
  const { state, dom, bridge, actions, render } = ctx;
  if (!state.settingsOpen) {
    dom.settingsHostEl.innerHTML = "";
    return;
  }

  const isWeb = bridge.getMode() === "web";
  const byokKey = bridge.getByokKey();
  const apiBase = bridge.getApiBaseUrl();
  const hostDisplay = bridge.getHostDisplayName();

  dom.settingsHostEl.innerHTML = `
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
              <button class="segmented-btn ${state.theme === "light" ? "active" : ""}" data-set-theme="light">Light Editorial</button>
              <button class="segmented-btn ${state.theme === "dark" ? "active" : ""}" data-set-theme="dark">Dark IDE</button>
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
                      type="${state.showByokPlaintext ? "text" : "password"}"
                      value="${escapeHtml(byokKey)}"
                      placeholder="tml-... (stored in memory/session only)"
                      autocomplete="off"
                    />
                    <button class="btn btn-sm" type="button" data-action="toggle-byok-vis">
                      ${state.showByokPlaintext ? "Hide" : "Show"}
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

  dom.settingsHostEl
    .querySelector('[data-action="close-settings-backdrop"]')
    ?.addEventListener("click", (ev) => {
      if (ev.target === ev.currentTarget) {
        state.settingsOpen = false;
        render.renderSettingsPopover();
      }
    });

  dom.settingsHostEl
    .querySelector('[data-action="close-settings"]')
    ?.addEventListener("click", () => {
      state.settingsOpen = false;
      render.renderSettingsPopover();
    });

  dom.settingsHostEl
    .querySelector('[data-action="toggle-byok-vis"]')
    ?.addEventListener("click", () => {
      state.showByokPlaintext = !state.showByokPlaintext;
      render.renderSettingsPopover();
    });

  dom.settingsHostEl.querySelectorAll<HTMLButtonElement>("[data-set-theme]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.dataset.setTheme as ThemeMode;
      bridge.setTheme(t);
    });
  });

  dom.settingsHostEl
    .querySelector('[data-action="clear-byok"]')
    ?.addEventListener("click", async () => {
      bridge.setByokKey("");
      state.settingsOpen = false;
      render.renderSettingsPopover();
      await actions.refreshStatus();
      actions.showToast("Cleared BYOK API key");
    });

  dom.settingsHostEl
    .querySelector('[data-action="save-settings"]')
    ?.addEventListener("click", async () => {
      const keyInput = dom.settingsHostEl.querySelector<HTMLInputElement>("#settings-byok-input");
      const baseInput = dom.settingsHostEl.querySelector<HTMLInputElement>("#settings-api-base");
      if (keyInput) bridge.setByokKey(keyInput.value);
      if (baseInput) bridge.setApiBaseUrl(baseInput.value);
      state.settingsOpen = false;
      render.renderSettingsPopover();
      await actions.refreshStatus();
      await actions.refreshVoiceProfile(true);
      await actions.refreshAudiences();
      if (state.markdown.trim()) {
        void actions.runInspectNow();
      }
      actions.showToast("Saved settings & refreshed connection");
    });
}

export function renderToast(ctx: AppContext): void {
  const { state, dom, actions, render } = ctx;
  if (!state.toastText) {
    dom.toastHostEl.innerHTML = "";
    return;
  }
  if (state.toastUndoable && state.undoStack.length > 0) {
    dom.toastHostEl.innerHTML = `
        <div class="toast toast-accepted" role="status" aria-live="polite">
          <span class="toast-accepted-status">${ICONS.verified}<span>${escapeHtml(state.toastText)}</span></span>
          <span class="toast-sep" aria-hidden="true"></span>
          <button type="button" class="toast-undo-btn" data-action="toast-undo">
            ${ICONS.undo}
            <span>Undo</span>
          </button>
        </div>
      `;
    dom.toastHostEl
      .querySelector<HTMLButtonElement>('[data-action="toast-undo"]')
      ?.addEventListener("click", () => {
        state.toastText = null;
        state.toastUndoable = false;
        render.renderToast();
        actions.performUndo();
      });
    return;
  }
  dom.toastHostEl.innerHTML = `<div class="toast" role="status" aria-live="polite">${escapeHtml(state.toastText)}</div>`;
}
