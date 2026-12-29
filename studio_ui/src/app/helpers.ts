import type { ReadoutBridge } from "../bridge";
import { computeWordDiff, escapeHtml, type WordDiffResult } from "../diff";
import { normalizeNewlines } from "../markdown";
import {
  DEFAULT_AUDIENCE_PRESETS,
  type AdapterId,
  type AudiencePreset,
  type CandidateResult,
  type InspectResult,
  type SectionRace,
  type StatusResult,
  type VoiceProfile,
} from "../types";
import {
  ADD_CUSTOM_AUDIENCE_VALUE,
  AUDIENCE_LEGACY_ALIASES,
  EDITORIAL_MODE_META,
  type SectionPick,
} from "./state";

export function adapterLabel(id: AdapterId): string {
  return EDITORIAL_MODE_META[id].label;
}

export function humanizeEditorialCopy(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/\bai_deslop_rpo\b/gi, "Full Rewrite")
    .replace(/\bai_deslop\b/gi, "Full Rewrite")
    .replace(/\bv3_champion_rpo\b/gi, "Light Edit")
    .replace(/\bv3_champion\b/gi, "Light Edit")
    .replace(/\bbest_of_2\b/gi, "Compare Both")
    .replace(/\bagent_tiebreak\b/gi, "Pick Your Favorite")
    .replace(/\bauto_accept\b/gi, "Recommended")
    .replace(/\bdet_pass\b/gi, "fidelity check")
    .replace(/\bS_ai\b/g, "AI phrasing")
    .replace(/\bS_rfc\b/g, "editorial restraint")
    .replace(/\bS_ai_adj\b/g, "voice score");
}

export function formatWordDelta(sourceWords: number, candidateWords: number): string {
  const delta = candidateWords - sourceWords;
  if (delta === 0) return `${candidateWords}w (same)`;
  return `${candidateWords}w (${delta > 0 ? `+${delta}` : delta}w)`;
}

export function deriveVoiceScore(insp: InspectResult): number | null {
  if (typeof insp.voice_directness === "number" && Number.isFinite(insp.voice_directness)) {
    return Math.max(0, Math.min(100, Math.round(insp.voice_directness)));
  }
  const slop = typeof insp.prose_slop === "number" ? insp.prose_slop : insp.overall_slop;
  if (typeof slop !== "number" || !Number.isFinite(slop)) return null;
  return Math.max(0, Math.min(100, Math.round(100 / (1 + 0.55 * Math.max(0, slop)))));
}

export function countVoiceRules(vp: VoiceProfile | null): number {
  if (!vp) return 0;
  return (
    (vp.preferences?.length ?? 0) +
    (vp.avoid?.length ?? 0) +
    (vp.preserve?.length ?? 0) +
    (vp.taste_notes?.length ?? 0)
  );
}

export function removeBulletLineFromVoiceMarkdown(markdown: string, ruleText: string): string {
  const normTarget = ruleText.trim().toLowerCase().replace(/\s+/g, " ");
  const lines = normalizeNewlines(markdown).split("\n");
  let removed = false;
  const kept = lines.filter((line) => {
    if (removed) return true;
    const m = line.match(/^\s*[-*]\s+(.+?)\s*$/);
    if (m) {
      const normItem = m[1].trim().toLowerCase().replace(/\s+/g, " ");
      if (normItem === normTarget) {
        removed = true;
        return false;
      }
    }
    return true;
  });
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

export function isMultiLineDocumentPaste(pasted: string): boolean {
  const normalized = normalizeNewlines(pasted).trim();
  if (!normalized.includes("\n")) return false;
  const nonEmptyLines = normalized.split("\n").filter((ln) => ln.trim().length > 0);
  return nonEmptyLines.length >= 2;
}

export function normalizeAudienceKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function makeCustomAudiencePreset(name: string): AudiencePreset {
  const cleaned = name.trim().replace(/\s+/g, " ");
  const slug =
    cleaned
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48) || "audience";
  return {
    id: `custom_${slug}`,
    value: cleaned,
    label: cleaned,
    group: "Custom",
    is_custom: true,
    description: `Custom target audience: ${cleaned}.`,
    recommended_tone: `Clear, direct, evidence-backed prose calibrated for ${cleaned}.`,
    default_preferences: [
      `Write clearly and directly for ${cleaned}, leading with concrete points and evidence`,
      "Cut AI filler, throat-clearing, and vague hedging while preserving domain precision",
    ],
    always_preserve: [
      "All source facts, numbers, units, citations, identifiers, code blocks, and tables verbatim",
      "Explicit caveats, uncertainties, and open questions from the source",
    ],
    avoid: [
      "Inventing unsupported facts, claims, citations, metrics, or guarantees",
      "AI pitch-deck framing, buzzwords, and mechanical transition filler",
    ],
  };
}

