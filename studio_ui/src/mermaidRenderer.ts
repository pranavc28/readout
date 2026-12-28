import mermaid from "mermaid";
import type { ThemeMode } from "./types";

const svgCache = new Map<string, string>();
let lastTheme: ThemeMode | null = null;
let renderCounter = 0;
let renderChain: Promise<void> = Promise.resolve();

function ensureMermaidTheme(theme: ThemeMode): void {
  if (lastTheme === theme) return;
  lastTheme = theme;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: theme === "dark" ? "dark" : "neutral",
    suppressErrorRendering: true,
    flowchart: {
      useMaxWidth: true,
      curve: "basis",
    },
    sequence: {
      useMaxWidth: true,
    },
    fontFamily: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif",
  });
}

function renderOneSerialized(code: string, theme: ThemeMode): Promise<string> {
  const key = `${theme}::${code}`;
  const cached = svgCache.get(key);
  if (cached) return Promise.resolve(cached);

  return new Promise<string>((resolve, reject) => {
    renderChain = renderChain.then(async () => {
      const again = svgCache.get(key);
      if (again) {
        resolve(again);
        return;
      }
      try {
        ensureMermaidTheme(theme);
        const id = `readout-mmd-${++renderCounter}`;
        const { svg } = await mermaid.render(id, code);
        svgCache.set(key, svg);
        resolve(svg);
      } catch (err) {
        reject(err);
      }
    });
  });
}

/**
 * Hydrates every `.mermaid-render-host[data-mermaid-source]` inside `container`,
 * rendering live SVGs while preserving the raw source fallback & Source/Diagram toggle.
 */
export function hydrateMermaidDiagrams(container: HTMLElement, theme: ThemeMode): void {
  const slabs = Array.from(container.querySelectorAll<HTMLElement>("[data-mermaid-slab='true']"));
  if (slabs.length === 0) return;

  for (const slab of slabs) {
    const host = slab.querySelector<HTMLElement>(".mermaid-render-host");
    const sourceWrap = slab.querySelector<HTMLElement>(".mermaid-source-wrap");
    const toggleBtn = slab.querySelector<HTMLButtonElement>("[data-mermaid-toggle]");
    if (!host) continue;

    // Bind Source / Diagram toggle once
    if (toggleBtn && !toggleBtn.dataset.bound) {
      toggleBtn.dataset.bound = "1";
      toggleBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const showingSource = slab.dataset.mermaidView === "source";
        if (showingSource) {
          slab.dataset.mermaidView = "diagram";
          host.hidden = false;
          if (sourceWrap) sourceWrap.hidden = true;
          toggleBtn.textContent = "Source";
          toggleBtn.setAttribute("aria-pressed", "false");
        } else {
          slab.dataset.mermaidView = "source";
          host.hidden = true;
          if (sourceWrap) sourceWrap.hidden = false;
          toggleBtn.textContent = "Diagram";
          toggleBtn.setAttribute("aria-pressed", "true");
        }
      });
    }

    const encoded = host.dataset.mermaidSource ?? "";
    let code = "";
    try {
      code = decodeURIComponent(encoded);
    } catch {
      code = encoded;
    }
    code = code.trim();
    if (!code) continue;

    // Skip if already rendered for this exact theme
    if (host.dataset.renderedTheme === theme && host.querySelector("svg")) {
      continue;
    }

    const cacheKey = `${theme}::${code}`;
    const instant = svgCache.get(cacheKey);
    if (instant) {
      host.innerHTML = instant;
      host.dataset.renderedTheme = theme;
      host.classList.remove("is-loading", "is-error");
      continue;
    }

    host.classList.add("is-loading");
    void renderOneSerialized(code, theme)
      .then((svg) => {
        if (!host.isConnected) return;
        host.innerHTML = svg;
        host.dataset.renderedTheme = theme;
        host.classList.remove("is-loading", "is-error");
      })
      .catch(() => {
        if (!host.isConnected) return;
        host.classList.remove("is-loading");
        host.classList.add("is-error");
        host.innerHTML = `<div class="mermaid-error-note">Could not render Mermaid diagram — showing protected source below.</div>`;
        if (sourceWrap) sourceWrap.hidden = false;
        if (toggleBtn) {
          toggleBtn.textContent = "Diagram";
          toggleBtn.setAttribute("aria-pressed", "true");
        }
        slab.dataset.mermaidView = "source";
      });
  }
}
