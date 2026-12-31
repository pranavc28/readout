export type AdapterId = "ai_deslop" | "v3_champion";
export type SelectionPolishMode = "best_of_2" | "routed" | "ai_deslop" | "v3_champion";
export type DocumentPolishMode = "best_of_2" | "routed" | "ai_deslop" | "v3_champion";
export type ViewMode = "rendered" | "markdown" | "split";
export type SelectionGranularity = "phrase" | "sentence" | "paragraph" | "section" | "excerpt";
export type ThemeMode = "light" | "dark";
export type TransportMode = "mcp" | "openai" | "web";
export type SuggestionSeverity = "high" | "medium" | "low";
export type SourceKind = "chat" | "file" | "empty";

export interface AudiencePreset {
  id: string;
  value: string;
  label: string;
  group: string;
  description: string;
  recommended_tone?: string;
  default_preferences: string[];
  always_preserve: string[];
  avoid: string[];
  is_custom?: boolean;
}

export const DEFAULT_AUDIENCE_PRESETS: readonly AudiencePreset[] = [
  {
    id: "peer_software_engineers",
    value: "peer software engineers",
    label: "Peer software engineers",
    group: "Engineering",
    is_custom: false,
    description:
      "RFCs, KEPs, design docs, and architecture specs for fellow implementation engineers.",
    recommended_tone: "Direct, peer-to-peer technical clarity focused on mechanisms and trade-offs.",
    default_preferences: [
      "Direct peer-engineer prose with active verbs",
      "Lead with concrete mechanisms over marketing adjectives",
      "State trade-offs and non-goals explicitly",
    ],
    always_preserve: [
      "Code blocks, identifiers, CLI flags, and schemas verbatim",
      "Latency/SLO metrics and numeric thresholds",
      "RFC 2119 modalities (MUST/SHOULD), Mermaid diagrams, and open questions",
    ],
    avoid: [
      "AI pitch-deck framing and bold-leadin bullet soup",
      "Banned buzzwords (seamless, robust, holistic, leverage, synergy)",
      "Invented APIs, CLI flags, URLs, or unsupported guarantees",
    ],
  },
  {
    id: "staff_principal_engineers",
    value: "staff & principal engineers",
    label: "Staff & principal engineers",
    group: "Engineering",
    is_custom: false,
    description:
      "High-stakes architecture reviews, system boundaries, failure modes, and honest alternatives (incl. status quo).",
    recommended_tone:
      "Candid engineering judgment grounded in bottlenecks, boundaries, and blast radius.",
    default_preferences: [
      "Candid engineering judgment; lead with production bottleneck & system boundaries",
      "Spell out failure modes, rollback paths, and blast radius explicitly",
      "Keep Alternatives Considered honest, including the status quo",
    ],
    always_preserve: [
      "Code blocks, API contracts, and system invariants",
      "Failure thresholds and p99/SLO targets",
      "RFC 2119 modalities (MUST/SHOULD), explicit risks, and open questions",
    ],
    avoid: [
      "Strawman alternatives that dismiss viable options",
      "Hand-waving operational risks or migration costs",
      "Throat-clearing intros and filler superlatives",
    ],
  },
  {
    id: "engineering_leadership",
    value: "engineering leadership",
    label: "Engineering leadership",
    group: "Engineering",
    is_custom: false,
    description:
      "Amazon 6-pager and Minto Pyramid BLUF decision memos for VPs, directors, and engineering executives.",
    recommended_tone: "Decision-first (BLUF), quantified, accountable executive narrative.",
    default_preferences: [
      "State decision, recommendation, and explicit ask in paragraph 1 (BLUF)",
      "Organize into 2-4 quantified pillars (impact, cost/ROI, risk, timeline)",
      "Name DRI and decision dates; keep implementation mechanics out unless load-bearing",
    ],
    always_preserve: [
      "Headcount, budget/cost/revenue/ROI numbers, and target dates",
      "SLAs/SLOs and named DRIs",
      "Explicit risks and trade-offs",
    ],
    avoid: [
      "Burying the lede or passive ownership dodging ('alignment will be driven')",
      "Unquantified claims ('high impact', 'best-in-class') and weasel words ('roughly', 'we hope')",
      "Deep schema or code trivia outside executive necessity",
    ],
  },
  {
    id: "oss_contributors",
    value: "external OSS contributors",
    label: "External OSS contributors",
    group: "Engineering",
    is_custom: false,
    description:
      "Public RFCs, READMEs, migration guides, and public API proposals for open-source readers.",
    recommended_tone: "Welcoming, self-contained, and concise public technical prose.",
    default_preferences: [
      "Clear, self-contained context for outside readers",
      "Explicit compatibility guarantees and migration paths",
      "Concrete runnable examples in a welcoming yet concise technical voice",
    ],
    always_preserve: [
      "Public API signatures, version numbers, and deprecation schedules",
      "Code snippets and CLI commands",
      "External links and issue/PR references",
    ],
    avoid: [
      "Unexplained internal acronyms or tribal jargon",
      "Assuming private org context",
      "Vague breaking-change hand-waving",
    ],
  },
  {
    id: "students",
    value: "students",
    label: "Students (undergrad / grad)",
    group: "Academic & Clinical",
    is_custom: false,
    description:
      "University essays, STEM/engineering lab reports, coursework, and study summaries (Harvard/UNC Writing Centers, Williams Clarity & Grace, They Say / I Say, Purdue OWL).",
    recommended_tone: "Claim-first, evidence-anchored academic clarity without AI template stiffness.",
    default_preferences: [
      "Open body paragraphs with claim-first topic sentences",
      "Anchor every claim in concrete textual quotes, lab data, or derivations",
      "Use active verbs and conceptual Old->New bridges; open narrowly and close with synthesis ('So what?')",
    ],
    always_preserve: [
      "Exact citations (APA/MLA/Chicago/IEEE) and verbatim quotes",
      "Lab measurements with SI units, significant figures, and ± uncertainties",
      "Equations/derivations, the author's actual thesis stance, and required lab/course headings",
    ],
    avoid: [
      "Sweeping openers ('Throughout history...', 'In today's fast-paced world...') and dictionary definitions",
      "Rigid five-paragraph AI templates and mechanical transitions ('Furthermore', 'Moreover', 'In conclusion')",
      "Pompous thesaurus swaps ('utilize', 'elucidate', 'myriad') and flattening stance into 'both sides' neutrality",
    ],
  },
  {
    id: "phd_engineering",
    value: "PhD students in engineering",
    label: "PhD students in engineering",
    group: "Academic & Clinical",
    is_custom: false,
    description:
      "IEEE/ACM/NeurIPS/ICML/arXiv papers, thesis chapters, NSF/DARPA grants, and peer-review rebuttals (Zobel Writing for CS, Whitesides, Peyton Jones, NeurIPS Checklist, Lipton & Steinhardt).",
    recommended_tone:
      "Rigorous, calibrated scholarly prose backed by metrics, ablations, and formal bounds.",
    default_preferences: [
      "Frame Problem -> Gap -> Contribution explicitly; back claims with numbers/ablations/bounds, not praise adjectives",
      "Active voice for this paper's contributions vs. named citations for prior work; thematic Related Work (no laundry list)",
      "Old->New sentence flow and candid Limitations/variance reporting",
    ],
    always_preserve: [
      "All LaTeX equations ($...$, $$...$$, \\label{}, \\ref{}, \\eqref{}), notation, and algorithm pseudocode",
      "Exact Theorem/Lemma/Proof hypotheses and quantifiers",
      "Benchmark metrics, error bars (±), p-values, CIs, seeds, \\cite{}/[@key] citations, and double-blind anonymization",
    ],
    avoid: [
      "Unbacked hype ('novel', 'groundbreaking', 'revolutionary', 'SOTA' w/o baselines) and non-statistical 'significant'",
      "Meta-prose ('In this section we will discuss...'), agentless passive ('It was found that...'), and decorative 'mathiness'",
      "LLM excess words ('delve', 'underscores', 'showcases', 'intricate', 'meticulous', 'commendable')",
    ],
  },
  {
    id: "medical_students",
    value: "medical students",
    label: "Medical students & clinical trainees",
    group: "Academic & Clinical",
    is_custom: false,
    description:
      "Clinical clerkship notes (HPI/SOAP/A&P), case reports (CARE), systematic reviews (PRISMA/ICMJE), and USMLE/board summaries (AMA Manual of Style 11th ed., AAMC EPA 5, NEJM/JAMA, Joint Commission 'Do Not Use').",
    recommended_tone: "Precise, objective, person-first clinical prose with strict epistemic calibration.",
    default_preferences: [
      "Lead with crisp problem representation (one-liner), chronological tempo, and pertinent +/- tied to differential",
      "Telegraphic problem-oriented A&P; objective third-person past tense in manuscripts; match verb strength to evidence",
      "Neutral, person-first AMA style ('patient with diabetes', 'did not respond to', 'unable to adhere', 'reports')",
    ],
    always_preserve: [
      "ALL vitals, exam findings, labs+units (mg/dL, mEq/L, mm Hg), drug names/doses/routes/schedules (PO q12h, IV q8h), timelines",
      "EVERY pertinent negative ('afebrile', 'no focal neuro deficits') and ranked differentials",
      "Exact uncertainty qualifiers ('differential includes', 'consistent with', 'cannot rule out', 'associated with') & PMIDs/DOIs/p-values/CIs",
    ],
    avoid: [
      "Epistemic inflation: NEVER upgrade 'consistent with'/'cannot rule out'/'associated with' to 'confirms'/'diagnoses'/'causes'/'proves'",
      "AI empathetic filler ('bravely shared', 'holistic care journey'), narrative bloat, or triple hedges",
      "Stigmatizing terms ('diabetic', 'noncompliant', 'failed treatment', 'claims') & Joint Commission bans (U/u, IU, QD/QOD, 5.0 mg, .5 mg, MS/MSO4/MgSO4)",
    ],
  },
];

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
  excerpts?: string[];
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
  custom_audiences?: string[];
  preferred_take?: string;
  take_stats: { crisp: number; steady: number };
  prompt_summary: string;
}

