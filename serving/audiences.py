"""Researched built-in Audience Defaults Registry and custom audience resolution for Readout."""
from __future__ import annotations

import copy
import re
from typing import Any

DEFAULT_AUDIENCE_VALUE = "peer software engineers"

_NON_ALNUM_RE = re.compile(r"[^a-z0-9]+")
_WS_RE = re.compile(r"\s+")

_BUILTIN_AUDIENCES: tuple[dict[str, Any], ...] = (
    # ------------------------------------------------------------------
    # Engineering
    # ------------------------------------------------------------------
    {
        "id": "peer_software_engineers",
        "value": "peer software engineers",
        "label": "Peer software engineers",
        "group": "Engineering",
        "is_custom": False,
        "description": "RFCs, KEPs, design docs, and architecture specs for fellow implementation engineers.",
        "recommended_tone": "Direct, peer-to-peer technical clarity focused on mechanisms and trade-offs.",
        "default_preferences": [
            "Direct peer-engineer prose with active verbs",
            "Lead with concrete mechanisms over marketing adjectives",
            "State trade-offs and non-goals explicitly",
        ],
        "always_preserve": [
            "Code blocks, identifiers, CLI flags, and schemas verbatim",
            "Latency/SLO metrics and numeric thresholds",
            "RFC 2119 modalities (MUST/SHOULD), Mermaid diagrams, and open questions",
        ],
        "avoid": [
            "AI pitch-deck framing and bold-leadin bullet soup",
            "Banned buzzwords (seamless, robust, holistic, leverage, synergy)",
            "Invented APIs, CLI flags, URLs, or unsupported guarantees",
        ],
    },
    {
        "id": "staff_principal_engineers",
        "value": "staff & principal engineers",
        "label": "Staff & principal engineers",
        "group": "Engineering",
        "is_custom": False,
        "description": "High-stakes architecture reviews, system boundaries, failure modes, and honest alternatives (incl. status quo).",
        "recommended_tone": "Candid engineering judgment grounded in bottlenecks, boundaries, and blast radius.",
        "default_preferences": [
            "Candid engineering judgment; lead with production bottleneck & system boundaries",
            "Spell out failure modes, rollback paths, and blast radius explicitly",
            "Keep Alternatives Considered honest, including the status quo",
        ],
        "always_preserve": [
            "Code blocks, API contracts, and system invariants",
            "Failure thresholds and p99/SLO targets",
            "RFC 2119 modalities (MUST/SHOULD), explicit risks, and open questions",
        ],
        "avoid": [
            "Strawman alternatives that dismiss viable options",
            "Hand-waving operational risks or migration costs",
            "Throat-clearing intros and filler superlatives",
        ],
    },
    {
        "id": "engineering_leadership",
        "value": "engineering leadership",
        "label": "Engineering leadership",
        "group": "Engineering",
        "is_custom": False,
        "description": "Amazon 6-pager and Minto Pyramid BLUF decision memos for VPs, directors, and engineering executives.",
        "recommended_tone": "Decision-first (BLUF), quantified, accountable executive narrative.",
        "default_preferences": [
            "State decision, recommendation, and explicit ask in paragraph 1 (BLUF)",
            "Organize into 2-4 quantified pillars (impact, cost/ROI, risk, timeline)",
            "Name DRI and decision dates; keep implementation mechanics out unless load-bearing",
        ],
        "always_preserve": [
            "Headcount, budget/cost/revenue/ROI numbers, and target dates",
            "SLAs/SLOs and named DRIs",
            "Explicit risks and trade-offs",
        ],
        "avoid": [
            "Burying the lede or passive ownership dodging ('alignment will be driven')",
            "Unquantified claims ('high impact', 'best-in-class') and weasel words ('roughly', 'we hope')",
            "Deep schema or code trivia outside executive necessity",
        ],
    },
    {
        "id": "oss_contributors",
        "value": "external OSS contributors",
        "label": "External OSS contributors",
        "group": "Engineering",
        "is_custom": False,
        "description": "Public RFCs, READMEs, migration guides, and public API proposals for open-source readers.",
        "recommended_tone": "Welcoming, self-contained, and concise public technical prose.",
        "default_preferences": [
            "Clear, self-contained context for outside readers",
            "Explicit compatibility guarantees and migration paths",
            "Concrete runnable examples in a welcoming yet concise technical voice",
        ],
        "always_preserve": [
            "Public API signatures, version numbers, and deprecation schedules",
            "Code snippets and CLI commands",
            "External links and issue/PR references",
        ],
        "avoid": [
            "Unexplained internal acronyms or tribal jargon",
            "Assuming private org context",
            "Vague breaking-change hand-waving",
        ],
    },
    # ------------------------------------------------------------------
    # Academic & Clinical
    # ------------------------------------------------------------------
    {
        "id": "students",
        "value": "students",
        "label": "Students (undergrad / grad)",
        "group": "Academic & Clinical",
        "is_custom": False,
        "description": (
            "University essays, STEM/engineering lab reports, coursework, and study summaries "
            "(Harvard/UNC Writing Centers, Williams Clarity & Grace, They Say / I Say, Purdue OWL)."
        ),
        "recommended_tone": "Claim-first, evidence-anchored academic clarity without AI template stiffness.",
        "default_preferences": [
            "Open body paragraphs with claim-first topic sentences",
            "Anchor every claim in concrete textual quotes, lab data, or derivations",
            "Use active verbs and conceptual Old->New bridges; open narrowly and close with synthesis ('So what?')",
        ],
        "always_preserve": [
            "Exact citations (APA/MLA/Chicago/IEEE) and verbatim quotes",
            "Lab measurements with SI units, significant figures, and ± uncertainties",
            "Equations/derivations, the author's actual thesis stance, and required lab/course headings",
        ],
        "avoid": [
            "Sweeping openers ('Throughout history...', 'In today's fast-paced world...') and dictionary definitions",
            "Rigid five-paragraph AI templates and mechanical transitions ('Furthermore', 'Moreover', 'In conclusion')",
            "Pompous thesaurus swaps ('utilize', 'elucidate', 'myriad') and flattening stance into 'both sides' neutrality",
        ],
    },
    {
        "id": "phd_engineering",
        "value": "PhD students in engineering",
        "label": "PhD students in engineering",
        "group": "Academic & Clinical",
        "is_custom": False,
        "description": (
            "IEEE/ACM/NeurIPS/ICML/arXiv papers, thesis chapters, NSF/DARPA grants, and peer-review rebuttals "
            "(Zobel Writing for CS, Whitesides, Peyton Jones, NeurIPS Checklist, Lipton & Steinhardt)."
        ),
        "recommended_tone": "Rigorous, calibrated scholarly prose backed by metrics, ablations, and formal bounds.",
        "default_preferences": [
            "Frame Problem -> Gap -> Contribution explicitly; back claims with numbers/ablations/bounds, not praise adjectives",
            "Active voice for this paper's contributions vs. named citations for prior work; thematic Related Work (no laundry list)",
            "Old->New sentence flow and candid Limitations/variance reporting",
        ],
        "always_preserve": [
            "All LaTeX equations ($...$, $$...$$, \\label{}, \\ref{}, \\eqref{}), notation, and algorithm pseudocode",
            "Exact Theorem/Lemma/Proof hypotheses and quantifiers",
            "Benchmark metrics, error bars (±), p-values, CIs, seeds, \\cite{}/[@key] citations, and double-blind anonymization",
        ],
        "avoid": [
            "Unbacked hype ('novel', 'groundbreaking', 'revolutionary', 'SOTA' w/o baselines) and non-statistical 'significant'",
            "Meta-prose ('In this section we will discuss...'), agentless passive ('It was found that...'), and decorative 'mathiness'",
            "LLM excess words ('delve', 'underscores', 'showcases', 'intricate', 'meticulous', 'commendable')",
        ],
    },
    {
        "id": "medical_students",
        "value": "medical students",
        "label": "Medical students & clinical trainees",
        "group": "Academic & Clinical",
        "is_custom": False,
        "description": (
            "Clinical clerkship notes (HPI/SOAP/A&P), case reports (CARE), systematic reviews (PRISMA/ICMJE), "
            "and USMLE/board summaries (AMA Manual of Style 11th ed., AAMC EPA 5, NEJM/JAMA, Joint Commission 'Do Not Use')."
        ),
        "recommended_tone": "Precise, objective, person-first clinical prose with strict epistemic calibration.",
        "default_preferences": [
            "Lead with crisp problem representation (one-liner), chronological tempo, and pertinent +/- tied to differential",
            "Telegraphic problem-oriented A&P; objective third-person past tense in manuscripts; match verb strength to evidence",
            "Neutral, person-first AMA style ('patient with diabetes', 'did not respond to', 'unable to adhere', 'reports')",
        ],
        "always_preserve": [
            "ALL vitals, exam findings, labs+units (mg/dL, mEq/L, mm Hg), drug names/doses/routes/schedules (PO q12h, IV q8h), timelines",
            "EVERY pertinent negative ('afebrile', 'no focal neuro deficits') and ranked differentials",
            "Exact uncertainty qualifiers ('differential includes', 'consistent with', 'cannot rule out', 'associated with') & PMIDs/DOIs/p-values/CIs",
        ],
        "avoid": [
            "Epistemic inflation: NEVER upgrade 'consistent with'/'cannot rule out'/'associated with' to 'confirms'/'diagnoses'/'causes'/'proves'",
            "AI empathetic filler ('bravely shared', 'holistic care journey'), narrative bloat, or triple hedges",
            "Stigmatizing terms ('diabetic', 'noncompliant', 'failed treatment', 'claims') & Joint Commission bans (U/u, IU, QD/QOD, 5.0 mg, .5 mg, MS/MSO4/MgSO4)",
        ],
    },
)

