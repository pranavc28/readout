import { marked, type Token, type Tokens } from "marked";
import { normalizeNewlines, preserveMetadataLineBreaks } from "./markdown";
import { formatLatexToReadableText } from "./math";

export const READOUT_COAUTHOR_URL = "https://pranavc28.github.io/readout/";

/**
 * Formats the exported Google Docs title with `, Readout` as co-author.
 */
export function formatGoogleDocsCoauthorTitle(title: string): string {
  const clean = (title || "Untitled Draft").trim().replace(/\.md$/i, "").trim() || "Untitled Draft";
  if (/,\s*readout$/i.test(clean)) return clean;
  return `${clean}, Readout`;
}

/**
 * Exports Markdown to Google Docs–formatted HTML (for instant clipboard paste into
 * https://docs.new with native Google Docs styles) and to a spec-compliant OOXML `.docx`
 * file styled with Google Docs' exact default typography (Arial, Roboto Mono, Heading 1-6,
 * bold/italic/strikethrough, hyperlinks, nested lists, tables, blockquotes, and code blocks).
 */

function escHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function safeHref(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^(https?:|mailto:|#)/i.test(trimmed)) return trimmed;
  return null;
}

export function sanitizeExportFilename(title: string, ext: string): string {
  const base = (title || "readout-document")
    .trim()
    .replace(/\.md$/i, "")
    .replace(/[^a-zA-Z0-9._ -]+/g, "")
    .replace(/\s+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  const clean = base || "readout-document";
  const suffix = ext.startsWith(".") ? ext : `.${ext}`;
  return clean.toLowerCase().endsWith(suffix.toLowerCase()) ? clean : `${clean}${suffix}`;
}

// ============================================================================
// 1. Google Docs–Styled Rich HTML Export (Paste into docs.new)
// ============================================================================

const GDOCS_HEADING_STYLES: Record<number, string> = {
  1: "font-family:Arial,sans-serif;font-size:20pt;font-weight:400;line-height:1.25;color:#000000;margin:0 0 10pt 0;",
  2: "font-family:Arial,sans-serif;font-size:16pt;font-weight:400;line-height:1.3;color:#000000;margin:24pt 0 10pt 0;",
  3: "font-family:Arial,sans-serif;font-size:14pt;font-weight:400;line-height:1.35;color:#434343;margin:18pt 0 6pt 0;",
  4: "font-family:Arial,sans-serif;font-size:12pt;font-weight:400;line-height:1.4;color:#666666;margin:14pt 0 5pt 0;",
  5: "font-family:Arial,sans-serif;font-size:11pt;font-weight:400;line-height:1.4;color:#666666;margin:12pt 0 4pt 0;",
  6: "font-family:Arial,sans-serif;font-size:11pt;font-weight:400;font-style:italic;line-height:1.4;color:#666666;margin:12pt 0 4pt 0;",
};

const GDOCS_P_STYLE =
  "font-family:Arial,sans-serif;font-size:11pt;line-height:1.5;color:#000000;margin:0 0 8pt 0;";

const GDOCS_INLINE_CODE_STYLE =
  "font-family:'Roboto Mono','Courier New',monospace;font-size:9.5pt;background-color:#f1f3f4;color:#202124;";

function renderInlineTokensGDocsHtml(tokens: Token[] | undefined): string {
  if (!tokens || tokens.length === 0) return "";
  let out = "";
  for (const tok of tokens) {
    switch (tok.type) {
      case "text": {
        const t = tok as Tokens.Text;
        out += t.tokens ? renderInlineTokensGDocsHtml(t.tokens) : escHtml(t.text);
        break;
      }
      case "escape": {
        out += escHtml((tok as Tokens.Escape).text);
        break;
      }
      case "strong": {
        const t = tok as Tokens.Strong;
        out += `<strong style="font-weight:700;">${renderInlineTokensGDocsHtml(t.tokens)}</strong>`;
        break;
      }
      case "em": {
        const t = tok as Tokens.Em;
        out += `<em style="font-style:italic;">${renderInlineTokensGDocsHtml(t.tokens)}</em>`;
        break;
      }
      case "del": {
        const t = tok as Tokens.Del;
        out += `<s style="text-decoration:line-through;">${renderInlineTokensGDocsHtml(t.tokens)}</s>`;
        break;
      }
      case "codespan": {
        const t = tok as Tokens.Codespan;
        out += `<code style="${GDOCS_INLINE_CODE_STYLE}">${escHtml(t.text)}</code>`;
        break;
      }
      case "inlineMath": {
        const tex = "text" in tok && typeof tok.text === "string" ? tok.text : tok.raw || "";
        out += `<span style="font-family:'Times New Roman',Georgia,serif;font-style:italic;">${escHtml(formatLatexToReadableText(tex))}</span>`;
        break;
      }
      case "link": {
        const t = tok as Tokens.Link;
        const href = safeHref(t.href);
        const inner = renderInlineTokensGDocsHtml(t.tokens) || escHtml(t.text || t.href);
        if (href) {
          out += `<a href="${escHtml(href)}" style="color:#1155cc;text-decoration:underline;">${inner}</a>`;
        } else {
          out += inner;
        }
        break;
      }
      case "image": {
        const t = tok as Tokens.Image;
        const src = safeHref(t.href);
        if (src) {
          out += `<img src="${escHtml(src)}" alt="${escHtml(t.text || "")}" style="max-width:100%;" />`;
        } else if (t.text) {
          out += escHtml(`[Image: ${t.text}]`);
        }
        break;
      }
      case "br": {
        out += "<br/>";
        break;
      }
      case "html": {
        const raw = (tok as Tokens.HTML).text || "";
        if (/^<br\s*\/?>$/i.test(raw.trim())) {
          out += "<br/>";
        } else {
          out += escHtml(raw);
        }
        break;
      }
      default: {
        const fallback = "text" in tok && typeof tok.text === "string" ? tok.text : tok.raw || "";
        out += escHtml(fallback);
        break;
      }
    }
  }
  return out;
}

function renderCodeBlockGDocsHtml(code: string, lang?: string): string {
  // Google Docs strips background colors from <pre> tags on paste, whereas a 1x1 table
  // preserves crisp shaded borders, padding, and monospace typography cleanly.
  const cleanLang = (lang || "").trim();
  const labelHtml = cleanLang
    ? `<div style="font-family:Arial,sans-serif;font-size:8.5pt;font-weight:700;color:#5f6368;text-transform:uppercase;letter-spacing:0.04em;margin-bottom:4pt;">${escHtml(cleanLang)}</div>`
    : "";
  const formattedLines = escHtml(code).replace(/\n/g, "<br/>");
  return (
    `<table style="border-collapse:collapse;width:100%;margin:8pt 0 12pt 0;">` +
    `<tbody><tr>` +
    `<td style="background-color:#f8f9fa;border:1pt solid #dadce0;padding:8pt 10pt;vertical-align:top;">` +
    `${labelHtml}` +
    `<p style="margin:0;font-family:'Roboto Mono','Courier New',monospace;font-size:9.5pt;line-height:1.45;color:#202124;white-space:pre-wrap;">${formattedLines}</p>` +
    `</td>` +
    `</tr></tbody></table>`
  );
}

function renderBlockTokensGDocsHtml(
  tokens: Token[],
  mermaidPngBySource: Map<string, string>,
  coauthorState: { applied: boolean } = { applied: false },
): string {
  let out = "";
  for (const tok of tokens) {
    switch (tok.type) {
      case "space":
        break;

      case "heading": {
        const t = tok as Tokens.Heading;
        const depth = Math.max(1, Math.min(6, t.depth || 1));
        const style = GDOCS_HEADING_STYLES[depth] || GDOCS_HEADING_STYLES[3];
        let headingInner = renderInlineTokensGDocsHtml(t.tokens);
        if (depth === 1 && !coauthorState.applied) {
          coauthorState.applied = true;
          if (!/,\s*readout\b/i.test(t.text || "")) {
            headingInner += `, <a href="${READOUT_COAUTHOR_URL}" style="color:#1155cc;text-decoration:underline;">Readout</a>`;
          }
        }
        out += `<h${depth} style="${style}">${headingInner}</h${depth}>`;
        break;
      }

      case "paragraph": {
        const t = tok as Tokens.Paragraph;
        out += `<p style="${GDOCS_P_STYLE}">${renderInlineTokensGDocsHtml(t.tokens)}</p>`;
        break;
      }

      case "text": {
        const t = tok as Tokens.Text;
        const inner = t.tokens ? renderInlineTokensGDocsHtml(t.tokens) : escHtml(t.text);
        out += `<p style="${GDOCS_P_STYLE}">${inner}</p>`;
        break;
      }

      case "blockMath": {
        const tex = "text" in tok && typeof tok.text === "string" ? tok.text : tok.raw || "";
        out += `<p style="font-family:'Times New Roman',Georgia,serif;font-style:italic;font-size:11.5pt;text-align:center;margin:8pt 0 10pt 0;color:#000000;">${escHtml(formatLatexToReadableText(tex))}</p>`;
        break;
      }

      case "blockquote": {
        const t = tok as Tokens.Blockquote;
        const inner = renderBlockTokensGDocsHtml(t.tokens || [], mermaidPngBySource);
        out +=
          `<blockquote style="border-left:3pt solid #dadce0;margin:8pt 0 10pt 12pt;padding:2pt 0 2pt 12pt;color:#5f6368;font-style:italic;">` +
          `${inner}</blockquote>`;
        break;
      }

      case "list": {
        const t = tok as Tokens.List;
        const tag = t.ordered ? "ol" : "ul";
        const startAttr = t.ordered && t.start && t.start !== 1 ? ` start="${t.start}"` : "";
        let itemsHtml = "";
        for (const item of t.items) {
          const checkPrefix = item.task ? (item.checked ? "☑ " : "☐ ") : "";
          let itemInner = "";
          for (const child of item.tokens || []) {
            if (child.type === "text") {
              const ct = child as Tokens.Text;
              itemInner += ct.tokens ? renderInlineTokensGDocsHtml(ct.tokens) : escHtml(ct.text);
            } else if (child.type === "paragraph") {
              itemInner += renderInlineTokensGDocsHtml((child as Tokens.Paragraph).tokens);
            } else if (child.type === "list") {
              itemInner += renderBlockTokensGDocsHtml([child], mermaidPngBySource);
            } else {
              itemInner += renderBlockTokensGDocsHtml([child], mermaidPngBySource);
            }
          }
          itemsHtml +=
            `<li style="font-family:Arial,sans-serif;font-size:11pt;line-height:1.5;color:#000000;margin:2pt 0;">` +
            `${checkPrefix}${itemInner}</li>`;
        }
        out += `<${tag}${startAttr} style="margin:4pt 0 10pt 0;padding-left:22pt;">${itemsHtml}</${tag}>`;
        break;
      }

      case "code": {
        const t = tok as Tokens.Code;
        const lang = (t.lang || "").trim().toLowerCase();
        const trimmedSource = (t.text || "").trim();
        if (lang === "mermaid" && mermaidPngBySource.has(trimmedSource)) {
          const pngUrl = mermaidPngBySource.get(trimmedSource)!;
          out +=
            `<p style="margin:10pt 0 12pt 0;text-align:center;">` +
            `<img src="${pngUrl}" alt="Mermaid diagram" style="max-width:100%;height:auto;" />` +
            `</p>`;
        } else {
          out += renderCodeBlockGDocsHtml(t.text || "", t.lang);
        }
        break;
      }

      case "table": {
        const t = tok as Tokens.Table;
        const aligns = t.align || [];
        let headHtml = "<tr>";
        t.header.forEach((cell, idx) => {
          const align = aligns[idx] || "left";
          headHtml +=
            `<th style="border:1pt solid #dadce0;background-color:#f1f3f4;padding:6pt 8pt;` +
            `font-family:Arial,sans-serif;font-size:10.5pt;font-weight:700;color:#202124;text-align:${align};vertical-align:top;">` +
            `${renderInlineTokensGDocsHtml(cell.tokens)}</th>`;
        });
        headHtml += "</tr>";

        let bodyHtml = "";
        for (const row of t.rows) {
          bodyHtml += "<tr>";
          row.forEach((cell, idx) => {
            const align = aligns[idx] || "left";
            bodyHtml +=
              `<td style="border:1pt solid #dadce0;padding:6pt 8pt;` +
              `font-family:Arial,sans-serif;font-size:10.5pt;line-height:1.4;color:#000000;text-align:${align};vertical-align:top;">` +
              `${renderInlineTokensGDocsHtml(cell.tokens)}</td>`;
          });
          bodyHtml += "</tr>";
        }
        out +=
          `<table style="border-collapse:collapse;width:100%;margin:10pt 0 14pt 0;">` +
          `<thead>${headHtml}</thead><tbody>${bodyHtml}</tbody></table>`;
        break;
      }

      case "hr": {
        out += `<hr style="border:none;border-top:1pt solid #dadce0;margin:14pt 0;" />`;
        break;
      }

      default: {
        const raw = tok.raw?.trim();
        if (raw) {
          out += `<p style="${GDOCS_P_STYLE}">${escHtml(raw)}</p>`;
        }
        break;
      }
    }
  }
  return out;
}

async function rasterizeSvgToPngDataUrl(svgEl: SVGSVGElement): Promise<string | null> {
  try {
    const rect = svgEl.getBoundingClientRect();
    const width = Math.max(240, Math.min(1200, Math.round(rect.width || 640)));
    const height = Math.max(120, Math.min(1200, Math.round(rect.height || 320)));

    const cloned = svgEl.cloneNode(true) as SVGSVGElement;
    cloned.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    cloned.setAttribute("width", String(width));
    cloned.setAttribute("height", String(height));

    const svgStr = new XMLSerializer().serializeToString(cloned);
    const svgBlob = new Blob([svgStr], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        const timer = setTimeout(() => reject(new Error("SVG raster timeout")), 1500);
        image.onload = () => {
          clearTimeout(timer);
          resolve(image);
        };
        image.onerror = () => {
          clearTimeout(timer);
          reject(new Error("SVG raster error"));
        };
        image.src = url;
      });

      const scale = 2;
      const canvas = document.createElement("canvas");
      canvas.width = width * scale;
      canvas.height = height * scale;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, width, height);
      return canvas.toDataURL("image/png");
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

async function collectRenderedMermaidPngs(
  container: HTMLElement | null | undefined,
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!container) return map;
  const hosts = container.querySelectorAll<HTMLElement>(".mermaid-render-host[data-mermaid-source]");
  for (const host of Array.from(hosts)) {
    const encoded = host.getAttribute("data-mermaid-source");
    const svg = host.querySelector("svg");
    if (!encoded || !svg) continue;
    try {
      const src = decodeURIComponent(encoded).trim();
      if (!src || map.has(src)) continue;
      const png = await rasterizeSvgToPngDataUrl(svg as SVGSVGElement);
      if (png) map.set(src, png);
    } catch {
      // Ignore individual raster failures — falls back to shaded code block
    }
  }
  return map;
}

export async function buildGoogleDocsHtml(
  markdown: string,
  title: string,
  renderedContainer?: HTMLElement | null,
): Promise<{ html: string; plainText: string; docTitle: string }> {
  const docTitle = formatGoogleDocsCoauthorTitle(title);
  const prepared = normalizeNewlines(markdown)
    .split(/\n{2,}/)
    .map((blk) => preserveMetadataLineBreaks(blk))
    .join("\n\n");
  const tokens = marked.lexer(prepared);
  const mermaidPngs = await collectRenderedMermaidPngs(renderedContainer);
  const coauthorState = { applied: false };
  let bodyHtml = renderBlockTokensGDocsHtml(tokens, mermaidPngs, coauthorState);
  if (!coauthorState.applied) {
    const baseTitle = docTitle.replace(/,\s*readout$/i, "").trim() || "Untitled Draft";
    bodyHtml =
      `<h1 style="${GDOCS_HEADING_STYLES[1]}">${escHtml(baseTitle)}, <a href="${READOUT_COAUTHOR_URL}" style="color:#1155cc;text-decoration:underline;">Readout</a></h1>` +
      bodyHtml;
  }
  if (!/\bco-?author\s*:/i.test(prepared)) {
    const coauthorLine =
      `<p style="font-family:Arial,sans-serif;font-size:11pt;line-height:1.4;color:#000000;margin:4pt 0 8pt 0;">` +
      `<strong style="font-weight:700;">Co-author:</strong> ` +
      `<a href="${READOUT_COAUTHOR_URL}" style="color:#1155cc;text-decoration:underline;">Readout</a>` +
      `</p>`;
    bodyHtml = bodyHtml.replace(/(<\/h1>)/i, `$1${coauthorLine}`);
  }

  const html =
    `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escHtml(docTitle)}</title></head>` +
    `<body style="font-family:Arial,sans-serif;font-size:11pt;color:#000000;background:#ffffff;">` +
    `<!--StartFragment-->${bodyHtml}<!--EndFragment-->` +
    `</body></html>`;

  return { html, plainText: prepared, docTitle };
}

export async function copyGoogleDocsHtmlToClipboard(
  html: string,
  plainText: string,
): Promise<boolean> {
  // 1. Preferred ClipboardItem API (writes both rich text/html and text/plain)
  if (
    typeof navigator !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.write === "function" &&
    typeof ClipboardItem !== "undefined"
  ) {
    try {
      const item = new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([plainText], { type: "text/plain" }),
      });
      await navigator.clipboard.write([item]);
      return true;
    } catch {
      // Fall through to execCommand rich-HTML copy (works in strict sandboxed iframes)
    }
  }

  // 2. Hidden contentEditable + Range selection fallback for rich HTML copy
  try {
    const holder = document.createElement("div");
    holder.contentEditable = "true";
    holder.setAttribute("aria-hidden", "true");
    holder.style.position = "fixed";
    holder.style.left = "-99999px";
    holder.style.top = "0";
    holder.style.opacity = "0";
    holder.style.pointerEvents = "none";
    // Extract inner body fragment so Selection copies clean styled DOM nodes
    const fragMatch = html.match(/<!--StartFragment-->([\s\S]*?)<!--EndFragment-->/);
    holder.innerHTML = fragMatch ? fragMatch[1] : html;
    document.body.appendChild(holder);

    const sel = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(holder);
    sel?.removeAllRanges();
    sel?.addRange(range);
    const ok = document.execCommand("copy");
    sel?.removeAllRanges();
    holder.remove();
    if (ok) return true;
  } catch {
    // Ignore
  }

  return false;
}

