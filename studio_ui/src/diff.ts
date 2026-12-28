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
  const matches = normalized.match(/\n+|[ \t]+|[A-Za-z0-9_'-]+|[^\sA-Za-z0-9_'-]+/g);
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

function renderDiffHtml(tokens: DiffToken[]): string {
  const parts: string[] = [];
  for (const tok of tokens) {
    const safe = escapeHtml(tok.text);
    if (tok.type === "eq") {
      parts.push(`<span class="diff-eq">${safe}</span>`);
    } else if (tok.type === "ins") {
      parts.push(`<ins class="diff-ins">${safe}</ins>`);
    } else {
      parts.push(`<del class="diff-del">${safe}</del>`);
    }
  }
  return parts.join("");
}
