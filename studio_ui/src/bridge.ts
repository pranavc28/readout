import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type {
  AudienceListResponse,
  AudiencePreset,
  HostCapabilities,
  InspectResult,
  OpenReadoutPayload,
  PolishDocumentRequest,
  PolishDocumentResult,
  PolishSelectionRequest,
  PolishSelectionResult,
  SaveDraftRequest,
  SaveDraftResult,
  ScorecardResult,
  ScorecardSessionInput,
  StatusResult,
  ThemeMode,
  TransportMode,
  UpdateVoiceProfileRequest,
  VoiceProfile,
} from "./types";

/**
 * Optional OpenAI Apps SDK (`window.openai`) bridge interface so the exact same
 * single-file `readout.html` works seamlessly in ChatGPT / OpenAI Apps hosts
 * alongside standard SEP-1865 MCP Apps hosts (Antigravity, Claude, VS Code, etc.).
 */
interface OpenAiWidgetHost {
  theme?: "light" | "dark" | string;
  toolInput?: Record<string, unknown>;
  toolOutput?: Record<string, unknown> | null;
  callTool?: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  sendFollowUpMessage?: (args: { prompt: string }) => Promise<unknown>;
  setWidgetState?: (state: Record<string, unknown>) => Promise<unknown>;
  openExternal?: (args: { href: string }) => void;
}

declare global {
  interface Window {
    openai?: OpenAiWidgetHost;
  }
}

const MEMORY_STORAGE = new Map<string, string>();
const KEY_TINKER_API = "readout_tinker_api_key";
const KEY_API_BASE = "readout_api_base";
const KEY_THEME = "readout_theme";

function safeSessionGet(key: string): string | null {
  try {
    const val = window.sessionStorage.getItem(key);
    if (val !== null) return val;
  } catch {
    // Opaque iframe origin (sandboxed MCP/Claude/ChatGPT frames) — fall back to memory
  }
  return MEMORY_STORAGE.get(key) ?? null;
}

function safeSessionSet(key: string, value: string): void {
  if (value) {
    MEMORY_STORAGE.set(key, value);
  } else {
    MEMORY_STORAGE.delete(key);
  }
  try {
    if (value) {
      window.sessionStorage.setItem(key, value);
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors in sandboxed iframes
  }
}

function stripUndefined<T extends object>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function extractTextFromContent(content: unknown): string {
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const item of content) {
    if (item && typeof item === "object" && "type" in item && item.type === "text" && "text" in item) {
      parts.push(String((item as { text: unknown }).text));
    }
  }
  return parts.join("\n").trim();
}

function parseToolResult<T>(result: CallToolResult, toolName: string): T {
  if (result.isError) {
    const msg = extractTextFromContent(result.content) || `Tool ${toolName} returned an error.`;
    throw new Error(msg);
  }
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent as unknown as T;
  }
  const text = extractTextFromContent(result.content);
  if (text) {
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`Tool ${toolName} returned non-JSON response: ${text.slice(0, 180)}`);
    }
  }
  throw new Error(`Tool ${toolName} returned an empty response.`);
}

function parseOpenAiToolResult<T>(raw: unknown, toolName: string): T {
  if (!raw || typeof raw !== "object") {
    throw new Error(`OpenAI tool ${toolName} returned an empty response.`);
  }
  const obj = raw as Record<string, unknown>;
  if (obj.isError === true) {
    const errText =
      extractTextFromContent(obj.content) ||
      (typeof obj.result === "string" ? obj.result : "") ||
      `Tool ${toolName} returned an error.`;
    throw new Error(errText);
  }
  if (obj.structuredContent && typeof obj.structuredContent === "object") {
    return obj.structuredContent as T;
  }
  if (typeof obj.result === "string") {
    try {
      return JSON.parse(obj.result) as T;
    } catch {
      // Fall through
    }
  }
  if (obj.result && typeof obj.result === "object") {
    return obj.result as T;
  }
  const text = extractTextFromContent(obj.content);
  if (text) {
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`Tool ${toolName} returned non-JSON response: ${text.slice(0, 180)}`);
    }
  }
  return obj as unknown as T;
}

