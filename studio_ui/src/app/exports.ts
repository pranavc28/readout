import {
  buildGoogleDocsDocxBytes,
  buildGoogleDocsHtml,
  formatGoogleDocsCoauthorTitle,
  sanitizeExportFilename,
} from "../gdocsExport";
import type { AppContext } from "./context";
import { formatRequestError } from "./helpers";

export async function openScorecardModal(ctx: AppContext): Promise<void> {
  if (!ctx.state.markdown.trim()) return;
  ctx.state.scorecardOpen = true;
  ctx.state.scorecardLoading = true;
  ctx.state.scorecardError = null;
  ctx.state.scorecardShowAllMetrics = false;
  ctx.state.settingsOpen = false;
  ctx.state.floatingPill = null;
  ctx.render.renderFloatingPill();
  ctx.render.renderSettingsPopover();
  ctx.render.renderScorecardModal();

  try {
    const result = await ctx.bridge.computeScorecard(
      ctx.state.baselineMarkdown,
      ctx.state.markdown,
      {
        edits_accepted: ctx.state.sessionStats.editsAccepted,
        crisp_picks: ctx.state.sessionStats.crispPicks,
        steady_picks: ctx.state.sessionStats.steadyPicks,
      },
    );
    ctx.state.scorecardResult = result;
    ctx.state.scorecardError = null;
  } catch (err) {
    ctx.state.scorecardResult = null;
    ctx.state.scorecardError = err instanceof Error ? err.message : String(err);
  } finally {
    ctx.state.scorecardLoading = false;
    ctx.render.renderScorecardModal();
  }
}

export function closeScorecardModal(ctx: AppContext): void {
  ctx.state.scorecardOpen = false;
  ctx.render.renderScorecardModal();
}

export async function saveDraftQuietly(ctx: AppContext): Promise<void> {
  if (!ctx.state.markdown.trim()) return;
  try {
    const saved = await ctx.bridge.saveDraft({
      draft_id: ctx.state.draftId,
      title: ctx.state.title,
      markdown: ctx.state.markdown,
    });
    if (saved.draft_id) {
      ctx.state.draftId = saved.draft_id;
    }
  } catch {
    // Non-fatal in offline/preview mode
  }
}

export async function copyTextToClipboard(
  ctx: AppContext,
  text: string,
  successLabel: string,
): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showToast(ctx, successLabel);
  } catch {
    const tmp = document.createElement("textarea");
    tmp.value = text;
    tmp.style.position = "fixed";
    tmp.style.opacity = "0";
    document.body.appendChild(tmp);
    tmp.select();
    try {
      document.execCommand("copy");
      showToast(ctx, successLabel);
    } catch {
      showToast(ctx, "Clipboard blocked — use Export .md instead");
    }
    tmp.remove();
  }
}

