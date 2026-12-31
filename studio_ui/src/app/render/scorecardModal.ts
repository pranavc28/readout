import { escapeHtml } from "../../diff";
import { ICONS } from "../../icons";
import type { ChangeEdit, ScorecardMetric, ScorecardResult, TighteningSuggestion } from "../../types";
import type { AppContext } from "../context";
import { normalizeAudienceKey } from "../helpers";
import { HIDDEN_INTERNAL_METRIC_IDS } from "../state";

const MAX_RENDERED_EDITS = 100;

function renderDiffSegment(seg: ChangeEdit["diff"][number]): string {
  const text = escapeHtml(seg.text);
  if (seg.type === "del") return `<del class="diff-del">${text}</del>`;
  if (seg.type === "ins") return `<ins class="diff-ins">${text}</ins>`;
  return text;
}

function renderChangeRow(edit: ChangeEdit): string {
  const where = edit.heading ? `${escapeHtml(edit.heading)} · ` : "";
  return `
      <li class="change-item">
        <div class="change-item-meta"><strong>${edit.index}</strong> ${where}${escapeHtml(edit.reason)}</div>
        <div class="change-item-diff">${edit.diff.map(renderDiffSegment).join("")}</div>
      </li>
    `;
}

function buildScorecardBodyHtml(ctx: AppContext, sc: ScorecardResult): string {
  const { state } = ctx;
  const h = sc.headline;
  // Show every genuinely surviving suggestion returned by compute_scorecard (only respect user dismissals)
  const remaining = (sc.remaining_suggestions ?? []).filter(
    (s) => !state.dismissedSuggestionIds.has(s.id),
  );

  const changes = sc.changes;
  const hiddenEdits = Math.max(0, changes.edits.length - MAX_RENDERED_EDITS);
  const changesHtml =
    changes.edits.length > 0
      ? `
          <ol class="change-list">
            ${changes.edits.slice(0, MAX_RENDERED_EDITS).map(renderChangeRow).join("")}
          </ol>
          ${hiddenEdits > 0 ? `<p class="scorecard-note">${hiddenEdits} more edits are not shown here.</p>` : ""}
        `
      : "";

  const sessionSummary =
    h.edits_accepted > 0
      ? `<strong>${h.edits_accepted}</strong> edit${h.edits_accepted === 1 ? "" : "s"} accepted: <strong>${h.crisp_picks}</strong> Full Rewrite · <strong>${h.steady_picks}</strong> Light Edit`
      : `Original compared with the current document`;

  // Every check is always listed, so unchanged and worse rows are as visible as improvements.
  const rowsHtml = (sc.metrics || [])
    .filter((m) => !HIDDEN_INTERNAL_METRIC_IDS.has(m.id.toLowerCase()))
    .map(
      (m: ScorecardMetric) => `
        <tr>
          <td class="scorecard-metric-name">${escapeHtml(m.label)}</td>
          <td class="scorecard-cat">${escapeHtml(m.category)}</td>
          <td class="num num-muted">${escapeHtml(m.display_before)}</td>
          <td class="num"><strong>${escapeHtml(m.display_after)}</strong></td>
          <td class="num"><span class="delta-badge ${escapeHtml(m.status || "info")}">${escapeHtml(m.display_boost)}</span></td>
        </tr>
      `,
    )
    .join("");

  const blockersHtml =
    sc.fidelity.blockers.length > 0
      ? `<div class="decision-banner error"><div class="decision-banner-head"><span>Structure Check Blockers</span></div><div class="decision-banner-reason">${escapeHtml(sc.fidelity.blockers.join(", "))}</div></div>`
      : "";

  const warningsHtml =
    sc.fidelity.warnings.length > 0
      ? `<div class="decision-banner tiebreak"><div class="decision-banner-head"><span>Review These</span></div><div class="decision-banner-reason">${escapeHtml(sc.fidelity.warnings.join(", "))}</div></div>`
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
      <section class="scorecard-changes">
        <h3 class="scorecard-section-title">What changed</h3>
        <p class="scorecard-changes-summary">${escapeHtml(changes.summary)}</p>
        ${changesHtml}
      </section>

      <div class="scorecard-session-strip">
        <span>${sessionSummary}</span>
        <span>${escapeHtml(state.title || "Untitled Draft")}</span>
      </div>

      <div class="table-wrap">
        <table class="scorecard-table">
          <thead>
            <tr>
              <th>Check</th>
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
      </div>
      <p class="scorecard-note">${escapeHtml(sc.note)}</p>

      ${blockersHtml}
      ${warningsHtml}
      ${remainingHtml}
    `;
}

export function renderScorecardModal(ctx: AppContext): void {
  const { state, dom, bridge, actions } = ctx;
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
            <span>Comparing drafts…</span>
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
      ? `<span class="pill-badge clean">${ICONS.verified}<span>Structure check passed</span></span>`
      : "";
  const activeAudienceLabel =
    actions
      .getResolvedAudiences()
      .find((a) => normalizeAudienceKey(a.value) === normalizeAudienceKey(state.audience))?.label ??
    state.audience;

  dom.scorecardHostEl.innerHTML = `
      <div class="scorecard-backdrop" data-action="close-scorecard-backdrop">
        <div class="scorecard-modal" role="dialog" aria-modal="true" aria-label="Changes and scorecard">
          <div class="scorecard-header">
            <div>
              <div class="scorecard-title-row">
                <h2 class="scorecard-title">Changes &amp; Scorecard</h2>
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
                    <button class="btn btn-sm" data-action="scorecard-copy-table">Copy Scorecard</button>
                    <button class="btn btn-sm" data-action="scorecard-copy-marked">Copy Marked-up Doc</button>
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
      const sc = state.scorecardResult;
      if (sc) {
        const text = [sc.changes.summary, sc.changes.markdown_table, sc.markdown_table, sc.note]
          .filter(Boolean)
          .join("\n\n");
        void actions.copyTextToClipboard(text, "Copied changes and scorecard");
      }
    });

  dom.scorecardHostEl
    .querySelector('[data-action="scorecard-copy-marked"]')
    ?.addEventListener("click", () => {
      const marked = state.scorecardResult?.changes.marked_up_markdown ?? "";
      if (marked) {
        void actions.copyTextToClipboard(marked, "Copied marked-up document");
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
