import type { AudiencePreset, VoiceProfile, VoiceRuleCategory } from "../types";
import type { AppContext } from "./context";
import {
  findAudiencePreset,
  mergeAudiencePresets,
  normalizeAudienceKey,
  removeBulletLineFromVoiceMarkdown,
} from "./helpers";
import { DEFAULT_AUDIENCE_VALUE } from "./state";

export function getResolvedAudiences(ctx: AppContext): AudiencePreset[] {
  const extras: string[] = [
    ...(ctx.state.voiceProfile?.custom_audiences ?? []),
    ...ctx.state.sessionCustomAudiences,
  ];
  if (ctx.state.audience.trim()) {
    extras.push(ctx.state.audience.trim());
  }
  if (ctx.state.voiceProfile?.default_audience?.trim()) {
    extras.push(ctx.state.voiceProfile.default_audience.trim());
  }
  return mergeAudiencePresets(ctx.state.audiences, extras);
}

export function resolveAudienceValue(ctx: AppContext, raw: string): string {
  const clean = raw.trim();
  if (!clean) return DEFAULT_AUDIENCE_VALUE;
  const matched = findAudiencePreset(clean, getResolvedAudiences(ctx));
  return matched ? matched.value : clean;
}

export function registerCustomAudienceLocally(ctx: AppContext, name: string): void {
  const clean = name.trim();
  if (!clean) return;
  if (findAudiencePreset(clean, ctx.state.audiences)) return;
  const norm = normalizeAudienceKey(clean);
  if (!ctx.state.sessionCustomAudiences.some((a) => normalizeAudienceKey(a) === norm)) {
    ctx.state.sessionCustomAudiences.push(clean);
  }
}

export function applyIncomingAudience(
  ctx: AppContext,
  rawAudience: string,
  markTouched: boolean,
): void {
  const resolved = resolveAudienceValue(ctx, rawAudience);
  registerCustomAudienceLocally(ctx, resolved);
  ctx.state.audience = resolved;
  if (markTouched) {
    ctx.state.audienceTouchedByUser = true;
  }
}

export async function refreshAudiences(ctx: AppContext): Promise<void> {
  try {
    const res = await ctx.bridge.listAudiences();
    let changed = false;
    if (Array.isArray(res.audiences) && res.audiences.length > 0) {
      ctx.state.audiences = res.audiences;
      changed = true;
    }
    if (Array.isArray(res.custom_audiences)) {
      for (const ca of res.custom_audiences) {
        registerCustomAudienceLocally(ctx, ca);
      }
      changed = true;
    }
    if (!ctx.state.audienceTouchedByUser && res.default_audience) {
      ctx.state.audience = resolveAudienceValue(ctx, res.default_audience);
      changed = true;
    } else if (ctx.state.audience) {
      ctx.state.audience = resolveAudienceValue(ctx, ctx.state.audience);
    }
    if (changed && (ctx.state.inspectorTab === "refine" || ctx.state.inspectorTab === "voice")) {
      ctx.render.renderInspector();
    }
  } catch {
    // Offline / older backend fallback — built-in DEFAULT_AUDIENCE_PRESETS stays active
  }
}

export async function saveCustomAudience(
  ctx: AppContext,
  rawName: string,
  context: "refine" | "voice",
): Promise<void> {
  const clean = rawName.trim().replace(/\s+/g, " ");
  if (!clean) {
    ctx.actions.showToast("Enter an audience name first");
    return;
  }

  const resolved = resolveAudienceValue(ctx, clean);
  registerCustomAudienceLocally(ctx, resolved);
  ctx.state.audience = resolved;
  ctx.state.audienceTouchedByUser = true;
  ctx.state.savingCustomAudience = true;
  ctx.render.renderInspector();

  let persisted = false;
  try {
    const req =
      context === "voice"
        ? { audience: resolved, custom_audience: resolved }
        : { custom_audience: resolved };
    const updated = await ctx.bridge.updateVoiceProfile(req);
    applyVoiceProfileState(ctx, updated);
    ctx.state.audience = resolved;
    persisted = true;
  } catch {
    // Keep active locally if backend is unreachable
  } finally {
    ctx.state.savingCustomAudience = false;
    ctx.state.addingCustomAudienceFor = null;
    ctx.state.customAudienceDraft = "";
    ctx.render.renderToolbar();
    ctx.render.renderInspector();
  }

  if (persisted) {
    void refreshAudiences(ctx);
    ctx.actions.showToast(
      context === "voice"
        ? `Default audience saved: ${resolved}`
        : `Custom audience "${resolved}" saved to voice.md`,
    );
  } else {
    ctx.actions.showToast(`Active audience set to "${resolved}"`);
  }
}

export function readCachedVoiceMarkdown(): string {
  try {
    return window.localStorage?.getItem("readout_voice_md_v1")?.trim() || "";
  } catch {
    return "";
  }
}

export function writeCachedVoiceMarkdown(markdown: string): void {
  try {
    const clean = (markdown || "").trim();
    if (clean) {
      window.localStorage?.setItem("readout_voice_md_v1", clean);
    } else {
      window.localStorage?.removeItem("readout_voice_md_v1");
    }
  } catch {
    // Ignore sandboxed storage restrictions
  }
}

export function hasVoiceProfileContent(vp: VoiceProfile | null | undefined): boolean {
  if (!vp) return false;
  return Boolean(
    vp.exists ||
      (vp.preferences?.length ?? 0) > 0 ||
      (vp.preserve?.length ?? 0) > 0 ||
      (vp.avoid?.length ?? 0) > 0 ||
      (vp.taste_notes?.length ?? 0) > 0 ||
      (vp.custom_audiences?.length ?? 0) > 0,
  );
}