// ============================================================================
// 2. Native Google Docs–Styled `.docx` (OOXML) Generator (Zero Dependencies)
// ============================================================================

interface RunStyle {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  linkHref?: string;
}

interface DocxContext {
  hyperlinks: Array<{ rId: string; url: string }>;
}

function registerHyperlink(ctx: DocxContext, url: string): string {
  const rId = `rId${10 + ctx.hyperlinks.length}`;
  ctx.hyperlinks.push({ rId, url });
  return rId;
}

function buildRunXml(text: string, style: RunStyle): string {
  if (!text) return "";
  const rPrParts: string[] = [];
  if (style.code) {
    rPrParts.push(`<w:rFonts w:ascii="Roboto Mono" w:hAnsi="Roboto Mono" w:cs="Roboto Mono"/>`);
    rPrParts.push(`<w:sz w:val="19"/><w:szCs w:val="19"/>`);
    rPrParts.push(`<w:shd w:val="clear" w:color="auto" w:fill="F1F3F4"/>`);
    rPrParts.push(`<w:color w:val="202124"/>`);
  }
  if (style.bold) rPrParts.push(`<w:b/>`);
  if (style.italic) rPrParts.push(`<w:i/>`);
  if (style.strike) rPrParts.push(`<w:strike/>`);
  if (style.linkHref && !style.code) {
    rPrParts.push(`<w:color w:val="1155CC"/><w:u w:val="single"/>`);
  }

  const rPr = rPrParts.length > 0 ? `<w:rPr>${rPrParts.join("")}</w:rPr>` : "";
  const lines = text.split("\n");
  const body = lines
    .map((line, i) => `${i > 0 ? "<w:br/>" : ""}<w:t xml:space="preserve">${escXml(line)}</w:t>`)
    .join("");
  return `<w:r>${rPr}${body}</w:r>`;
}