_AUDIENCE_ALIASES: dict[str, str] = {
    # peer_software_engineers
    "peer_software_engineers": "peer_software_engineers",
    "peer software engineers": "peer_software_engineers",
    "peer engineers": "peer_software_engineers",
    "peer": "peer_software_engineers",
    "peers": "peer_software_engineers",
    "swe": "peer_software_engineers",
    "software engineers": "peer_software_engineers",
    "engineers": "peer_software_engineers",
    "eng": "peer_software_engineers",
    # staff_principal_engineers
    "staff_principal_engineers": "staff_principal_engineers",
    "staff & principal engineers": "staff_principal_engineers",
    "staff and principal engineers": "staff_principal_engineers",
    "staff & principal": "staff_principal_engineers",
    "staff and principal": "staff_principal_engineers",
    "staff": "staff_principal_engineers",
    "staff engineers": "staff_principal_engineers",
    "principal": "staff_principal_engineers",
    "principal engineers": "staff_principal_engineers",
    "architects": "staff_principal_engineers",
    # engineering_leadership
    "engineering_leadership": "engineering_leadership",
    "engineering leadership": "engineering_leadership",
    "eng leadership": "engineering_leadership",
    "leadership": "engineering_leadership",
    "exec": "engineering_leadership",
    "execs": "engineering_leadership",
    "executive": "engineering_leadership",
    "executives": "engineering_leadership",
    "vp": "engineering_leadership",
    "directors": "engineering_leadership",
    "6-pager": "engineering_leadership",
    "bluf": "engineering_leadership",
    # oss_contributors
    "oss_contributors": "oss_contributors",
    "external oss contributors": "oss_contributors",
    "oss contributors": "oss_contributors",
    "external contributors": "oss_contributors",
    "oss": "oss_contributors",
    "open source": "oss_contributors",
    "open-source": "oss_contributors",
    "open source contributors": "oss_contributors",
    "contributors": "oss_contributors",
    # students
    "students": "students",
    "students (undergrad / grad)": "students",
    "student": "students",
    "undergrad": "students",
    "undergrads": "students",
    "undergraduate": "students",
    "undergraduates": "students",
    "grad": "students",
    "grad student": "students",
    "grad students": "students",
    "graduate student": "students",
    "graduate students": "students",
    "college": "students",
    "university": "students",
    "coursework": "students",
    # phd_engineering
    "phd_engineering": "phd_engineering",
    "phd students in engineering": "phd_engineering",
    "phd": "phd_engineering",
    "phd student": "phd_engineering",
    "phd students": "phd_engineering",
    "phd engineering": "phd_engineering",
    "phd in engineering": "phd_engineering",
    "engineering phd": "phd_engineering",
    "doctoral": "phd_engineering",
    "research": "phd_engineering",
    "researcher": "phd_engineering",
    "researchers": "phd_engineering",
    "neurips": "phd_engineering",
    "icml": "phd_engineering",
    "ieee": "phd_engineering",
    "acm": "phd_engineering",
    "arxiv": "phd_engineering",
    # medical_students
    "medical_students": "medical_students",
    "medical students": "medical_students",
    "medical students & clinical trainees": "medical_students",
    "medical students and clinical trainees": "medical_students",
    "medical student": "medical_students",
    "med": "medical_students",
    "med student": "medical_students",
    "med students": "medical_students",
    "medical": "medical_students",
    "clinical": "medical_students",
    "clinical trainees": "medical_students",
    "clerkship": "medical_students",
    "usmle": "medical_students",
    "residents": "medical_students",
    "resident": "medical_students",
}

