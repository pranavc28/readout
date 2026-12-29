import {
  countWords,
  createActiveSelection,
  normalizeHeadingKey,
  type IndexedBlock,
  type IndexedSection,
} from "../markdown";
import type {
  ActiveSelection,
  InspectSection,
  PolishSelectionResult,
  SelectionGranularity,
  SelectionPolishMode,
  TighteningSuggestion,
} from "../types";
import type { AppContext, SuggestionTargetResolution } from "./context";
import { hasMeaningfulChange } from "./helpers";
import { SEVERITY_LABELS, SEVERITY_ORDER, type EnrichedSuggestion } from "./state";

function inferAgentSemanticKinds(s: TighteningSuggestion): Set<string> {
  const kinds = new Set<string>();
  const text = `${s.title || ""} ${s.detail || ""} ${s.suggested_note || ""}`.toLowerCase();
  if (
    /(break\s+up|split).*(dense\s+)?paragraph|wall\s+of\s+prose|into\s+\d+[–-]\d+\s+.*paragraphs/.test(
      text,
    )
  ) {
    kinds.add("dense_paragraphs");
  }
  if (/long\s+sentence|multi-clause|over\s+\d+\s*words/.test(text)) {
    kinds.add("long_sentences");
  }
  if (/passive\s+(voice|construction)|active\s+voice/.test(text)) {
    kinds.add("passive_voice");
  }
  if (/vague\s+qualifier|softener|hedg/.test(text)) {
    kinds.add("vague_qualifiers");
  }
  if (/wordy\s+phrase|filler\s+phrase/.test(text)) {
    kinds.add("wordy_phrases");
  }
  if (/bold[- ]?lead[- ]?in|bullet\s+soup|pseudo[- ]?heading|ai\s+framing|recap\s+heading/.test(text)) {
    kinds.add("slop");
  }
  if (/question\s+heading/.test(text)) {
    kinds.add("question_heading");
  }
  if (/numbered\s+heading|heading\s+number|remove\s+numbering/.test(text)) {
    kinds.add("numbered_heading");
  }
  return kinds;
}