function renderInlineTokensDocx(
  tokens: Token[] | undefined,
  ctx: DocxContext,
  style: RunStyle = {},
): string {
  if (!tokens || tokens.length === 0) return "";
  let out = "";
  for (const tok of tokens) {
    switch (tok.type) {
      case "text": {
        const t = tok as Tokens.Text;
        out += t.tokens
          ? renderInlineTokensDocx(t.tokens, ctx, style)
          : buildRunXml(t.text, style);
        break;
      }
      case "escape": {
        out += buildRunXml((tok as Tokens.Escape).text, style);
        break;
      }
      case "strong": {
        out += renderInlineTokensDocx((tok as Tokens.Strong).tokens, ctx, {
          ...style,
          bold: true,
        });
        break;
      }
      case "em": {
        out += renderInlineTokensDocx((tok as Tokens.Em).tokens, ctx, {
          ...style,
          italic: true,
        });
        break;
      }
      case "del": {
        out += renderInlineTokensDocx((tok as Tokens.Del).tokens, ctx, {
          ...style,
          strike: true,
        });
        break;
      }
      case "codespan": {
        out += buildRunXml((tok as Tokens.Codespan).text, { ...style, code: true });
        break;
      }
      case "inlineMath": {
        const tex = "text" in tok && typeof tok.text === "string" ? tok.text : tok.raw || "";
        out += buildRunXml(formatLatexToReadableText(tex), { ...style, italic: true });
        break;
      }
      case "link": {
        const t = tok as Tokens.Link;
        const href = safeHref(t.href);
        if (href) {
          const rId = registerHyperlink(ctx, href);
          const inner =
            renderInlineTokensDocx(t.tokens, ctx, { ...style, linkHref: href }) ||
            buildRunXml(t.text || href, { ...style, linkHref: href });
          out += `<w:hyperlink r:id="${rId}" w:history="1">${inner}</w:hyperlink>`;
        } else {
          out += renderInlineTokensDocx(t.tokens, ctx, style);
        }
        break;
      }
      case "br": {
        out += `<w:r><w:br/></w:r>`;
        break;
      }
      case "image": {
        const t = tok as Tokens.Image;
        if (t.text) {
          out += buildRunXml(`[Image: ${t.text}]`, { ...style, italic: true });
        }
        break;
      }
      default: {
        const fallback = "text" in tok && typeof tok.text === "string" ? tok.text : tok.raw || "";
        out += buildRunXml(fallback, style);
        break;
      }
    }
  }
  return out;
}

