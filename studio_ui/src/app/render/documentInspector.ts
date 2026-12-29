import { escapeHtml } from "../../diff";
import { countWords } from "../../markdown";
import type { AdapterId } from "../../types";
import type { AppContext } from "../context";
import {
  defaultPickForSection,
  formatWordDelta,
  humanizeEditorialCopy,
  isSectionTiebreak,
  orderedCandidates,
} from "../helpers";
import { EDITORIAL_MODE_META, type CandidateViewMode, type SectionPick } from "../state";
import { buildCandidateCardHtml } from "./selectionInspector";

export function renderDocumentQueueInspector(ctx: AppContext): void {
  const { state, dom, actions, render } = ctx;

  if (state.polishingDoc) {
    dom.inspectorScrollEl.innerHTML = `
        <div class="card" style="text-align:center;padding:28px 16px;">
          <div style="display:inline-flex;align-items:center;gap:8px;font-weight:600;margin-bottom:8px;">
            <span class="spinner spinner-dark"></span>
            <span>Running Full Rewrite… <span class="elapsed-timer">${state.elapsedSeconds.toFixed(1)}s</span></span>
          </div>
          <p class="settings-note">
            Running both Inkling models across every section while keeping code blocks, tables, and diagrams intact.
          </p>
        </div>
      `;
    return;
  }

  const errorHtml = state.errorBanner
    ? `
        <div class="decision-banner error">
          <div class="decision-banner-head">
            <span>Full Rewrite failed</span>
            <button class="btn btn-ghost btn-sm" data-action="dismiss-error">✕</button>
          </div>
          <div class="decision-banner-reason">${escapeHtml(state.errorBanner)}</div>
        </div>
      `
    : "";

  const docRes = state.docResult;
  const hasDoc = state.markdown.trim().length > 0;
  if (!docRes) {
    dom.inspectorScrollEl.innerHTML = `
        ${errorHtml}
        <div class="empty-selection-box">
          <h3>Full Rewrite</h3>
          <p class="settings-note">
            Run <strong>Full Rewrite</strong> to compare both Inkling models across every <code>##</code> section in parallel. Clear winners are pre-selected automatically, and any divergent sections queue up here for quick side-by-side selection.
          </p>
          <button class="btn btn-primary" data-action="trigger-doc-polish" ${!hasDoc ? "disabled" : ""}>✦ Full Rewrite</button>
        </div>
      `;
    dom.inspectorScrollEl
      .querySelector('[data-action="trigger-doc-polish"]')
      ?.addEventListener("click", () => void actions.runPolishFullDocument());
    dom.inspectorScrollEl
      .querySelector('[data-action="dismiss-error"]')
      ?.addEventListener("click", () => {
        state.errorBanner = null;
        render.renderInspector();
      });
    return;
  }

  const ver = docRes.verification;
  const totalSections = docRes.sections.length;
  const tiebreakCount = docRes.sections.filter((s) => isSectionTiebreak(s)).length;
  const autoCount = totalSections - tiebreakCount;

  const activeSec =
    docRes.sections.find((s) => s.sec_idx === state.docSelectedSecIdx) ??
    docRes.sections[0] ??
    null;

  const queueItemsHtml = docRes.sections
    .map((sec) => {
      const picked = state.docSectionPicks.get(sec.sec_idx) ?? defaultPickForSection(sec);
      const isTie = isSectionTiebreak(sec);
      const isActive = activeSec?.sec_idx === sec.sec_idx;
      const badgeCls = isTie ? "warm" : "clean";
      const pickLabel = picked === "original" ? "Original" : EDITORIAL_MODE_META[picked].shortLabel;
      const badgeText =
        picked === "original"
          ? "Keep Original"
          : isTie
            ? `Pick · ${pickLabel}`
            : `Auto · ${pickLabel}`;

      const srcWords = countWords(sec.source_markdown);
      const pickedCand = picked === "original" ? undefined : sec.candidates[picked];
      const subText =
        pickedCand !== undefined
          ? formatWordDelta(srcWords, pickedCand.words)
          : `${srcWords}w · unchanged`;

      return `
          <button class="queue-item ${isActive ? "active" : ""}" data-doc-sec="${sec.sec_idx}">
            <div style="min-width:0;">
              <div class="queue-item-title">${escapeHtml(sec.heading || `Section ${sec.sec_idx + 1}`)}</div>
              <div class="queue-item-sub">${escapeHtml(subText)}</div>
            </div>
            <span class="pill-badge ${badgeCls}">${escapeHtml(badgeText)}</span>
          </button>
        `;
    })
    .join("");

  let comparatorHtml = "";
  if (activeSec) {
    const picked =
      state.docSectionPicks.get(activeSec.sec_idx) ?? defaultPickForSection(activeSec);
    const entries = orderedCandidates(activeSec.candidates);
    const isPair = entries.length > 1;
    const sourceWords = countWords(activeSec.source_markdown);

    const narrowTabs = isPair
      ? `
          <div class="candidate-tabs-bar">
            ${entries
              .map(([id, cand]) => {
                const meta = EDITORIAL_MODE_META[id];
                const active = state.docNarrowActiveCandidate === id;
                return `
                  <button class="candidate-tab-btn ${active ? "active" : ""}" data-doc-narrow-cand="${id}">
                    <span><kbd class="kbd-badge">${meta.hotkey}</kbd> ${escapeHtml(meta.label)}</span>
                    <span class="pill-badge ${cand.det_pass ? "clean" : "danger"}">${cand.det_pass ? "Pass" : "Check"}</span>
                  </button>
                `;
              })
              .join("")}
          </div>
        `
      : "";

    const cards = entries
      .map(([id, cand]) => {
        const meta = EDITORIAL_MODE_META[id];
        return buildCandidateCardHtml({
          adapterId: id,
          cand,
          sourceText: activeSec.source_markdown,
          sourceWords,
          viewMode: state.docResultView,
          isRecommended: activeSec.winner === id,
          isPicked: picked === id,
          hiddenOnNarrow: isPair && state.docNarrowActiveCandidate !== id,
          actionAttr: `data-pick-sec="${activeSec.sec_idx}" data-pick-val="${id}"`,
          actionLabel:
            picked === id ? `✓ ${meta.label} (${meta.hotkey})` : `Use ${meta.label} (${meta.hotkey})`,
        });
      })
      .join("");

    const engineRows = entries
      .map(([id, cand]) => {
        const meta = EDITORIAL_MODE_META[id];
        return `<div>${escapeHtml(meta.label)} · slop ${cand.prose_slop.toFixed(2)} · ${cand.latency_s.toFixed(1)}s</div>`;
      })
      .join("");

    comparatorHtml = `
        <div class="decision-banner ${isSectionTiebreak(activeSec) ? "tiebreak" : "auto"}">
          <div class="decision-banner-head">
            <span>${escapeHtml(activeSec.heading || `Section ${activeSec.sec_idx + 1}`)}</span>
            <span class="pill-badge neutral">${isSectionTiebreak(activeSec) ? "Your pick" : "Auto-picked"}</span>
          </div>
          <div class="decision-banner-reason">${escapeHtml(humanizeEditorialCopy(activeSec.mcp_reason) || "Compare section options below.")}</div>
        </div>

        <div class="results-toolbar">
          <div class="segmented" role="tablist">
            <button class="segmented-btn ${state.docResultView === "diff" ? "active" : ""}" data-doc-res-view="diff">Diff View</button>
            <button class="segmented-btn ${state.docResultView === "clean" ? "active" : ""}" data-doc-res-view="clean">Clean View</button>
          </div>
          <button class="btn btn-sm ${picked === "original" ? "btn-success" : ""}" data-pick-sec="${activeSec.sec_idx}" data-pick-val="original">
            ${picked === "original" ? "✓ Keeping Original" : "Keep Original"}
          </button>
        </div>

        ${narrowTabs}

        <div class="candidates-grid ${isPair ? "" : "single-candidate"}">
          ${cards}
        </div>

        <div class="shortcut-hint" aria-label="Keyboard shortcuts">
          <span>Shortcuts:</span>
          ${activeSec.candidates.ai_deslop ? `<span class="shortcut-hint-item"><kbd class="kbd-badge">1</kbd> Full Rewrite</span>` : ""}
          ${activeSec.candidates.v3_champion ? `<span class="shortcut-hint-item"><kbd class="kbd-badge">2</kbd> Light Edit</span>` : ""}
          <span class="shortcut-hint-item"><kbd class="kbd-badge">D</kbd> Diff</span>
        </div>

        <details class="engine-details">
          <summary>Run details</summary>
          <div class="engine-details-body">
            ${engineRows}
            <div>Section agreement: ${Math.round((activeSec.pair_similarity ?? 0) * 100)}% · Source slop: ${activeSec.src_prose_slop.toFixed(2)}</div>
          </div>
        </details>
      `;
  }

  const srcVoice = Math.round(100 / (1 + 0.55 * Math.max(0, ver.src_prose_slop)));
  const outVoice = Math.round(100 / (1 + 0.55 * Math.max(0, ver.out_prose_slop)));

  dom.inspectorScrollEl.innerHTML = `
      ${errorHtml}
      <div class="card">
        <div class="card-header">
          <span class="card-title">
            Full Rewrite Summary
            <span class="pill-badge ${ver.masked_det_pass ? "clean" : "danger"}">${ver.masked_det_pass ? "Fidelity Pass" : "Check Fidelity"}</span>
          </span>
          <span class="pill-badge neutral">${docRes.wall_latency_s.toFixed(1)}s</span>
        </div>

        <div class="queue-summary">
          <div class="queue-stat">
            <div class="queue-stat-val">${srcVoice} → ${outVoice}</div>
            <div class="queue-stat-lbl">Voice Score</div>
          </div>
          <div class="queue-stat">
            <div class="queue-stat-val">${autoCount}</div>
            <div class="queue-stat-lbl">Auto-picked</div>
          </div>
          <div class="queue-stat">
            <div class="queue-stat-val" style="${tiebreakCount > 0 ? "color:var(--text-warning);" : ""}">${tiebreakCount}</div>
            <div class="queue-stat-lbl">To review</div>
          </div>
        </div>

        ${
          ver.blockers.length > 0
            ? `<div class="candidate-issues" style="margin-top:8px;border-radius:var(--radius-sm);"><strong>Fidelity check:</strong> ${escapeHtml(ver.blockers.join(", "))}</div>`
            : ""
        }

        <div class="cta-row">
          <button class="btn btn-primary btn-lg btn-full" data-action="apply-all-doc">
            Apply All to Document
          </button>
        </div>
      </div>

      ${
        totalSections > 0
          ? `
            <div class="card">
              <div class="card-header">
                <span class="card-title">Sections (${totalSections})</span>
                <span class="settings-note">Click any section to compare</span>
              </div>
              <div class="queue-list">${queueItemsHtml}</div>
            </div>
          `
          : ""
      }

      ${comparatorHtml}
    `;

  dom.inspectorScrollEl
    .querySelector('[data-action="apply-all-doc"]')
    ?.addEventListener("click", () => actions.applyAllDocumentPicks());

  dom.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-doc-sec]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.docSelectedSecIdx = Number(btn.dataset.docSec);
      render.renderInspector();
    });
  });

  dom.inspectorScrollEl
    .querySelectorAll<HTMLButtonElement>("[data-doc-res-view]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        state.docResultView = btn.dataset.docResView as CandidateViewMode;
        render.renderCanvasPaper();
        render.renderInspector();
      });
    });

  dom.inspectorScrollEl
    .querySelectorAll<HTMLButtonElement>("[data-doc-narrow-cand]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        state.docNarrowActiveCandidate = btn.dataset.docNarrowCand as AdapterId;
        render.renderInspector();
      });
    });

  dom.inspectorScrollEl.querySelectorAll<HTMLButtonElement>("[data-pick-sec]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const secIdx = Number(btn.dataset.pickSec);
      const pick = btn.dataset.pickVal as SectionPick;
      actions.pickDocSectionCandidate(secIdx, pick);
    });
  });

  dom.inspectorScrollEl
    .querySelectorAll<HTMLButtonElement>('[data-action="refine-again"]')
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        const secIdx = state.docSelectedSecIdx;
        const parsedSec =
          secIdx !== null
            ? (ctx.parsed.sections.find((s) => s.secIdx === secIdx) ?? ctx.parsed.sections[secIdx])
            : undefined;
        if (parsedSec) {
          actions.selectSection(parsedSec);
        } else {
          state.inspectorTab = "refine";
          render.renderInspector();
        }
      });
    });
}