_BY_ID: dict[str, dict[str, Any]] = {p["id"]: p for p in _BUILTIN_AUDIENCES}

# Compact prompt-ready summaries tuned to preserve every critical invariant within 800 chars.
_PROMPT_COMPACT: dict[str, dict[str, str]] = {
    "students": {
        "preferences": (
            "Claim-first topic sentences; anchor every claim in quotes, lab data, or derivations; "
            "active verbs & conceptual Old->New bridges; narrow opener and synthesis ('So what?') closer"
        ),
        "preserve": (
            "Exact citations (APA/MLA/Chicago/IEEE), verbatim quotes, lab data with SI units/sig figs/± uncertainties, "
            "equations/derivations, the author's actual thesis stance, and required lab/course headings"
        ),
        "avoid": (
            "Sweeping openers ('Throughout history...'), dictionary definitions, 5-paragraph AI templates, "
            "transition spam ('Furthermore', 'In conclusion'), pompous swaps ('utilize', 'myriad'), 'both sides' neutrality"
        ),
    },
    "phd_engineering": {
        "preferences": (
            "Frame Problem->Gap->Contribution; back claims with numbers/ablations/bounds, not adjectives; "
            "active voice for this work vs. named citations for prior work; thematic Related Work; Old->New flow; candid Limitations"
        ),
        "preserve": (
            "All LaTeX ($...$, $$...$$, \\label{}, \\ref{}, \\eqref{}), notation, pseudocode; "
            "exact Theorem/Lemma/Proof hypotheses & quantifiers; metrics, ± error bars, p-values, CIs, seeds, \\cite{}/[@key], double-blind phrasing"
        ),
        "avoid": (
            "Unbacked hype ('novel', 'groundbreaking', 'SOTA' w/o baselines); non-statistical 'significant'; "
            "meta-prose ('In this section...'); agentless passive ('It was found...'); 'mathiness'; LLM words ('delve', 'underscores', 'intricate')"
        ),
    },
    "medical_students": {
        "preferences": (
            "Crisp one-liner problem representation, tempo, and pertinent +/-; telegraphic A&P or objective past tense in papers; "
            "person-first AMA style ('patient with diabetes', 'unable to adhere', 'reports'); calibrate verbs to evidence"
        ),
        "preserve": (
            "ALL vitals, exam findings, labs+units (mg/dL, mEq/L, mm Hg), drug doses/routes/schedules (PO q12h), timelines, "
            "EVERY pertinent negative, uncertainty qualifiers ('consistent with', 'cannot rule out'), differentials, PMIDs/CIs"
        ),
        "avoid": (
            "Epistemic inflation (never upgrade uncertainty to 'confirms'/'causes'/'proves'); empathetic AI filler; "
            "blaming terms ('diabetic', 'noncompliant', 'claims'); Joint Commission bans (U/IU/QD/QOD, 5.0 mg, .5 mg, MS/MSO4/MgSO4)"
        ),
    },
}