function renderCodeBlockDocx(code: string, lang?: string): string {
  const cleanLang = (lang || "").trim();
  const labelPara = cleanLang
    ? `<w:p><w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr>` +
      `<w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial"/><w:b/><w:sz w:val="16"/><w:color w:val="5F6368"/></w:rPr>` +
      `<w:t>${escXml(cleanLang.toUpperCase())}</w:t></w:r></w:p>`
    : "";

  const lines = code.split("\n");
  const codeRuns = lines
    .map(
      (line, i) =>
        `${i > 0 ? "<w:br/>" : ""}<w:t xml:space="preserve">${escXml(line)}</w:t>`,
    )
    .join("");

  const codePara =
    `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="290" w:lineRule="auto"/></w:pPr>` +
    `<w:r><w:rPr><w:rFonts w:ascii="Roboto Mono" w:hAnsi="Roboto Mono" w:cs="Roboto Mono"/>` +
    `<w:sz w:val="19"/><w:szCs w:val="19"/><w:color w:val="202124"/></w:rPr>${codeRuns}</w:r></w:p>`;

  return (
    `<w:tbl>` +
    `<w:tblPr>` +
    `<w:tblW w:w="9360" w:type="dxa"/>` +
    `<w:tblBorders>` +
    `<w:top w:val="single" w:sz="6" w:space="0" w:color="DADCE0"/>` +
    `<w:left w:val="single" w:sz="6" w:space="0" w:color="DADCE0"/>` +
    `<w:bottom w:val="single" w:sz="6" w:space="0" w:color="DADCE0"/>` +
    `<w:right w:val="single" w:sz="6" w:space="0" w:color="DADCE0"/>` +
    `</w:tblBorders>` +
    `<w:tblCellMar><w:top w:w="120" w:type="dxa"/><w:left w:w="160" w:type="dxa"/><w:bottom w:w="120" w:type="dxa"/><w:right w:w="160" w:type="dxa"/></w:tblCellMar>` +
    `</w:tblPr>` +
    `<w:tr><w:tc>` +
    `<w:tcPr><w:tcW w:w="9360" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F8F9FA"/></w:tcPr>` +
    `${labelPara}${codePara}` +
    `</w:tc></w:tr></w:tbl>` +
    `<w:p><w:pPr><w:spacing w:before="0" w:after="100"/></w:pPr></w:p>`
  );
}

