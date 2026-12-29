import { hydrateMermaidDiagrams } from "../../mermaidRenderer";
import type { AppContext } from "../context";

export function renderInspector(ctx: AppContext): void {
  const { state, dom, actions, render } = ctx;

  // Single-queue calm inspector: omit the permanent 3-tab bar in the default Tighten flow;
  // only show a minimal Back header when viewing My Voice or Full Document Polish.
  if (state.inspectorTab === "refine") {
    dom.inspectorTabsEl.className = "inspector-tabs is-hidden";
    dom.inspectorTabsEl.innerHTML = "";
  } else {
    const viewTitle = state.inspectorTab === "voice" ? "My Voice" : "Full Document Polish";
    const allCount = actions.getAllSuggestions().length;
    dom.inspectorTabsEl.className = "inspector-tabs inspector-subview-bar";
    dom.inspectorTabsEl.innerHTML = `
      <button type="button" class="btn btn-ghost btn-sm inspector-back-btn" data-action="inspector-back-to-tighten">
        ← Tighten${allCount > 0 ? ` (${allCount})` : ""}
      </button>
      <span class="inspector-subview-title">${viewTitle}</span>
    `;
    dom.inspectorTabsEl
      .querySelector('[data-action="inspector-back-to-tighten"]')
      ?.addEventListener("click", () => {
        actions.setHoveredSuggestion(null);
        state.inspectorTab = "refine";
        actions.updateWorkspaceWidthClass();
        render.renderToolbar();
        render.renderMobileTabs();
        render.renderInspector();
      });
  }

  if (state.inspectorTab === "document") {
    render.renderDocumentQueueInspector();
  } else if (state.inspectorTab === "voice") {
    render.renderVoiceInspector();
  } else if (state.selection || state.addingCustomAudienceFor === "refine") {
    render.renderSelectionInspector();
  } else {
    render.renderSuggestionsInspector();
  }

  hydrateMermaidDiagrams(dom.inspectorScrollEl, state.theme);
}
