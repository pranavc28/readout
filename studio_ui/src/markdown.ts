import { marked, type Token, type TokenizerAndRendererExtension } from "marked";
import { renderLatexToMathMl } from "./math";
import type { ActiveSelection, InspectSection, SelectionGranularity } from "./types";

const blockMathExtension: TokenizerAndRendererExtension = {
  name: "blockMath",
  level: "block",
  start(src: string) {
    return src.match(/\$\$/)?.index;
  },
  tokenizer(src: string) {
    const match = src.match(/^[ \t]*\$\$([\s\S]+?)\$\$[ \t]*(?:\n+|$)/);
    if (!match) return undefined;
    return {
      type: "blockMath",
      raw: match[0],
      text: match[1].trim(),
    };
  },
  renderer(token) {
    return renderLatexToMathMl(String(token.text ?? ""), true);
  },
};

const inlineMathExtension: TokenizerAndRendererExtension = {
  name: "inlineMath",
  level: "inline",
  start(src: string) {
    return src.match(/\$/)?.index;
  },
  tokenizer(src: string) {
    const dispMatch = src.match(/^\$\$([^$\n]+?)\$\$/);
    if (dispMatch) {
      return {
        type: "inlineMath",
        raw: dispMatch[0],
        text: dispMatch[1].trim(),
        displayMode: true,
      };
    }
    const inlineMatch = src.match(/^\$(?!\s)(?!\$)([^$\n]+?)(?<!\s)(?<!\\)\$(?!\$)(?![0-9])/);
    if (!inlineMatch) return undefined;
    return {
      type: "inlineMath",
      raw: inlineMatch[0],
      text: inlineMatch[1].trim(),
      displayMode: false,
    };
  },
  renderer(token) {
    return renderLatexToMathMl(
      String(token.text ?? ""),
      Boolean((token as { displayMode?: boolean }).displayMode),
    );
  },
};

marked.use({
  gfm: true,
  breaks: false,
  extensions: [blockMathExtension, inlineMathExtension],
});

export interface IndexedBlock {
  id: number;
  type: string;
  depth?: number;
  headingText?: string;
  isMermaid?: boolean;
  mermaidSource?: string;
  startOffset: number;
  endOffset: number;
  raw: string;
  html: string;
  secIdx?: number;
}

export interface IndexedSection {
  secIdx: number;
  heading: string;
  normalizedHeading: string;
  startOffset: number;
  endOffset: number;
  headingBlockId: number;
}

export interface ParsedDocument {
  normalizedMarkdown: string;
  blocks: IndexedBlock[];
  sections: IndexedSection[];
}

export function normalizeNewlines(md: string): string {
  return md.replace(/\r\n?/g, "\n");
}

export function countWords(text: string): number {
  const matches = text.trim().match(/\S+/g);
  return matches ? matches.length : 0;
}

