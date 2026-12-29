import { escapeHtml } from "../diff";
import {
  countWords,
  extractDocTitle,
  normalizeNewlines,
  parseMarkdownDocument,
} from "../markdown";
import type { AppContext } from "./context";
import { normalizeAudienceKey } from "./helpers";

export function isShowingEmptyCanvas(ctx: AppContext): boolean {
  return (
    ctx.state.emptyCanvasActive ||
    (!ctx.state.markdown.trim() && ctx.state.viewMode === "rendered")
  );
}

export function updateEmptyCanvasControls(ctx: AppContext): void {
  const hasText = ctx.state.markdown.trim().length > 0;
  const words = countWords(ctx.state.markdown);
  ctx.dom.emptySwitchBtnEl.style.display = "none";
  ctx.dom.emptyStartBtnEl.disabled = !hasText;
  ctx.dom.emptyWordHintEl.textContent = hasText
    ? `${words.toLocaleString()} word${words === 1 ? "" : "s"} ready to review`
    : "Multi-line paste auto-switches to Workbench";
  renderEmptyAudienceChips(ctx);
}

export function renderEmptyAudienceChips(ctx: AppContext): void {
  if (!ctx.dom.emptyAudienceEl) return;
  const resolvedAudiences = ctx.actions.getResolvedAudiences();
  const activeKey = normalizeAudienceKey(ctx.state.audience);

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

  ctx.dom.emptyAudienceEl.innerHTML = `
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

  ctx.dom.emptyAudienceEl
    .querySelectorAll<HTMLButtonElement>("[data-launch-audience]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.dataset.launchAudience ?? "";
        if (!val) return;
        ctx.state.audience = ctx.actions.resolveAudienceValue(val);
        ctx.state.audienceTouchedByUser = true;
        renderEmptyAudienceChips(ctx);
        ctx.render.renderToolbar();
      });
    });

  ctx.dom.emptyAudienceEl
    .querySelector('[data-launch-add-audience="true"]')
    ?.addEventListener("click", () => {
      ctx.state.inspectorTab = "voice";
      ctx.state.addingCustomAudienceFor = "voice";
      ctx.state.customAudienceDraft = "";
      ctx.state.narrowPane = "inspector";
      ctx.dom.workspaceEl.dataset.activePane = "inspector";
      ctx.actions.updateWorkspaceWidthClass();
      ctx.render.renderToolbar();
      ctx.render.renderMobileTabs();
      ctx.render.renderInspector();
      if (!ctx.state.voiceProfile && !ctx.state.voiceLoading) {
        void ctx.actions.refreshVoiceProfile();
      }
      requestAnimationFrame(() => {
        ctx.dom.inspectorScrollEl
          .querySelector<HTMLInputElement>("#custom-audience-input")
          ?.focus();
      });
    });
}

export function exitEmptyCanvasToHighlightView(ctx: AppContext, autoSwitched: boolean): void {
  const text = normalizeNewlines(ctx.state.markdown);
  if (!text.trim()) return;
  ctx.state.emptyCanvasActive = false;
  ctx.state.sourceKind = "empty";
  ctx.state.viewMode = "rendered";
  ctx.state.baselineMarkdown = text;
  ctx.state.title = extractDocTitle(text);
  ctx.state.hasAutoFocusedSuggestions = false;
  ctx.parsed = parseMarkdownDocument(text);
  ctx.dom.markdownEditorEl.value = text;
  ctx.render.renderAll();
  void ctx.actions.runInspectNow();
  if (autoSwitched) {
    ctx.actions.showToast("Switched to Highlight View — ready to review");
  }
}

export async function handleDroppedOrSelectedFile(ctx: AppContext, file: File): Promise<void> {
  try {
    const content = await file.text();
    if (!content.trim()) {
      ctx.actions.showToast(`"${file.name}" is empty`);
      return;
    }
    const extracted = extractDocTitle(content);
    const fallbackName = file.name.replace(/\.(md|markdown|txt)$/i, "") || "Untitled Draft";
    const title = extracted !== "Untitled Document" ? extracted : fallbackName;
    const hadExisting = ctx.state.markdown.trim().length > 0;
    ctx.state.sourceKind = "file";
    ctx.actions.loadDocument(content, title, undefined, hadExisting, true);
    ctx.actions.showToast(`Opened ${file.name}`);
  } catch (err) {
    ctx.actions.showToast(
      `Unable to read file: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