function extractSuggestionNeedles(s: TighteningSuggestion): string[] {
  const needles: string[] = [];
  if (s.excerpt && s.excerpt.trim().length >= 4) {
    const clean = s.excerpt
      .trim()
      .replace(/^["'“]+|["'”]+$/g, "")
      .replace(/\.{3,}$/, "")
      .trim();
    if (clean.length >= 4) needles.push(clean);
  }
  for (const src of [s.title, s.detail]) {
    if (!src) continue;
    const matches = src.matchAll(/["“]([^"”]{4,90})["”]/g);
    for (const m of matches) {
      const phrase = m[1].trim();
      if (phrase.length >= 4) needles.push(phrase);
    }
  }
  return Array.from(new Set(needles));
}

function findSpanInRawMarkdown(
  rawText: string,
  baseOffset: number,
  excerpt: string,
): { start: number; end: number } | null {
  const clean = excerpt
    .trim()
    .replace(/^["'“]+|["'”]+$/g, "")
    .replace(/\.{3,}$/, "")
    .trim();
  if (clean.length < 6) return null;

  // 1. Direct case-insensitive substring match
  const lowRaw = rawText.toLowerCase();
  const lowClean = clean.toLowerCase();
  const directIdx = lowRaw.indexOf(lowClean);
  if (directIdx !== -1) {
    return { start: baseOffset + directIdx, end: baseOffset + directIdx + clean.length };
  }

  // 2. Whitespace-tolerant regex match (handles line wraps inside Markdown paragraphs)
  const tokens = clean.split(/\s+/).filter(Boolean);
  if (tokens.length >= 2) {
    const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = tokens.map(esc).join("\\s+");
    try {
      const rx = new RegExp(pattern, "i");
      const m = rx.exec(rawText);
      if (m) {
        return { start: baseOffset + m.index, end: baseOffset + m.index + m[0].length };
      }
    } catch {
      // Fallback below if huge excerpt
    }
    // 3. Anchor first 5 words + last 4 words inside the same block
    if (tokens.length >= 10) {
      const headRx = new RegExp(tokens.slice(0, 5).map(esc).join("\\s+"), "i");
      const tailRx = new RegExp(tokens.slice(-4).map(esc).join("\\s+"), "i");
      const hm = headRx.exec(rawText);
      if (hm) {
        const rest = rawText.slice(hm.index);
        const tm = tailRx.exec(rest);
        if (tm) {
          return {
            start: baseOffset + hm.index,
            end: baseOffset + hm.index + tm.index + tm[0].length,
          };
        }
      }
    }
  }
  return null;
}

export function resolveSuggestionTarget(
  ctx: AppContext,
  s: EnrichedSuggestion,
): SuggestionTargetResolution {
  const normHeading = s.heading ? normalizeHeadingKey(s.heading) : "";
  let matchedSection: IndexedSection | undefined;
  if (normHeading && normHeading !== "document" && normHeading !== "document-wide") {
    matchedSection = ctx.parsed.sections.find((sec) => sec.normalizedHeading === normHeading);
  }
  if (!matchedSection && s.sec_idx !== null && s.sec_idx >= 0) {
    matchedSection =
      ctx.parsed.sections.find((sec) => sec.secIdx === s.sec_idx) ??
      ctx.parsed.sections[s.sec_idx];
  }

  const needles = extractSuggestionNeedles(s);
  const isHeadingCue = s.kind === "numbered_heading" || s.kind === "question_heading";
  const candidateBlocks = matchedSection
    ? ctx.parsed.blocks.filter(
        (b) =>
          b.startOffset >= matchedSection!.startOffset &&
          b.endOffset <= matchedSection!.endOffset &&
          (isHeadingCue || b.id !== matchedSection!.headingBlockId) &&
          b.type !== "hr",
      )
    : ctx.parsed.blocks.filter((b) => (isHeadingCue || b.type !== "heading") && b.type !== "hr");

  const proseBlocks = candidateBlocks.filter((b) => b.type !== "code");
  const searchPool = proseBlocks.length > 0 ? proseBlocks : candidateBlocks;

  let matchedBlock: IndexedBlock | null = null;
  if (needles.length > 0) {
    for (const blk of searchPool) {
      const low = blk.raw.replace(/\s+/g, " ").toLowerCase();
      if (needles.some((n) => low.includes(n.replace(/\s+/g, " ").toLowerCase().slice(0, 60)))) {
        matchedBlock = blk;
        break;
      }
    }
    if (!matchedBlock && matchedSection) {
      // Fallback across full doc if excerpt sits slightly outside section bounds
      for (const blk of ctx.parsed.blocks) {
        if (blk.type === "code" || blk.type === "hr") continue;
        const low = blk.raw.replace(/\s+/g, " ").toLowerCase();
        if (needles.some((n) => low.includes(n.replace(/\s+/g, " ").toLowerCase().slice(0, 60)))) {
          matchedBlock = blk;
          break;
        }
      }
    }
  }

  let primaryBlock: IndexedBlock | null = matchedBlock;
  let extraBlocks: IndexedBlock[] = [];
  if (!primaryBlock) {
    if (searchPool.length > 0) {
      primaryBlock = searchPool[0];
      extraBlocks = searchPool.slice(1, 3);
    } else if (matchedSection) {
      primaryBlock =
        ctx.parsed.blocks.find((b) => b.id === matchedSection!.headingBlockId) ?? null;
    } else {
      primaryBlock = ctx.parsed.blocks[0] ?? null;
    }
  }

  const secHeading = matchedSection?.heading || s.heading || "Document";
  const sectionLabel =
    matchedSection && !secHeading.startsWith("§") ? `§${secHeading}` : secHeading;
  const kindLabel = s.isAgent
    ? "Agent suggestion"
    : s.kind
      ? s.kind
          .replace(/_/g, " ")
          .replace(/\b\w/g, (ch) => ch.toUpperCase())
          .replace(/\bAi\b/g, "AI")
      : "Clarity cue";
  const wordCount = primaryBlock ? countWords(primaryBlock.raw) : 0;

  return {
    primaryBlock,
    extraBlocks,
    matchedSection,
    needles,
    sectionLabel,
    kindLabel,
    wordCount,
  };
}

export function getAllRawSuggestions(ctx: AppContext): EnrichedSuggestion[] {
  const out: EnrichedSuggestion[] = [];
  const seen = new Set<string>();
  const agentBlockKinds = new Set<string>();

  const pushUnique = (s: TighteningSuggestion, isAgent = false) => {
    if (!s || !s.title) return;
    const stableId = s.id || `${s.sec_idx ?? "doc"}::${s.kind}::${s.title.toLowerCase()}`;
    if (seen.has(stableId)) return;

    const enriched: EnrichedSuggestion = { ...s, id: stableId, isAgent };

    if (isAgent) {
      const inferredKinds = inferAgentSemanticKinds(s);
      if (inferredKinds.size > 0 && ctx.parsed.blocks.length > 0) {
        const target = resolveSuggestionTarget(ctx, enriched);
        const blkId = target.primaryBlock?.id;
        if (blkId !== undefined) {
          for (const k of inferredKinds) {
            agentBlockKinds.add(`${blkId}::${k}`);
          }
        }
      }
    } else if (agentBlockKinds.size > 0 && ctx.parsed.blocks.length > 0) {
      // Avoid double-counting when an Agent card already covers the exact same block + clarity kind
      const target = resolveSuggestionTarget(ctx, enriched);
      const blkId = target.primaryBlock?.id;
      if (blkId !== undefined && agentBlockKinds.has(`${blkId}::${s.kind}`)) {
        return;
      }
    }

    seen.add(stableId);
    out.push(enriched);
  };

  for (const s of ctx.state.agentSuggestions) {
    pushUnique(s, true);
  }
  for (const s of ctx.state.inspection?.suggestions ?? []) {
    pushUnique(s, false);
  }
  for (const sec of ctx.state.inspection?.sections ?? []) {
    for (const s of sec.suggestions ?? []) {
      pushUnique(
        {
          ...s,
          sec_idx: s.sec_idx !== undefined ? s.sec_idx : sec.sec_idx,
          heading: s.heading || sec.heading,
        },
        false,
      );
    }
  }

  return out;
}

export function getAllSuggestions(ctx: AppContext): EnrichedSuggestion[] {
  return getAllRawSuggestions(ctx).filter(
    (s) =>
      !ctx.state.dismissedSuggestionIds.has(s.id) &&
      !ctx.state.acceptedSuggestionIds.has(s.id) &&
      !ctx.state.noOpSuggestionIds.has(s.id),
  );
}

export function getDismissedSuggestionsCount(ctx: AppContext): number {
  return getAllRawSuggestions(ctx).filter((s) => ctx.state.dismissedSuggestionIds.has(s.id)).length;
}

export function clearHoverSpotlight(ctx: AppContext): void {
  ctx.dom.renderedPaperEl
    .querySelectorAll(".is-hover-spotlight, .is-hover-spotlight-child")
    .forEach((el) => el.classList.remove("is-hover-spotlight", "is-hover-spotlight-child"));
  ctx.dom.renderedPaperEl
    .querySelectorAll("mark.readout-cue-mark.is-active-cue")
    .forEach((el) => el.classList.remove("is-active-cue"));
}

export function clearSectionLinkedCards(ctx: AppContext): void {
  ctx.dom.inspectorScrollEl
    .querySelectorAll(".suggestion-card.is-section-linked")
    .forEach((el) => el.classList.remove("is-section-linked"));
}

export function removeNoOpSuggestion(
  ctx: AppContext,
  suggestionId: string,
  showToastFlag = true,
): void {
  if (!suggestionId) return;
  ctx.state.noOpSuggestionIds.add(suggestionId);
  ctx.state.deselectedSuggestionIds.delete(suggestionId);
  ctx.state.agentSuggestions = ctx.state.agentSuggestions.filter((s) => s.id !== suggestionId);
  if (ctx.state.hoveredSuggestionId === suggestionId) {
    ctx.state.hoveredSuggestionId = null;
    clearHoverSpotlight(ctx);
  }
  if (ctx.state.activeSuggestionId === suggestionId) {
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
    ctx.state.inspectorTab = "refine";
    ctx.state.narrowPane = "inspector";
    ctx.dom.workspaceEl.dataset.activePane = "inspector";
  }
  ctx.actions.updateWorkspaceWidthClass();
  ctx.render.renderReadoutBar();
  ctx.render.renderCanvasPaper();
  ctx.render.renderNarrowSelectionBar();
  ctx.render.renderFloatingPill();
  ctx.render.renderInspector();
  ctx.render.renderMobileTabs();
  if (showToastFlag) {
    ctx.actions.showToast("No changes needed — removed suggestion from list");
  }
}

export function dismissSuggestion(ctx: AppContext, id: string): void {
  if (!id) return;
  ctx.state.dismissedSuggestionIds.add(id);
  ctx.state.deselectedSuggestionIds.delete(id);
  if (ctx.state.hoveredSuggestionId === id) {
    ctx.state.hoveredSuggestionId = null;
    clearHoverSpotlight(ctx);
  }
  if (ctx.state.activeSuggestionId === id) {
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
    ctx.state.inspectorTab = "refine";
  }
  ctx.actions.updateWorkspaceWidthClass();
  ctx.render.renderReadoutBar();
  ctx.render.renderCanvasPaper();
  ctx.render.renderNarrowSelectionBar();
  ctx.render.renderFloatingPill();
  ctx.render.renderInspector();
  ctx.render.renderMobileTabs();
  ctx.actions.showToast("Suggestion dismissed — click Restore anytime to bring it back");
}

export function restoreDismissedSuggestions(ctx: AppContext): void {
  const count = getDismissedSuggestionsCount(ctx);
  ctx.state.dismissedSuggestionIds.clear();
  ctx.render.renderReadoutBar();
  ctx.render.renderCanvasPaper();
  ctx.render.renderInspector();
  ctx.render.renderMobileTabs();
  if (count > 0) {
    ctx.actions.showToast(`Restored ${count} dismissed suggestion${count === 1 ? "" : "s"}`);
  }
}

export function previewSectionSuggestionsOnRight(
  ctx: AppContext,
  secIdx: number,
  heading: string,
): void {
  clearSectionLinkedCards(ctx);
  if (ctx.state.inspectorTab !== "refine" || ctx.state.selection) return;
  const normHeading = normalizeHeadingKey(heading || "");
  const cards = Array.from(
    ctx.dom.inspectorScrollEl.querySelectorAll<HTMLElement>("[data-suggestion-card-id]"),
  );
  const matches = cards.filter((card) => {
    const cSec = card.dataset.suggestionSecIdx ?? "";
    const cHead = card.dataset.suggestionSecHeading ?? "";
    return (cSec !== "" && Number(cSec) === secIdx) || (normHeading && cHead === normHeading);
  });
  if (matches.length === 0) return;
  for (const m of matches) {
    m.classList.add("is-section-linked");
  }
  const first = matches[0];
  const paneRect = ctx.dom.inspectorScrollEl.getBoundingClientRect();
  const cardRect = first.getBoundingClientRect();
  if (cardRect.top < paneRect.top + 8 || cardRect.bottom > paneRect.bottom - 8) {
    first.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

export function scrollDocumentToSuggestion(ctx: AppContext, suggestion: EnrichedSuggestion): void {
  if (ctx.actions.isShowingEmptyCanvas() || ctx.state.viewMode === "markdown") return;
  const mark = ctx.dom.renderedPaperEl.querySelector<HTMLElement>(
    `mark.readout-cue-mark[data-cue-id="${CSS.escape(suggestion.id)}"]`,
  );
  if (mark) {
    mark.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const target = resolveSuggestionTarget(ctx, suggestion);
  if (!target.primaryBlock) return;
  const primaryEl = ctx.dom.renderedPaperEl.querySelector<HTMLElement>(
    `[data-block-id="${target.primaryBlock.id}"]`,
  );
  primaryEl?.scrollIntoView({ behavior: "smooth", block: "center" });
}

export function highlightCueInElement(
  container: HTMLElement,
  phrases: string[],
  suggestion: EnrichedSuggestion,
): boolean {
  if (phrases.length === 0) return false;
  const sorted = [...phrases].filter((p) => p.length >= 4).sort((a, b) => b.length - a.length);
  let highlightedAny = false;
  for (const phrase of sorted) {
    // Match first ~90 chars cleanly if a multi-sentence passage spans inline code tags
    const rawNeedles = [phrase];
    const firstSentence = phrase.split(/(?<=[.!?])\s+/)[0]?.trim() ?? "";
    if (firstSentence.length >= 12 && firstSentence !== phrase) {
      rawNeedles.push(firstSentence);
    }
    if (phrase.length > 70) {
      rawNeedles.push(phrase.slice(0, 64).trim());
    }
    let matchedThisPhrase = false;
    for (const needle of rawNeedles) {
      if (matchedThisPhrase || needle.length < 4) break;
      const needleLow = needle.toLowerCase();
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      const textNodes: Text[] = [];
      let cur = walker.nextNode();
      while (cur) {
        const parentEl = cur.parentElement;
        if (
          parentEl &&
          !parentEl.closest("code, pre, mark, math, annotation, [data-math], [data-inline-diff-ui]") &&
          (cur.nodeValue?.toLowerCase().includes(needleLow) ?? false)
        ) {
          textNodes.push(cur as Text);
        }
        cur = walker.nextNode();
      }
      for (const node of textNodes) {
        const val = node.nodeValue ?? "";
        const idx = val.toLowerCase().indexOf(needleLow);
        if (idx === -1) continue;
        const range = document.createRange();
        range.setStart(node, idx);
        range.setEnd(node, Math.min(val.length, idx + needle.length));
        const mark = document.createElement("mark");
        mark.className = `readout-cue-mark sev-${suggestion.severity}`;
        mark.dataset.cueId = suggestion.id;
        mark.title = `${SEVERITY_LABELS[suggestion.severity]} · ${suggestion.title} (click to view)`;
        try {
          range.surroundContents(mark);
          matchedThisPhrase = true;
          highlightedAny = true;
          break;
        } catch {
          // Ignore cross-element boundary edge cases safely
        }
      }
    }
    if (highlightedAny) break;
  }
  return highlightedAny;
}

export function setHoveredSuggestion(ctx: AppContext, suggestion: EnrichedSuggestion | null): void {
  const nextId = suggestion?.id ?? null;
  if (ctx.state.hoveredSuggestionId === nextId) return;
  ctx.state.hoveredSuggestionId = nextId;

  ctx.dom.inspectorScrollEl
    .querySelectorAll<HTMLElement>("[data-suggestion-card-id]")
    .forEach((el) => {
      el.classList.toggle("is-hovered", nextId !== null && el.dataset.suggestionCardId === nextId);
    });

  clearHoverSpotlight(ctx);
  if (!suggestion || ctx.actions.isShowingEmptyCanvas() || ctx.state.viewMode === "markdown") return;

  // Emphasize any inline cue marks for this suggestion (zero layout shift, zero involuntary scroll!)
  const marks = ctx.dom.renderedPaperEl.querySelectorAll<HTMLElement>(
    `mark.readout-cue-mark[data-cue-id="${CSS.escape(suggestion.id)}"]`,
  );
  marks.forEach((m) => m.classList.add("is-active-cue"));

  const target = resolveSuggestionTarget(ctx, suggestion);
  if (!target.primaryBlock) return;

  const primaryEl = ctx.dom.renderedPaperEl.querySelector<HTMLElement>(
    `[data-block-id="${target.primaryBlock.id}"]`,
  );
  primaryEl?.classList.add("is-hover-spotlight");

  for (const extra of target.extraBlocks) {
    const extraEl = ctx.dom.renderedPaperEl.querySelector<HTMLElement>(
      `[data-block-id="${extra.id}"]`,
    );
    extraEl?.classList.add("is-hover-spotlight-child");
  }
}

export function getSuggestionsForSection(
  ctx: AppContext,
  sec: IndexedSection,
  inspSec?: InspectSection,
): EnrichedSuggestion[] {
  const all = getAllSuggestions(ctx);
  const result: EnrichedSuggestion[] = [];
  const seen = new Set<string>();

  for (const s of all) {
    const matchesIdx =
      s.sec_idx !== null &&
      (inspSec ? s.sec_idx === inspSec.sec_idx : s.sec_idx === sec.secIdx);
    const matchesHeading =
      Boolean(s.heading) && normalizeHeadingKey(s.heading) === sec.normalizedHeading;

    if (matchesIdx || matchesHeading) {
      const key = s.id || `${s.kind}::${s.title}`;
      if (!seen.has(key)) {
        seen.add(key);
        result.push(s);
      }
    }
  }

  return result.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

export function maybeAutoFocusSuggestionsTab(ctx: AppContext): void {
  if (ctx.state.hasAutoFocusedSuggestions) return;
  if (
    ctx.state.selection ||
    ctx.state.docResult ||
    ctx.state.polishingSelection ||
    ctx.state.polishingDoc ||
    ctx.state.inspectorTab === "voice"
  ) {
    return;
  }
  const suggestions = getAllSuggestions(ctx);
  if (suggestions.length > 0) {
    ctx.state.inspectorTab = "refine";
    ctx.state.hasAutoFocusedSuggestions = true;
  }
}

export function jumpToSectionSuggestions(ctx: AppContext, secIdx: number, heading = ""): void {
  ctx.state.selection = null;
  ctx.state.selectionResult = null;
  ctx.state.floatingPill = null;
  ctx.state.suggestionsSeverityFilter = "all";
  ctx.state.suggestionsFilter = "all";
  ctx.state.inspectorTab = "refine";
  ctx.state.narrowPane = "inspector";
  ctx.dom.workspaceEl.dataset.activePane = "inspector";
  ctx.state.flashedSuggestionSecIdx = secIdx;
  ctx.state.flashedSuggestionHeading = heading ? normalizeHeadingKey(heading) : null;
  ctx.state.flashedSuggestionId = null;
  ctx.actions.updateWorkspaceWidthClass();
  ctx.render.renderCanvasPaper();
  ctx.render.renderNarrowSelectionBar();
  ctx.render.renderFloatingPill();
  ctx.render.renderMobileTabs();
  ctx.render.renderInspector();

  const normHeading = ctx.state.flashedSuggestionHeading;
  requestAnimationFrame(() => {
    const cards = Array.from(
      ctx.dom.inspectorScrollEl.querySelectorAll<HTMLElement>("[data-suggestion-card-id]"),
    );
    const firstMatch = cards.find((card) => {
      const cSec = card.dataset.suggestionSecIdx ?? "";
      const cHead = card.dataset.suggestionSecHeading ?? "";
      return (cSec !== "" && Number(cSec) === secIdx) || (normHeading && cHead === normHeading);
    });
    firstMatch?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });

  if (ctx.runtime.flashTimer !== null) clearTimeout(ctx.runtime.flashTimer);
  ctx.runtime.flashTimer = setTimeout(() => {
    ctx.state.flashedSuggestionSecIdx = null;
    ctx.state.flashedSuggestionHeading = null;
    ctx.state.flashedSuggestionId = null;
    ctx.dom.inspectorScrollEl
      .querySelectorAll(".suggestion-card.is-flash")
      .forEach((el) => el.classList.remove("is-flash"));
  }, 2000);
}

export function jumpToSuggestionById(ctx: AppContext, id: string): void {
  ctx.state.selection = null;
  ctx.state.selectionResult = null;
  ctx.state.floatingPill = null;
  ctx.state.suggestionsSeverityFilter = "all";
  ctx.state.suggestionsFilter = "all";
  ctx.state.inspectorTab = "refine";
  ctx.state.narrowPane = "inspector";
  ctx.dom.workspaceEl.dataset.activePane = "inspector";
  ctx.state.flashedSuggestionId = id;
  ctx.state.flashedSuggestionSecIdx = null;
  ctx.state.flashedSuggestionHeading = null;
  ctx.actions.updateWorkspaceWidthClass();
  ctx.render.renderCanvasPaper();
  ctx.render.renderNarrowSelectionBar();
  ctx.render.renderFloatingPill();
  ctx.render.renderMobileTabs();
  ctx.render.renderInspector();

  requestAnimationFrame(() => {
    const card = ctx.dom.inspectorScrollEl.querySelector<HTMLElement>(
      `[data-suggestion-card-id="${CSS.escape(id)}"]`,
    );
    card?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  });

  if (ctx.runtime.flashTimer !== null) clearTimeout(ctx.runtime.flashTimer);
  ctx.runtime.flashTimer = setTimeout(() => {
    ctx.state.flashedSuggestionId = null;
    ctx.dom.inspectorScrollEl
      .querySelectorAll(".suggestion-card.is-flash")
      .forEach((el) => el.classList.remove("is-flash"));
  }, 2000);
}

export function findSurgicalSelectionForSuggestion(
  ctx: AppContext,
  s: TighteningSuggestion,
): { sel: ActiveSelection; scrollBlockId?: number } | null {
  const md = ctx.state.markdown;
  if (!md.trim()) return null;

  const enriched: EnrichedSuggestion = {
    ...s,
    isAgent: s.kind === "agent" || s.id.startsWith("agent_"),
  };
  const loc = resolveSuggestionTarget(ctx, enriched);
  const matchedSection = loc.matchedSection;
  const primaryBlock =
    loc.primaryBlock &&
    loc.primaryBlock.type !== "code" &&
    !loc.primaryBlock.isMermaid &&
    loc.primaryBlock.type !== "hr"
      ? loc.primaryBlock
      : null;

  const isListWideCue = (blk: IndexedBlock): boolean => {
    if (blk.type !== "list") return false;
    const combined = `${s.title} ${s.detail} ${s.suggested_note}`.toLowerCase();
    return (
      s.kind === "slop" ||
      s.kind === "bullet_heavy" ||
      /\b(bold|lead[- ]?in|bullet|list|four|items|regimes)\b/.test(combined) ||
      /^(?:[-*+]|\d+\.)\s+\*\*/.test((s.excerpt || "").trim())
    );
  };

  const isParagraphWideCue = (): boolean => {
    if (s.kind === "dense_paragraphs") return true;
    const combined = `${s.title} ${s.detail} ${s.suggested_note}`.toLowerCase();
    return /(break\s+up|split).*(dense\s+)?paragraph|into\s+\d+[–-]\d+\s+.*paragraphs/.test(
      combined,
    );
  };
  const wantsWholeParagraph = isParagraphWideCue();

  // 1. Surgical match: exact sentence/passage span inside the matched prose block (or whole block for list/dense-paragraph cues)
  if (s.kind !== "bullet_heavy" && s.excerpt && s.excerpt.trim().length >= 6) {
    if (primaryBlock) {
      if (isListWideCue(primaryBlock) || (wantsWholeParagraph && primaryBlock.type === "paragraph")) {
        const sel = createActiveSelection(md, primaryBlock.startOffset, primaryBlock.endOffset, {
          granularity: "paragraph",
          label: s.heading || (primaryBlock.type === "list" ? "List" : "Paragraph"),
          secIdx: primaryBlock.secIdx,
          blockId: primaryBlock.id,
        });
        if (sel) return { sel, scrollBlockId: primaryBlock.id };
      }
      const span = findSpanInRawMarkdown(primaryBlock.raw, primaryBlock.startOffset, s.excerpt);
      if (span && span.end > span.start) {
        const blockLen = Math.max(1, primaryBlock.raw.trim().length);
        const isWholeBlock = span.end - span.start >= blockLen * 0.85;
        const gran: SelectionGranularity = isWholeBlock ? "paragraph" : "sentence";
        const sel = createActiveSelection(md, span.start, span.end, {
          granularity: gran,
          label: s.heading || (gran === "sentence" ? "Sentence" : "Paragraph"),
          secIdx: primaryBlock.secIdx,
          blockId: primaryBlock.id,
        });
        if (sel) return { sel, scrollBlockId: primaryBlock.id };
      }
    }

    // Try searching inside the matched section prose blocks (never crossing into Mermaid/code)
    const scopeBlocks = matchedSection
      ? ctx.parsed.blocks.filter(
          (b) =>
            b.startOffset >= matchedSection.startOffset &&
            b.endOffset <= matchedSection.endOffset &&
            b.type !== "code" &&
            !b.isMermaid &&
            b.type !== "hr",
        )
      : ctx.parsed.blocks.filter((b) => b.type !== "code" && !b.isMermaid && b.type !== "hr");

    for (const blk of scopeBlocks) {
      const span = findSpanInRawMarkdown(blk.raw, blk.startOffset, s.excerpt);
      if (span && span.end > span.start) {
        if (isListWideCue(blk) || (wantsWholeParagraph && blk.type === "paragraph")) {
          const sel = createActiveSelection(md, blk.startOffset, blk.endOffset, {
            granularity: "paragraph",
            label: s.heading || (blk.type === "list" ? "List" : "Paragraph"),
            secIdx: blk.secIdx,
            blockId: blk.id,
          });
          if (sel) return { sel, scrollBlockId: blk.id };
        }
        const blockLen = Math.max(1, blk.raw.trim().length);
        const gran: SelectionGranularity =
          span.end - span.start >= blockLen * 0.85 ? "paragraph" : "sentence";
        const sel = createActiveSelection(md, span.start, span.end, {
          granularity: gran,
          label: s.heading || (gran === "sentence" ? "Sentence" : "Paragraph"),
          secIdx: blk.secIdx,
          blockId: blk.id,
        });
        if (sel) return { sel, scrollBlockId: blk.id };
      }
    }
  }

  // 2. Single containing prose paragraph block (NOT the whole 247-word section or Mermaid!)
  if (s.kind !== "bullet_heavy" && primaryBlock && primaryBlock.type !== "heading") {
    const sel = createActiveSelection(md, primaryBlock.startOffset, primaryBlock.endOffset, {
      granularity: "paragraph",
      label: s.heading || "Paragraph",
      secIdx: primaryBlock.secIdx,
      blockId: primaryBlock.id,
    });
    if (sel) return { sel, scrollBlockId: primaryBlock.id };
  }

  // 3. Whole section fallback (only for section-wide cues like bullet_heavy or no block match)
  if (matchedSection) {
    const sel = createActiveSelection(md, matchedSection.startOffset, matchedSection.endOffset, {
      granularity: "section",
      label: `Section: ${matchedSection.heading}`,
      secIdx: matchedSection.secIdx,
    });
    if (sel) return { sel, scrollBlockId: matchedSection.headingBlockId };
  }

  // 4. Preamble / document fallback
  if (ctx.parsed.sections.length > 0 && ctx.parsed.sections[0].startOffset > 20) {
    const preambleEnd = ctx.parsed.sections[0].startOffset;
    const preambleText = md.slice(0, preambleEnd).trimEnd();
    const sel = createActiveSelection(md, 0, preambleText.length, {
      granularity: "excerpt",
      label: "Opening / Preamble",
    });
    if (sel) return { sel, scrollBlockId: ctx.parsed.blocks[0]?.id };
  }

  const fallbackSel = createActiveSelection(md, 0, md.length, {
    granularity: ctx.parsed.sections.length === 1 ? "section" : "excerpt",
    label: s.heading || ctx.state.title || "Document",
  });
  return fallbackSel ? { sel: fallbackSel, scrollBlockId: ctx.parsed.blocks[0]?.id } : null;
}

export function computePrefetchKey(ctx: AppContext, suggestionId: string): string {
  const md = ctx.state.markdown;
  let hash = 2166136261;
  for (let i = 0; i < md.length; i++) {
    hash ^= md.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${hash >>> 0}::${ctx.state.audience}::${suggestionId}`;
}

export function getPrefetchedResult(
  ctx: AppContext,
  suggestionId: string,
  selectionText: string,
): PolishSelectionResult | null {
  const entry = ctx.runtime.prefetchCache.get(computePrefetchKey(ctx, suggestionId));
  if (!entry) return null;
  if (entry.selectionText !== selectionText) return null;
  return entry.result;
}

export function isSuggestionPrefetched(ctx: AppContext, suggestionId: string): boolean {
  const entry = ctx.runtime.prefetchCache.get(computePrefetchKey(ctx, suggestionId));
  if (!entry) return false;
  const cands = entry.result.candidates;
  const cand =
    cands[entry.result.auto_winner ?? "v3_champion"] ?? cands.v3_champion ?? cands.ai_deslop;
  return Boolean(cand && hasMeaningfulChange(entry.selectionText, cand.markdown));
}

function markSuggestionCardReadyInDom(ctx: AppContext, suggestionId: string): void {
  if (ctx.state.inspectorTab !== "refine" || ctx.state.selection) return;
  const card = ctx.dom.inspectorScrollEl.querySelector<HTMLElement>(
    `[data-suggestion-card-id="${CSS.escape(suggestionId)}"]`,
  );
  if (!card) return;
  const meta = card.querySelector<HTMLElement>(".suggestion-card-meta");
  if (!meta || meta.querySelector(".ready-pill")) return;
  const pill = document.createElement("span");
  pill.className = "pill-badge ready-pill";
  pill.title = "Pre-computed in background — instant diff";
  pill.textContent = "⚡ Ready";
  meta.appendChild(pill);
}

export function schedulePrefetchTopSuggestions(ctx: AppContext): void {
  const md = ctx.state.markdown;
  if (
    !md.trim() ||
    ctx.state.polishingDoc ||
    ctx.state.polishingSelection ||
    ctx.state.applyingBatch
  ) {
    return;
  }
  if (ctx.state.status && ctx.state.status.has_api_key === false) return;

  const allCandidates = [...getAllSuggestions(ctx)].sort((a, b) => {
    const sevDiff = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
    if (sevDiff !== 0) return sevDiff;
    if (Boolean(a.isAgent) !== Boolean(b.isAgent)) return a.isAgent ? -1 : 1;
    const secA = a.sec_idx ?? 9999;
    const secB = b.sec_idx ?? 9999;
    return secA - secB;
  });
  if (allCandidates.length === 0) return;

  const rawLimit =
    ctx.state.status?.recommended_prefetch_limit ??
    ctx.state.status?.runtime?.recommended_prefetch_limit ??
    ctx.state.status?.prefetch_limit;
  const prefetchLimit =
    typeof rawLimit === "number" ? Math.max(0, Math.floor(rawLimit)) : allCandidates.length;
  if (prefetchLimit <= 0) return;

  const candidates = allCandidates.slice(0, prefetchLimit).filter((s) => {
    const key = computePrefetchKey(ctx, s.id);
    return !ctx.runtime.prefetchCache.has(key) && !ctx.runtime.prefetchInFlight.has(key);
  });
  if (candidates.length === 0) return;

  const gen = ++ctx.runtime.prefetchGeneration;

  const runQueue = async () => {
    // Short idle breather before background prefetch starts so initial load stays snappy
    await new Promise((r) => setTimeout(r, 450));
    let nextIdx = 0;
    let throttled = false;
    const workerCount = Math.min(2, candidates.length);

    const runWorker = async () => {
      while (!throttled) {
        if (
          gen !== ctx.runtime.prefetchGeneration ||
          ctx.state.markdown !== md ||
          ctx.state.applyingBatch ||
          ctx.state.polishingDoc ||
          ctx.state.polishingSelection
        ) {
          return;
        }
        const i = nextIdx++;
        if (i >= candidates.length) return;

        const s = candidates[i];
        const key = computePrefetchKey(ctx, s.id);
        if (ctx.runtime.prefetchCache.has(key) || ctx.runtime.prefetchInFlight.has(key)) continue;
        const surgical = findSurgicalSelectionForSuggestion(ctx, s);
        if (!surgical) continue;
        const { sel } = surgical;
        const initialMode = ctx.actions.chooseInitialAdapterForSuggestion(s, sel.text);

        const taskPromise: Promise<PolishSelectionResult | null> = (async () => {
          try {
            let res = await ctx.bridge.polishSelection({
              selection: sel.text,
              surrounding_before: ctx.state.includeContext ? sel.surroundingBefore : undefined,
              surrounding_after: ctx.state.includeContext ? sel.surroundingAfter : undefined,
              doc_title: ctx.state.title,
              user_guidance: (s.suggested_note || s.title).trim() || undefined,
              audience: ctx.state.audience,
              mode: initialMode,
              det_retry: true,
              use_voice_profile: ctx.state.useVoiceProfile,
              remember_preference: false,
            });
            if (ctx.state.markdown !== md) return null;

            const primaryCand =
              res.candidates[initialMode === "ai_deslop" ? "ai_deslop" : "v3_champion"];
            const primaryHasDiff = Boolean(
              primaryCand && hasMeaningfulChange(sel.text, primaryCand.markdown),
            );
            const guidanceText = `${s.title} ${s.detail} ${s.suggested_note || ""}`;
            const asksParaSplit =
              s.kind === "dense_paragraphs" ||
              /(break\s+up|split).*(dense\s+)?paragraph|into\s+\d+[–-]\d+\s+.*paragraphs/i.test(
                guidanceText,
              );
            const srcParas = sel.text.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length;
            const primaryParas = primaryCand
              ? primaryCand.markdown.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length
              : srcParas;
            const missedParaSplit = asksParaSplit && srcParas === 1 && primaryParas <= 1;

            if (initialMode === "v3_champion" && (!primaryHasDiff || missedParaSplit)) {
              const stronger = await ctx.bridge.polishSelection({
                selection: sel.text,
                surrounding_before: ctx.state.includeContext ? sel.surroundingBefore : undefined,
                surrounding_after: ctx.state.includeContext ? sel.surroundingAfter : undefined,
                doc_title: ctx.state.title,
                user_guidance: (s.suggested_note || s.title).trim() || undefined,
                audience: ctx.state.audience,
                mode: "ai_deslop",
                det_retry: true,
                use_voice_profile: ctx.state.useVoiceProfile,
                remember_preference: false,
              });
              if (ctx.state.markdown !== md) return null;
              const aiCand = stronger.candidates.ai_deslop;
              const aiHasDiff = Boolean(aiCand && hasMeaningfulChange(sel.text, aiCand.markdown));
              if (!aiHasDiff && !primaryHasDiff) {
                // Never silently remove suggestions during background prefetch — keep counts stable
                // until the user explicitly acts on or dismisses a card.
                return null;
              }
              if (aiCand) {
                const aiParas = aiCand.markdown
                  .replace(/\r\n/g, "\n")
                  .trim()
                  .split(/\n\s*\n/).length;
                const preferAi =
                  aiHasDiff && (!primaryHasDiff || (missedParaSplit && aiParas > srcParas));
                res = {
                  ...res,
                  mode: "best_of_2",
                  auto_winner: preferAi ? "ai_deslop" : (res.auto_winner ?? "v3_champion"),
                  candidates: {
                    ...res.candidates,
                    ai_deslop: aiCand,
                  },
                };
              }
            } else if (initialMode === "ai_deslop" && !primaryHasDiff) {
              return null;
            }

            ctx.runtime.prefetchCache.set(key, { selectionText: sel.text, result: res });
            markSuggestionCardReadyInDom(ctx, s.id);
            return res;
          } catch (err) {
            // Stop background queue immediately on rate-limit / overload so interactive calls stay snappy
            const msg = err instanceof Error ? err.message : String(err ?? "");
            if (/\b(429|503)\b|rate limit|overloaded|too many requests/i.test(msg)) {
              throttled = true;
            }
            return null;
          } finally {
            ctx.runtime.prefetchInFlight.delete(key);
          }
        })();

        ctx.runtime.prefetchInFlight.set(key, taskPromise);
        await taskPromise;
        if (!throttled && nextIdx < candidates.length) {
          await new Promise((r) => setTimeout(r, 150));
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  };

  void runQueue();
}

async function joinInFlightPrefetchOrRun(
  ctx: AppContext,
  inFlight: Promise<PolishSelectionResult | null>,
  selectionSnapshotText: string,
  fallbackMode: SelectionPolishMode,
): Promise<void> {
  const reqSeq = ++ctx.runtime.selectionPolishSeq;
  ctx.runtime.prefetchGeneration += 1;
  ctx.state.polishingSelection = true;
  ctx.actions.startElapsedTimer();
  ctx.render.renderToolbar();
  ctx.render.renderCanvasPaper();
  ctx.render.renderInspector();

  try {
    const res = await inFlight;
    if (
      reqSeq !== ctx.runtime.selectionPolishSeq ||
      ctx.state.selection?.text !== selectionSnapshotText
    ) {
      return;
    }
    if (res) {
      const cand =
        res.candidates[res.auto_winner ?? "v3_champion"] ??
        res.candidates.v3_champion ??
        res.candidates.ai_deslop;
      if (cand && hasMeaningfulChange(selectionSnapshotText, cand.markdown)) {
        ctx.state.selectionResult = res;
        ctx.state.narrowActiveCandidate =
          res.auto_winner ?? (res.candidates.v3_champion ? "v3_champion" : "ai_deslop");
        ctx.actions.updateWorkspaceWidthClass();
        return;
      }
    }
    // If the joined prefetch returned null (e.g. removed as no-op or failed), fall back cleanly
    if (
      ctx.state.activeSuggestionId &&
      ctx.state.noOpSuggestionIds.has(ctx.state.activeSuggestionId)
    ) {
      ctx.state.selection = null;
      ctx.state.selectionResult = null;
      return;
    }
    ctx.state.polishingSelection = false;
    ctx.actions.stopElapsedTimer();
    await ctx.actions.runPolishSelection(fallbackMode);
  } finally {
    if (reqSeq === ctx.runtime.selectionPolishSeq) {
      ctx.state.polishingSelection = false;
      ctx.actions.stopElapsedTimer();
      ctx.render.renderToolbar();
      ctx.render.renderReadoutBar();
      ctx.render.renderCanvasPaper();
      ctx.render.renderInspector();
      ctx.render.renderMobileTabs();
      schedulePrefetchTopSuggestions(ctx);
    }
  }
}

export function highlightAndTightenSuggestion(ctx: AppContext, s: TighteningSuggestion): void {
  const md = ctx.state.markdown;
  if (!md.trim() || ctx.state.applyingBatch || ctx.state.polishingDoc) return;

  if (ctx.state.scorecardOpen) {
    ctx.state.scorecardOpen = false;
    ctx.render.renderScorecardModal();
  }

  if (ctx.state.emptyCanvasActive || ctx.state.viewMode === "markdown") {
    ctx.state.emptyCanvasActive = false;
    ctx.state.viewMode = "rendered";
    ctx.render.renderToolbar();
    ctx.render.renderCanvasLayout();
  }

  const surgical = findSurgicalSelectionForSuggestion(ctx, s);
  if (!surgical) return;
  const { sel, scrollBlockId } = surgical;

  const cachedRaw = getPrefetchedResult(ctx, s.id, sel.text);
  const cachedCand = cachedRaw
    ? (cachedRaw.candidates[cachedRaw.auto_winner ?? "v3_champion"] ??
      cachedRaw.candidates.v3_champion ??
      cachedRaw.candidates.ai_deslop)
    : null;
  const cachedHasDiff = Boolean(
    cachedRaw && cachedCand && hasMeaningfulChange(sel.text, cachedCand.markdown),
  );
  const cached = cachedHasDiff ? cachedRaw : null;

  ctx.state.activeSuggestionId = s.id;
  ctx.state.activeSuggestionCueTitle = s.title;
  ctx.state.activeSuggestionDetail = (s.detail || s.suggested_note || "").trim() || null;
  ctx.state.activeSuggestionSeverity = s.severity;
  ctx.state.activeSuggestionHeading = s.heading || null;
  ctx.state.activeSuggestionGuidance = (s.suggested_note || s.title).trim();
  ctx.state.userGuidance = "";
  ctx.state.saveNoteToVoice = false;
  ctx.state.customizeOpen = false;
  ctx.state.recentlyAccepted = null;
  if (ctx.runtime.recentlyAcceptedTimer !== null) {
    clearTimeout(ctx.runtime.recentlyAcceptedTimer);
    ctx.runtime.recentlyAcceptedTimer = null;
  }
  ctx.state.selectionResult = cached;
  if (cached) {
    ctx.state.narrowActiveCandidate =
      cached.auto_winner ?? (cached.candidates.v3_champion ? "v3_champion" : "ai_deslop");
  }
  ctx.state.errorBanner = null;
  ctx.state.selection = sel;
  ctx.state.selectionScopeAnchor = {
    startOffset: sel.startOffset,
    endOffset: sel.endOffset,
    blockId: sel.blockId,
    secIdx: sel.secIdx,
  };
  ctx.state.floatingPill = null;
  ctx.state.inspectorTab = "refine";
  ctx.state.narrowPane = "canvas";
  ctx.dom.workspaceEl.dataset.activePane = "canvas";
  ctx.actions.updateWorkspaceWidthClass();

  ctx.render.renderCanvasPaper();
  ctx.render.renderNarrowSelectionBar();
  ctx.render.renderFloatingPill();
  ctx.render.renderInspector();
  ctx.render.renderMobileTabs();

  requestAnimationFrame(() => {
    const targetEl =
      ctx.dom.renderedPaperEl.querySelector<HTMLElement>("[data-inline-diff-ui='true']") ??
      (scrollBlockId !== undefined
        ? ctx.dom.renderedPaperEl.querySelector<HTMLElement>(`[data-block-id="${scrollBlockId}"]`)
        : null);
    targetEl?.scrollIntoView({ behavior: "smooth", block: "center" });
    ctx.dom.inspectorScrollEl.scrollTop = 0;
  });

  // 0 ms instant if prefetched with a real diff; coalesce with in-flight prefetch if running;
  // otherwise pick the optimal Inkling adapter on the first call!
  if (!cached) {
    const prefetchKey = computePrefetchKey(ctx, s.id);
    const inFlight = ctx.runtime.prefetchInFlight.get(prefetchKey);
    const chosenMode = ctx.actions.chooseInitialAdapterForSuggestion(s, sel.text);
    if (inFlight) {
      void joinInFlightPrefetchOrRun(ctx, inFlight, sel.text, chosenMode);
    } else {
      void ctx.actions.runPolishSelection(chosenMode);
    }
  }
}
