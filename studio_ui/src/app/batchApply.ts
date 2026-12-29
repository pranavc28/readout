import {
  countWords,
  createActiveSelection,
  parseMarkdownDocument,
  spliceMarkdown,
} from "../markdown";
import type {
  AdapterId,
  PolishSelectionResult,
  SelectionGranularity,
  SelectionPolishMode,
  TighteningSuggestion,
} from "../types";
import type { AppContext } from "./context";
import { hasMeaningfulChange } from "./helpers";
import type { EnrichedSuggestion } from "./state";

export function chooseInitialAdapterForSuggestion(
  s: Pick<TighteningSuggestion, "kind" | "title" | "detail" | "suggested_note" | "severity">,
  selectionText: string,
): SelectionPolishMode {
  const guidance = `${s.title || ""} ${s.detail || ""} ${s.suggested_note || ""}`;
  const asksParaSplit =
    s.kind === "dense_paragraphs" ||
    /(break\s+up|split).*(dense\s+)?paragraph|into\s+\d+[–-]\d+\s+.*paragraphs/i.test(guidance);
  if (
    asksParaSplit ||
    s.kind === "slop" ||
    s.kind === "bullet_heavy" ||
    (s.kind === "long_sentences" && countWords(selectionText) >= 36) ||
    (countWords(selectionText) >= 120 && s.severity === "high")
  ) {
    return "ai_deslop";
  }
  return "v3_champion";
}