function renderListDocx(list: Tokens.List, ctx: DocxContext, level = 0): string {
  const numId = list.ordered ? 2 : 1;
  const ilvl = Math.max(0, Math.min(3, level));
  let out = "";
  for (const item of list.items) {
    const checkPrefix = item.task ? (item.checked ? "☑ " : "☐ ") : "";
    let inlineRuns = checkPrefix ? buildRunXml(checkPrefix, {}) : "";
    let nestedXml = "";

    for (const child of item.tokens || []) {
      if (child.type === "text") {
        const ct = child as Tokens.Text;
        inlineRuns += ct.tokens
          ? renderInlineTokensDocx(ct.tokens, ctx)
          : buildRunXml(ct.text, {});
      } else if (child.type === "paragraph") {
        inlineRuns += renderInlineTokensDocx((child as Tokens.Paragraph).tokens, ctx);
      } else if (child.type === "list") {
        nestedXml += renderListDocx(child as Tokens.List, ctx, level + 1);
      } else {
        nestedXml += renderBlockTokensDocx([child], ctx);
      }
    }

    out +=
      `<w:p><w:pPr>` +
      `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>` +
      `<w:spacing w:before="20" w:after="60" w:line="276" w:lineRule="auto"/>` +
      `</w:pPr>${inlineRuns}</w:p>` +
      nestedXml;
  }
  return out;
}