export interface BridgeCallbacks {
  onOpenPayload?: (payload: OpenReadoutPayload) => void;
  onToolInput?: (args: Record<string, unknown>) => void;
  onThemeChanged?: (theme: ThemeMode) => void;
}

const TRANSIENT_TRANSPORT_RE =
  /http2:|client connection lost|rejected by transport|connection reset|unexpected eof|\beof\b|broken pipe|bad gateway|service unavailable|gateway timeout|\b502\b|\b503\b|\b504\b|failed to fetch|networkerror|econnreset|etimedout|socket hang up/i;

function isTransientTransportError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return TRANSIENT_TRANSPORT_RE.test(msg);
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class ReadoutBridge {
  private app: App | null = null;
  private openaiHost: OpenAiWidgetHost | null = null;
  private mode: TransportMode = "web";
  private hostLabel = "Web API";
  private capabilities: HostCapabilities = {
    canUpdateModelContext: false,
    canSendMessage: false,
  };
  private canDownloadViaHost = false;
  private canOpenLinksViaHost = false;
  private cachedMcpStatus: StatusResult | null = null;
  private callbacks: BridgeCallbacks;
  private connectTimeoutMs: number;
  private openAiGlobalsListenerBound = false;

  constructor(callbacks: BridgeCallbacks = {}, connectTimeoutMs = 1500) {
    this.callbacks = callbacks;
    this.connectTimeoutMs = connectTimeoutMs;
  }

  getMode(): TransportMode {
    return this.mode;
  }

  getHostDisplayName(): string {
    return this.hostLabel;
  }

  getHostCapabilities(): HostCapabilities {
    return { ...this.capabilities };
  }

  hasCapability(cap: "message" | "updateModelContext"): boolean {
    if (cap === "message") return this.capabilities.canSendMessage;
    if (cap === "updateModelContext") return this.capabilities.canUpdateModelContext;
    return false;
  }

  getByokKey(): string {
    return safeSessionGet(KEY_TINKER_API) ?? "";
  }

  setByokKey(key: string): void {
    safeSessionSet(KEY_TINKER_API, key.trim());
  }

  getApiBaseUrl(): string {
    return safeSessionGet(KEY_API_BASE) ?? "";
  }

  setApiBaseUrl(url: string): void {
    const cleaned = url.trim().replace(/\/+$/, "");
    safeSessionSet(KEY_API_BASE, cleaned);
  }

  getSavedTheme(): ThemeMode {
    const saved = safeSessionGet(KEY_THEME);
    if (saved === "dark" || saved === "light") return saved;
    try {
      if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
        return "dark";
      }
    } catch {
      // Ignore
    }
    return "light";
  }

  setTheme(theme: ThemeMode): void {
    applyDocumentTheme(theme);
    safeSessionSet(KEY_THEME, theme);
    this.callbacks.onThemeChanged?.(theme);
  }

  private applyHostContext(ctx: McpUiHostContext | undefined): void {
    if (!ctx) return;
    if (ctx.theme === "dark" || ctx.theme === "light") {
      applyDocumentTheme(ctx.theme);
      this.callbacks.onThemeChanged?.(ctx.theme);
    }
    if (ctx.styles?.variables) {
      applyHostStyleVariables(ctx.styles.variables);
    }
    if (ctx.styles?.css?.fonts) {
      applyHostFonts(ctx.styles.css.fonts);
    }
  }

  private applyOpenAiGlobals(host: OpenAiWidgetHost): void {
    if (host.theme === "dark" || host.theme === "light") {
      applyDocumentTheme(host.theme);
      this.callbacks.onThemeChanged?.(host.theme);
    }
    if (host.toolInput && typeof host.toolInput === "object") {
      this.callbacks.onToolInput?.(host.toolInput);
    }
    if (host.toolOutput && typeof host.toolOutput === "object") {
      const payload = host.toolOutput as unknown as OpenReadoutPayload;
      if (payload.status) {
        this.cachedMcpStatus = payload.status;
      }
      this.callbacks.onOpenPayload?.(payload);
    }
  }

  async init(): Promise<TransportMode> {
    const inIframe = (() => {
      try {
        return window.parent !== window;
      } catch {
        return true;
      }
    })();

    // 1. Primary interoperable transport: SEP-1865 MCP Apps (@modelcontextprotocol/ext-apps)
    //    Supported natively by Antigravity, Claude, ChatGPT MCP Apps, VS Code, and Goose.
    if (inIframe) {
      const app = new App(
        { name: "Readout", version: "1.0.0" },
        {},
        { autoResize: true },
      );

      // CRITICAL: Register all notification handlers BEFORE calling app.connect()
      app.ontoolinput = (params) => {
        if (params.arguments && typeof params.arguments === "object") {
          this.callbacks.onToolInput?.(params.arguments);
        }
      };

      app.ontoolresult = (params) => {
        try {
          let payload: OpenReadoutPayload | null = null;
          if (params.structuredContent && typeof params.structuredContent === "object") {
            payload = params.structuredContent as unknown as OpenReadoutPayload;
          } else {
            const text = extractTextFromContent(params.content);
            if (text && text.startsWith("{")) {
              payload = JSON.parse(text) as OpenReadoutPayload;
            }
          }
          if (payload) {
            if (payload.status) {
              this.cachedMcpStatus = payload.status;
            }
            this.callbacks.onOpenPayload?.(payload);
          }
        } catch {
          // Non-JSON tool result — ignore safely
        }
      };

      app.onhostcontextchanged = (ctx) => {
        this.applyHostContext(ctx);
      };

      try {
        await this.connectWithTimeout(app, this.connectTimeoutMs);
        this.app = app;
        this.mode = "mcp";
        const hostVersion = app.getHostVersion?.();
        this.hostLabel = hostVersion?.name ? `MCP App (${hostVersion.name})` : "MCP App";

        const ctx = app.getHostContext();
        this.applyHostContext(ctx);

        const hostCaps = app.getHostCapabilities();
        this.capabilities = {
          canUpdateModelContext: Boolean(hostCaps?.updateModelContext),
          canSendMessage: Boolean(hostCaps?.message),
        };
        this.canDownloadViaHost = Boolean(hostCaps?.downloadFile);
        this.canOpenLinksViaHost = Boolean(hostCaps?.openLinks);
        return "mcp";
      } catch {
        try {
          await app.close();
        } catch {
          // Ignore cleanup errors
        }
        this.app = null;
      }
    }

    // 2. Secondary host transport: OpenAI Apps SDK (`window.openai`)
    //    Enables native ChatGPT widget interoperability even when SEP-1865 bridge isn't active.
    if (typeof window !== "undefined" && window.openai && typeof window.openai.callTool === "function") {
      this.openaiHost = window.openai;
      this.mode = "openai";
      this.hostLabel = "OpenAI App";
      this.capabilities = {
        canUpdateModelContext: false,
        canSendMessage: typeof window.openai.sendFollowUpMessage === "function",
      };
      this.canDownloadViaHost = false;
      this.canOpenLinksViaHost = typeof window.openai.openExternal === "function";
      this.applyOpenAiGlobals(window.openai);

      if (!this.openAiGlobalsListenerBound) {
        this.openAiGlobalsListenerBound = true;
        window.addEventListener("openai:set_globals", () => {
          if (window.openai) {
            this.openaiHost = window.openai;
            this.applyOpenAiGlobals(window.openai);
          }
        });
      }
      return "openai";
    }

    // 3. Standalone Web mode (REST API + session-only BYOK)
    this.mode = "web";
    this.hostLabel = "Web API";
    this.capabilities = { canUpdateModelContext: false, canSendMessage: false };
    this.canDownloadViaHost = false;
    this.canOpenLinksViaHost = false;
    applyDocumentTheme(this.getSavedTheme());
    return "web";
  }

  private async connectWithTimeout(app: App, timeoutMs: number): Promise<void> {
    let timerId: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        app.connect(undefined, { timeout: timeoutMs }),
        new Promise<never>((_, reject) => {
          timerId = setTimeout(() => reject(new Error("MCP App handshake timed out")), timeoutMs);
        }),
      ]);
    } finally {
      if (timerId !== undefined) clearTimeout(timerId);
    }
  }

  private async callHostTool<T>(
    name: string,
    args: Record<string, unknown>,
    timeoutMs?: number,
  ): Promise<T> {
    const retryDelays = [350, 1000];
    let lastErr: unknown;

    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      try {
        if (this.mode === "mcp" && this.app) {
          const res = await this.app.callServerTool(
            { name, arguments: args },
            timeoutMs ? { timeout: timeoutMs } : undefined,
          );
          return parseToolResult<T>(res, name);
        }
        if (this.mode === "openai" && this.openaiHost?.callTool) {
          const raw = await this.openaiHost.callTool(name, args);
          return parseOpenAiToolResult<T>(raw, name);
        }
        throw new Error(`No host bridge available for tool ${name}.`);
      } catch (err) {
        lastErr = err;
        if (attempt < retryDelays.length && isTransientTransportError(err)) {
          await sleepMs(retryDelays[attempt]);
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  private resolveWebUrl(path: string): string {
    const customBase = this.getApiBaseUrl();
    if (customBase) return `${customBase}${path}`;
    try {
      if (window.location.origin && window.location.origin !== "null") {
        return `${window.location.origin}${path}`;
      }
    } catch {
      // Ignore
    }
    return path;
  }

  private async webFetchJson<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers ?? {});
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const byok = this.getByokKey();
    if (byok) {
      headers.set("X-Tinker-API-Key", byok);
    }

    const retryDelays = [350, 1000];
    let res: Response | null = null;
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      if (init.signal?.aborted) {
        throw new DOMException("Aborted", "AbortError");
      }
      try {
        res = await fetch(this.resolveWebUrl(path), {
          ...init,
          headers,
        });
        if (
          (res.status === 502 || res.status === 503 || res.status === 504) &&
          attempt < retryDelays.length
        ) {
          await sleepMs(retryDelays[attempt]);
          continue;
        }
        break;
      } catch (err) {
        if (init.signal?.aborted) {
          throw err;
        }
        if (attempt < retryDelays.length && isTransientTransportError(err)) {
          await sleepMs(retryDelays[attempt]);
          continue;
        }
        throw err;
      }
    }
    if (!res) {
      throw new Error("Request failed to reach Readout server.");
    }

    const rawText = await res.text();
    let parsed: unknown = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }

    if (!res.ok) {
      let detail = `${res.status} ${res.statusText}`;
      if (parsed && typeof parsed === "object") {
        const obj = parsed as Record<string, unknown>;
        if (typeof obj.detail === "string") detail = obj.detail;
        else if (typeof obj.error === "string") detail = obj.error;
        else if (typeof obj.message === "string") detail = obj.message;
      } else if (rawText) {
        detail = rawText.slice(0, 220);
      }
      throw new Error(detail);
    }

    if (parsed === null) {
      throw new Error(`Invalid JSON response from ${path}`);
    }
    return parsed as T;
  }

  async getStatus(): Promise<StatusResult> {
    if (this.mode === "mcp" && this.app) {
      if (this.cachedMcpStatus) return this.cachedMcpStatus;
      for (const uri of ["readout://status", "doc-polish://status"]) {
        try {
          const res = await this.app.readServerResource({ uri });
          const first = res.contents[0];
          if (first && "text" in first && typeof first.text === "string") {
            const parsed = JSON.parse(first.text) as StatusResult;
            this.cachedMcpStatus = parsed;
            return parsed;
          }
        } catch {
          // Try next status URI or fall back
        }
      }
      return {
        ready: true,
        tinker_ready: true,
        mode: "mcp",
        status: "Readout Connected",
      };
    }

    if (this.mode === "openai") {
      if (this.cachedMcpStatus) return this.cachedMcpStatus;
      return {
        ready: true,
        tinker_ready: true,
        mode: "openai",
        status: "Readout Connected",
      };
    }

    return await this.webFetchJson<StatusResult>("/api/status", { method: "GET" });
  }

  async listAudiences(): Promise<AudienceListResponse> {
    const unwrap = (raw: unknown): AudienceListResponse => {
      if (Array.isArray(raw)) {
        return { audiences: raw as AudiencePreset[] };
      }
      if (raw && typeof raw === "object") {
        const obj = raw as Record<string, unknown>;
        return {
          audiences: Array.isArray(obj.audiences) ? (obj.audiences as AudiencePreset[]) : [],
          custom_audiences: Array.isArray(obj.custom_audiences)
            ? obj.custom_audiences.map((item) => String(item))
            : undefined,
          default_audience:
            typeof obj.default_audience === "string" ? obj.default_audience : undefined,
        };
      }
      return { audiences: [] };
    };

    if (this.mode === "mcp" || this.mode === "openai") {
      const res = await this.callHostTool<unknown>("app_list_audiences", {});
      return unwrap(res);
    }
    const raw = await this.webFetchJson<unknown>("/api/audiences", { method: "GET" });
    return unwrap(raw);
  }

  async getVoiceProfile(): Promise<VoiceProfile> {
    if (this.mode === "mcp" || this.mode === "openai") {
      return await this.callHostTool<VoiceProfile>("app_get_voice_profile", {});
    }
    return await this.webFetchJson<VoiceProfile>("/api/voice", { method: "GET" });
  }

  async updateVoiceProfile(req: UpdateVoiceProfileRequest): Promise<VoiceProfile> {
    const cleanReq = stripUndefined(req);
    if (this.mode === "mcp" || this.mode === "openai") {
      return await this.callHostTool<VoiceProfile>("app_update_voice_profile", cleanReq);
    }
    return await this.webFetchJson<VoiceProfile>("/api/voice", {
      method: "POST",
      body: JSON.stringify(cleanReq),
    });
  }

  async inspectDocument(markdown: string, origin?: string): Promise<InspectResult> {
    const payload = origin ? { markdown, origin } : { markdown };
    if (this.mode === "mcp" || this.mode === "openai") {
      return await this.callHostTool<InspectResult>("app_inspect_document", payload);
    }
    return await this.webFetchJson<InspectResult>("/api/inspect", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async polishSelection(
    req: PolishSelectionRequest,
    signal?: AbortSignal,
  ): Promise<PolishSelectionResult> {
    const cleanReq = stripUndefined(req);
    if (this.mode === "mcp" || this.mode === "openai") {
      return await this.callHostTool<PolishSelectionResult>(
        "app_polish_selection",
        cleanReq,
        240_000,
      );
    }
    return await this.webFetchJson<PolishSelectionResult>("/api/polish-selection", {
      method: "POST",
      body: JSON.stringify(cleanReq),
      signal,
    });
  }

  async polishDocument(req: PolishDocumentRequest): Promise<PolishDocumentResult> {
    const cleanReq = stripUndefined(req);
    if (this.mode === "mcp" || this.mode === "openai") {
      return await this.callHostTool<PolishDocumentResult>(
        "app_polish_document",
        cleanReq,
        300_000,
      );
    }
    return await this.webFetchJson<PolishDocumentResult>("/api/polish-document", {
      method: "POST",
      body: JSON.stringify(cleanReq),
    });
  }

  async computeScorecard(
    baselineMarkdown: string,
    currentMarkdown: string,
    stats: ScorecardSessionInput = {},
  ): Promise<ScorecardResult> {
    const payload = {
      before_markdown: baselineMarkdown,
      after_markdown: currentMarkdown,
      edits_accepted: stats.edits_accepted ?? 0,
      crisp_picks: stats.crisp_picks ?? 0,
      steady_picks: stats.steady_picks ?? 0,
    };

    if (this.mode === "mcp" || this.mode === "openai") {
      return await this.callHostTool<ScorecardResult>("app_scorecard", payload);
    }

    return await this.webFetchJson<ScorecardResult>("/api/scorecard", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  async exportToGoogleDocs(req: {
    title: string;
    html: string;
    markdown: string;
  }): Promise<{
    ok: boolean;
    configured?: boolean;
    auth_required?: boolean;
    auth_url?: string;
    doc_id?: string;
    title?: string;
    url?: string;
    message?: string;
    error?: string;
  }> {
    if (this.mode === "mcp" || this.mode === "openai") {
      return await this.callHostTool("app_export_google_docs", req, 60_000);
    }
    return await this.webFetchJson("/api/export/google-docs", {
      method: "POST",
      body: JSON.stringify(req),
    });
  }

  async saveDraft(req: SaveDraftRequest): Promise<SaveDraftResult> {
    const cleanReq = stripUndefined(req);
    if (this.mode === "mcp" || this.mode === "openai") {
      return await this.callHostTool<SaveDraftResult>("app_save_draft", cleanReq);
    }
    return await this.webFetchJson<SaveDraftResult>("/api/draft", {
      method: "POST",
      body: JSON.stringify(cleanReq),
    });
  }

  async attachHighlightToChat(params: {
    title: string;
    selection: string;
    granularity: string;
    guidance: string;
    presets: string[];
    audience: string;
    candidatesSummary?: string;
  }): Promise<void> {
    if (!this.app || !this.capabilities.canUpdateModelContext) {
      throw new Error("Host does not support updateModelContext.");
    }

    const lines = [
      `### Highlighted Excerpt (${params.granularity}) from "${params.title || "Untitled Document"}"`,
      "",
      "```markdown",
      params.selection,
      "```",
    ];
    if (params.guidance.trim()) {
      lines.push("", `**Author Taste / Notes:** ${params.guidance.trim()}`);
    }
    if (params.presets.length > 0) {
      lines.push(`**Taste Presets:** ${params.presets.join(", ")}`);
    }
    lines.push(`**Target Audience:** ${params.audience}`);
    if (params.candidatesSummary) {
      lines.push("", params.candidatesSummary);
    }

    // Standard SEP-1865 updateModelContext payload; optional host UI hint is ignored by other hosts.
    const requestPayload = {
      content: [{ type: "text" as const, text: lines.join("\n") }],
      structuredContent: {
        title: params.title,
        granularity: params.granularity,
        selection: params.selection,
        user_guidance: params.guidance,
        taste_presets: params.presets,
        audience: params.audience,
      },
      _meta: {
        "com.google.antigravity/ui": {
          label: "Highlighted excerpt + taste note",
        },
      },
    };

    await this.app.updateModelContext(
      requestPayload as Parameters<App["updateModelContext"]>[0],
    );
  }

  async sendToChat(messageText: string): Promise<void> {
    if (this.mode === "mcp" && this.app && this.capabilities.canSendMessage) {
      const result = await this.app.sendMessage({
        role: "user",
        content: [{ type: "text", text: messageText }],
      });
      if (result.isError) {
        throw new Error("Host rejected sending message to chat.");
      }
      return;
    }

    if (this.mode === "openai" && this.openaiHost?.sendFollowUpMessage) {
      await this.openaiHost.sendFollowUpMessage({ prompt: messageText });
      return;
    }

    throw new Error("Host does not support sendMessage.");
  }

  async openExternalUrl(url: string): Promise<boolean> {
    if (this.mode === "mcp" && this.app && this.canOpenLinksViaHost) {
      try {
        const res = await this.app.openLink({ url });
        if (!res.isError) return true;
      } catch {
        // Fall through to window.open
      }
    }

    if (this.mode === "openai" && this.openaiHost?.openExternal) {
      try {
        this.openaiHost.openExternal({ href: url });
        return true;
      } catch {
        // Fall through
      }
    }

    try {
      const opened = window.open(url, "_blank", "noopener,noreferrer");
      return Boolean(opened);
    } catch {
      return false;
    }
  }

  async exportBinaryFile(filename: string, mimeType: string, bytes: Uint8Array): Promise<void> {
    const safeName =
      filename.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "readout-export.docx";

    if (this.mode === "mcp" && this.app && this.canDownloadViaHost) {
      let binary = "";
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      const base64 = btoa(binary);
      const res = await this.app.downloadFile({
        contents: [
          {
            type: "resource",
            resource: {
              uri: `file:///${safeName}`,
              mimeType,
              blob: base64,
            },
          },
        ],
      });
      if (!res.isError) return;
    }

    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = safeName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async exportMarkdownFile(filename: string, markdown: string): Promise<void> {
    const safeName =
      filename.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "readout-polished.md";
    const finalName = safeName.endsWith(".md") ? safeName : `${safeName}.md`;

    if (this.mode === "mcp" && this.app && this.canDownloadViaHost) {
      const res = await this.app.downloadFile({
        contents: [
          {
            type: "resource",
            resource: {
              uri: `file:///${finalName}`,
              mimeType: "text/markdown",
              text: markdown,
            },
          },
        ],
      });
      if (!res.isError) return;
    }

    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = finalName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
