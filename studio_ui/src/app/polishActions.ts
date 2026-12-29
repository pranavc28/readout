import {
  createActiveSelection,
  extractDocTitle,
  normalizeHeadingKey,
  normalizeNewlines,
  parseMarkdownDocument,
  spliceMarkdown,
  type IndexedBlock,
  type IndexedSection,
} from "../markdown";
import type {
  ActiveSelection,
  AdapterId,
  OpenReadoutPayload,
  PolishSelectionResult,
  SectionRace,
  SelectionPolishMode,
  TighteningSuggestion,
} from "../types";
import type { AppContext } from "./context";
import { hasVoiceProfileContent, readCachedVoiceMarkdown } from "./audienceVoice";
import {
  adapterLabel,
  defaultPickForSection,
  formatRequestError,
  hasMeaningfulChange,
  isSectionTiebreak,
  normalizeAudienceKey,
  serverDefaultWinner,
} from "./helpers";
import type { SectionPick } from "./state";

export function handleToolInput(ctx: AppContext, args: Record<string, unknown>): void {
  const md = typeof args.markdown === "string" ? args.markdown : undefined;
  const filePath = typeof args.file_path === "string" ? args.file_path.trim() : "";
  const title = typeof args.title === "string" ? args.title : undefined;
  const draftId = typeof args.draft_id === "string" ? args.draft_id : undefined;
  const audienceArg = typeof args.audience === "string" ? args.audience.trim() : "";

  if (audienceArg) {
    ctx.actions.applyIncomingAudience(audienceArg, true);
  }

  if (md && md.trim()) {
    ctx.state.sourceKind = filePath ? "file" : "chat";
    loadDocument(ctx, md, title, draftId, false, true);
  } else if (title) {
    ctx.state.title = title;
    ctx.render.renderToolbar();
  }
}

export function handleOpenPayload(ctx: AppContext, payload: OpenReadoutPayload): void {
  if (payload.status) {
    ctx.state.status = payload.status;
    ctx.state.statusError = null;
  }
  if (Array.isArray(payload.audiences) && payload.audiences.length > 0) {
    ctx.state.audiences = payload.audiences;
  }
  if (payload.audience_profile && payload.audience_profile.is_custom) {
    const customProf = payload.audience_profile;
    const alreadyHas = ctx.state.audiences.some(
      (a) => normalizeAudienceKey(a.value) === normalizeAudienceKey(customProf.value),
    );
    if (!alreadyHas) {
      ctx.state.audiences = [...ctx.state.audiences, customProf];
    }
  }
  if (payload.voice_profile) {
    if (hasVoiceProfileContent(payload.voice_profile)) {
      ctx.actions.applyVoiceProfileState(payload.voice_profile);
    } else {
      ctx.actions.applyVoiceProfileState(payload.voice_profile, false);
      if (readCachedVoiceMarkdown()) {
        void ctx.actions.refreshVoiceProfile(true);
      }
    }
  }
  if (typeof payload.audience === "string" && payload.audience.trim()) {
    ctx.actions.applyIncomingAudience(payload.audience.trim(), true);
  }

  const hasMd = typeof payload.markdown === "string" && payload.markdown.trim().length > 0;
  if (
    payload.source_kind === "chat" ||
    payload.source_kind === "file" ||
    payload.source_kind === "empty"
  ) {
    ctx.state.sourceKind = payload.source_kind;
  } else if (hasMd) {
    ctx.state.sourceKind = payload.file_path?.trim() ? "file" : "chat";
  } else {
    ctx.state.sourceKind = "empty";
  }

  const incomingAgentSuggestions = Array.isArray(payload.agent_suggestions)
    ? payload.agent_suggestions
    : [];

  if (hasMd && payload.markdown) {
    loadDocument(
      ctx,
      payload.markdown,
      payload.title,
      payload.draft_id,
      false,
      true,
      incomingAgentSuggestions,
      Boolean(payload.inspection),
    );
  } else {
    ctx.state.agentSuggestions = incomingAgentSuggestions;
    if (payload.title && payload.title.trim()) ctx.state.title = payload.title.trim();
    if (payload.draft_id) ctx.state.draftId = payload.draft_id;
    if (!ctx.state.markdown.trim()) {
      ctx.state.emptyCanvasActive = true;
    }
  }

  if (payload.inspection) {
    ctx.state.inspection = payload.inspection;
    ctx.actions.maybeAutoFocusSuggestionsTab();
  }
  ctx.render.renderAll();
  if (ctx.state.markdown.trim() && ctx.actions.getAllSuggestions().length > 0) {
    ctx.actions.schedulePrefetchTopSuggestions();
  }
}