def _normalize_lookup(text: str) -> str:
    cleaned = _WS_RE.sub(" ", text.strip().lower())
    return cleaned


def list_audiences() -> list[dict[str, Any]]:
    """Return deep copies of all 7 built-in audience profiles."""
    return [copy.deepcopy(profile) for profile in _BUILTIN_AUDIENCES]


def resolve_audience(audience: str | None) -> dict[str, Any]:
    """Resolve an audience string (value, id, label, alias, or arbitrary custom label) to a profile dict."""
    raw = (audience or "").strip()
    if not raw:
        return copy.deepcopy(_BY_ID["peer_software_engineers"])

    norm = _normalize_lookup(raw)
    matched_id = _AUDIENCE_ALIASES.get(norm)
    if matched_id is None:
        # Also try underscore/hyphen-to-space normalized form
        spaced = _WS_RE.sub(" ", norm.replace("_", " ").replace("-", " ")).strip()
        matched_id = _AUDIENCE_ALIASES.get(spaced)
    if matched_id is None and "&" in norm:
        matched_id = _AUDIENCE_ALIASES.get(_WS_RE.sub(" ", norm.replace("&", "and")))

    if matched_id is not None and matched_id in _BY_ID:
        return copy.deepcopy(_BY_ID[matched_id])

    cleaned = _WS_RE.sub(" ", raw)
    slug = _NON_ALNUM_RE.sub("_", cleaned.lower()).strip("_")[:48] or "audience"
    return {
        "id": f"custom_{slug}",
        "value": cleaned,
        "label": cleaned,
        "group": "Custom",
        "is_custom": True,
        "description": f"Custom target audience: {cleaned}.",
        "recommended_tone": f"Clear, direct, evidence-backed prose calibrated for {cleaned}.",
        "default_preferences": [
            f"Write clearly and directly for {cleaned}, leading with concrete points and evidence",
            "Cut AI filler, throat-clearing, and vague hedging while preserving domain precision",
        ],
        "always_preserve": [
            "All source facts, numbers, units, citations, identifiers, code blocks, and tables verbatim",
            "Explicit caveats, uncertainties, and open questions from the source",
        ],
        "avoid": [
            "Inventing unsupported facts, claims, citations, metrics, or guarantees",
            "AI pitch-deck framing, buzzwords, and mechanical transition filler",
        ],
    }