export function findAudiencePreset(
  raw: string,
  presets: readonly AudiencePreset[],
): AudiencePreset | undefined {
  const norm = normalizeAudienceKey(raw);
  if (!norm) return undefined;
  const aliased = AUDIENCE_LEGACY_ALIASES[norm];
  const targetNorm = aliased ? normalizeAudienceKey(aliased) : norm;

  return presets.find((p) => {
    const valNorm = normalizeAudienceKey(p.value);
    const lblNorm = normalizeAudienceKey(p.label);
    const idNorm = normalizeAudienceKey(p.id).replace(/_/g, " ");
    return (
      valNorm === targetNorm ||
      lblNorm === targetNorm ||
      idNorm === targetNorm ||
      p.id.toLowerCase() === norm
    );
  });
}

export function mergeAudiencePresets(
  base: readonly AudiencePreset[],
  extraCustomNames: string[],
): AudiencePreset[] {
  const result: AudiencePreset[] = [];
  const seen = new Set<string>();

  const pushPreset = (preset: AudiencePreset) => {
    const key = normalizeAudienceKey(preset.value);
    if (!key || seen.has(key)) return;
    seen.add(key);
    result.push(preset);
  };

  const sourceList = base.length > 0 ? base : DEFAULT_AUDIENCE_PRESETS;
  for (const preset of sourceList) {
    pushPreset(preset);
  }

  for (const rawName of extraCustomNames) {
    const clean = rawName.trim();
    if (!clean) continue;
    if (findAudiencePreset(clean, result)) continue;
    pushPreset(makeCustomAudiencePreset(clean));
  }

  return result;
}

export function buildAudienceSelectOptionsHtml(
  presets: readonly AudiencePreset[],
  selectedValue: string,
): string {
  const matchedSelected = findAudiencePreset(selectedValue, presets);
  const selectedKey = normalizeAudienceKey(matchedSelected?.value ?? selectedValue);

  const grouped = new Map<string, AudiencePreset[]>();
  const preferredGroupOrder = ["Engineering", "Academic & Clinical"];

  for (const g of preferredGroupOrder) {
    grouped.set(g, []);
  }

  const customItems: AudiencePreset[] = [];
  for (const preset of presets) {
    if (preset.is_custom || normalizeAudienceKey(preset.group) === "custom") {
      customItems.push(preset);
      continue;
    }
    const groupName = preset.group?.trim() || "Other";
    const list = grouped.get(groupName) ?? [];
    list.push(preset);
    grouped.set(groupName, list);
  }

  const parts: string[] = [];
  for (const [groupLabel, items] of grouped.entries()) {
    if (items.length === 0) continue;
    const optsHtml = items
      .map((p) => {
        const isSel = normalizeAudienceKey(p.value) === selectedKey;
        return `<option value="${escapeHtml(p.value)}" ${isSel ? "selected" : ""}>${escapeHtml(p.label)}</option>`;
      })
      .join("");
    parts.push(`<optgroup label="${escapeHtml(groupLabel)}">${optsHtml}</optgroup>`);
  }

  const customOptsHtml = customItems
    .map((p) => {
      const isSel = normalizeAudienceKey(p.value) === selectedKey;
      return `<option value="${escapeHtml(p.value)}" ${isSel ? "selected" : ""}>${escapeHtml(p.label)}</option>`;
    })
    .join("");

  parts.push(
    `<optgroup label="Custom">${customOptsHtml}<option value="${ADD_CUSTOM_AUDIENCE_VALUE}">+ Add custom audience…</option></optgroup>`,
  );

  return parts.join("");
}

export function voiceProfileContainsRule(vp: VoiceProfile | null, ruleText: string): boolean {
  if (!vp) return false;
  const target = normalizeAudienceKey(ruleText);
  if (!target) return false;
  const buckets = [
    ...(vp.preferences ?? []),
    ...(vp.preserve ?? []),
    ...(vp.avoid ?? []),
    ...(vp.taste_notes ?? []),
  ];
  return buckets.some((item) => normalizeAudienceKey(item) === target);
}

export function hasMeaningfulChange(beforeText: string, afterText: string): boolean {
  const beforeNorm = beforeText.replace(/\r\n/g, "\n").trim();
  const afterNorm = afterText.replace(/\r\n/g, "\n").trim();
  if (!afterNorm || beforeNorm === afterNorm) return false;
  const diff = computeWordDiff(beforeNorm, afterNorm);
  if (diff.stats.addedWords > 0 || diff.stats.removedWords > 0) return true;
  const beforeParas = beforeNorm.split(/\n\s*\n/).length;
  const afterParas = afterNorm.split(/\n\s*\n/).length;
  if (beforeParas !== afterParas) return true;
  const beforeLines = beforeNorm.split("\n").length;
  const afterLines = afterNorm.split("\n").length;
  if (beforeLines !== afterLines) return true;
  return false;
}