export function loadDocument(
  ctx: AppContext,
  markdown: string,
  title?: string,
  draftId?: string,
  pushUndoFlag = true,
  resetBaseline = true,
  agentSuggestions: TighteningSuggestion[] = [],
  skipInspect = false,
): void {
  const normalized = normalizeNewlines(markdown);
  if (pushUndoFlag && ctx.state.markdown !== normalized) {
    pushUndo(ctx, "Before loading document");
  }
  ctx.state.markdown = normalized;
  ctx.state.emptyCanvasActive = !normalized.trim();
  if (
    normalized.trim() &&
    ctx.state.viewMode !== "split" &&
    ctx.state.viewMode !== "markdown"
  ) {
    ctx.state.viewMode = "rendered";
  }
  if (resetBaseline) {
    ctx.state.baselineMarkdown = normalized;
    ctx.state.deselectedSuggestionIds.clear();
    ctx.state.dismissedSuggestionIds.clear();
    ctx.state.acceptedSuggestionIds.clear();
    ctx.state.noOpSuggestionIds.clear();
    ctx.state.hoveredSuggestionId = null;
    ctx.state.recentlyAccepted = null;
    if (ctx.runtime.recentlyAcceptedTimer !== null) {
      clearTimeout(ctx.runtime.recentlyAcceptedTimer);
      ctx.runtime.recentlyAcceptedTimer = null;
    }
    ctx.state.sessionStats = {
      editsAccepted: 0,
      crispPicks: 0,
      steadyPicks: 0,
    };
    ctx.state.scorecardResult = null;
    ctx.state.hasAutoFocusedSuggestions = false;
  }
  const extracted = extractDocTitle(normalized);
  ctx.state.title =
    title?.trim() || (extracted !== "Untitled Document" ? extracted : "Untitled Draft");
  if (draftId !== undefined) ctx.state.draftId = draftId;
  ctx.state.agentSuggestions = [...agentSuggestions];
  ctx.state.selection = null;
  ctx.state.selectionResult = null;
  ctx.state.docResult = null;
  ctx.state.errorBanner = null;
  ctx.state.floatingPill = null;
  ctx.parsed = parseMarkdownDocument(normalized);
  if (ctx.dom.markdownEditorEl) {
    ctx.dom.markdownEditorEl.value = normalized;
  }
  if (ctx.dom.emptyCanvasTextareaEl) {
    ctx.dom.emptyCanvasTextareaEl.value = normalized;
  }
  ctx.render.renderAll();
  if (normalized.trim()) {
    if (!skipInspect) {
      void runInspectNow(ctx);
    }
  } else {
    ctx.state.inspection = null;
    ctx.render.renderReadoutBar();
    ctx.render.renderInspector();
  }
}

export function pushUndo(ctx: AppContext, description: string): void {
  ctx.state.undoStack.push({
    markdown: ctx.state.markdown,
    title: ctx.state.title,
    timestamp: Date.now(),
    description,
    sessionStats: { ...ctx.state.sessionStats },
  });
  if (ctx.state.undoStack.length > 30) {
    ctx.state.undoStack.shift();
  }
}

export function performUndo(ctx: AppContext): void {
  const prev = ctx.state.undoStack.pop();
  if (!prev) return;
  ctx.state.markdown = prev.markdown;
  ctx.state.title = prev.title;
  ctx.state.sessionStats = { ...prev.sessionStats };
  ctx.state.emptyCanvasActive = !prev.markdown.trim();
  ctx.state.selection = null;
  ctx.state.selectionResult = null;
  ctx.state.floatingPill = null;
  ctx.state.recentlyAccepted = null;
  ctx.state.lastBatchSummary = null;
  ctx.state.acceptedSuggestionIds.clear();
  ctx.state.noOpSuggestionIds.clear();
  if (ctx.runtime.recentlyAcceptedTimer !== null) {
    clearTimeout(ctx.runtime.recentlyAcceptedTimer);
    ctx.runtime.recentlyAcceptedTimer = null;
  }
  ctx.parsed = parseMarkdownDocument(prev.markdown);
  ctx.dom.markdownEditorEl.value = prev.markdown;
  ctx.dom.emptyCanvasTextareaEl.value = prev.markdown;
  ctx.render.renderAll();
  if (prev.markdown.trim()) {
    scheduleInspect(ctx, 120);
    void ctx.actions.saveDraftQuietly();
  }
  ctx.actions.showToast(`Undid edit (${prev.description})`);
}

export function setActiveSelection(
  ctx: AppContext,
  selection: ActiveSelection | null,
  pillPos: { x: number; y: number } | null = null,
  preserveSuggestionContext = false,
): void {
  ctx.state.selection = selection;
  if (!selection) {
    ctx.state.selectionScopeAnchor = null;
  } else if (!preserveSuggestionContext) {
    // Anchor on the first non-heading block if user selected a full section
    let anchorStart = selection.startOffset;
    let anchorEnd = selection.endOffset;
    let anchorBlockId = selection.blockId;
    if (selection.granularity === "section" && selection.secIdx !== undefined) {
      const firstBodyBlock = ctx.parsed.blocks.find(
        (b) => b.secIdx === selection.secIdx && b.type !== "heading" && b.type !== "hr",
      );
      if (firstBodyBlock) {
        anchorStart = firstBodyBlock.startOffset;
        anchorEnd = firstBodyBlock.endOffset;
        anchorBlockId = firstBodyBlock.id;
      }
    }
    ctx.state.selectionScopeAnchor = {
      startOffset: anchorStart,
      endOffset: anchorEnd,
      blockId: anchorBlockId,
      secIdx: selection.secIdx,
    };
  }
  ctx.state.floatingPill = selection ? pillPos : null;
  ctx.state.errorBanner = null;
  ctx.state.customizeOpen = false;
  ctx.state.recentlyAccepted = null;
  if (ctx.runtime.recentlyAcceptedTimer !== null) {
    clearTimeout(ctx.runtime.recentlyAcceptedTimer);
    ctx.runtime.recentlyAcceptedTimer = null;
  }
  if (!selection || !preserveSuggestionContext) {
    ctx.state.activeSuggestionId = null;
    ctx.state.activeSuggestionCueTitle = null;
    ctx.state.activeSuggestionDetail = null;
    ctx.state.activeSuggestionSeverity = null;
    ctx.state.activeSuggestionHeading = null;
    ctx.state.activeSuggestionGuidance = "";
    if (!selection) {
      ctx.state.userGuidance = "";
    }
  }
  if (!selection || ctx.state.selectionResult?.selection !== selection.text) {
    ctx.state.selectionResult = null;
  }
  if (selection) {
    ctx.state.inspectorTab = "refine";
  }
  ctx.actions.updateWorkspaceWidthClass();
  ctx.render.renderReadoutBar();
  ctx.render.renderCanvasPaper();
  ctx.render.renderNarrowSelectionBar();
  ctx.render.renderFloatingPill();
  ctx.render.renderInspector();
  ctx.render.renderMobileTabs();
}