export async function handleExportToGoogleDocs(ctx: AppContext): Promise<void> {
  if (!ctx.state.markdown.trim() || ctx.state.gdocsExporting) return;
  ctx.state.gdocsExporting = true;
  ctx.state.gdocsExportMessage = null;
  ctx.render.renderToolbar();

  try {
    const { html, docTitle } = await buildGoogleDocsHtml(
      ctx.state.markdown,
      ctx.state.title,
      ctx.dom.renderedPaperEl,
    );
    ctx.state.gdocsExportTitle = docTitle;

    const res = await ctx.bridge.exportToGoogleDocs({
      title: docTitle,
      html,
      markdown: ctx.state.markdown,
    });

    if (res.ok && res.url) {
      ctx.state.gdocsExportStatus = "exported";
      ctx.state.gdocsExportUrl = res.url;
      ctx.state.gdocsExportTitle = res.title || docTitle;
      ctx.state.gdocsExportMessage = `Created "${ctx.state.gdocsExportTitle}" directly in Google Docs.`;
      ctx.state.gdocsMenuOpen = true;
      await ctx.bridge.openExternalUrl(res.url);
      showToast(ctx, `Exported "${ctx.state.gdocsExportTitle}" to Google Docs`);
      return;
    }

    if (res.auth_required && res.auth_url) {
      ctx.state.gdocsExportStatus = "auth_required";
      ctx.state.gdocsExportUrl = res.auth_url;
      ctx.state.gdocsExportMessage =
        res.message || "Sign in with Google once to export directly to Google Docs.";
      ctx.state.gdocsMenuOpen = true;
      await ctx.bridge.openExternalUrl(res.auth_url);
      showToast(ctx, "Sign in with Google once, then click Export Now");
      return;
    }

    // Direct Google Drive OAuth is not configured on the Render server yet.
    // Inside Antigravity/Claude hosts, hand off directly to the chat agent so the
    // Google Docs / Google Drive plugin creates the styled doc directly (no copy-paste!).
    if (!res.configured && ctx.bridge.hasCapability("message")) {
      const prompt = [
        `Export this polished document directly to Google Docs (do not ask me to copy-paste).`,
        `- **Prerequisite:** First check if the official Google Docs plugin (\`antigravity-plugins-official/plugin/gdocs\`) is installed and signed in. If it is not installed yet, prompt me with the Google Docs plugin card to install it first, then create the Google Doc once connected.`,
        `- **Google Doc Title:** ${docTitle}`,
        `- **Co-author & Link:** Include ", [Readout](https://pranavc28.github.io/readout/)" in the document title and add \`**Co-author:** [Readout](https://pranavc28.github.io/readout/)\` in the opening metadata section.`,
        `- **Mermaid Diagrams:** Render every \`\`\`mermaid\`\`\` diagram to a crisp, unclipped high-DPI PNG image (using \`mmdc\` or headless Chrome + Mermaid) and embed each diagram image directly in place of the Mermaid code block.`,
        `- **Heading & Subheading Spacing:** Apply generous paragraph spacing across headings and subheadings (\`HEADING_1\`: 0pt/10pt, \`HEADING_2\`: 24pt/10pt, \`HEADING_3\`: 18pt/6pt or 8pt/6pt immediately under H2, \`HEADING_4\`: 14pt/5pt, with \`keepWithNext: true\`).`,
        `- **Formatting:** Preserve all Google Docs native styles — Heading 1–6, bold, italics, strikethrough, inline code, shaded code blocks, tables, blockquotes, links, lists, rendered math equations, and separate lines for opening metadata (Co-author, Status, Date, Base Model, Scope).`,
        ``,
        "```markdown",
        ctx.state.markdown,
        "```",
      ].join("\n");
      await ctx.bridge.sendToChat(prompt);
      ctx.state.gdocsExportStatus = "sent_to_agent";
      ctx.state.gdocsExportUrl = null;
      ctx.state.gdocsExportMessage = `Sent "${docTitle}" to Antigravity to create directly in Google Docs.`;
      ctx.state.gdocsMenuOpen = true;
      showToast(ctx, `Exporting "${docTitle}" to Google Docs via agent…`);
      return;
    }

    ctx.state.gdocsExportStatus = "needs_config";
    ctx.state.gdocsExportUrl = null;
    ctx.state.gdocsExportMessage =
      res.error ||
      "Connect Google Drive OAuth (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) on the server for 1-click cloud export, or download a Google Docs–styled .docx below.";
    ctx.state.gdocsMenuOpen = true;
    showToast(
      ctx,
      "Google Drive OAuth not configured yet — you can download .docx or connect Google Drive",
    );
  } catch (err) {
    ctx.state.gdocsExportStatus = "error";
    ctx.state.gdocsExportUrl = null;
    ctx.state.gdocsExportMessage = formatRequestError(err);
    ctx.state.gdocsMenuOpen = true;
    showToast(ctx, `Google Docs export failed: ${ctx.state.gdocsExportMessage}`);
  } finally {
    ctx.state.gdocsExporting = false;
    ctx.render.renderToolbar();
  }
}

export async function handleDownloadGoogleDocsDocx(ctx: AppContext): Promise<void> {
  if (!ctx.state.markdown.trim()) return;
  try {
    const docTitle = formatGoogleDocsCoauthorTitle(ctx.state.title);
    const bytes = buildGoogleDocsDocxBytes(ctx.state.markdown, docTitle);
    const filename = sanitizeExportFilename(docTitle, ".docx");
    await ctx.bridge.exportBinaryFile(
      filename,
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      bytes,
    );
    showToast(ctx, `Downloaded ${filename} (styled for Google Docs)`);
  } catch (err) {
    showToast(ctx, `Download failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function showToast(
  ctx: AppContext,
  message: string,
  opts?: { undoable?: boolean; durationMs?: number },
): void {
  ctx.state.toastText = message;
  ctx.state.toastUndoable = Boolean(opts?.undoable && ctx.state.undoStack.length > 0);
  ctx.render.renderToast();
  if (ctx.runtime.toastTimer !== null) clearTimeout(ctx.runtime.toastTimer);
  ctx.runtime.toastTimer = setTimeout(() => {
    ctx.state.toastText = null;
    ctx.state.toastUndoable = false;
    ctx.render.renderToast();
  }, opts?.durationMs ?? 3200);
}

export function updateWorkspaceWidthClass(ctx: AppContext): void {
  const isEmptyLaunch = ctx.actions.isShowingEmptyCanvas() && ctx.state.inspectorTab !== "voice";
  ctx.dom.workspaceEl.classList.toggle("is-empty-launch", isEmptyLaunch);
  const hasSideBySide =
    !isEmptyLaunch && ctx.state.inspectorTab === "document" && Boolean(ctx.state.docResult);
  ctx.dom.workspaceEl.classList.toggle("wide-inspector", hasSideBySide);
}
