export type AdapterId = "ai_deslop" | "v3_champion";
export type SelectionPolishMode = "best_of_2" | "ai_deslop" | "v3_champion";
export type DocumentPolishMode = "best_of_2" | "routed" | "ai_deslop" | "v3_champion";
export type ViewMode = "rendered" | "markdown" | "split";
export type SelectionGranularity = "phrase" | "sentence" | "paragraph" | "section" | "excerpt";
export type ThemeMode = "light" | "dark";
export type TransportMode = "mcp" | "web";
export type SuggestionSeverity = "high" | "medium" | "low";

export interface TighteningSuggestion {
  id: string;
  sec_idx: number | null;
  heading: string;
  severity: SuggestionSeverity;
  kind: string;
  title: string;
  detail: string;
  suggested_note: string;
  excerpt?: string;
}

export interface VoiceProfile {
  path: string;
  platform: string;
  exists: boolean;
  repo_override_path?: string | null;
  markdown: string;
  preferences: string[];
  avoid: string[];
  preserve: string[];
  taste_notes?: string[];
  default_audience: string;
  preferred_take?: string;
  take_stats: { crisp: number; steady: number };
  prompt_summary: string;
}

export type VoiceRuleCategory = "preference" | "avoid" | "preserve" | "taste_note";

export interface UpdateVoiceProfileRequest {
  raw_markdown?: string;
  note?: string;
  category?: VoiceRuleCategory;
  taste_presets?: string[];
  audience?: string;
  chosen_take?: "crisp" | "steady";
  platform?: string;
}

export interface CandidateResult {
  markdown: string;
  det_pass: boolean;
  blockers: string[];
  warnings: string[];
  prose_slop: number;
  latency_s: number;
  words: number;
  retry_triggered: boolean;
}

export interface PolishSelectionRequest {
  selection: string;
  surrounding_before?: string;
  surrounding_after?: string;
  doc_title?: string;
  user_guidance?: string;
  taste_presets?: string[];
  audience?: string;
  mode?: SelectionPolishMode;
  det_retry?: boolean;
  use_voice_profile?: boolean;
  remember_preference?: boolean;
}

export interface PolishSelectionResult {
  mode: string;
  selection: string;
  latency_s: number;
  auto_winner: AdapterId | null;
  needs_tiebreak: boolean;
  reason: string;
  pair_similarity: number;
  candidates: {
    ai_deslop?: CandidateResult;
    v3_champion?: CandidateResult;
  };
}

export interface PolishDocumentRequest {
  markdown: string;
  origin?: string;
  mode?: DocumentPolishMode;
  user_guidance?: string;
  taste_presets?: string[];
  audience?: string;
  det_retry?: boolean;
  use_voice_profile?: boolean;
  remember_preference?: boolean;
}

export interface SectionRace {
  sec_idx: number;
  heading: string;
  mcp_decision: string;
  mcp_reason: string;
  winner: string | null;
  needs_agent_tiebreak?: boolean;
  pair_similarity: number;
  src_prose_slop: number;
  source_markdown: string;
  candidates: {
    ai_deslop?: CandidateResult;
    v3_champion?: CandidateResult;
  };
}

export interface DocumentVerification {
  masked_det_pass: boolean;
  blockers: string[];
  warnings: string[];
  src_prose_slop: number;
  out_prose_slop: number;
}

export interface PolishDocumentResult {
  rewritten_markdown: string;
  wall_latency_s: number;
  mode: string;
  sections: SectionRace[];
  verification: DocumentVerification;
}

export interface InspectSection {
  sec_idx: number;
  heading: string;
  words: number;
  S_ai: number;
  S_spec: number;
  prose_slop: number;
  flags: string[];
  recommended_adapter: string;
  suggestions?: TighteningSuggestion[];
}

export interface InspectResult {
  total_words: number;
  overall_slop: number;
  prose_slop?: number;
  voice_directness?: number;
  S_ai: number;
  S_rfc: number;
  S_ai_adj: number;
  recommended_mode: string;
  sections: InspectSection[];
  suggestions?: TighteningSuggestion[];
}

export interface SaveDraftRequest {
  draft_id?: string;
  title?: string;
  markdown: string;
}

export interface SaveDraftResult {
  draft_id: string;
  saved_at: string;
  words: number;
}

export interface StatusResult {
  ready?: boolean;
  ok?: boolean;
  status?: string;
  tinker_ready?: boolean;
  tinker_configured?: boolean;
  has_api_key?: boolean;
  has_server_key?: boolean;
  server_key_configured?: boolean;
  byok_supported?: boolean;
  byok_active?: boolean;
  base_model?: string;
  mode?: string;
  adapters?: Record<string, unknown> | string[];
  checkpoints?: Record<string, unknown> | string[];
  message?: string;
}

export interface OpenReadoutPayload {
  title?: string;
  markdown?: string;
  draft_id?: string;
  inspection?: InspectResult;
  status?: StatusResult;
  voice_profile?: VoiceProfile;
  agent_suggestions?: TighteningSuggestion[];
}

export interface ActiveSelection {
  startOffset: number;
  endOffset: number;
  text: string;
  surroundingBefore: string;
  surroundingAfter: string;
  granularity: SelectionGranularity;
  label: string;
  secIdx?: number;
  blockId?: number;
}

export interface SessionStats {
  editsAccepted: number;
  crispPicks: number;
  steadyPicks: number;
}

export interface UndoSnapshot {
  markdown: string;
  title: string;
  timestamp: number;
  description: string;
  sessionStats: SessionStats;
}

export interface HostCapabilities {
  canUpdateModelContext: boolean;
  canSendMessage: boolean;
}

export interface ScorecardSessionInput {
  edits_accepted?: number;
  crisp_picks?: number;
  steady_picks?: number;
}

export interface ScorecardMetric {
  id: string;
  category: string;
  label: string;
  direction: "higher_is_better" | "lower_is_better" | "info" | "pass_fail";
  before: number | string;
  after: number | string;
  display_before: string;
  display_after: string;
  improvement_pct: number | null;
  display_boost: string;
  status: "improved" | "clean" | "unchanged" | "regressed" | "info";
}

export interface ScorecardResult {
  headline: {
    voice_directness_before: number;
    voice_directness_after: number;
    voice_boost_pct: number;
    prose_slop_before: number;
    prose_slop_after: number;
    slop_reduction_pct: number;
    ai_signal_before?: number;
    ai_signal_after?: number;
    ai_signal_reduction_pct?: number;
    word_count_before?: number;
    word_count_after?: number;
    word_delta_pct?: number;
    fidelity_pass: boolean;
    structured_blocks_preserved: string;
    edits_accepted: number;
    crisp_picks: number;
    steady_picks: number;
  };
  metrics: ScorecardMetric[];
  markdown_table: string;
  fidelity: { pass: boolean; blockers: string[]; warnings: string[] };
  remaining_suggestions?: TighteningSuggestion[];
}