function missedBatchCraftGoal(
  kinds: string[],
  beforeText: string,
  afterText: string,
): string | null {
  const cleanAfter = afterText.replace(/\r\n/g, "\n").trim();
  if (!cleanAfter) return "Rewrite the passage without returning empty output.";

  if (kinds.includes("long_sentences")) {
    const noLinks = cleanAfter.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    const sentences = noLinks.split(/(?<=[.!?])(?:["')\]”’*_`]*)\s+/);
    const maxSentWords = sentences.reduce((mx, sent) => {
      const collapsed = sent.replace(/(?<!\\)\$[^$\n]+?\$/g, "MATH");
      const wc = collapsed.split(/\s+/).filter((t) => /[A-Za-z0-9]/.test(t)).length;
      return Math.max(mx, wc);
    }, 0);
    if (maxSentWords > 32) {
      return "Your rewrite MUST split every sentence over 32 words into 2+ separate sentences of <= 25 words each separated by a period.";
    }
  }

  if (kinds.includes("dense_paragraphs")) {
    const beforeParas = beforeText.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length;
    const afterParas = cleanAfter.split(/\n\s*\n/).length;
    if (beforeParas <= 1 && afterParas <= 1 && countWords(cleanAfter) > 110) {
      return "Split this dense paragraph into 2-3 separate shorter paragraphs separated by blank lines.";
    }
  }

  if (kinds.includes("passive_voice")) {
    const noCode = cleanAfter.replace(/`[^`\n]+`/g, "");
    const passiveRe =
      /\b(?:is|are|was|were|be|been|being)\s+(?:being\s+)?(?:handled|managed|processed|executed|performed|created|generated|stored|passed|returned|checked|verified|validated|enforced|applied|used|utilized|called|invoked|designed|implemented|triggered|evaluated|computed|routed|rewritten|updated|configured|supported|required|expected|considered|determined|maintained)\b/i;
    const m = passiveRe.exec(noCode);
    if (m) {
      return `Eliminate the passive phrase "${m[0]}" and rewrite in active voice naming the acting component.`;
    }
  }

  if (kinds.includes("numbered_heading")) {
    if (/^#{2,6}[ \t]+(?:\d+(?:\.\d+)+[.)]?|\d+[.)])[ \t]+/m.test(cleanAfter)) {
      return "Remove the leading numeric prefix (e.g. '1. ', '2.1 ') from the Markdown heading while preserving the '#' level and title wording.";
    }
  }

  return null;
}

export function requestStopBatch(ctx: AppContext): void {
  if (!ctx.state.applyingBatch || ctx.runtime.batchStopRequested) return;
  ctx.runtime.batchStopRequested = true;
  try {
    ctx.runtime.batchAbortController?.abort();
  } catch {
    // Ignore abort errors
  }
  const resolve = ctx.runtime.batchStopResolver;
  ctx.runtime.batchStopResolver = null;
  resolve?.();
}

export async function runApplySuggestionsBatch(
  ctx: AppContext,
  targets: EnrichedSuggestion[],
): Promise<void> {
  if (
    targets.length === 0 ||
    ctx.state.applyingBatch ||
    ctx.state.polishingDoc ||
    ctx.state.polishingSelection
  ) {
    return;
  }

  const md = ctx.state.markdown;
  if (!md.trim()) return;

  // Pause background prefetch immediately so batch gets exclusive transport bandwidth
  ctx.runtime.prefetchGeneration += 1;

  // Group targets onto non-overlapping surgical Markdown spans so overlapping suggestions merge cleanly
  interface BatchTarget {
    startOffset: number;
    endOffset: number;
    label: string;
    granularity: SelectionGranularity;
    notes: string[];
    kinds: string[];
    suggestionIds: string[];
    initialMode: SelectionPolishMode;
  }

  const rawTargets: BatchTarget[] = [];
  for (const s of targets) {
    const note = (s.suggested_note || s.title).trim();
    const excerptList: Array<string | undefined> =
      Array.isArray(s.excerpts) && s.excerpts.length > 0 ? s.excerpts : [s.excerpt];
    const seenSpanKeys = new Set<string>();
    for (const ex of excerptList) {
      const probe: TighteningSuggestion = ex ? { ...s, excerpt: ex } : s;
      const surgical = ctx.actions.findSurgicalSelectionForSuggestion(probe);
      if (!surgical) continue;
      const { sel } = surgical;
      const spanKey = `${sel.startOffset}:${sel.endOffset}`;
      if (seenSpanKeys.has(spanKey)) continue;
      seenSpanKeys.add(spanKey);
      const initialMode = chooseInitialAdapterForSuggestion(s, sel.text);
      rawTargets.push({
        startOffset: sel.startOffset,
        endOffset: sel.endOffset,
        label: sel.label,
        granularity: sel.granularity,
        notes: note ? [note] : [],
        kinds: s.kind ? [s.kind] : [],
        suggestionIds: [s.id],
        initialMode,
      });
    }
  }

  if (rawTargets.length === 0) {
    ctx.actions.showToast("No editable text passages matched the selected suggestions");
    return;
  }

  rawTargets.sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  const merged: BatchTarget[] = [];
  for (const item of rawTargets) {
    const prev = merged[merged.length - 1];
    if (prev && item.startOffset < prev.endOffset) {
      prev.endOffset = Math.max(prev.endOffset, item.endOffset);
      for (const n of item.notes) {
        if (!prev.notes.includes(n)) prev.notes.push(n);
      }
      for (const k of item.kinds) {
        if (!prev.kinds.includes(k)) prev.kinds.push(k);
      }
      prev.suggestionIds.push(...item.suggestionIds);
      if (item.initialMode === "ai_deslop") {
        prev.initialMode = "ai_deslop";
      }
    } else {
      merged.push({
        ...item,
        notes: [...item.notes],
        kinds: [...item.kinds],
        suggestionIds: [...item.suggestionIds],
      });
    }
  }

  const runSeq = ++ctx.runtime.batchRunSeq;
  ctx.runtime.batchStopRequested = false;
  ctx.runtime.batchAbortController = new AbortController();
  const abortSignal = ctx.runtime.batchAbortController.signal;
  const stopPromise = new Promise<void>((resolve) => {
    ctx.runtime.batchStopResolver = resolve;
  });

  const plannedSuggestionIds = new Set<string>();
  for (const item of merged) {
    for (const sid of item.suggestionIds) {
      plannedSuggestionIds.add(sid);
    }
  }

  ctx.actions.clearHoverSpotlight();
  ctx.state.hoveredSuggestionId = null;
  ctx.state.applyingBatch = true;
  ctx.state.batchProgress = {
    done: 0,
    total: merged.length,
    applied: 0,
    suggestions: plannedSuggestionIds.size,
  };
  ctx.state.errorBanner = null;
  ctx.actions.startElapsedTimer();
  ctx.render.renderToolbar();
  ctx.render.renderInspector();

  const replacements: Array<{
    startOffset: number;
    endOffset: number;
    replacement: string;
    suggestionIds: string[];
    adapter: AdapterId;
  }> = [];
  const noOpIds: string[] = [];
  let failedCount = 0;

  const refreshBatchProgressUi = () => {
    const prevScroll = ctx.dom.inspectorScrollEl.scrollTop;
    ctx.render.renderInspector();
    ctx.dom.inspectorScrollEl.scrollTop = prevScroll;
  };

  try {
    let nextIndex = 0;
    const workerCount = Math.min(3, merged.length);

    const runWorker = async () => {
      while (
        !ctx.runtime.batchStopRequested &&
        runSeq === ctx.runtime.batchRunSeq &&
        nextIndex < merged.length
      ) {
        const item = merged[nextIndex++];
        const sel = createActiveSelection(md, item.startOffset, item.endOffset, {
          granularity: item.granularity,
          label: item.label,
        });
        if (!sel) {
          if (
            !ctx.runtime.batchStopRequested &&
            runSeq === ctx.runtime.batchRunSeq &&
            ctx.state.batchProgress
          ) {
            ctx.state.batchProgress = {
              ...ctx.state.batchProgress,
              done: ctx.state.batchProgress.done + 1,
            };
            refreshBatchProgressUi();
          }
          continue;
        }

        try {
          // Instant 0 ms reuse if already prefetched for single-suggestion target
          let res: PolishSelectionResult | null = null;
          if (item.suggestionIds.length === 1) {
            res = ctx.actions.getPrefetchedResult(item.suggestionIds[0], sel.text);
          }

          if (!res) {
            res = await ctx.bridge.polishSelection(
              {
                selection: sel.text,
                surrounding_before: ctx.state.includeContext ? sel.surroundingBefore : "",
                surrounding_after: ctx.state.includeContext ? sel.surroundingAfter : "",
                doc_title: ctx.state.title,
                user_guidance: item.notes.join(" "),
                taste_presets: Array.from(ctx.state.selectedPresets),
                audience: ctx.state.audience,
                mode: item.initialMode,
                det_retry: true,
                use_voice_profile: ctx.state.useVoiceProfile,
                remember_preference: false,
              },
              abortSignal,
            );
          }

          if (ctx.runtime.batchStopRequested || runSeq !== ctx.runtime.batchRunSeq) return;

          let winnerKey: AdapterId =
            res.auto_winner === "v3_champion"
              ? "v3_champion"
              : res.auto_winner === "ai_deslop"
                ? "ai_deslop"
                : item.initialMode === "ai_deslop"
                  ? "ai_deslop"
                  : "v3_champion";
          let cand =
            res.candidates[winnerKey] ??
            res.candidates.ai_deslop ??
            res.candidates.v3_champion;

          const initialHasDiff = Boolean(cand && hasMeaningfulChange(sel.text, cand.markdown));
          const craftMiss = cand
            ? missedBatchCraftGoal(item.kinds, sel.text, cand.markdown)
            : null;

          if (
            item.initialMode === "v3_champion" &&
            !res.candidates.ai_deslop &&
            (!initialHasDiff || craftMiss !== null)
          ) {
            const reinforcedGuidance = craftMiss
              ? `${item.notes.join(" ")} ${craftMiss}`.trim()
              : item.notes.join(" ");
            const stronger = await ctx.bridge.polishSelection(
              {
                selection: sel.text,
                surrounding_before: ctx.state.includeContext ? sel.surroundingBefore : "",
                surrounding_after: ctx.state.includeContext ? sel.surroundingAfter : "",
                doc_title: ctx.state.title,
                user_guidance: reinforcedGuidance,
                taste_presets: Array.from(ctx.state.selectedPresets),
                audience: ctx.state.audience,
                mode: "ai_deslop",
                det_retry: true,
                use_voice_profile: ctx.state.useVoiceProfile,
                remember_preference: false,
              },
              abortSignal,
            );
            if (ctx.runtime.batchStopRequested || runSeq !== ctx.runtime.batchRunSeq) return;
            const aiCand = stronger.candidates.ai_deslop;
            if (aiCand && hasMeaningfulChange(sel.text, aiCand.markdown)) {
              const aiMiss = missedBatchCraftGoal(item.kinds, sel.text, aiCand.markdown);
              if (!initialHasDiff || (craftMiss !== null && aiMiss === null)) {
                res = stronger;
                winnerKey = "ai_deslop";
                cand = aiCand;
              }
            }
          }

          if (ctx.runtime.batchStopRequested || runSeq !== ctx.runtime.batchRunSeq) return;

          if (cand && hasMeaningfulChange(sel.text, cand.markdown)) {
            replacements.push({
              startOffset: item.startOffset,
              endOffset: item.endOffset,
              replacement: cand.markdown,
              suggestionIds: item.suggestionIds,
              adapter: winnerKey,
            });
          } else {
            noOpIds.push(...item.suggestionIds);
          }
        } catch {
          if (ctx.runtime.batchStopRequested || runSeq !== ctx.runtime.batchRunSeq) return;
          failedCount += 1;
        } finally {
          if (
            !ctx.runtime.batchStopRequested &&
            runSeq === ctx.runtime.batchRunSeq &&
            ctx.state.batchProgress
          ) {
            ctx.state.batchProgress = {
              ...ctx.state.batchProgress,
              done: ctx.state.batchProgress.done + 1,
              applied: replacements.length,
            };
            refreshBatchProgressUi();
          }
        }
      }
    };

    const workers = Array.from({ length: workerCount }, () => runWorker());
    await Promise.race([Promise.all(workers), stopPromise]);

    const wasStopped = ctx.runtime.batchStopRequested;
    const completedReplacements = [...replacements];
    const appliedIdsPreview = new Set<string>();
    for (const rep of completedReplacements) {
      for (const sid of rep.suggestionIds) appliedIdsPreview.add(sid);
    }
    // Only mark a suggestion as no-op if NONE of its targets succeeded
    const completedNoOps = Array.from(new Set(noOpIds)).filter(
      (sid) => !appliedIdsPreview.has(sid),
    );
    const agentIdSet = new Set(targets.filter((t) => t.isAgent).map((t) => t.id));

    if (completedNoOps.length > 0) {
      for (const sid of completedNoOps) {
        if (agentIdSet.has(sid)) {
          ctx.state.noOpSuggestionIds.add(sid);
        }
        ctx.state.deselectedSuggestionIds.delete(sid);
      }
      ctx.state.agentSuggestions = ctx.state.agentSuggestions.filter(
        (s) => !ctx.state.noOpSuggestionIds.has(s.id),
      );
    }

    if (completedReplacements.length === 0) {
      if (completedNoOps.length > 0) {
        ctx.render.renderReadoutBar();
        ctx.render.renderCanvasPaper();
        ctx.render.renderInspector();
        ctx.render.renderMobileTabs();
      }
      ctx.actions.showToast(
        wasStopped
          ? "Stopped tightening — no passages modified yet"
          : failedCount > 0
            ? "Could not apply suggestions — check your API key or connection in Settings"
            : completedNoOps.length > 0
              ? `Removed ${completedNoOps.length} no-change suggestion${completedNoOps.length === 1 ? "" : "s"} — passages already clean`
              : "Selected passages already look clean — no changes needed",
      );
      return;
    }

    // Guard against concurrent manual edits while in flight
    if (ctx.state.markdown !== md) {
      ctx.actions.showToast("Document changed while applying suggestions — please retry");
      return;
    }

    ctx.actions.pushUndo(
      wasStopped
        ? `Before applying ${completedReplacements.length} passage${completedReplacements.length === 1 ? "" : "s"} (stopped early)`
        : `Before applying ${completedReplacements.length} suggestion${completedReplacements.length === 1 ? "" : "s"}`,
    );

    // Splice bottom-to-top so earlier character offsets remain byte-exact even for partial subsets
    completedReplacements.sort((a, b) => b.startOffset - a.startOffset);
    let nextMd = md;
    const appliedIds = new Set<string>();
    for (const rep of completedReplacements) {
      nextMd = spliceMarkdown(nextMd, rep.startOffset, rep.endOffset, rep.replacement).markdown;
      for (const sid of rep.suggestionIds) {
        appliedIds.add(sid);
      }
    }

    ctx.state.markdown = nextMd;
    ctx.dom.markdownEditorEl.value = nextMd;
    ctx.dom.emptyCanvasTextareaEl.value = nextMd;
    ctx.parsed = parseMarkdownDocument(nextMd);
    ctx.state.selection = null;
    ctx.state.selectionResult = null;
    ctx.state.floatingPill = null;
    ctx.state.scorecardResult = null;
    ctx.state.agentSuggestions = ctx.state.agentSuggestions.filter((s) => !appliedIds.has(s.id));
    // Only permanently suppress Agent suggestions; deterministic Clarity cues clear
    // truthfully via runInspectNow() so any surviving issues stay visible in Suggestions & Scorecard.
    for (const sid of appliedIds) {
      if (agentIdSet.has(sid)) {
        ctx.state.acceptedSuggestionIds.add(sid);
      }
      ctx.state.deselectedSuggestionIds.delete(sid);
    }

    ctx.state.sessionStats.editsAccepted += completedReplacements.length;
    for (const rep of completedReplacements) {
      if (rep.adapter === "ai_deslop") {
        ctx.state.sessionStats.crispPicks += 1;
      } else {
        ctx.state.sessionStats.steadyPicks += 1;
      }
    }

    ctx.state.lastBatchSummary = {
      appliedSuggestions: appliedIds.size,
      editedPassages: completedReplacements.length,
      remainingAfter: null,
      dismissed: false,
      stopped: wasStopped,
      totalPlanned: merged.length,
    };

    ctx.render.renderAll();
    void ctx.actions.runInspectNow();
    void ctx.actions.saveDraftQuietly();

    const skipNote = !wasStopped && failedCount > 0 ? ` (${failedCount} skipped)` : "";
    ctx.actions.showToast(
      wasStopped
        ? `Stopped — kept ${appliedIds.size} finished suggestion${appliedIds.size === 1 ? "" : "s"} across ${completedReplacements.length} passage${completedReplacements.length === 1 ? "" : "s"}`
        : `Applied ${appliedIds.size} suggestion${appliedIds.size === 1 ? "" : "s"} across ${completedReplacements.length} passage${completedReplacements.length === 1 ? "" : "s"}${skipNote}`,
      { undoable: true, durationMs: 6500 },
    );
  } finally {
    ctx.actions.stopElapsedTimer();
    ctx.state.applyingBatch = false;
    ctx.state.batchProgress = null;
    ctx.runtime.batchStopRequested = false;
    ctx.runtime.batchStopResolver = null;
    ctx.runtime.batchAbortController = null;
    ctx.render.renderToolbar();
    ctx.render.renderInspector();
  }
}