function renderBlockTokensDocx(tokens: Token[], ctx: DocxContext, inQuote = false): string {
  let out = "";
  for (const tok of tokens) {
    switch (tok.type) {
      case "space":
        break;

      case "blockMath": {
        const tex = "text" in tok && typeof tok.text === "string" ? tok.text : tok.raw || "";
        out +=
          `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:before="120" w:after="140"/></w:pPr>` +
          `${buildRunXml(formatLatexToReadableText(tex), { italic: true })}</w:p>`;
        break;
      }

      case "heading": {
        const t = tok as Tokens.Heading;
        const depth = Math.max(1, Math.min(6, t.depth || 1));
        out +=
          `<w:p><w:pPr><w:pStyle w:val="Heading${depth}"/></w:pPr>` +
          `${renderInlineTokensDocx(t.tokens, ctx)}</w:p>`;
        break;
      }

      case "paragraph": {
        const t = tok as Tokens.Paragraph;
        const pPr = inQuote
          ? `<w:pPr>` +
            `<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="DADCE0"/></w:pBdr>` +
            `<w:ind w:left="480"/>` +
            `<w:spacing w:before="40" w:after="100" w:line="276" w:lineRule="auto"/>` +
            `</w:pPr>`
          : `<w:pPr><w:spacing w:before="0" w:after="140" w:line="276" w:lineRule="auto"/></w:pPr>`;
        out += `<w:p>${pPr}${renderInlineTokensDocx(t.tokens, ctx, inQuote ? { italic: true } : {})}</w:p>`;
        break;
      }

      case "blockquote": {
        const t = tok as Tokens.Blockquote;
        out += renderBlockTokensDocx(t.tokens || [], ctx, true);
        break;
      }

      case "list": {
        out += renderListDocx(tok as Tokens.List, ctx, 0);
        break;
      }

      case "code": {
        const t = tok as Tokens.Code;
        out += renderCodeBlockDocx(t.text || "", t.lang);
        break;
      }

      case "table": {
        const t = tok as Tokens.Table;
        const colCount = Math.max(1, t.header.length);
        const colW = Math.floor(9360 / colCount);
        const aligns = t.align || [];
        const jcFor = (idx: number): string => {
          const a = aligns[idx];
          if (a === "center") return `<w:jc w:val="center"/>`;
          if (a === "right") return `<w:jc w:val="right"/>`;
          return `<w:jc w:val="left"/>`;
        };

        const headerCells = t.header
          .map(
            (cell, idx) =>
              `<w:tc><w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/>` +
              `<w:shd w:val="clear" w:color="auto" w:fill="F1F3F4"/></w:tcPr>` +
              `<w:p><w:pPr>${jcFor(idx)}<w:spacing w:before="20" w:after="20"/></w:pPr>` +
              `${renderInlineTokensDocx(cell.tokens, ctx, { bold: true })}</w:p></w:tc>`,
          )
          .join("");

        const bodyRows = t.rows
          .map((row) => {
            const cells = row
              .map(
                (cell, idx) =>
                  `<w:tc><w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/></w:tcPr>` +
                  `<w:p><w:pPr>${jcFor(idx)}<w:spacing w:before="20" w:after="20"/></w:pPr>` +
                  `${renderInlineTokensDocx(cell.tokens, ctx)}</w:p></w:tc>`,
              )
              .join("");
            return `<w:tr>${cells}</w:tr>`;
          })
          .join("");

        out +=
          `<w:tbl><w:tblPr>` +
          `<w:tblW w:w="9360" w:type="dxa"/>` +
          `<w:tblBorders>` +
          `<w:top w:val="single" w:sz="6" w:space="0" w:color="DADCE0"/>` +
          `<w:left w:val="single" w:sz="6" w:space="0" w:color="DADCE0"/>` +
          `<w:bottom w:val="single" w:sz="6" w:space="0" w:color="DADCE0"/>` +
          `<w:right w:val="single" w:sz="6" w:space="0" w:color="DADCE0"/>` +
          `<w:insideH w:val="single" w:sz="4" w:space="0" w:color="DADCE0"/>` +
          `<w:insideV w:val="single" w:sz="4" w:space="0" w:color="DADCE0"/>` +
          `</w:tblBorders>` +
          `<w:tblCellMar><w:top w:w="90" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:bottom w:w="90" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar>` +
          `</w:tblPr>` +
          `<w:tr><w:trPr><w:tblHeader/></w:trPr>${headerCells}</w:tr>` +
          `${bodyRows}</w:tbl>` +
          `<w:p><w:pPr><w:spacing w:before="0" w:after="100"/></w:pPr></w:p>`;
        break;
      }

      case "hr": {
        out +=
          `<w:p><w:pPr>` +
          `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="DADCE0"/></w:pBdr>` +
          `<w:spacing w:before="120" w:after="160"/>` +
          `</w:pPr></w:p>`;
        break;
      }

      default: {
        const raw = tok.raw?.trim();
        if (raw) {
          out += `<w:p>${buildRunXml(raw, {})}</w:p>`;
        }
        break;
      }
    }
  }
  return out;
}