export function normalizeHeadingKey(heading: string): string {
  return heading
    .replace(/^#+\s*/, "")
    .replace(/[`*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function extractDocTitle(markdown: string): string {
  const lines = normalizeNewlines(markdown).split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("# ")) {
      return trimmed.slice(2).trim();
    }
  }
  return "Untitled Document";
}

function escapeAttr(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function unescapeHtmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

export function buildMermaidProtectedSlabHtml(
  mermaidSource: string,
  codeBlockHtml: string,
  lockIconHtml = "",
): string {
  const encoded = encodeURIComponent(mermaidSource.trim());
  return `
    <div class="md-protected-slab mermaid-slab" data-mermaid-slab="true" data-mermaid-view="diagram">
      <div class="md-protected-bar">
        <span class="mermaid-bar-left">
          <span>mermaid</span>
          <button type="button" class="mermaid-toggle-btn" data-mermaid-toggle="true" aria-pressed="false" title="Toggle between rendered diagram and raw Mermaid source">Source</button>
        </span>
        <span class="md-protected-badge">${lockIconHtml}<span>Protected · Verbatim</span></span>
      </div>
      <div class="mermaid-render-host" data-mermaid-source="${escapeAttr(encoded)}">
        <div class="mermaid-loading-placeholder">Rendering Mermaid diagram…</div>
      </div>
      <div class="mermaid-source-wrap" hidden>${codeBlockHtml}</div>
    </div>
  `;
}

function sanitizeRenderedHtml(html: string): string {
  // Strip any raw <script> or inline event handlers from untrusted markdown HTML
  // and wrap <table> elements in a scrollable container so wide tables never clip.
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (tableHtml) => `<div class="table-wrap">${tableHtml}</div>`);
}

export function renderInlineSnippetHtml(rawInlineMarkdown: string): string {
  const normalized = normalizeNewlines(rawInlineMarkdown);
  if (!normalized) return "";
  const leading = normalized.match(/^\s+/)?.[0] ?? "";
  const trailing = normalized.match(/\s+$/)?.[0] ?? "";
  const core = normalized.trim();
  if (!core) return normalized;
  const html = marked.parseInline(core, { async: false });
  const sanitized = sanitizeRenderedHtml(typeof html === "string" ? html : "");
  return `${leading}${sanitized}${trailing}`;
}

const METADATA_LINE_RE =
  /^\s*(?:\*{0,2}(?:Status|Date|Updated|Last\s+Updated|Created|Author(?:s|\(s\))?|Co-?[Aa]uthor(?:s|\(s\))?|Owner(?:s|\(s\))?|Reviewers?|Approvers?|Sponsor|Team|Audience|Scope|Base\s+Model|Model|Version|Target|Release|Link|Doc|Document|PR|Issue|Tracking(?:\s+Issue)?|Repo|Repository|Summary|TL;DR)\*{0,2}\s*:\*{0,2})\s+\S/i;

/**
 * Ensures consecutive front-matter / metadata lines (e.g. `Status: ...`, `**Date:** ...`,
 * `**Base Model:** ...`, `**Scope:** ...`) render on distinct lines even when a line omits
 * two trailing spaces, without altering the underlying Markdown offsets.
 */
export function preserveMetadataLineBreaks(raw: string): string {
  if (!raw.includes("\n")) return raw;
  const lines = raw.split("\n");
  const metaCount = lines.filter((ln) => METADATA_LINE_RE.test(ln)).length;
  if (metaCount < 2) return raw;
  return lines
    .map((ln, idx) => {
      if (idx >= lines.length - 1) return ln;
      const curIsMeta = METADATA_LINE_RE.test(ln);
      const nextIsMeta = METADATA_LINE_RE.test(lines[idx + 1]);
      if ((curIsMeta || nextIsMeta) && !ln.endsWith("  ") && ln.trim().length > 0) {
        return `${ln}  `;
      }
      return ln;
    })
    .join("\n");
}

export function renderInlineMarkdownHtml(markdown: string, lockIconHtml = ""): string {
  const prepared = normalizeNewlines(markdown)
    .split(/\n{2,}/)
    .map((blk) => preserveMetadataLineBreaks(blk))
    .join("\n\n");
  const html = marked.parse(prepared, { async: false });
  const sanitized = sanitizeRenderedHtml(typeof html === "string" ? html : "");
  return sanitized.replace(
    /<pre><code class="language-mermaid">([\s\S]*?)<\/code><\/pre>/gi,
    (fullMatch, codeInner: string) =>
      buildMermaidProtectedSlabHtml(unescapeHtmlEntities(codeInner), fullMatch, lockIconHtml),
  );
}

/**
 * Parses raw Markdown into block-indexed tokens with exact [startOffset, endOffset]
 * positions in the normalized Markdown string, plus ## section boundaries.
 */
export function parseMarkdownDocument(rawMarkdown: string): ParsedDocument {
  const md = normalizeNewlines(rawMarkdown);
  const tokens = marked.lexer(md);
  const blocks: IndexedBlock[] = [];
  const sections: IndexedSection[] = [];

  let cursor = 0;
  let nextBlockId = 0;
  let currentSecIdx: number | undefined = undefined;

  for (const token of tokens) {
    const raw = token.raw ?? "";
    if (!raw) continue;

    let tokenStart = cursor;
    if (!md.startsWith(raw, cursor)) {
      const found = md.indexOf(raw, cursor);
      if (found !== -1) {
        tokenStart = found;
      }
    }
    const tokenEnd = Math.min(md.length, tokenStart + raw.length);
    cursor = tokenEnd;

    if (token.type === "space") {
      continue;
    }

    // Trim trailing blank lines so block selection does not swallow paragraph separators
    let trimmedStart = tokenStart;
    let trimmedEnd = tokenEnd;
    while (trimmedStart < trimmedEnd && (md[trimmedStart] === "\n" || md[trimmedStart] === "\r")) {
      trimmedStart++;
    }
    while (trimmedEnd > trimmedStart && (md[trimmedEnd - 1] === "\n" || md[trimmedEnd - 1] === "\r")) {
      trimmedEnd--;
    }
    if (trimmedEnd <= trimmedStart) continue;

    let depth: number | undefined;
    let headingText: string | undefined;

    if (token.type === "heading") {
      const hToken = token as Token & { depth: number; text: string };
      depth = hToken.depth;
      headingText = hToken.text;
      if (depth === 2) {
        // Close previous section before starting new ## section
        if (sections.length > 0) {
          const prev = sections[sections.length - 1];
          let prevEnd = trimmedStart;
          while (prevEnd > prev.startOffset && (md[prevEnd - 1] === "\n" || md[prevEnd - 1] === "\r")) {
            prevEnd--;
          }
          prev.endOffset = prevEnd;
        }
        currentSecIdx = sections.length;
        sections.push({
          secIdx: currentSecIdx,
          heading: headingText,
          normalizedHeading: normalizeHeadingKey(headingText),
          startOffset: trimmedStart,
          endOffset: md.length,
          headingBlockId: nextBlockId,
        });
      }
    }

    let isMermaid: boolean | undefined;
    let mermaidSource: string | undefined;
    if (token.type === "code") {
      const codeTok = token as Token & { lang?: string; text?: string };
      if ((codeTok.lang ?? "").trim().toLowerCase() === "mermaid") {
        isMermaid = true;
        mermaidSource = codeTok.text ?? "";
      }
    }

    const rawSlice = md.slice(trimmedStart, trimmedEnd);
    const htmlRaw =
      token.type === "paragraph" && rawSlice.includes("\n")
        ? (marked.parse(preserveMetadataLineBreaks(rawSlice), { async: false }) as string)
        : marked.parser([token]);
    const html = sanitizeRenderedHtml(htmlRaw);

    blocks.push({
      id: nextBlockId++,
      type: token.type,
      depth,
      headingText,
      isMermaid,
      mermaidSource,
      startOffset: trimmedStart,
      endOffset: trimmedEnd,
      raw: rawSlice,
      html,
      secIdx: currentSecIdx,
    });
  }

  // Close the final ## section neatly (trim trailing whitespace)
  if (sections.length > 0) {
    const last = sections[sections.length - 1];
    let end = md.length;
    while (end > last.startOffset && (md[end - 1] === "\n" || md[end - 1] === "\r")) {
      end--;
    }
    last.endOffset = end;
  }

  return { normalizedMarkdown: md, blocks, sections };
}

/**
 * Matches backend InspectSection entries onto parsed ## sections cleanly
 * (preferring normalized heading match, falling back to sec_idx).
 */
export function matchInspectSections(
  parsedSections: IndexedSection[],
  inspectSections: InspectSection[] | undefined,
): Map<number, InspectSection> {
  const result = new Map<number, InspectSection>();
  if (!inspectSections || inspectSections.length === 0) return result;

  const used = new Set<number>();

  // Pass 1: exact normalized heading match
  for (const ps of parsedSections) {
    const idx = inspectSections.findIndex(
      (is, i) => !used.has(i) && normalizeHeadingKey(is.heading) === ps.normalizedHeading,
    );
    if (idx !== -1) {
      used.add(idx);
      result.set(ps.secIdx, inspectSections[idx]);
    }
  }

  // Pass 2: fallback by sec_idx for any remaining unmatched sections
  for (const ps of parsedSections) {
    if (result.has(ps.secIdx)) continue;
    const idx = inspectSections.findIndex((is, i) => !used.has(i) && is.sec_idx === ps.secIdx);
    if (idx !== -1) {
      used.add(idx);
      result.set(ps.secIdx, inspectSections[idx]);
    }
  }

  return result;
}

/**
 * Builds an ActiveSelection object from exact character offsets in rawMarkdown.
 */
export function createActiveSelection(
  markdown: string,
  startOffset: number,
  endOffset: number,
  opts: {
    granularity?: SelectionGranularity;
    label?: string;
    secIdx?: number;
    blockId?: number;
    contextChars?: number;
  } = {},
): ActiveSelection | null {
  const md = normalizeNewlines(markdown);
  const start = Math.max(0, Math.min(md.length, startOffset));
  const end = Math.max(start, Math.min(md.length, endOffset));
  const text = md.slice(start, end);
  if (!text.trim()) return null;

  const ctx = opts.contextChars ?? 500;
  const beforeStart = Math.max(0, start - ctx);
  const afterEnd = Math.min(md.length, end + ctx);

  let surroundingBefore = md.slice(beforeStart, start);
  if (beforeStart > 0) {
    const ws = surroundingBefore.search(/\s/);
    if (ws > 0 && ws < 40) {
      surroundingBefore = surroundingBefore.slice(ws + 1);
    }
  }

  let surroundingAfter = md.slice(end, afterEnd);
  if (afterEnd < md.length) {
    const lastWs = surroundingAfter.lastIndexOf(" ");
    if (lastWs > surroundingAfter.length - 40 && lastWs > 0) {
      surroundingAfter = surroundingAfter.slice(0, lastWs);
    }
  }

  const granularity = opts.granularity ?? classifyGranularity(text);
  const label = opts.label ?? defaultSelectionLabel(granularity, text);

  return {
    startOffset: start,
    endOffset: end,
    text,
    surroundingBefore,
    surroundingAfter,
    granularity,
    label,
    secIdx: opts.secIdx,
    blockId: opts.blockId,
  };
}

function classifyGranularity(text: string): SelectionGranularity {
  const trimmed = text.trim();
  if (/^##\s+/m.test(trimmed)) return "section";
  if (trimmed.includes("\n\n")) return "excerpt";
  const words = countWords(trimmed);
  if (words >= 8 || /[.!?]["')\]]?$/.test(trimmed)) return "sentence";
  return "phrase";
}

function defaultSelectionLabel(granularity: SelectionGranularity, text: string): string {
  switch (granularity) {
    case "section": {
      const firstLine = text.trim().split("\n")[0].replace(/^#+\s*/, "").trim();
      return firstLine ? `Section: ${firstLine}` : "Section";
    }
    case "paragraph":
      return "Block selection";
    case "sentence":
      return "Sentence selection";
    case "phrase":
      return "Phrase selection";
    case "excerpt":
      return "Multi-block excerpt";
  }
}

interface PlainMapping {
  plain: string;
  /** For each char index in plain, [rawStart, rawEnd] exclusive in rawSlice */
  rawStartAt: number[];
  rawEndAt: number[];
}

/**
 * Maps raw Markdown text to rendered-equivalent plain text while retaining
 * exact character-by-character raw offsets so DOM selections snap cleanly to Markdown.
 */
function buildMarkdownToPlainMap(raw: string): PlainMapping {
  const plainChars: string[] = [];
  const rawStartAt: number[] = [];
  const rawEndAt: number[] = [];

  const pushChar = (ch: string, rs: number, re: number) => {
    // Collapse consecutive horizontal whitespace to single space
    if (ch === " " || ch === "\t" || ch === "\n") {
      if (plainChars.length === 0 || plainChars[plainChars.length - 1] === " ") return;
      plainChars.push(" ");
      rawStartAt.push(rs);
      rawEndAt.push(re);
      return;
    }
    plainChars.push(ch);
    rawStartAt.push(rs);
    rawEndAt.push(re);
  };

  let i = 0;
  const n = raw.length;
  let atLineStart = true;

  while (i < n) {
    if (atLineStart) {
      // Skip leading spaces on line
      while (i < n && (raw[i] === " " || raw[i] === "\t")) i++;
      // Skip heading hashes (#, ##, ### ...)
      if (raw[i] === "#") {
        let j = i;
        while (j < n && raw[j] === "#") j++;
        if (j < n && raw[j] === " ") {
          i = j + 1;
          atLineStart = false;
          continue;
        }
      }
      // Skip blockquote marker >
      if (raw[i] === ">") {
        i++;
        if (raw[i] === " ") i++;
        continue;
      }
      // Skip unordered list markers (- , * , + )
      if ((raw[i] === "-" || raw[i] === "*" || raw[i] === "+") && raw[i + 1] === " ") {
        i += 2;
        atLineStart = false;
        continue;
      }
      // Skip ordered list markers (1. , 2. )
      const ordMatch = raw.slice(i).match(/^\d+\.\s+/);
      if (ordMatch) {
        i += ordMatch[0].length;
        atLineStart = false;
        continue;
      }
      // Skip code fence opening/closing lines (```lang)
      if (raw.startsWith("```", i) || raw.startsWith("~~~", i)) {
        const nl = raw.indexOf("\n", i);
        i = nl === -1 ? n : nl + 1;
        atLineStart = true;
        continue;
      }
      // Skip table separator lines (|---|---|)
      if (raw[i] === "|") {
        const nl = raw.indexOf("\n", i);
        const line = nl === -1 ? raw.slice(i) : raw.slice(i, nl);
        if (/^\|[\s:|-]+\|?\s*$/.test(line)) {
          i = nl === -1 ? n : nl + 1;
          atLineStart = true;
          continue;
        }
      }
      atLineStart = false;
    }

    const ch = raw[i];
    if (ch === "\n") {
      pushChar(" ", i, i + 1);
      i++;
      atLineStart = true;
      continue;
    }

    // Markdown link [label](url) -> map label chars to full link raw range
    if (ch === "[") {
      const closeBracket = raw.indexOf("]", i + 1);
      if (closeBracket !== -1 && raw[closeBracket + 1] === "(") {
        const closeParen = raw.indexOf(")", closeBracket + 2);
        if (closeParen !== -1 && closeParen - i < 300) {
          const linkStart = i;
          const linkEnd = closeParen + 1;
          const labelText = raw.slice(i + 1, closeBracket);
          for (let k = 0; k < labelText.length; k++) {
            const c = labelText[k];
            if (c === "`" || c === "*" || c === "_") continue;
            pushChar(c, k === 0 ? linkStart : i + 1 + k, k === labelText.length - 1 ? linkEnd : i + 2 + k);
          }
          i = linkEnd;
          continue;
        }
      }
    }

    // Skip inline formatting tokens **, __, ~~, *, `, table pipes |
    if (
      (ch === "*" && raw[i + 1] === "*") ||
      (ch === "_" && raw[i + 1] === "_") ||
      (ch === "~" && raw[i + 1] === "~")
    ) {
      i += 2;
      continue;
    }
    if (ch === "`" || ch === "*" || ch === "|") {
      i++;
      continue;
    }
    if (ch === "\\" && i + 1 < n && /[\\`*_{}[\]()#+\-.!|]/.test(raw[i + 1])) {
      pushChar(raw[i + 1], i, i + 2);
      i += 2;
      continue;
    }

    pushChar(ch, i, i + 1);
    i++;
  }

  // Trim trailing space
  if (plainChars.length > 0 && plainChars[plainChars.length - 1] === " ") {
    plainChars.pop();
    rawStartAt.pop();
    rawEndAt.pop();
  }

  return {
    plain: plainChars.join(""),
    rawStartAt,
    rawEndAt,
  };
}

/**
 * Expands a raw slice offset outward if it sits directly inside balanced inline
 * markdown markers like **bold**, `code`, or _italic_.
 */
function expandToWordBoundaries(raw: string, start: number, end: number): [number, number] {
  let s = start;
  let e = end;
  const isWordChar = (ch: string) => /[A-Za-z0-9_-]/.test(ch);
  while (s > 0 && isWordChar(raw[s - 1]) && s < raw.length && isWordChar(raw[s])) {
    s--;
  }
  while (e < raw.length && e > 0 && isWordChar(raw[e - 1]) && isWordChar(raw[e])) {
    e++;
  }
  return [s, e];
}

function expandInlineDelimiters(raw: string, start: number, end: number): [number, number] {
  let s = start;
  let e = end;

  const pairs = ["$$", "**", "__", "~~", "`", "*", "_", "$"];
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const delim of pairs) {
      const len = delim.length;
      if (s >= len && e + len <= raw.length && raw.slice(s - len, s) === delim && raw.slice(e, e + len) === delim) {
        s -= len;
        e += len;
        expanded = true;
        break;
      }
    }
  }
  return [s, e];
}

function normalizePlainText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function findClosestOccurrence(haystack: string, needle: string, approxIndex: number): number {
  if (!needle) return -1;
  let best = -1;
  let bestDist = Infinity;
  let pos = 0;
  while (pos <= haystack.length) {
    const found = haystack.indexOf(needle, pos);
    if (found === -1) break;
    const dist = Math.abs(found - approxIndex);
    if (dist < bestDist) {
      bestDist = dist;
      best = found;
    }
    pos = found + 1;
  }
  return best;
}

function getBlockElement(node: Node | null, root: HTMLElement): HTMLElement | null {
  let curr: Node | null = node;
  while (curr && curr !== root) {
    if (curr instanceof HTMLElement && curr.classList.contains("md-block")) {
      return curr;
    }
    curr = curr.parentNode;
  }
  return null;
}

/**
 * Maps a live browser DOM Selection inside the rendered paper container back to an
 * exact ActiveSelection pointing into the raw Markdown string.
 */
export function resolveDomSelectionToMarkdown(
  selection: Selection | null,
  paperRoot: HTMLElement,
  parsed: ParsedDocument,
): ActiveSelection | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;

  const range = selection.getRangeAt(0);
  if (!paperRoot.contains(range.commonAncestorContainer)) return null;

  // Ignore selections inside UI chrome buttons/badges or protected verbatim code/Mermaid slabs
  const anchorEl =
    range.startContainer instanceof HTMLElement
      ? range.startContainer
      : range.startContainer.parentElement;
  const focusEl =
    range.endContainer instanceof HTMLElement
      ? range.endContainer
      : range.endContainer.parentElement;
  if (
    anchorEl?.closest(".block-gutter-btn, .section-header-actions, .md-protected-slab, .mermaid-slab") ||
    focusEl?.closest(".md-protected-slab, .mermaid-slab")
  ) {
    return null;
  }

  const startBlockEl = getBlockElement(range.startContainer, paperRoot);
  const endBlockEl = getBlockElement(range.endContainer, paperRoot);
  if (!startBlockEl || !endBlockEl) return null;

  const startBlockId = Number(startBlockEl.dataset.blockId);
  const endBlockId = Number(endBlockEl.dataset.blockId);
  const startBlock = parsed.blocks[Math.min(startBlockId, endBlockId)];
  const endBlock = parsed.blocks[Math.max(startBlockId, endBlockId)];
  if (!startBlock || !endBlock) return null;

  // Extract selected plain text excluding any UI chrome text
  const selectedPlain = normalizePlainText(selection.toString());
  if (!selectedPlain || selectedPlain.length < 2) return null;

  // Compute approximate plain offset from start of startBlock's content
  let approxPrefixLen = 0;
  const startContentEl = startBlockEl.querySelector<HTMLElement>(".md-block-content");
  if (startContentEl && startContentEl.contains(range.startContainer)) {
    try {
      const preRange = document.createRange();
      preRange.selectNodeContents(startContentEl);
      preRange.setEnd(range.startContainer, range.startOffset);
      approxPrefixLen = normalizePlainText(preRange.toString()).length;
    } catch {
      approxPrefixLen = 0;
    }
  }

  const sliceStart = startBlock.startOffset;
  const sliceEnd = endBlock.endOffset;
  const rawSlice = parsed.normalizedMarkdown.slice(sliceStart, sliceEnd);
  const mapped = buildMarkdownToPlainMap(rawSlice);

  // Exact match in aligned plain text
  let plainMatchIdx = findClosestOccurrence(mapped.plain, selectedPlain, approxPrefixLen);
  let plainMatchEnd = plainMatchIdx !== -1 ? plainMatchIdx + selectedPlain.length : -1;

  // Case-insensitive fallback
  if (plainMatchIdx === -1) {
    const lowerHay = mapped.plain.toLowerCase();
    const lowerNeedle = selectedPlain.toLowerCase();
    plainMatchIdx = findClosestOccurrence(lowerHay, lowerNeedle, approxPrefixLen);
    if (plainMatchIdx !== -1) {
      plainMatchEnd = plainMatchIdx + lowerNeedle.length;
    }
  }

  // Anchor fallback (first 3 words + last 3 words) for complex nested/table selections
  if (plainMatchIdx === -1) {
    const words = selectedPlain.split(" ").filter(Boolean);
    if (words.length >= 4) {
      const head = words.slice(0, Math.min(4, Math.floor(words.length / 2))).join(" ");
      const tail = words.slice(-Math.min(4, Math.floor(words.length / 2))).join(" ");
      const hIdx = findClosestOccurrence(mapped.plain.toLowerCase(), head.toLowerCase(), approxPrefixLen);
      if (hIdx !== -1) {
        const tIdx = mapped.plain.toLowerCase().indexOf(tail.toLowerCase(), hIdx + head.length);
        if (tIdx !== -1) {
          plainMatchIdx = hIdx;
          plainMatchEnd = tIdx + tail.length;
        }
      }
    }
  }

  let rawStart = sliceStart;
  let rawEnd = sliceEnd;
  let granularity: SelectionGranularity;

  if (plainMatchIdx !== -1 && plainMatchEnd > plainMatchIdx && plainMatchEnd <= mapped.rawEndAt.length) {
    const localStart = mapped.rawStartAt[plainMatchIdx];
    const localEnd = mapped.rawEndAt[plainMatchEnd - 1];
    const [wordStart, wordEnd] = expandToWordBoundaries(rawSlice, localStart, localEnd);
    const [expStart, expEnd] = expandInlineDelimiters(rawSlice, wordStart, wordEnd);
    rawStart = sliceStart + expStart;
    rawEnd = sliceStart + expEnd;

    // If user selected almost the entire single block (>= 94% of plain chars), snap cleanly to full block
    if (startBlock.id === endBlock.id && selectedPlain.length >= mapped.plain.length * 0.94) {
      rawStart = startBlock.startOffset;
      rawEnd = startBlock.endOffset;
      granularity = startBlock.type === "heading" && startBlock.depth === 2 ? "phrase" : "paragraph";
    } else if (startBlock.id !== endBlock.id) {
      granularity = "excerpt";
    } else {
      granularity = classifyGranularity(parsed.normalizedMarkdown.slice(rawStart, rawEnd));
    }
  } else {
    // Graceful block-boundary fallback
    granularity = startBlock.id === endBlock.id ? "paragraph" : "excerpt";
  }

  return createActiveSelection(parsed.normalizedMarkdown, rawStart, rawEnd, {
    granularity,
    secIdx: startBlock.secIdx,
    blockId: startBlock.id === endBlock.id ? startBlock.id : undefined,
  });
}

