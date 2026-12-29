import { escapeHtml } from "../../diff";
import { ICONS } from "../../icons";
import type { ScorecardMetric, ScorecardResult, TighteningSuggestion } from "../../types";
import type { AppContext } from "../context";
import { normalizeAudienceKey } from "../helpers";
import { HIDDEN_INTERNAL_METRIC_IDS } from "../state";

function buildScorecardBodyHtml(ctx: AppContext, sc: ScorecardResult): string {
  const { state } = ctx;
  const h = sc.headline;
  // Show every genuinely surviving suggestion returned by compute_scorecard (only respect user dismissals)
  const remaining = (sc.remaining_suggestions ?? []).filter(
    (s) => !state.dismissedSuggestionIds.has(s.id),
  );

  // Hero KPI 1: Voice Directness (lead with exact point change on /100 scale, e.g. +11.0 pts)
  const voiceDeltaPts =
    typeof h.voice_delta_pts === "number"
      ? h.voice_delta_pts
      : Number((h.voice_directness_after - h.voice_directness_before).toFixed(1));
  let voiceKpiVal = "0.0 pts";
  let voiceKpiTitle = "";
  let voiceTone: "positive" | "negative" | "neutral" = "neutral";
  if (voiceDeltaPts > 0) {
    voiceKpiVal = `+${voiceDeltaPts.toFixed(1)} pts`;
    voiceKpiTitle = `+${h.voice_boost_pct.toFixed(1)}% relative gain`;
    voiceTone = "positive";
  } else if (voiceDeltaPts < 0) {
    voiceKpiVal = `${voiceDeltaPts.toFixed(1)} pts`;
    voiceKpiTitle = `${h.voice_boost_pct.toFixed(1)}% relative change`;
    voiceTone = "negative";
  } else if (h.voice_directness_after >= 99.9 && remaining.length === 0) {
    voiceKpiVal = "100 / 100";
    voiceTone = "positive";
  } else {
    voiceKpiVal = `${h.voice_directness_after.toFixed(1)} / 100`;
    voiceTone = "neutral";
  }

  // Hero KPI 2: Slop Reduction
  let slopKpiVal = "0.0%";
  let slopTone: "positive" | "negative" | "neutral" = "neutral";
  if (h.prose_slop_before === 0 && h.prose_slop_after === 0) {
    if (remaining.length > 0) {
      slopKpiVal = "0.00 slop";
      slopTone = "neutral";
    } else {
      slopKpiVal = "Clean";
      slopTone = "positive";
    }
  } else if (h.prose_slop_before > 0 && h.prose_slop_after === 0) {
    slopKpiVal = "-100%";
    slopTone = "positive";
  } else if (h.slop_reduction_pct > 0) {
    slopKpiVal = `-${h.slop_reduction_pct.toFixed(1)}%`;
    slopTone = "positive";
  } else if (h.slop_reduction_pct < 0) {
    slopKpiVal = `+${Math.abs(h.slop_reduction_pct).toFixed(1)}%`;
    slopTone = "negative";
  }

  // Hero KPI 3: Fidelity Gate
  const fidPass = h.fidelity_pass;
  const fidTone: "positive" | "negative" = fidPass ? "positive" : "negative";
  const fidBlocks = h.structured_blocks_preserved || "0/0";
  const totalBlocks = Number(fidBlocks.split("/")[1] ?? "0");
  const fidSub =
    totalBlocks > 0
      ? `${fidBlocks} tables & diagrams preserved`
      : fidPass
        ? "All facts & structure intact"
        : `${sc.fidelity.blockers.length} blocker(s) found`;

  const sessionSummary =
    h.edits_accepted > 0
      ? `<strong>${h.edits_accepted}</strong> edit${h.edits_accepted === 1 ? "" : "s"} accepted: <strong>${h.crisp_picks}</strong> Full Rewrite · <strong>${h.steady_picks}</strong> Light Edit`
      : `Previewing baseline vs. current document — accept edits to track session breakdown`;

  // Partition metrics: spotlight active/changed/failing checks; tuck 0 -> 0 clean checks into a compact footer
  const visibleMetrics: ScorecardMetric[] = (sc.metrics || []).filter(
    (m) => !HIDDEN_INTERNAL_METRIC_IDS.has(m.id.toLowerCase()),
  );

  const alwaysShowIds = new Set(["voice_directness", "word_count", "fidelity_gate"]);
  const spotlightMetrics: ScorecardMetric[] = [];
  const cleanMetrics: ScorecardMetric[] = [];
  for (const m of visibleMetrics) {
    if (alwaysShowIds.has(m.id) || m.direction !== "lower_is_better" || m.status !== "clean") {
      spotlightMetrics.push(m);
    } else {
      cleanMetrics.push(m);
    }
  }

  const renderMetricRow = (m: ScorecardMetric, extraClass = ""): string => {
    const badgeCls = m.status || "info";
    return `
        <tr class="${extraClass}">
          <td class="scorecard-metric-name">${escapeHtml(m.label)}</td>
          <td class="scorecard-cat">${escapeHtml(m.category)}</td>
          <td class="num num-muted">${escapeHtml(m.display_before)}</td>
          <td class="num"><strong>${escapeHtml(m.display_after)}</strong></td>
          <td class="num"><span class="delta-badge ${escapeHtml(badgeCls)}">${escapeHtml(m.display_boost)}</span></td>
        </tr>
      `;
  };

  const rowsHtml = [
    ...spotlightMetrics.map((m) => renderMetricRow(m)),
    ...(state.scorecardShowAllMetrics
      ? cleanMetrics.map((m) => renderMetricRow(m, "scorecard-row-clean"))
      : []),
  ].join("");

  const cleanPreviewNames = cleanMetrics
    .slice(0, 4)
    .map((m) => m.label)
    .join(", ");
  const cleanOverflow = cleanMetrics.length > 4 ? ` +${cleanMetrics.length - 4} more` : "";
  const cleanSummaryHtml =
    cleanMetrics.length > 0
      ? `
          <div class="scorecard-clean-summary">
            <div class="scorecard-clean-summary-left">
              <span class="scorecard-clean-dot">✓</span>
              <span><strong>${cleanMetrics.length}</strong> check${cleanMetrics.length === 1 ? "" : "s"} already clean (0 issues)</span>
              ${
                !state.scorecardShowAllMetrics
                  ? `<span class="scorecard-clean-names">${escapeHtml(cleanPreviewNames)}${escapeHtml(cleanOverflow)}</span>`
                  : ""
              }
            </div>
            <button type="button" class="scorecard-clean-toggle" data-action="scorecard-toggle-clean">
              ${state.scorecardShowAllMetrics ? "Hide clean checks" : "Show all"}
            </button>
          </div>
        `
      : "";

  const blockersHtml =
    sc.fidelity.blockers.length > 0
      ? `<div class="decision-banner error"><div class="decision-banner-head"><span>Fidelity Blockers</span></div><div class="decision-banner-reason">${escapeHtml(sc.fidelity.blockers.join(", "))}</div></div>`
      : "";

  const warningsHtml =
    sc.fidelity.warnings.length > 0
      ? `<div class="decision-banner tiebreak"><div class="decision-banner-head"><span>Fidelity Notes</span></div><div class="decision-banner-reason">${escapeHtml(sc.fidelity.warnings.join(", "))}</div></div>`
      : "";

  const remainingHtml =
    remaining.length > 0
      ? `
          <div class="scorecard-remaining">
            <div class="scorecard-remaining-head">
              <span class="scorecard-remaining-title">
                Still worth tightening
                <span class="pill-badge ${remaining.some((r) => r.severity === "high") ? "danger" : "warm"}">${remaining.length}</span>
              </span>
              <span class="settings-note">1-click jump back into Refine</span>
            </div>
            <div class="scorecard-remaining-list">
              ${remaining
                .slice(0, 6)
                .map(
                  (item) => `
                    <div class="remaining-item">
                      <div class="remaining-item-body">
                        <span class="sev-dot sev-${item.severity}"></span>
                        <div class="remaining-item-text">
                          <div class="remaining-item-title">
                            ${escapeHtml(item.title)}
                            ${item.heading ? `<span style="font-weight:500;color:var(--text-muted);"> · ${escapeHtml(item.heading)}</span>` : ""}
                          </div>
                          ${item.detail ? `<div class="remaining-item-detail">${escapeHtml(item.detail)}</div>` : ""}
                        </div>
                      </div>
                      <button type="button" class="btn btn-sm" data-scorecard-tighten-id="${escapeHtml(item.id)}">Tighten →</button>
                    </div>
                  `,
                )
                .join("")}
            </div>
          </div>
        `
      : "";

  return `
      <div class="scorecard-kpis">
        <article class="kpi-pill ${voiceTone === "negative" ? "is-negative" : ""}">
          <span class="kpi-label">Voice Directness</span>
          <div class="kpi-row">
            <span class="kpi-value">${h.voice_directness_before.toFixed(1)} → ${h.voice_directness_after.toFixed(1)}</span>
            <span class="kpi-delta-pill ${voiceTone}" ${voiceKpiTitle ? `title="${escapeHtml(voiceKpiTitle)}"` : ""}>${escapeHtml(voiceKpiVal)}</span>
          </div>
        </article>

        <article class="kpi-pill ${slopTone === "negative" ? "is-negative" : ""}">
          <span class="kpi-label">Prose Slop</span>
          <div class="kpi-row">
            <span class="kpi-value">${h.prose_slop_before.toFixed(2)} → ${h.prose_slop_after.toFixed(2)}</span>
            <span class="kpi-delta-pill ${slopTone}">${escapeHtml(slopKpiVal)}</span>
          </div>
        </article>

        <article class="kpi-pill ${fidPass ? "" : "is-negative"}">
          <span class="kpi-label">Deterministic Fidelity</span>
          <div class="kpi-row">
            <span class="kpi-value ${fidTone}">${fidPass ? "Pass" : "Check"}</span>
            <span class="kpi-sub">${escapeHtml(fidSub)}</span>
          </div>
        </article>
      </div>

      <div class="scorecard-session-strip">
        <span>${sessionSummary}</span>
        <span>${escapeHtml(state.title || "Untitled Draft")}</span>
      </div>

      <div class="table-wrap">
        <table class="scorecard-table">
          <thead>
            <tr>
              <th>Editorial Metric</th>
              <th>Category</th>
              <th class="num">Before</th>
              <th class="num">After</th>
              <th class="num">Change</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
        ${cleanSummaryHtml}
      </div>

      ${blockersHtml}
      ${warningsHtml}
      ${remainingHtml}
    `;
}