const DOCX_STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>
        <w:sz w:val="22"/><w:szCs w:val="22"/>
        <w:color w:val="000000"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:before="0" w:after="140" w:line="276" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepNext/><w:spacing w:before="0" w:after="200"/><w:outlineLvl w:val="0"/></w:pPr>
    <w:rPr><w:sz w:val="40"/><w:szCs w:val="40"/><w:color w:val="000000"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepNext/><w:spacing w:before="480" w:after="200"/><w:outlineLvl w:val="1"/></w:pPr>
    <w:rPr><w:sz w:val="32"/><w:szCs w:val="32"/><w:color w:val="000000"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="2"/></w:pPr>
    <w:rPr><w:sz w:val="28"/><w:szCs w:val="28"/><w:color w:val="434343"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading4">
    <w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepNext/><w:spacing w:before="280" w:after="100"/><w:outlineLvl w:val="3"/></w:pPr>
    <w:rPr><w:sz w:val="24"/><w:szCs w:val="24"/><w:color w:val="666666"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading5">
    <w:name w:val="heading 5"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="4"/></w:pPr>
    <w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/><w:color w:val="666666"/></w:rPr>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading6">
    <w:name w:val="heading 6"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="5"/></w:pPr>
    <w:rPr><w:i/><w:sz w:val="22"/><w:szCs w:val="22"/><w:color w:val="666666"/></w:rPr>
  </w:style>
