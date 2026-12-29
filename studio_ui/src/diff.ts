import { renderLatexToMathMl } from "./math";

export type DiffOpType = "eq" | "ins" | "del";

export interface DiffToken {
  type: DiffOpType;
  text: string;
}

export interface DiffStats {
  addedWords: number;
  removedWords: number;
  unchangedWords: number;
  similarity: number;
}

export interface WordDiffResult {
  tokens: DiffToken[];
  stats: DiffStats;
  html: string;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Tokenizes markdown prose into words, punctuation, and whitespace tokens
 * so inline diffs stay readable and preserve paragraph breaks.
 */
function tokenizeForDiff(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n");
  const matches = normalized.match(
    /`[^`\n]+`|\$\$[^$\n]+\$\$|\$(?!\s)(?!\$)[^$\n]+?(?<!\s)(?<!\\)\$(?!\$)(?![0-9])|\n+|[ \t]+|[A-Za-z0-9_'-]+|[^\sA-Za-z0-9_'-]+/g,
  );
  return matches ?? [];
}

function isWordToken(tok: string): boolean {
  return /[A-Za-z0-9]/.test(tok);
}

/**
 * Computes a clean word-level diff using prefix/suffix trimming + LCS DP
 * (with graceful line-level fallback for very large blocks to keep UI instant).
 */
export function computeWordDiff(beforeText: string, afterText: string): WordDiffResult {
  const a = tokenizeForDiff(beforeText);
  const b = tokenizeForDiff(afterText);

  // Trim shared prefix and suffix for speed
  let prefixLen = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefixLen < minLen && a[prefixLen] === b[prefixLen]) {
    prefixLen++;
  }

  let suffixLen = 0;
  while (
    suffixLen < minLen - prefixLen &&
    a[a.length - 1 - suffixLen] === b[b.length - 1 - suffixLen]
  ) {
    suffixLen++;
  }

  const aMid = a.slice(prefixLen, a.length - suffixLen);
  const bMid = b.slice(prefixLen, b.length - suffixLen);

  let midOps: DiffToken[];
  if (aMid.length * bMid.length <= 220_000) {
    midOps = lcsDiffTokens(aMid, bMid);
  } else {
    // Fallback to line-level LCS for huge documents so we never stall the main thread
    midOps = lineFallbackDiff(aMid.join(""), bMid.join(""));
  }

  const rawTokens: DiffToken[] = [];
  if (prefixLen > 0) {
    rawTokens.push({ type: "eq", text: a.slice(0, prefixLen).join("") });
  }
  rawTokens.push(...midOps);
  if (suffixLen > 0) {
    rawTokens.push({ type: "eq", text: a.slice(a.length - suffixLen).join("") });
  }

  // Merge adjacent tokens of the same type and stabilize del-before-ins ordering
  const merged = compactDiffTokens(rawTokens);

  let addedWords = 0;
  let removedWords = 0;
  let unchangedWords = 0;

  for (const tok of merged) {
    const words = tokenizeForDiff(tok.text).filter(isWordToken).length;
    if (tok.type === "ins") addedWords += words;
    else if (tok.type === "del") removedWords += words;
    else unchangedWords += words;
  }

  const denom = Math.max(1, unchangedWords + Math.max(addedWords, removedWords));
  const similarity = unchangedWords / denom;

  const html = renderDiffHtml(merged);
  return {
    tokens: merged,
    stats: { addedWords, removedWords, unchangedWords, similarity },
    html,
  };
}

function lcsDiffTokens(a: string[], b: string[]): DiffToken[] {
  const m = a.length;
  const n = b.length;
  if (m === 0 && n === 0) return [];
  if (m === 0) return [{ type: "ins", text: b.join("") }];
  if (n === 0) return [{ type: "del", text: a.join("") }];

  // Use typed array for tight memory & fast DP
  const cols = n + 1;
  const dp = new Uint32Array((m + 1) * cols);

  for (let i = m - 1; i >= 0; i--) {
    const rowOff = i * cols;
    const nextOff = (i + 1) * cols;
    const ai = a[i];
    for (let j = n - 1; j >= 0; j--) {
      if (ai === b[j]) {
        dp[rowOff + j] = dp[nextOff + j + 1] + 1;
      } else {
        const down = dp[nextOff + j];
        const right = dp[rowOff + j + 1];
        dp[rowOff + j] = down >= right ? down : right;
      }
    }
  }

  const ops: DiffToken[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ type: "eq", text: a[i] });
      i++;
      j++;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      ops.push({ type: "del", text: a[i] });
      i++;
    } else {
      ops.push({ type: "ins", text: b[j] });
      j++;
    }
  }
  while (i < m) {
    ops.push({ type: "del", text: a[i++] });
  }
  while (j < n) {
    ops.push({ type: "ins", text: b[j++] });
  }
  return ops;
}

function lineFallbackDiff(aText: string, bText: string): DiffToken[] {
  const aLines = aText.split(/(?<=\n)/);
  const bLines = bText.split(/(?<=\n)/);
  if (aLines.length * bLines.length <= 200_000) {
    return lcsDiffTokens(aLines, bLines);
  }
  const ops: DiffToken[] = [];
  if (aText) ops.push({ type: "del", text: aText });
  if (bText) ops.push({ type: "ins", text: bText });
  return ops;
}

function compactDiffTokens(tokens: DiffToken[]): DiffToken[] {
  const out: DiffToken[] = [];
  for (const tok of tokens) {
    if (!tok.text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.type === tok.type) {
      prev.text += tok.text;
    } else {
      out.push({ type: tok.type, text: tok.text });
    }
  }

  // Group adjacent ins/del pairs so del always precedes ins for visual clarity
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i].type === "ins" && out[i + 1].type === "del") {
      const tmp = out[i];
      out[i] = out[i + 1];
      out[i + 1] = tmp;
    }
  }
  return out;
}

function formatInlineEmphasis(escaped: string): string {
  // Format balanced **bold** and *italic* cleanly inside already-escaped prose chunks
  // (inline code spans are protected by placeholder tokens so italics can span inline code).
  return escaped
    .replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, "$1<em>$2</em>");
}

function formatDiffText(raw: string): string {
  // Stash balanced inline backtick code spans and LaTeX math spans before running
  // **bold** / *italic* formatting so emphasis wrapping inline code or math renders
  // cleanly with zero stray asterisks and formatted MathML equations.
  const protectedSpans: string[] = [];
  const stash = (html: string): string => {
    const idx = protectedSpans.length;
    protectedSpans.push(html);
    return `\uE000DIFFSPAN${idx}\uE001`;
  };

  let withPlaceholders = raw.replace(/`([^`\n]+)`/g, (_match, inner: string) =>
    stash(`<code class="diff-inline-code">${escapeHtml(inner)}</code>`),
  );
  withPlaceholders = withPlaceholders.replace(
    /\$\$([\s\S]+?)\$\$/g,
    (_match, tex: string) => stash(renderLatexToMathMl(tex, true)),
  );
  withPlaceholders = withPlaceholders.replace(
    /(?<!\\)(?<!\$)\$(?!\s)(?!\$)([^$\n]+?)(?<!\s)(?<!\\)\$(?!\$)(?![0-9])/g,
    (_match, tex: string) => stash(renderLatexToMathMl(tex, false)),
  );

  const formatted = formatInlineEmphasis(escapeHtml(withPlaceholders));
  if (protectedSpans.length === 0) return formatted;
  return formatted.replace(/\uE000DIFFSPAN(\d+)\uE001/g, (_match, idxStr: string) => {
    return protectedSpans[Number(idxStr)] ?? "";
  });
}

interface DiffPiece {
  kind: "text" | "para_break";
  type: DiffOpType;
  text: string;
}

function renderTextPiece(type: DiffOpType, text: string): string {
  if (!text) return "";
  const safe = formatDiffText(text);
  if (type === "eq") {
    return `<span class="diff-eq">${safe}</span>`;
  }
  if (type === "ins") {
    return `<ins class="diff-ins">${safe}</ins>`;
  }
  return `<del class="diff-del">${safe}</del>`;
}

function renderDiffHtml(tokens: DiffToken[]): string {
  const hasAnyParaBreak = tokens.some((tok) => /\n[ \t]*\n/.test(tok.text));
  if (!hasAnyParaBreak) {
    return tokens.map((tok) => renderTextPiece(tok.type, tok.text)).join("");
  }

  // Split tokens on paragraph breaks (\n\n+) so split/merged paragraphs render
  // as distinct visual paragraphs with explicit green/red paragraph-break markers.
  const rawPieces: DiffPiece[] = [];
  for (const tok of tokens) {
    const segs = tok.text.split(/(\n[ \t]*\n+)/);
    for (const seg of segs) {
      if (!seg) continue;
      if (/^\n[ \t]*\n+$/.test(seg)) {
        rawPieces.push({ kind: "para_break", type: tok.type, text: seg });
      } else {
        rawPieces.push({ kind: "text", type: tok.type, text: seg });
      }
    }
  }

  // Suppress stray pure-space deletions/insertions immediately adjacent to paragraph breaks
  // (e.g. replacing a single space between two sentences with \n\n should show the clean
  // paragraph break divider without a tiny red space speck at the end of the sentence).
  const pieces = rawPieces.filter((p, idx) => {
    if (p.kind !== "text" || !/^[ \t]+$/.test(p.text)) return true;
    const prev = rawPieces[idx - 1];
    const next = rawPieces[idx + 1];
    if (
      p.type === "del" &&
      ((prev?.kind === "para_break" && prev.type === "ins") ||
        (next?.kind === "para_break" && next.type === "ins"))
    ) {
      return false;
    }
    if (
      p.type === "ins" &&
      ((prev?.kind === "para_break" && prev.type === "del") ||
        (next?.kind === "para_break" && next.type === "del"))
    ) {
      return false;
    }
    return true;
  });

  const out: string[] = [];
  let currentParaParts: string[] = [];

  const flushParagraph = () => {
    if (currentParaParts.length === 0) return;
    out.push(`<span class="diff-para-block">${currentParaParts.join("")}</span>`);
    currentParaParts = [];
  };

  for (const p of pieces) {
    if (p.kind === "para_break") {
      flushParagraph();
      if (p.type === "ins") {
        out.push(
          `<span class="diff-para-break is-ins" role="separator" aria-label="New paragraph break">` +
            `<span class="diff-para-break-line"></span>` +
            `<span class="diff-para-break-pill">+ ¶ New paragraph</span>` +
            `<span class="diff-para-break-line"></span>` +
          `</span>`,
        );
      } else if (p.type === "del") {
        out.push(
          `<span class="diff-para-break is-del" role="separator" aria-label="Merged paragraph break">` +
            `<span class="diff-para-break-line"></span>` +
            `<span class="diff-para-break-pill">− ¶ Merged paragraph</span>` +
            `<span class="diff-para-break-line"></span>` +
          `</span>`,
        );
      } else {
        out.push(`<span class="diff-para-gap" aria-hidden="true"></span>`);
      }
    } else {
      currentParaParts.push(renderTextPiece(p.type, p.text));
    }
  }
  flushParagraph();

  return out.join("");
}