/**
 * Safely wraps a plain-text substring inside a rendered block's DOM text nodes
 * using <mark class="readout-highlight"> without altering HTML markup.
 */
export function applyInlineDomHighlight(
  contentEl: HTMLElement,
  rawSelectedMarkdown: string,
  approxPlainOffset = 0,
  className = "readout-highlight",
): void {
  const mappedTarget = buildMarkdownToPlainMap(rawSelectedMarkdown).plain;
  if (!mappedTarget || mappedTarget.length < 2) return;

  // Collect all text nodes with their plain-text spans
  const walker = document.createTreeWalker(contentEl, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if (node.nodeValue && node.nodeValue.length > 0) {
      const parentEl = node.parentElement;
      if (parentEl && parentEl.closest("math, annotation, [data-math]")) continue;
      textNodes.push(node as Text);
    }
  }
  if (textNodes.length === 0) return;

  // Build collapsed plain text map across DOM text nodes
  const chars: string[] = [];
  const nodeRef: Text[] = [];
  const offsetRef: number[] = [];

  for (const tn of textNodes) {
    const val = tn.nodeValue ?? "";
    for (let i = 0; i < val.length; i++) {
      const ch = val[i];
      if (/\s/.test(ch)) {
        if (chars.length === 0 || chars[chars.length - 1] === " ") continue;
        chars.push(" ");
        nodeRef.push(tn);
        offsetRef.push(i);
      } else {
        chars.push(ch);
        nodeRef.push(tn);
        offsetRef.push(i);
      }
    }
  }
  if (chars.length > 0 && chars[chars.length - 1] === " ") {
    chars.pop();
    nodeRef.pop();
    offsetRef.pop();
  }

  const domPlain = chars.join("");
  let matchStart = findClosestOccurrence(domPlain, mappedTarget, approxPlainOffset);
  if (matchStart === -1) {
    matchStart = findClosestOccurrence(domPlain.toLowerCase(), mappedTarget.toLowerCase(), approxPlainOffset);
  }
  if (matchStart === -1) return;

  const matchEnd = matchStart + mappedTarget.length - 1;
  if (matchEnd >= nodeRef.length) return;

  // Collect per-Text-node slices to wrap (process in reverse DOM order so offsets stay valid)
  const slices = new Map<Text, { start: number; end: number }>();
  for (let idx = matchStart; idx <= matchEnd; idx++) {
    const tn = nodeRef[idx];
    const off = offsetRef[idx];
    const existing = slices.get(tn);
    if (!existing) {
      slices.set(tn, { start: off, end: off + 1 });
    } else {
      existing.end = Math.max(existing.end, off + 1);
    }
  }

  const entries = Array.from(slices.entries()).reverse();
  for (const [tn, { start, end }] of entries) {
    const val = tn.nodeValue ?? "";
    const safeStart = Math.max(0, Math.min(val.length, start));
    const safeEnd = Math.max(safeStart, Math.min(val.length, end));
    if (safeEnd <= safeStart) continue;

    const before = val.slice(0, safeStart);
    const middle = val.slice(safeStart, safeEnd);
    const after = val.slice(safeEnd);

    const frag = document.createDocumentFragment();
    if (before) frag.appendChild(document.createTextNode(before));
    const mark = document.createElement("mark");
    mark.className = className;
    mark.textContent = middle;
    frag.appendChild(mark);
    if (after) frag.appendChild(document.createTextNode(after));

    tn.parentNode?.replaceChild(frag, tn);
  }
}