export function applyVoiceProfileState(
  ctx: AppContext,
  vp: VoiceProfile,
  persistCache = true,
): void {
  ctx.state.voiceProfile = vp;
  ctx.state.voiceRawDraft = vp.markdown || "";
  ctx.state.voiceError = null;
  if (persistCache && vp.markdown && hasVoiceProfileContent(vp)) {
    writeCachedVoiceMarkdown(vp.markdown);
  }
  for (const customAud of vp.custom_audiences ?? []) {
    registerCustomAudienceLocally(ctx, customAud);
  }
  if (!ctx.state.audienceTouchedByUser && vp.default_audience) {
    ctx.state.audience = resolveAudienceValue(ctx, vp.default_audience);
  }
}

export async function refreshVoiceProfile(ctx: AppContext, force = false): Promise<void> {
  if (!force && ctx.state.voiceProfile) return;
  ctx.state.voiceLoading = true;
  try {
    let vp = await ctx.bridge.getVoiceProfile();
    // If a remote ephemeral host reset after redeploy/sleep, rehydrate My Voice from localStorage automatically
    if (!hasVoiceProfileContent(vp)) {
      const cachedMd = readCachedVoiceMarkdown();
      if (cachedMd) {
        try {
          vp = await ctx.bridge.updateVoiceProfile({ raw_markdown: cachedMd });
        } catch {
          // Fall through with server template if sync fails
        }
      }
    }
    applyVoiceProfileState(ctx, vp);
  } catch {
    // Non-fatal in offline preview or older servers without voice memory endpoint
  } finally {
    ctx.state.voiceLoading = false;
    ctx.render.renderToolbar();
    if (ctx.state.inspectorTab === "voice" || ctx.state.inspectorTab === "refine") {
      ctx.render.renderInspector();
    }
  }
}

export async function saveTasteNoteToVoice(
  ctx: AppContext,
  note: string,
  category: VoiceRuleCategory = "preference",
): Promise<boolean> {
  const clean = note.trim();
  if (!clean) return false;
  ctx.state.voiceSaving = true;
  ctx.state.voiceError = null;
  if (ctx.state.inspectorTab === "voice") {
    ctx.render.renderInspector();
  }
  try {
    const updated = await ctx.bridge.updateVoiceProfile({
      note: clean,
      category,
    });
    applyVoiceProfileState(ctx, updated);
    ctx.state.voiceSaving = false;
    ctx.render.renderToolbar();
    ctx.render.renderInspector();
    return true;
  } catch (err) {
    ctx.state.voiceError = err instanceof Error ? err.message : String(err);
    ctx.state.voiceSaving = false;
    ctx.actions.showToast(`Could not save to voice.md: ${ctx.state.voiceError}`);
    if (ctx.state.inspectorTab === "voice") {
      ctx.render.renderInspector();
    }
    return false;
  } finally {
    ctx.state.voiceSaving = false;
  }
}

export async function saveVoiceMarkdownRaw(ctx: AppContext, markdown: string): Promise<void> {
  if (!markdown.trim()) {
    ctx.actions.showToast("voice.md cannot be blank — keep at least a heading");
    return;
  }
  ctx.state.voiceSaving = true;
  ctx.state.voiceError = null;
  ctx.render.renderInspector();
  try {
    const updated = await ctx.bridge.updateVoiceProfile({ raw_markdown: markdown });
    writeCachedVoiceMarkdown(updated.markdown || markdown);
    applyVoiceProfileState(ctx, updated, false);
    ctx.render.renderToolbar();
    ctx.actions.showToast("Saved voice.md");
  } catch (err) {
    ctx.state.voiceError = err instanceof Error ? err.message : String(err);
    ctx.actions.showToast(`Save failed: ${ctx.state.voiceError}`);
  } finally {
    ctx.state.voiceSaving = false;
    ctx.render.renderInspector();
  }
}

export async function updateVoiceDefaultAudience(ctx: AppContext, audience: string): Promise<void> {
  ctx.state.voiceSaving = true;
  try {
    const updated = await ctx.bridge.updateVoiceProfile({ audience });
    applyVoiceProfileState(ctx, updated);
    ctx.state.audience = audience;
    ctx.actions.showToast(`Default audience saved: ${audience}`);
  } catch (err) {
    ctx.actions.showToast(
      `Could not update audience: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    ctx.state.voiceSaving = false;
    ctx.render.renderToolbar();
    ctx.render.renderInspector();
  }
}

export async function removeVoiceRule(ctx: AppContext, ruleText: string): Promise<void> {
  const vp = ctx.state.voiceProfile;
  if (!vp) return;
  const nextMd = removeBulletLineFromVoiceMarkdown(vp.markdown || "", ruleText);
  await saveVoiceMarkdownRaw(ctx, nextMd);
}

export async function recordTakeChoiceQuietly(
  ctx: AppContext,
  take: "crisp" | "steady",
): Promise<void> {
  if (!ctx.state.useVoiceProfile) return;
  try {
    const updated = await ctx.bridge.updateVoiceProfile({ chosen_take: take });
    applyVoiceProfileState(ctx, updated);
    if (ctx.state.inspectorTab === "voice") {
      ctx.render.renderInspector();
    }
  } catch {
    // Quiet learning — never block or interrupt editing
  }
}