export function selectBlock(ctx: AppContext, block: IndexedBlock): void {
  const sel = createActiveSelection(ctx.state.markdown, block.startOffset, block.endOffset, {
    granularity: block.type === "heading" && block.depth === 2 ? "phrase" : "paragraph",
    label: `${block.type[0].toUpperCase()}${block.type.slice(1)} block`,
    secIdx: block.secIdx,
    blockId: block.id,
  });
  setActiveSelection(ctx, sel, null);
  focusTasteComposerIfDesktop(ctx);
}

export function selectSection(ctx: AppContext, section: IndexedSection): void {
  const sel = createActiveSelection(ctx.state.markdown, section.startOffset, section.endOffset, {
    granularity: "section",
    label: `Section: ${section.heading}`,
    secIdx: section.secIdx,
  });
  setActiveSelection(ctx, sel, null);
  focusTasteComposerIfDesktop(ctx);
}

export function expandSelectionTo(
  ctx: AppContext,
  target: "sentence" | "paragraph" | "section",
): void {
  const cur = ctx.state.selection;
  if (!cur) return;
  const anchor = ctx.state.selectionScopeAnchor ?? {
    startOffset: cur.startOffset,
    endOffset: cur.endOffset,
    blockId: cur.blockId,
    secIdx: cur.secIdx,
  };
  const md = ctx.state.markdown;
  const pillPos = ctx.state.floatingPill;

  if (target === "section") {
    const sec =
      (anchor.secIdx !== undefined
        ? ctx.parsed.sections.find((s) => s.secIdx === anchor.secIdx)
        : undefined) ??
      ctx.parsed.sections.find(
        (s) => anchor.startOffset >= s.startOffset && anchor.startOffset < s.endOffset,
      );
    if (sec) {
      const nextSel = createActiveSelection(md, sec.startOffset, sec.endOffset, {
        granularity: "section",
        label: `Section: ${sec.heading}`,
        secIdx: sec.secIdx,
      });
      setActiveSelection(ctx, nextSel, pillPos, true);
      return;
    }
  }

  let enclosingBlock =
    (anchor.blockId !== undefined
      ? ctx.parsed.blocks.find((b) => b.id === anchor.blockId)
      : undefined) ??
    ctx.parsed.blocks.find(
      (b) => anchor.startOffset >= b.startOffset && anchor.startOffset < b.endOffset,
    );

  // Never collapse a Section onto its ## heading if a body block exists in that section
  if (enclosingBlock && enclosingBlock.type === "heading" && enclosingBlock.secIdx !== undefined) {
    const bodyBlock = ctx.parsed.blocks.find(
      (b) => b.secIdx === enclosingBlock!.secIdx && b.type !== "heading" && b.type !== "hr",
    );
    if (bodyBlock) {
      enclosingBlock = bodyBlock;
    }
  }

  if (target === "paragraph" && enclosingBlock) {
    const nextSel = createActiveSelection(
      md,
      enclosingBlock.startOffset,
      enclosingBlock.endOffset,
      {
        granularity: "paragraph",
        label: "Paragraph",
        secIdx: enclosingBlock.secIdx,
        blockId: enclosingBlock.id,
      },
    );
    setActiveSelection(ctx, nextSel, pillPos, true);
    return;
  }

  if (target === "sentence" && enclosingBlock) {
    const blockText = md.slice(enclosingBlock.startOffset, enclosingBlock.endOffset);
    const anchorInBlock =
      anchor.startOffset >= enclosingBlock.startOffset &&
      anchor.startOffset < enclosingBlock.endOffset;
    const anchorCoversFullBlock =
      anchorInBlock &&
      anchor.startOffset <= enclosingBlock.startOffset &&
      anchor.endOffset >= enclosingBlock.endOffset;
    const relStart =
      anchorInBlock && !anchorCoversFullBlock
        ? Math.max(0, anchor.startOffset - enclosingBlock.startOffset)
        : 0;
    const relEnd =
      anchorInBlock && !anchorCoversFullBlock
        ? Math.min(
            blockText.length,
            Math.max(relStart + 1, anchor.endOffset - enclosingBlock.startOffset),
          )
        : Math.min(blockText.length, 1);

    // Find nearest sentence boundaries inside the enclosing block
    let sentStart = 0;
    const before = blockText.slice(0, relStart);
    const prevEnd = before.search(/[.!?]["')\]]*\s+[^.!?]*$/);
    if (prevEnd !== -1) {
      const m = before.slice(prevEnd).match(/^[.!?]["')\]]*\s+/);
      sentStart = prevEnd + (m ? m[0].length : 0);
    }

    let sentEnd = blockText.length;
    const after = blockText.slice(relEnd);
    const nextStop = after.search(/[.!?]["')\]]*(?:\s|$)/);
    if (nextStop !== -1) {
      const m = after.slice(nextStop).match(/^[.!?]["')\]]*/);
      sentEnd = relEnd + nextStop + (m ? m[0].length : 1);
    }

    const absStart = enclosingBlock.startOffset + sentStart;
    const absEnd = enclosingBlock.startOffset + sentEnd;
    if (absEnd > absStart) {
      const nextSel = createActiveSelection(md, absStart, absEnd, {
        granularity: "sentence",
        label: "Sentence",
        secIdx: enclosingBlock.secIdx,
        blockId: enclosingBlock.id,
      });
      setActiveSelection(ctx, nextSel, pillPos, true);
    }
  }
}

export function focusTasteComposerIfDesktop(ctx: AppContext): void {
  if (window.innerWidth > 900) {
    requestAnimationFrame(() => {
      const ta =
        ctx.dom.inspectorScrollEl.querySelector<HTMLTextAreaElement>("#taste-guidance-input");
      ta?.focus();
    });
  }
}

export async function refreshStatus(ctx: AppContext): Promise<void> {
  try {
    ctx.state.status = await ctx.bridge.getStatus();
    ctx.state.statusError = null;
  } catch (err) {
    ctx.state.status = null;
    ctx.state.statusError = err instanceof Error ? err.message : "Status unavailable";
  }
  ctx.render.renderToolbar();
}

export function scheduleInspect(ctx: AppContext, delayMs = 450): void {
  if (ctx.runtime.inspectDebounceTimer !== null) {
    clearTimeout(ctx.runtime.inspectDebounceTimer);
  }
  ctx.runtime.inspectDebounceTimer = setTimeout(() => {
    ctx.runtime.inspectDebounceTimer = null;
    void runInspectNow(ctx);
  }, delayMs);
}

export async function runInspectNow(ctx: AppContext): Promise<void> {
  if (!ctx.state.markdown.trim()) {
    ctx.state.inspection = null;
    ctx.state.inspectLoading = false;
    ctx.render.renderReadoutBar();
    ctx.render.renderCanvasPaper();
    ctx.render.renderInspector();
    return;
  }

  const reqId = ++ctx.runtime.inspectRequestSeq;
  ctx.state.inspectLoading = true;
  ctx.render.renderReadoutBar();
  try {
    const result = await ctx.bridge.inspectDocument(ctx.state.markdown);
    if (reqId !== ctx.runtime.inspectRequestSeq) return;
    ctx.state.inspection = result;
    if (ctx.runtime.pendingAcceptPrevCount !== null) {
      const afterCount = ctx.actions.getAllSuggestions().length;
      const resolved = ctx.runtime.pendingAcceptPrevCount - afterCount;
      ctx.runtime.pendingAcceptPrevCount = null;
      if (resolved > 1) {
        ctx.actions.showToast(`Edit applied · resolved ${resolved} overlapping cues`, {
          undoable: true,
          durationMs: 6000,
        });
      }
    }
    if (ctx.state.lastBatchSummary && ctx.state.lastBatchSummary.remainingAfter === null) {
      ctx.state.lastBatchSummary = {
        ...ctx.state.lastBatchSummary,
        remainingAfter: ctx.actions.getAllSuggestions().length,
      };
    }
    ctx.actions.maybeAutoFocusSuggestionsTab();
  } catch {
    if (reqId !== ctx.runtime.inspectRequestSeq) return;
  } finally {
    if (reqId === ctx.runtime.inspectRequestSeq) {
      ctx.state.inspectLoading = false;
      ctx.render.renderReadoutBar();
      ctx.render.renderCanvasPaper();
      ctx.render.renderInspector();
      ctx.render.renderMobileTabs();
      ctx.actions.schedulePrefetchTopSuggestions();
    }
  }
}

export function startElapsedTimer(ctx: AppContext): void {
  stopElapsedTimer(ctx);
  const startedAt = performance.now();
  ctx.state.elapsedSeconds = 0;
  ctx.runtime.elapsedTimerInterval = setInterval(() => {
    ctx.state.elapsedSeconds = (performance.now() - startedAt) / 1000;
    const timerNodes = ctx.root.querySelectorAll<HTMLElement>(".elapsed-timer");
    const text = `${ctx.state.elapsedSeconds.toFixed(1)}s`;
    timerNodes.forEach((el) => {
      el.textContent = text;
    });
  }, 100);
}

export function stopElapsedTimer(ctx: AppContext): void {
  if (ctx.runtime.elapsedTimerInterval !== null) {
    clearInterval(ctx.runtime.elapsedTimerInterval);
    ctx.runtime.elapsedTimerInterval = null;
  }
}

export async function runPolishSelection(
  ctx: AppContext,
  overrideMode?: SelectionPolishMode,
): Promise<void> {
  const sel = ctx.state.selection;
  if (
    !sel ||
    ctx.state.polishingSelection ||
    ctx.state.polishingDoc ||
    ctx.state.applyingBatch
  ) {
    return;
  }

  const customNote = ctx.state.userGuidance.trim();
  const effectiveGuidance = customNote || ctx.state.activeSuggestionGuidance.trim();
  const shouldRemember = ctx.state.saveNoteToVoice && Boolean(customNote);
  if (shouldRemember) {
    ctx.state.saveNoteToVoice = false;
  }

  // If user clicked Suggest Rewrite from Markdown-only view, switch to Split so the inline diff & Accept bar are visible!
  if (ctx.state.viewMode === "markdown") {
    ctx.state.viewMode = "split";
    ctx.render.renderCanvasLayout();
  }

  const asksParaSplitGuidance =
    /(break\s+up|split).*(dense\s+)?paragraph|into\s+\d+[–-]\d+\s+.*paragraphs/i.test(
      effectiveGuidance,
    );
  const activeMode: SelectionPolishMode =
    overrideMode ??
    (asksParaSplitGuidance ? "ai_deslop" : (ctx.state.selectionMode ?? "v3_champion"));
  const selectionSnapshotText = sel.text;
  const reqSeq = ++ctx.runtime.selectionPolishSeq;

  // Pause background prefetch so interactive user rewrites never contend over HTTP/2
  ctx.runtime.prefetchGeneration += 1;

  ctx.state.floatingPill = null;
  ctx.render.renderFloatingPill();
  ctx.state.errorBanner = null;
  ctx.state.polishingSelection = true;
  ctx.state.inspectorTab = "refine";
  ctx.state.narrowPane = "canvas";
  ctx.dom.workspaceEl.dataset.activePane = ctx.state.narrowPane;
  startElapsedTimer(ctx);
  ctx.render.renderMobileTabs();
  ctx.render.renderToolbar();
  ctx.render.renderCanvasPaper();
  ctx.render.renderInspector();

  try {
    let result = await ctx.bridge.polishSelection({
      selection: sel.text,
      surrounding_before: ctx.state.includeContext ? sel.surroundingBefore : undefined,
      surrounding_after: ctx.state.includeContext ? sel.surroundingAfter : undefined,
      doc_title: ctx.state.title,
      user_guidance: effectiveGuidance || undefined,
      taste_presets: Array.from(ctx.state.selectedPresets),
      audience: ctx.state.audience,
      mode: activeMode,
      det_retry: true,
      use_voice_profile: ctx.state.useVoiceProfile,
      remember_preference: shouldRemember,
    });

    // Guard if user dismissed, cancelled, or switched selection while request was in flight
    if (
      reqSeq !== ctx.runtime.selectionPolishSeq ||
      ctx.state.selection?.text !== selectionSnapshotText
    ) {
      return;
    }

    // Auto-escalate to Full Rewrite (ai_deslop) if Light Edit returned no meaningful change
    // OR if the guidance asked to split a dense paragraph and Light Edit kept it as 1 paragraph.
    const lightCand = result.candidates.v3_champion;
    const asksForParagraphSplit =
      /(break\s+up|split).*(dense\s+)?paragraph|into\s+\d+[–-]\d+\s+.*paragraphs/i.test(
        effectiveGuidance,
      );
    const srcParaCount = sel.text.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length;
    const lightParaCount = lightCand
      ? lightCand.markdown.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length
      : srcParaCount;
    const lightMissedParagraphSplit =
      asksForParagraphSplit && srcParaCount === 1 && lightParaCount <= 1;
    const lightIsNoOp =
      activeMode === "v3_champion" &&
      !result.candidates.ai_deslop &&
      Boolean(
        lightCand &&
          (!hasMeaningfulChange(sel.text, lightCand.markdown) || lightMissedParagraphSplit),
      );

    if (lightIsNoOp) {
      try {
        const stronger = await ctx.bridge.polishSelection({
          selection: sel.text,
          surrounding_before: ctx.state.includeContext ? sel.surroundingBefore : undefined,
          surrounding_after: ctx.state.includeContext ? sel.surroundingAfter : undefined,
          doc_title: ctx.state.title,
          user_guidance: effectiveGuidance || undefined,
          taste_presets: Array.from(ctx.state.selectedPresets),
          audience: ctx.state.audience,
          mode: "ai_deslop",
          det_retry: true,
          use_voice_profile: ctx.state.useVoiceProfile,
          remember_preference: false,
        });
        if (
          reqSeq !== ctx.runtime.selectionPolishSeq ||
          ctx.state.selection?.text !== selectionSnapshotText
        ) {
          return;
        }
        if (stronger.candidates.ai_deslop) {
          result = {
            ...result,
            mode: "best_of_2",
            auto_winner: "ai_deslop",
            candidates: {
              ...result.candidates,
              ai_deslop: stronger.candidates.ai_deslop,
            },
          };
        }
      } catch {
        // Fall back gracefully to Light Edit result
      }
    }

    const aiCand = result.candidates.ai_deslop;
    const aiHasDiff = Boolean(aiCand && hasMeaningfulChange(sel.text, aiCand.markdown));
    const v3Cand = result.candidates.v3_champion;
    const v3HasDiff = Boolean(v3Cand && hasMeaningfulChange(sel.text, v3Cand.markdown));
    const aiSplitParagraph =
      asksForParagraphSplit &&
      Boolean(
        aiCand &&
          aiCand.markdown.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length > srcParaCount,
      );

    // If this came from a suggestion (without a custom user note) and produced zero change,
    // remove the useless no-op suggestion from the entire list and return cleanly to Suggestions!
    if (!aiHasDiff && !v3HasDiff && ctx.state.activeSuggestionId && !customNote) {
      ctx.state.polishingSelection = false;
      stopElapsedTimer(ctx);
      ctx.actions.removeNoOpSuggestion(ctx.state.activeSuggestionId, true);
      return;
    }

    ctx.state.selectionResult = result;
    ctx.state.narrowActiveCandidate =
      aiHasDiff && (!v3HasDiff || (lightMissedParagraphSplit && aiSplitParagraph))
        ? "ai_deslop"
        : v3HasDiff && !aiHasDiff
          ? "v3_champion"
          : (result.auto_winner ?? (v3Cand ? "v3_champion" : "ai_deslop"));
    ctx.actions.updateWorkspaceWidthClass();
    if (shouldRemember) {
      void ctx.actions.refreshVoiceProfile(true);
      ctx.actions.showToast("Saved note to My Voice");
    }
  } catch (err) {
    if (reqSeq === ctx.runtime.selectionPolishSeq) {
      ctx.state.errorBanner = formatRequestError(err);
    }
  } finally {
    if (reqSeq === ctx.runtime.selectionPolishSeq) {
      ctx.state.polishingSelection = false;
      stopElapsedTimer(ctx);
      ctx.render.renderToolbar();
      ctx.render.renderReadoutBar();
      ctx.render.renderCanvasPaper();
      ctx.render.renderInspector();
      ctx.render.renderMobileTabs();
      ctx.actions.schedulePrefetchTopSuggestions();
    }
  }
}

export async function runTryStrongerRewrite(ctx: AppContext): Promise<void> {
  const sel = ctx.state.selection;
  const existing = ctx.state.selectionResult;
  if (
    !sel ||
    !existing ||
    ctx.state.polishingSelection ||
    ctx.state.polishingDoc ||
    ctx.state.applyingBatch
  ) {
    return;
  }

  const reqSeq = ++ctx.runtime.selectionPolishSeq;
  ctx.runtime.prefetchGeneration += 1;
  const effectiveGuidance =
    ctx.state.userGuidance.trim() || ctx.state.activeSuggestionGuidance.trim();
  const selectionSnapshotText = sel.text;
  ctx.state.errorBanner = null;
  ctx.state.polishingSelection = true;
  startElapsedTimer(ctx);
  ctx.render.renderCanvasPaper();
  ctx.render.renderInspector();

  try {
    const stronger = await ctx.bridge.polishSelection({
      selection: sel.text,
      surrounding_before: ctx.state.includeContext ? sel.surroundingBefore : undefined,
      surrounding_after: ctx.state.includeContext ? sel.surroundingAfter : undefined,
      doc_title: ctx.state.title,
      user_guidance: effectiveGuidance || undefined,
      audience: ctx.state.audience,
      mode: "ai_deslop",
      det_retry: true,
      use_voice_profile: ctx.state.useVoiceProfile,
      remember_preference: false,
    });
    if (
      reqSeq !== ctx.runtime.selectionPolishSeq ||
      ctx.state.selection?.text !== selectionSnapshotText
    ) {
      return;
    }
    const merged: PolishSelectionResult = {
      ...existing,
      mode: "best_of_2",
      candidates: {
        ...existing.candidates,
        ...(stronger.candidates.ai_deslop ? { ai_deslop: stronger.candidates.ai_deslop } : {}),
      },
    };
    const aiHasDiff = Boolean(
      merged.candidates.ai_deslop &&
        hasMeaningfulChange(sel.text, merged.candidates.ai_deslop.markdown),
    );
    const v3HasDiff = Boolean(
      merged.candidates.v3_champion &&
        hasMeaningfulChange(sel.text, merged.candidates.v3_champion.markdown),
    );
    if (!aiHasDiff && !v3HasDiff && ctx.state.activeSuggestionId && !ctx.state.userGuidance.trim()) {
      ctx.state.polishingSelection = false;
      stopElapsedTimer(ctx);
      ctx.actions.removeNoOpSuggestion(ctx.state.activeSuggestionId, true);
      return;
    }
    ctx.state.selectionResult = merged;
    if (merged.candidates.ai_deslop && aiHasDiff) {
      ctx.state.narrowActiveCandidate = "ai_deslop";
    }
  } catch (err) {
    if (reqSeq === ctx.runtime.selectionPolishSeq) {
      ctx.state.errorBanner = formatRequestError(err);
    }
  } finally {
    if (reqSeq === ctx.runtime.selectionPolishSeq) {
      ctx.state.polishingSelection = false;
      stopElapsedTimer(ctx);
      ctx.render.renderCanvasPaper();
      ctx.render.renderInspector();
      ctx.actions.schedulePrefetchTopSuggestions();
    }
  }
}

export async function runPolishFullDocument(ctx: AppContext): Promise<void> {
  if (
    !ctx.state.markdown.trim() ||
    ctx.state.polishingDoc ||
    ctx.state.polishingSelection ||
    ctx.state.applyingBatch
  ) {
    return;
  }

  const trimmedNote = ctx.state.userGuidance.trim();
  const shouldRemember = ctx.state.saveNoteToVoice && Boolean(trimmedNote);
  if (shouldRemember) {
    ctx.state.saveNoteToVoice = false;
  }

  if (ctx.state.emptyCanvasActive) {
    ctx.state.emptyCanvasActive = false;
    ctx.state.viewMode = "rendered";
    ctx.render.renderCanvasLayout();
    ctx.render.renderCanvasPaper();
  }

  ctx.runtime.prefetchGeneration += 1;
  ctx.state.floatingPill = null;
  ctx.render.renderFloatingPill();
  ctx.state.errorBanner = null;
  ctx.state.polishingDoc = true;
  ctx.state.inspectorTab = "document";
  ctx.state.narrowPane = "inspector";
  ctx.dom.workspaceEl.dataset.activePane = ctx.state.narrowPane;
  startElapsedTimer(ctx);
  ctx.render.renderToolbar();
  ctx.render.renderMobileTabs();
  ctx.render.renderInspector();

  const snapshot = ctx.state.markdown;
  try {
    const result = await ctx.bridge.polishDocument({
      markdown: snapshot,
      mode: "best_of_2",
      user_guidance: trimmedNote || undefined,
      taste_presets: Array.from(ctx.state.selectedPresets),
      audience: ctx.state.audience,
      det_retry: true,
      use_voice_profile: ctx.state.useVoiceProfile,
      remember_preference: shouldRemember,
    });

    ctx.state.docResult = result;
    ctx.state.docSourceSnapshot = snapshot;
    ctx.state.docSectionPicks = new Map<number, SectionPick>();

    let firstTiebreak: number | null = null;
    for (const sec of result.sections) {
      const isTie = isSectionTiebreak(sec);
      if (isTie && firstTiebreak === null) {
        firstTiebreak = sec.sec_idx;
      }
      const defaultPick = defaultPickForSection(sec);
      ctx.state.docSectionPicks.set(sec.sec_idx, defaultPick);
    }

    ctx.state.docSelectedSecIdx =
      firstTiebreak ?? (result.sections.length > 0 ? result.sections[0].sec_idx : null);
    ctx.actions.updateWorkspaceWidthClass();
    if (shouldRemember) {
      void ctx.actions.refreshVoiceProfile(true);
    }
    ctx.actions.showToast(
      shouldRemember
        ? `Full Rewrite ready in ${result.wall_latency_s.toFixed(1)}s · saved note to My Voice`
        : `Full Rewrite ready in ${result.wall_latency_s.toFixed(1)}s`,
    );
  } catch (err) {
    ctx.state.errorBanner = formatRequestError(err);
  } finally {
    ctx.state.polishingDoc = false;
    stopElapsedTimer(ctx);
    ctx.render.renderToolbar();
    ctx.render.renderReadoutBar();
    ctx.render.renderCanvasPaper();
    ctx.render.renderInspector();
    ctx.render.renderMobileTabs();
  }
}

export function acceptSelectionCandidate(ctx: AppContext, adapter: AdapterId): void {
  const sel = ctx.state.selection;
  const cand = ctx.state.selectionResult?.candidates[adapter];
  if (!sel || !cand) return;

  const label = adapterLabel(adapter);
  pushUndo(ctx, `Accepted ${label} on ${sel.granularity}`);

  const spliced = spliceMarkdown(ctx.state.markdown, sel.startOffset, sel.endOffset, cand.markdown);
  ctx.state.markdown = spliced.markdown;
  ctx.parsed = parseMarkdownDocument(spliced.markdown);
  ctx.dom.markdownEditorEl.value = spliced.markdown;
  ctx.dom.emptyCanvasTextareaEl.value = spliced.markdown;
  const nextExtractedTitle = extractDocTitle(spliced.markdown);
  if (nextExtractedTitle !== "Untitled Document") {
    ctx.state.title = nextExtractedTitle;
  }

  ctx.state.sessionStats.editsAccepted += 1;
  if (adapter === "ai_deslop") {
    ctx.state.sessionStats.crispPicks += 1;
  } else {
    ctx.state.sessionStats.steadyPicks += 1;
  }

  const prevSuggestionCount = ctx.actions.getAllSuggestions().length;
  if (ctx.state.activeSuggestionId) {
    const acceptedId = ctx.state.activeSuggestionId;
    const acceptedSug = ctx.actions.getAllRawSuggestions().find((s) => s.id === acceptedId);
    // Permanently suppress Agent suggestions; deterministic Clarity cues re-evaluate truthfully on re-inspect
    if (acceptedSug?.isAgent) {
      ctx.state.acceptedSuggestionIds.add(acceptedId);
    }
    ctx.state.deselectedSuggestionIds.delete(acceptedId);
    ctx.state.agentSuggestions = ctx.state.agentSuggestions.filter((s) => s.id !== acceptedId);
  }
  ctx.runtime.pendingAcceptPrevCount = prevSuggestionCount;

  // Quietly record take choice into voice.md if voice memory is active
  void ctx.actions.recordTakeChoiceQuietly(adapter === "ai_deslop" ? "crisp" : "steady");

  // Invalidate any in-flight prefetch or rewrite from the old document state
  ctx.runtime.prefetchGeneration += 1;
  ctx.state.polishingSelection = false;
  stopElapsedTimer(ctx);

  // Terminal end state: clear selection & review UI completely, return inspector cleanly
  // to all Suggestions (with the accepted suggestion removed and count decremented),
  // and highlight the newly updated passage in calm emerald inside the document canvas!
  ctx.state.selection = null;
  ctx.state.selectionResult = null;
  ctx.state.selectionScopeAnchor = null;
  ctx.state.floatingPill = null;
  ctx.state.activeSuggestionId = null;
  ctx.state.activeSuggestionCueTitle = null;
  ctx.state.activeSuggestionDetail = null;
  ctx.state.activeSuggestionSeverity = null;
  ctx.state.activeSuggestionHeading = null;
  ctx.state.activeSuggestionGuidance = "";
  ctx.state.userGuidance = "";
  ctx.state.errorBanner = null;
  ctx.state.customizeOpen = false;
  ctx.state.addingCustomAudienceFor = null;
  ctx.state.hoveredSuggestionId = null;
  ctx.actions.clearHoverSpotlight();
  ctx.state.inspectorTab = "refine";
  ctx.state.narrowPane = "canvas";
  ctx.dom.workspaceEl.dataset.activePane = "canvas";

  ctx.state.recentlyAccepted = {
    startOffset: spliced.newStart,
    endOffset: spliced.newEnd,
    label,
    secIdx: sel.secIdx,
    timestamp: Date.now(),
  };
  if (ctx.runtime.recentlyAcceptedTimer !== null) {
    clearTimeout(ctx.runtime.recentlyAcceptedTimer);
  }
  ctx.runtime.recentlyAcceptedTimer = setTimeout(() => {
    ctx.runtime.recentlyAcceptedTimer = null;
    if (ctx.state.recentlyAccepted) {
      ctx.state.recentlyAccepted = null;
      ctx.render.renderCanvasPaper();
    }
  }, 7000);

  ctx.actions.updateWorkspaceWidthClass();
  ctx.render.renderAll();
  ctx.actions.showToast("Edit applied", { undoable: true, durationMs: 6500 });
  scheduleInspect(ctx, 120);
  void ctx.actions.saveDraftQuietly();
}

export function pickDocSectionCandidate(ctx: AppContext, secIdx: number, pick: SectionPick): void {
  ctx.state.docSectionPicks.set(secIdx, pick);
  ctx.render.renderCanvasPaper();
  ctx.render.renderInspector();
  const label = pick === "original" ? "Original" : adapterLabel(pick);
  ctx.actions.showToast(`Section ${secIdx + 1} set to ${label}`);
}

function reconstructMarkdownWithPicks(
  ctx: AppContext,
  baseMarkdown: string,
  sections: SectionRace[],
): string {
  const parsedOut = parseMarkdownDocument(baseMarkdown);

  if (parsedOut.sections.length === 0 && sections.length === 1) {
    const only = sections[0];
    const pick = ctx.state.docSectionPicks.get(only.sec_idx);
    if (pick === "original") return normalizeNewlines(only.source_markdown).trim() + "\n";
    if (pick && only.candidates[pick]) {
      return normalizeNewlines(only.candidates[pick]!.markdown).trim() + "\n";
    }
    return baseMarkdown;
  }

  const replacements: Array<{ start: number; end: number; text: string }> = [];

  for (const sec of sections) {
    const pick = ctx.state.docSectionPicks.get(sec.sec_idx);
    if (!pick) continue;

    let chosenText = "";
    if (pick === "original") {
      chosenText = normalizeNewlines(sec.source_markdown).trim();
    } else {
      const cand = sec.candidates[pick];
      if (!cand) continue;
      chosenText = normalizeNewlines(cand.markdown).trim();
    }

    const normKey = normalizeHeadingKey(sec.heading);
    const matched =
      parsedOut.sections.find((s) => s.normalizedHeading === normKey) ??
      parsedOut.sections[sec.sec_idx];

    if (matched) {
      const outHasHeading = /^##\s+/m.test(chosenText);
      if (!outHasHeading && sec.heading && !sec.heading.startsWith("#")) {
        chosenText = `## ${sec.heading}\n\n${chosenText}`;
      }
      replacements.push({
        start: matched.startOffset,
        end: matched.endOffset,
        text: chosenText,
      });
    }
  }

  if (replacements.length === 0) return baseMarkdown;

  replacements.sort((a, b) => b.start - a.start);
  let result = parsedOut.normalizedMarkdown;
  for (const rep of replacements) {
    result = `${result.slice(0, rep.start)}${rep.text}${result.slice(rep.end)}`;
  }
  return result;
}

export function applyAllDocumentPicks(ctx: AppContext): void {
  const docRes = ctx.state.docResult;
  if (!docRes) return;

  pushUndo(ctx, "Applied Full Rewrite");

  let hasCustomOverride = false;
  let crispDelta = 0;
  let steadyDelta = 0;

  for (const sec of docRes.sections) {
    const picked = ctx.state.docSectionPicks.get(sec.sec_idx) ?? defaultPickForSection(sec);
    if (picked === "ai_deslop") crispDelta += 1;
    else if (picked === "v3_champion") steadyDelta += 1;

    const serverWinner = serverDefaultWinner(sec);
    if (picked && picked !== serverWinner) {
      hasCustomOverride = true;
    }
  }

  let finalMarkdown = normalizeNewlines(docRes.rewritten_markdown || ctx.state.docSourceSnapshot);

  if (hasCustomOverride && docRes.sections.length > 0) {
    finalMarkdown = reconstructMarkdownWithPicks(ctx, finalMarkdown, docRes.sections);
  }

  ctx.state.markdown = finalMarkdown;
  const nextDocTitle = extractDocTitle(finalMarkdown);
  if (nextDocTitle !== "Untitled Document") {
    ctx.state.title = nextDocTitle;
  }
  ctx.parsed = parseMarkdownDocument(finalMarkdown);
  ctx.dom.markdownEditorEl.value = finalMarkdown;
  ctx.dom.emptyCanvasTextareaEl.value = finalMarkdown;

  if (crispDelta + steadyDelta > 0) {
    ctx.state.sessionStats.crispPicks += crispDelta;
    ctx.state.sessionStats.steadyPicks += steadyDelta;
    ctx.state.sessionStats.editsAccepted += crispDelta + steadyDelta;
    if (crispDelta > steadyDelta) {
      void ctx.actions.recordTakeChoiceQuietly("crisp");
    } else if (steadyDelta > crispDelta) {
      void ctx.actions.recordTakeChoiceQuietly("steady");
    }
  } else if (finalMarkdown !== ctx.state.docSourceSnapshot) {
    ctx.state.sessionStats.editsAccepted += 1;
  }

  ctx.state.selection = null;
  ctx.state.selectionResult = null;
  ctx.state.docResult = null;
  ctx.state.inspectorTab = "refine";
  ctx.actions.updateWorkspaceWidthClass();

  ctx.render.renderAll();
  ctx.actions.showToast("Applied edits across all sections — click Scorecard to view impact");
  scheduleInspect(ctx, 80);
  void ctx.actions.saveDraftQuietly();
}