/**
 * Estimates the plain-text character offset inside a block corresponding to
 * a raw Markdown offset relative to the start of that block.
 */
export function rawOffsetToPlainHint(blockRaw: string, localRawOffset: number): number {
  const clamped = Math.max(0, Math.min(blockRaw.length, localRawOffset));
  return buildMarkdownToPlainMap(blockRaw.slice(0, clamped)).plain.length;
}

/**
 * Splices replacement Markdown cleanly back into the source document at [startOffset, endOffset].
 */
export function spliceMarkdown(
  sourceMarkdown: string,
  startOffset: number,
  endOffset: number,
  replacement: string,
): { markdown: string; newStart: number; newEnd: number } {
  const md = normalizeNewlines(sourceMarkdown);
  const original = md.slice(startOffset, endOffset);
  let cleanReplacement = normalizeNewlines(replacement).trim();

  // Preserve leading/trailing inline spaces if the user highlighted them in a single-line span
  if (!original.includes("\n")) {
    if (/^[ \t]/.test(original) && cleanReplacement && !/^[ \t]/.test(cleanReplacement)) {
      cleanReplacement = ` ${cleanReplacement}`;
    }
    if (/[ \t]$/.test(original) && cleanReplacement && !/[ \t]$/.test(cleanReplacement)) {
      cleanReplacement = `${cleanReplacement} `;
    }
  }

  const before = md.slice(0, startOffset);
  const after = md.slice(endOffset);
  const combined = `${before}${cleanReplacement}${after}`;
  return {
    markdown: combined,
    newStart: before.length,
    newEnd: before.length + cleanReplacement.length,
  };
}