def _clip_line(text: str, limit: int) -> str:
    if limit <= 0 or len(text) <= limit:
        return text
    if limit <= 4:
        return text[:limit]
    cut = text[: limit - 3].rstrip(" ,;:-")
    if not cut:
        cut = text[: limit - 3]
    return cut + "..."


def format_audience_guidance(audience: str | None, max_chars: int = 800) -> str:
    """Render a tight, high-signal prompt block summarizing an audience's writing defaults."""
    profile = resolve_audience(audience)
    header = f"## Audience Writing Defaults ({profile['label']})"

    compact = _PROMPT_COMPACT.get(profile["id"])
    if compact is not None:
        sections: list[tuple[str, str]] = [
            ("- Preferences: ", compact["preferences"]),
            ("- Always preserve: ", compact["preserve"]),
            ("- Avoid: ", compact["avoid"]),
        ]
    else:
        sections = [
            ("- Preferences: ", "; ".join(profile.get("default_preferences") or [])),
            ("- Always preserve: ", "; ".join(profile.get("always_preserve") or [])),
            ("- Avoid: ", "; ".join(profile.get("avoid") or [])),
        ]
    full_lines = [header, *(f"{prefix}{body}" for prefix, body in sections if body)]
    full_text = "\n".join(full_lines)

    if max_chars <= 0 or len(full_text) <= max_chars:
        return full_text

    # Budget body lines proportionally so Preferences, Always preserve, and Avoid all remain present.
    active = [(p, b) for p, b in sections if b]
    overhead = len(header) + sum(len(p) + 1 for p, _ in active)  # +1 newline per body line
    avail = max(0, max_chars - overhead)
    if avail < len(active) * 16:
        return _clip_line(full_text, max_chars)

    total_body = sum(len(b) for _, b in active)
    # Allocate proportional budgets with a floor so no bullet starves
    floor = min(60, avail // len(active))
    budgets: list[int] = []
    remaining = avail
    for idx, (_p, b) in enumerate(active):
        if idx == len(active) - 1:
            alloc = remaining
        else:
            prop = int(avail * (len(b) / total_body)) if total_body > 0 else floor
            alloc = max(floor, min(len(b), prop))
            max_allowed = remaining - floor * (len(active) - idx - 1)
            alloc = max(16, min(alloc, max_allowed))
        budgets.append(alloc)
        remaining -= alloc

    clipped_lines = [header]
    for (prefix, body), budget in zip(active, budgets):
        clipped_lines.append(f"{prefix}{_clip_line(body, budget)}")

    result = "\n".join(clipped_lines)
    if len(result) > max_chars:
        result = _clip_line(result, max_chars)
    return result
