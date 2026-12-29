import katex from "katex";

function escapeHtmlAttr(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Compiles LaTeX math to native zero-CDN MathML via bundled KaTeX (`output: "mathml"`).
 * Strips the hidden `<annotation>` TeX source element so DOM text walkers and selections
 * never duplicate raw LaTeX alongside rendered MathML, while storing the raw TeX on `data-tex`.
 */
export function renderLatexToMathMl(tex: string, displayMode: boolean): string {
  const trimmed = (tex || "").trim();
  if (!trimmed) return "";

  try {
    const rawHtml = katex.renderToString(trimmed, {
      displayMode,
      output: "mathml",
      throwOnError: false,
      strict: false,
      trust: false,
    });
    // Strip <annotation encoding="application/x-tex">...</annotation> so selection.toString() stays clean
    const cleanMath = rawHtml.replace(/<annotation\b[^>]*>[\s\S]*?<\/annotation>/gi, "");
    const texAttr = escapeHtmlAttr(trimmed);
    if (displayMode) {
      return `<div class="math-display" data-math="display" data-tex="${texAttr}">${cleanMath}</div>`;
    }
    return `<span class="math-inline" data-math="inline" data-tex="${texAttr}">${cleanMath}</span>`;
  } catch {
    const fallback = escapeHtmlText(trimmed);
    return displayMode
      ? `<div class="math-display" data-math="display">${fallback}</div>`
      : `<span class="math-inline" data-math="inline">${fallback}</span>`;
  }
}

/**
 * Converts common engineering/academic LaTeX formulas into readable Unicode text
 * for formats like Google Docs HTML / OOXML `.docx` where raw MathML is stripped.
 */
export function formatLatexToReadableText(tex: string): string {
  let s = (tex || "").trim();
  if (!s) return "";

  const symbols: Array<[RegExp, string]> = [
    [/\\Delta\b/g, "Δ"],
    [/\\Sigma\b/g, "Σ"],
    [/\\Pi\b/g, "Π"],
    [/\\Omega\b/g, "Ω"],
    [/\\alpha\b/g, "α"],
    [/\\beta\b/g, "β"],
    [/\\gamma\b/g, "γ"],
    [/\\delta\b/g, "δ"],
    [/\\epsilon\b/g, "ε"],
    [/\\lambda\b/g, "λ"],
    [/\\mu\b/g, "μ"],
    [/\\sigma\b/g, "σ"],
    [/\\tau\b/g, "τ"],
    [/\\theta\b/g, "θ"],
    [/\\ge(?:q)?\b/g, "≥"],
    [/\\le(?:q)?\b/g, "≤"],
    [/\\neq?\b/g, "≠"],
    [/\\approx\b/g, "≈"],
    [/\\cdot\b/g, "·"],
    [/\\times\b/g, "×"],
    [/\\pm\b/g, "±"],
    [/\\to\b|\\rightarrow\b/g, "→"],
    [/\\leftarrow\b/g, "←"],
    [/\\infty\b/g, "∞"],
    [/\\max\b/g, "max"],
    [/\\min\b/g, "min"],
    [/\\log\b/g, "log"],
    [/\\sum\b/g, "∑"],
    [/\\left|\\right/g, ""],
    [/\\;|\\,|\\:|\\quad|\\qquad/g, " "],
    [/\\_/g, "_"],
    [/\\%/g, "%"],
  ];

  s = s.replace(/\\text\{([^{}]*)\}/g, "$1");
  s = s.replace(/\\mathrm\{([^{}]*)\}/g, "$1");
  for (const [rx, rep] of symbols) {
    s = s.replace(rx, rep);
  }
  s = s.replace(/_\{([^{}]*)\}/g, "_$1");
  s = s.replace(/\^\{([^{}]*)\}/g, "^$1");
  return s.replace(/\s+/g, " ").trim();
}

/**
 * Regex matching Pandoc-safe inline math `$...$` (excluding currency like `$5 to $10`).
 */
export const INLINE_MATH_RE =
  /(?<!\\)(?<!\$)\$(?!\s)(?!\$)([^$\n]+?)(?<!\s)(?<!\\)\$(?!\$)(?![0-9])/;