export type VoiceRuleCategory = "preference" | "avoid" | "preserve" | "taste_note";

export interface AudienceListResponse {
  audiences: AudiencePreset[];
  custom_audiences?: string[];
  default_audience?: string;
}

export interface UpdateVoiceProfileRequest {
  raw_markdown?: string;
  note?: string;
  category?: VoiceRuleCategory;
  taste_presets?: string[];
  audience?: string;
  custom_audience?: string;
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
  prefetch_limit?: number;
  recommended_prefetch_limit?: number;
  runtime?: {
    upstream_active?: number;
    upstream_waiting?: number;
    upstream_limit?: number;
    cache_entries?: number;
    recommended_prefetch_limit?: number;
  };
  adapters?: Record<string, unknown> | string[];
  checkpoints?: Record<string, unknown> | string[];
  message?: string;
}

export interface OpenReadoutPayload {
  title?: string;
  markdown?: string;
  file_path?: string;
  draft_id?: string;
  audience?: string;
  audience_profile?: AudiencePreset;
  source_kind?: SourceKind;
  audiences?: AudiencePreset[];
  inspection?: InspectResult;
  status?: StatusResult;
  voice_profile?: VoiceProfile;
  agent_suggestions?: TighteningSuggestion[];
}

export type OpenPayload = OpenReadoutPayload;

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
  delta?: number;
  display_boost: string;
  status: "improved" | "clean" | "unchanged" | "regressed" | "info";
}

export interface ChangeEdit {
  index: number;
  heading: string;
  kind: "prose" | "heading" | "code" | "table";
  before: string;
  after: string;
  reason: string;
  words_changed: number;
  diff: { type: "eq" | "ins" | "del"; text: string }[];
}

export interface ChangeReport {
  summary: string;
  edit_count: number;
  words_changed: number;
  words_before: number;
  words_after: number;
  changed_pct: number;
  is_light_edit: boolean;
  edits: ChangeEdit[];
  markdown_table: string;
  marked_up_markdown: string;
}

export interface ScorecardResult {
  changes: ChangeReport;
  headline: {
    voice_directness_before: number;
    voice_directness_after: number;
    voice_delta_pts?: number;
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
  note: string;
  fidelity: { pass: boolean; blockers: string[]; warnings: string[] };
  remaining_suggestions?: TighteningSuggestion[];
}