export function renderScorecardModal(ctx: AppContext): void {
  const { state, dom, bridge, actions, render } = ctx;
  if (!state.scorecardOpen) {
    dom.scorecardHostEl.innerHTML = "";
    return;
  }

  let bodyHtml = "";
  let hasResult = false;

  if (state.scorecardLoading) {
    bodyHtml = `
        <div style="text-align:center;padding:40px 16px;">
          <div style="display:inline-flex;align-items:center;gap:9px;font-weight:600;">
            <span class="spinner spinner-dark"></span>
            <span>Computing Slop &amp; Voice Scorecard…</span>
          </div>
        </div>
      `;
  } else if (state.scorecardError) {
    bodyHtml = `
        <div class="decision-banner error">
          <div class="decision-banner-head">
            <span>Unable to compute scorecard</span>
          </div>
          <div class="decision-banner-reason">${escapeHtml(state.scorecardError)}</div>
        </div>
        <div style="display:flex;justify-content:flex-start;">
          <button class="btn btn-sm" data-action="retry-scorecard">↻ Retry</button>
        </div>
      `;
  } else if (state.scorecardResult) {
    hasResult = true;
    bodyHtml = buildScorecardBodyHtml(ctx, state.scorecardResult);
  }

  const readyBadge =
    state.scorecardResult?.headline.fidelity_pass === true
      ? `<span class="pill-badge clean">${ICONS.verified}<span>Ready to ship</span></span>`
      : "";
  const activeAudienceLabel =
    actions
      .getResolvedAudiences()
      .find((a) => normalizeAudienceKey(a.value) === normalizeAudienceKey(state.audience))?.label ??
    state.audience;

  dom.scorecardHostEl.innerHTML = `
      <div class="scorecard-backdrop" data-action="close-scorecard-backdrop">
        <div class="scorecard-modal" role="dialog" aria-modal="true" aria-label="Slop, Voice & Clarity Scorecard">
          <div class="scorecard-header">
            <div>
              <div class="scorecard-title-row">
                <h2 class="scorecard-title">Slop, Voice &amp; Clarity Scorecard</h2>
                ${readyBadge}
              </div>
              <p class="scorecard-subtitle">${escapeHtml(state.title || "Untitled Draft")} · ${escapeHtml(activeAudienceLabel)}</p>
            </div>
            <button class="btn btn-ghost btn-icon" data-action="close-scorecard" aria-label="Close scorecard">${ICONS.close}</button>
          </div>

          <div class="scorecard-body">
            ${bodyHtml}
          </div>

          <div class="scorecard-footer">
            <button class="btn btn-ghost btn-sm" data-action="close-scorecard">Keep Editing</button>
            <div class="scorecard-footer-actions">
              ${
                hasResult
                  ? `
                    <button class="btn btn-sm" data-action="scorecard-copy-table">Copy Markdown Table</button>
                    <button class="btn btn-sm" data-action="scorecard-copy-doc">Copy Polished Doc</button>
                    <button class="btn btn-sm" data-action="scorecard-download">Download .md</button>
                  `
                  : ""
              }
            </div>
          </div>
        </div>
      </div>
    `;

  dom.scorecardHostEl
    .querySelector('[data-action="close-scorecard-backdrop"]')
    ?.addEventListener("click", (ev) => {
      if (ev.target === ev.currentTarget) {
        actions.closeScorecardModal();
      }
    });

  dom.scorecardHostEl.querySelectorAll('[data-action="close-scorecard"]').forEach((btn) => {
    btn.addEventListener("click", () => actions.closeScorecardModal());
  });

  dom.scorecardHostEl
    .querySelector('[data-action="retry-scorecard"]')
    ?.addEventListener("click", () => void actions.openScorecardModal());

  dom.scorecardHostEl
    .querySelector('[data-action="scorecard-copy-table"]')
    ?.addEventListener("click", () => {
      const table = state.scorecardResult?.markdown_table ?? "";
      if (table) {
        void actions.copyTextToClipboard(table, "Copied Scorecard Markdown table");
      }
    });

  dom.scorecardHostEl
    .querySelector('[data-action="scorecard-copy-doc"]')
    ?.addEventListener("click", () => {
      void actions.copyTextToClipboard(state.markdown, "Copied polished document");
    });

  dom.scorecardHostEl
    .querySelector('[data-action="scorecard-download"]')
    ?.addEventListener("click", () => {
      void bridge.exportMarkdownFile("readout-polished.md", state.markdown);
      actions.showToast("Downloaded readout-polished.md");
    });

  dom.scorecardHostEl
    .querySelector('[data-action="scorecard-toggle-clean"]')
    ?.addEventListener("click", () => {
      state.scorecardShowAllMetrics = !state.scorecardShowAllMetrics;
      render.renderScorecardModal();
    });

  // Show every genuinely surviving suggestion returned by compute_scorecard (only respect user dismissals)
  const remaining = (state.scorecardResult?.remaining_suggestions ?? []).filter(
    (s) => !state.dismissedSuggestionIds.has(s.id),
  );
  if (remaining.length > 0) {
    const remById = new Map<string, TighteningSuggestion>();
    for (const s of remaining) {
      remById.set(s.id, s);
    }
    dom.scorecardHostEl
      .querySelectorAll<HTMLButtonElement>("[data-scorecard-tighten-id]")
      .forEach((btn) => {
        btn.addEventListener("click", () => {
          const target = remById.get(btn.dataset.scorecardTightenId ?? "");
          if (target) {
            actions.highlightAndTightenSuggestion(target);
          }
        });
      });
  }
}