</w:styles>`;

const DOCX_NUMBERING_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="0">
    <w:multiLevelType w:val="hybridMultilevel"/>
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="◦"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="▪"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="2160" w:hanging="360"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="3"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="2880" w:hanging="360"/></w:pPr></w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="1">
    <w:multiLevelType w:val="hybridMultilevel"/>
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="1440" w:hanging="360"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="2"><w:start w:val="1"/><w:numFmt w:val="lowerRoman"/><w:lvlText w:val="%3."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="2160" w:hanging="360"/></w:pPr></w:lvl>
    <w:lvl w:ilvl="3"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%4."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="2880" w:hanging="360"/></w:pPr></w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;

const DOCX_CONTENT_TYPES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
</Types>`;

const DOCX_ROOT_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

// Minimal pure-TS uncompressed (STORE) ZIP writer with standard CRC32 (ECMA-376 valid .docx)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC32_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipStore(entries: Array<{ name: string; data: Uint8Array }>): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const data = entry.data;
    const crc = crc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression: STORE
    lv.setUint16(10, 0, true); // Mod time
    lv.setUint16(12, 0, true); // Mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of localParts) {
    out.set(part, pos);
    pos += part.length;
  }
  for (const part of centralParts) {
    out.set(part, pos);
    pos += part.length;
  }
  out.set(eocd, pos);
  return out;
}

export function buildGoogleDocsDocxBytes(markdown: string, title = ""): Uint8Array {
  const prepared = normalizeNewlines(markdown)
    .split(/\n{2,}/)
    .map((blk) => preserveMetadataLineBreaks(blk))
    .join("\n\n");
  const tokens = marked.lexer(prepared);
  const ctx: DocxContext = { hyperlinks: [] };
  let hasH1 = false;
  for (const tok of tokens) {
    if (tok.type === "heading" && (tok as Tokens.Heading).depth === 1) {
      hasH1 = true;
      const h = tok as Tokens.Heading;
      if (!/,\s*readout\b/i.test(h.text || "") && Array.isArray(h.tokens)) {
        h.tokens = [
          ...h.tokens,
          { type: "text", raw: ", ", text: ", " } as Token,
          {
            type: "link",
            raw: `[Readout](${READOUT_COAUTHOR_URL})`,
            href: READOUT_COAUTHOR_URL,
            text: "Readout",
            tokens: [{ type: "text", raw: "Readout", text: "Readout" } as Token],
          } as Token,
        ];
      }
      break;
    }
  }
  let bodyXml = renderBlockTokensDocx(tokens, ctx);
  if (!hasH1 && title.trim()) {
    const baseTitle = formatGoogleDocsCoauthorTitle(title).replace(/,\s*readout$/i, "").trim();
    const rId = registerHyperlink(ctx, READOUT_COAUTHOR_URL);
    bodyXml =
      `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>` +
      `${buildRunXml(`${baseTitle}, `, {})}` +
      `<w:hyperlink r:id="${rId}" w:history="1">${buildRunXml("Readout", { linkHref: READOUT_COAUTHOR_URL })}</w:hyperlink>` +
      `</w:p>${bodyXml}`;
  }
  if (!/\bco-?author\s*:/i.test(prepared)) {
    const rId = registerHyperlink(ctx, READOUT_COAUTHOR_URL);
    const coauthorPara =
      `<w:p><w:pPr><w:spacing w:before="60" w:after="140" w:line="276" w:lineRule="auto"/></w:pPr>` +
      `${buildRunXml("Co-author: ", { bold: true })}` +
      `<w:hyperlink r:id="${rId}" w:history="1">${buildRunXml("Readout", { linkHref: READOUT_COAUTHOR_URL })}</w:hyperlink>` +
      `</w:p>`;
    bodyXml = bodyXml.replace(/(<w:p><w:pPr><w:pStyle w:val="Heading1"\/><\/w:pPr>[\s\S]*?<\/w:p>)/, `$1${coauthorPara}`);
  }

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<w:body>${bodyXml}` +
    `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/>` +
    `<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>` +
    `</w:sectPr></w:body></w:document>`;

  const linkRels = ctx.hyperlinks
    .map(
      (h) =>
        `  <Relationship Id="${h.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escXml(h.url)}" TargetMode="External"/>`,
    )
    .join("\n");

  const docRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n` +
    `  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>\n` +
    `  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>\n` +
    `${linkRels ? `${linkRels}\n` : ""}` +
    `</Relationships>`;

  const enc = new TextEncoder();
  return buildZipStore([
    { name: "[Content_Types].xml", data: enc.encode(DOCX_CONTENT_TYPES_XML) },
    { name: "_rels/.rels", data: enc.encode(DOCX_ROOT_RELS_XML) },
    { name: "word/document.xml", data: enc.encode(documentXml) },
    { name: "word/_rels/document.xml.rels", data: enc.encode(docRelsXml) },
    { name: "word/styles.xml", data: enc.encode(DOCX_STYLES_XML) },
    { name: "word/numbering.xml", data: enc.encode(DOCX_NUMBERING_XML) },
  ]);
}