export function formatDiffDeltaLabel(
  beforeText: string,
  afterText: string,
  diff: WordDiffResult,
): string {
  const beforeParas = beforeText.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length;
  const afterParas = afterText.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/).length;
  const paraNote =
    afterParas > beforeParas
      ? `Split into ${afterParas} paragraphs`
      : afterParas < beforeParas
        ? `Merged into ${afterParas} paragraph${afterParas === 1 ? "" : "s"}`
        : "";

  if (diff.stats.removedWords > 0 || diff.stats.addedWords > 0) {
    const wordPart = `−${diff.stats.removedWords}w / +${diff.stats.addedWords}w`;
    return paraNote ? `${wordPart} · ${paraNote}` : wordPart;
  }
  if (paraNote) return paraNote;
  return "Reformatted";
}

export function formatRequestError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? "Unknown error");
  if (/429|rate limit|capacity reached|burst of requests|503/i.test(raw)) {
    return "The shared Readout pool is briefly busy (HTTP 429). Retry in a few seconds, or add your own Tinker API key in Settings (BYOK) for dedicated capacity.";
  }
  if (
    /http2:|client connection lost|rejected by transport|connection reset|unexpected eof|broken pipe|failed to fetch|502|504/i.test(
      raw,
    )
  ) {
    return "Connection to the readout server briefly dropped after automatic retries. Click the button once more to reconnect.";
  }
  return raw;
}

export function isSectionTiebreak(sec: SectionRace): boolean {
  if (sec.needs_agent_tiebreak === true) return true;
  const dec = (sec.mcp_decision || "").toLowerCase();
  return dec.includes("tiebreak") || sec.winner === null;
}

export function serverDefaultWinner(sec: SectionRace): SectionPick {
  if (sec.winner === "ai_deslop" || sec.winner === "v3_champion") return sec.winner;
  if (sec.candidates.ai_deslop?.det_pass && !sec.candidates.v3_champion?.det_pass) {
    return "ai_deslop";
  }
  if (sec.candidates.v3_champion?.det_pass && !sec.candidates.ai_deslop?.det_pass) {
    return "v3_champion";
  }
  if (sec.candidates.ai_deslop && sec.candidates.v3_champion) {
    return sec.candidates.ai_deslop.prose_slop <= sec.candidates.v3_champion.prose_slop
      ? "ai_deslop"
      : "v3_champion";
  }
  if (sec.candidates.ai_deslop) return "ai_deslop";
  if (sec.candidates.v3_champion) return "v3_champion";
  return "original";
}

export function defaultPickForSection(sec: SectionRace): SectionPick {
  return serverDefaultWinner(sec);
}

export function computeStatusBadge(
  bridge: ReadoutBridge,
  status: StatusResult | null,
  statusError: string | null,
): { state: "ready" | "byok" | "warn" | "offline"; label: string } {
  const mode = bridge.getMode();
  const hasByok = Boolean(bridge.getByokKey());

  if (mode === "mcp" || mode === "openai") {
    if (status?.tinker_ready === false || status?.ready === false) {
      return { state: "warn", label: "Key Needed" };
    }
    return { state: "ready", label: "Connected" };
  }

  if (hasByok) {
    return { state: "byok", label: "BYOK Active" };
  }

  if (status) {
    const serverReady =
      status.ready === true ||
      status.tinker_ready === true ||
      status.tinker_configured === true ||
      status.has_server_key === true ||
      status.server_key_configured === true ||
      status.has_api_key === true;
    if (serverReady) {
      return { state: "ready", label: "Ready" };
    }
    if (status.byok_supported) {
      return { state: "warn", label: "Add API Key" };
    }
    return { state: "warn", label: status.status || "Read-Only" };
  }

  if (statusError) {
    return { state: "offline", label: "Local Preview" };
  }
  return { state: "warn", label: "Connecting…" };
}

export function orderedCandidates(candidates: {
  ai_deslop?: CandidateResult;
  v3_champion?: CandidateResult;
}): Array<[AdapterId, CandidateResult]> {
  const list: Array<[AdapterId, CandidateResult]> = [];
  if (candidates.ai_deslop) list.push(["ai_deslop", candidates.ai_deslop]);
  if (candidates.v3_champion) list.push(["v3_champion", candidates.v3_champion]);
  return list;
}
