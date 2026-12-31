"""Production inference engine for Readout (OpenAI-compatible Tinker HTTP + optional SDK)."""
from __future__ import annotations

import collections
import concurrent.futures
import copy
import difflib
import hashlib
import json
import random
import re
import threading
import time
from typing import Any

import httpx

from serving.audiences import resolve_audience
from serving.fidelity import (
    apply_det_verify_and_retry,
    check_pair,
    mask_structured_blocks,
    normalize_h2_numbering,
    restore_structured_blocks,
    strip_heading_numbers,
    strip_html_comments_outside_fences,
    strip_outer_markdown_fence,
)
from serving.prompts import (
    build_craft_retry_prompt,
    build_det_retry_prompt,
    build_grounded_prompt,
    build_selection_prompt,
)
from serving.registry import (
    DEFAULT_EFFORT,
    get_adapter,
    get_extra_models,
    get_backend,
    get_cache_max_entries,
    get_cache_ttl_s,
    get_max_upstream_concurrency,
    get_oai_base_url,
    get_prefetch_limit,
    get_queue_timeout_s,
    resolve_api_key,
)
from serving.router import recommend_section_adapter
from serving.scorecard import compute_scorecard
from serving.signals import (
    DENSE_PARAGRAPH_WORD_LIMIT,
    LONG_SENTENCE_WORD_LIMIT,
    analyze_prose_craft,
    compute_prose_slop,
    score_input_signals,
    split_document,
)
from serving.voice_memory import DEFAULT_AUDIENCE, get_voice_profile, record_voice_preference

VALID_MODES = frozenset({"best_of_2", "routed", "ai_deslop", "v3_champion"})
SELECTION_MODES = VALID_MODES | {"all_models"}


def compute_pair_similarity(text_a: str, text_b: str) -> float:
    """Compute whitespace-normalized word-level SequenceMatcher similarity ratio in [0, 1]."""
    toks_a = text_a.split()
    toks_b = text_b.split()
    if not toks_a and not toks_b:
        return 1.0
    if not toks_a or not toks_b:
        return 0.0
    return round(difflib.SequenceMatcher(None, toks_a, toks_b).ratio(), 4)


def strip_context_echo(
    candidate: str,
    surrounding_before: str = "",
    surrounding_after: str = "",
    *,
    original_selection: str = "",
) -> str:
    """Strip accidental leading/trailing echoes of read-only surrounding context."""
    out = candidate.strip()
    if not out:
        return out

    orig_norm = original_selection.strip()

    def _candidate_fragments(ctx: str, *, from_end: bool) -> list[str]:
        s = (ctx or "").strip()
        if not s:
            return []
        frags: list[str] = [s]
        paras = [p.strip() for p in re.split(r"\n\s*\n", s) if p.strip()]
        if paras:
            frags.append(paras[-1] if from_end else paras[0])
        lines = [ln.strip() for ln in s.splitlines() if ln.strip()]
        if lines:
            frags.append(lines[-1] if from_end else lines[0])
        # Deduplicate longest-first
        uniq = sorted({f for f in frags if len(f) >= 12}, key=len, reverse=True)
        return uniq

    for frag in _candidate_fragments(surrounding_before, from_end=True):
        if orig_norm.startswith(frag):
            continue
        if out.startswith(frag):
            remainder = out[len(frag):].lstrip()
            if remainder:
                out = remainder
                break

    for frag in _candidate_fragments(surrounding_after, from_end=False):
        if orig_norm.endswith(frag):
            continue
        if out.endswith(frag):
            remainder = out[: -len(frag)].rstrip()
            if remainder:
                out = remainder
                break

    return out


def _strip_leading_title_and_status(section_out: str) -> str:
    """Strip a repeated leading ``# Title`` (and optional ``Status:`` line) from a section rewrite."""
    lines = section_out.strip().splitlines()
    idx = 0
    while idx < len(lines) and (
        not lines[idx].strip()
        or (lines[idx].lstrip().startswith("# ") and not lines[idx].lstrip().startswith("## "))
    ):
        idx += 1
    if idx < len(lines) and re.match(r"^\*{0,2}Status\s*:?\*{0,2}\s*:", lines[idx].strip(), flags=re.I):
        idx += 1
    while idx < len(lines) and not lines[idx].strip():
        idx += 1
    stripped = "\n".join(lines[idx:]).strip()
    return stripped if stripped else section_out.strip()


def _ensure_opening_status(candidate: str, status_line: str | None) -> str:
    """Ensure canonical ``Status: ...`` appears near the top if present in the source."""
    if not status_line:
        return candidate
    h2_matches = list(re.finditer(r"(?m)^##\s+", candidate))
    opening_end = h2_matches[1].start() if len(h2_matches) >= 2 else len(candidate)
    opening_low = candidate[: max(opening_end, 1500)].lower()
    status_val = status_line.removeprefix("Status:").strip().lower()
    if status_val and status_val in opening_low:
        return candidate
    lines = candidate.splitlines()
    if lines and lines[0].lstrip().startswith("# "):
        return lines[0] + "\n\n" + status_line + "\n\n" + "\n".join(lines[1:]).lstrip("\n")
    return status_line + "\n\n" + candidate


def _evaluate_selection_craft_defects(source_text: str, candidate_text: str) -> tuple[int, list[str]]:
    """Measure prose-craft defects targeted in ``source_text`` that remain in ``candidate_text``.

    Also flags newly introduced long sentences (>32w) or passive constructions so a rewrite
    never fixes one cue by creating another.
    """
    src = analyze_prose_craft(source_text)
    cand = analyze_prose_craft(candidate_text)

    total = 0
    defects: list[str] = []

    cand_ls = cand["long_sentences"]
    if int(cand_ls["count"]) > 0 and (int(src["long_sentences"]["count"]) > 0 or int(cand_ls["count"]) > int(src["long_sentences"]["count"])):
        n = int(cand_ls["count"])
        total += n
        max_w = int(cand_ls["max_words"])
        snippet = (cand_ls["excerpt"] or "")[:160]
        defects.append(
            f"Still has {n} sentence(s) over {LONG_SENTENCE_WORD_LIMIT} words (longest is {max_w} words: "
            f'"{snippet}"). Break it into 2 shorter sentences (<= 24 words each) separated by a period.'
        )

    cand_pv = cand["passive_voice"]
    if int(src["passive_voice"]["count"]) > 0 and int(cand_pv["count"]) > 0:
        n = int(cand_pv["count"])
        total += n
        phrases = ", ".join(f'"{m}"' for m in cand_pv["matches"][:4])
        snippet = (cand_pv.get("excerpt") or "")[:160]
        where = f' in "{snippet}"' if snippet else ""
        defects.append(
            f"Passive construction(s) still present ({phrases}){where} — rewrite that sentence in active voice "
            f"(remove {phrases} and name the caller, user, or component performing the action)."
        )

    cand_dp = cand["dense_paragraphs"]
    if int(src["dense_paragraphs"]["count"]) > 0 and int(cand_dp["count"]) > 0:
        n = int(cand_dp["count"])
        total += n
        max_w = int(cand_dp["max_words"])
        defects.append(
            f"Paragraph is still {max_w} words (limit {DENSE_PARAGRAPH_WORD_LIMIT}w) — split into 2-3 shorter paragraphs separated by blank lines."
        )

    cand_wp = cand["wordy_phrases"]
    if int(src["wordy_phrases"]["count"]) > 0 and int(cand_wp["count"]) > 0:
        n = int(cand_wp["count"])
        total += n
        phrases = ", ".join(f'"{m}"' for m in cand_wp["matches"][:4])
        snippet = (cand_wp.get("excerpt") or "")[:160]
        where = f' in "{snippet}"' if snippet else ""
        defects.append(f"Wordy phrase(s) still present ({phrases}){where} — replace with concise direct verbs.")

    cand_vq = cand["vague_qualifiers"]
    if int(src["vague_qualifiers"]["count"]) > 0 and int(cand_vq["count"]) > 0:
        n = int(cand_vq["count"])
        total += n
        phrases = ", ".join(f'"{m}"' for m in cand_vq["matches"][:4])
        snippet = (cand_vq.get("excerpt") or "")[:160]
        where = f' in "{snippet}"' if snippet else ""
        defects.append(f"Vague qualifier(s) still present ({phrases}){where} — drop or replace with concrete bounds.")

    cand_nh = cand["numbered_headings"]
    if int(src["numbered_headings"]["count"]) > 0 and int(cand_nh["count"]) > 0:
        n = int(cand_nh["count"])
        total += n
        examples = ", ".join(f'"{m}"' for m in cand_nh["matches"][:3])
        defects.append(
            f"Heading(s) still have leading numbers ({examples}) — remove the numeric prefix (e.g. `1. `) "
            "while preserving the `#` heading level."
        )

    return total, defects


def _select_best_of_2(
    candidates: dict[str, dict[str, Any]],
    *,
    tiebreak_threshold: float = 0.96,
    preferred_adapter: str = "v3_champion",
) -> tuple[str, bool, str, str, float]:
    """Select winner and tiebreak status between ``ai_deslop`` and ``v3_champion``.

    Returns ``(winner, needs_tiebreak, mcp_decision, reason, pair_similarity)``.
    """
    a = candidates["ai_deslop"]
    b = candidates["v3_champion"]
    sim = compute_pair_similarity(a["markdown"], b["markdown"])

    a_ok = bool(a["det_pass"]) and a["words"] > 0
    b_ok = bool(b["det_pass"]) and b["words"] > 0

    if a_ok and not b_ok:
        return (
            "ai_deslop",
            False,
            "auto_select",
            f"ai_deslop passed deterministic verification while v3_champion had {len(b['blockers'])} blocker(s).",
            sim,
        )
    if b_ok and not a_ok:
        return (
            "v3_champion",
            False,
            "auto_select",
            f"v3_champion passed deterministic verification while ai_deslop had {len(a['blockers'])} blocker(s).",
            sim,
        )

    if not a_ok and not b_ok:
        # Pick non-empty candidate with fewer blockers, then lower prose_slop
        a_key = (0 if a["words"] > 0 else 1, len(a["blockers"]), a["prose_slop"])
        b_key = (0 if b["words"] > 0 else 1, len(b["blockers"]), b["prose_slop"])
        winner = "ai_deslop" if a_key < b_key else "v3_champion"
        return (
            winner,
            True,
            "agent_tiebreak",
            f"Both candidates had deterministic blockers (ai_deslop={len(a['blockers'])}, "
            f"v3_champion={len(b['blockers'])}); provisionally selected {winner}.",
            sim,
        )

    # Both passed deterministic verification
    a_craft = int(a.get("craft_defects", 0))
    b_craft = int(b.get("craft_defects", 0))
    slop_diff = a["prose_slop"] - b["prose_slop"]
    if abs(slop_diff) >= 0.15:
        winner = "ai_deslop" if slop_diff < 0 else "v3_champion"
    elif a_craft != b_craft:
        winner = "ai_deslop" if a_craft < b_craft else "v3_champion"
    else:
        winner = preferred_adapter if preferred_adapter in ("ai_deslop", "v3_champion") else "v3_champion"

    if sim >= tiebreak_threshold:
        return (
            winner,
            False,
            "auto_select",
            f"Both adapters passed and converged (similarity={sim:.3f} >= {tiebreak_threshold:.2f}); selected {winner}.",
            sim,
        )

    return (
        winner,
        True,
        "agent_tiebreak",
        f"Both adapters passed but diverged (similarity={sim:.3f} < {tiebreak_threshold:.2f}); "
        f"provisional winner={winner} (prose_slop ai_deslop={a['prose_slop']:.2f}, v3_champion={b['prose_slop']:.2f}).",
        sim,
    )


class UpstreamRateLimitError(RuntimeError):
    """Raised when the upstream inference provider returns HTTP 429 after retries."""

    def __init__(self, message: str, *, retry_after_s: int = 5) -> None:
        super().__init__(message)
        self.retry_after_s = max(1, int(retry_after_s))


class EngineOverloadedError(RuntimeError):
    """Raised when the bounded upstream concurrency queue times out under burst load."""

    def __init__(self, message: str, *, retry_after_s: int = 5) -> None:
        super().__init__(message)
        self.retry_after_s = max(1, int(retry_after_s))


class _SelectionCache:
    """Thread-safe bounded TTL LRU cache for deterministic selection polish responses."""

    def __init__(self, *, max_entries: int = 256, ttl_s: float = 300.0) -> None:
        self._max_entries = max(0, int(max_entries))
        self._ttl_s = max(0.0, float(ttl_s))
        self._lock = threading.Lock()
        self._data: collections.OrderedDict[str, tuple[float, dict[str, Any]]] = (
            collections.OrderedDict()
        )
        self.hits = 0
        self.misses = 0

    def get(self, key: str) -> dict[str, Any] | None:
        if self._max_entries <= 0 or self._ttl_s <= 0:
            return None
        now = time.monotonic()
        with self._lock:
            entry = self._data.get(key)
            if entry is None:
                self.misses += 1
                return None
            expires_at, payload = entry
            if now >= expires_at:
                self._data.pop(key, None)
                self.misses += 1
                return None
            self._data.move_to_end(key)
            self.hits += 1
            return copy.deepcopy(payload)

    def put(self, key: str, payload: dict[str, Any]) -> None:
        if self._max_entries <= 0 or self._ttl_s <= 0:
            return
        expires_at = time.monotonic() + self._ttl_s
        with self._lock:
            self._data[key] = (expires_at, copy.deepcopy(payload))
            self._data.move_to_end(key)
            while len(self._data) > self._max_entries:
                self._data.popitem(last=False)

    def stats(self) -> dict[str, int]:
        now = time.monotonic()
        with self._lock:
            expired = [k for k, (exp, _) in self._data.items() if now >= exp]
            for k in expired:
                self._data.pop(k, None)
            return {
                "entries": len(self._data),
                "hits": self.hits,
                "misses": self.misses,
                "max_entries": self._max_entries,
            }


def _parse_retry_after_seconds(value: str | None) -> float | None:
    if not value:
        return None
    try:
        parsed = float(value.strip())
        if parsed >= 0:
            return min(parsed, 8.0)
    except ValueError:
        pass
    return None


class ReadoutEngine:
    """Thread-safe inference engine supporting Tinker OpenAI HTTP (`oai`) and optional SDK (`sdk`)."""

    def __init__(
        self,
        *,
        backend: str | None = None,
        oai_base_url: str | None = None,
        timeout_s: float = 120.0,
        max_workers: int = 8,
        max_upstream_concurrency: int | None = None,
        queue_timeout_s: float | None = None,
        cache_ttl_s: float | None = None,
        cache_max_entries: int | None = None,
        max_retries: int = 3,
        http_client: httpx.Client | None = None,
    ) -> None:
        self._explicit_backend = backend
        self._explicit_oai_base_url = oai_base_url
        self.timeout_s = timeout_s
        self.max_workers = max(2, int(max_workers))
        self.max_upstream_concurrency = max(
            1,
            int(
                max_upstream_concurrency
                if max_upstream_concurrency is not None
                else get_max_upstream_concurrency()
            ),
        )
        self.queue_timeout_s = (
            float(queue_timeout_s) if queue_timeout_s is not None else get_queue_timeout_s()
        )
        self.max_retries = max(0, int(max_retries))
        self._lock = threading.Lock()
        self._http_client: httpx.Client | None = http_client
        self._owns_http_client = http_client is None
        self._upstream_sem = threading.BoundedSemaphore(self.max_upstream_concurrency)
        self._metrics_lock = threading.Lock()
        self._upstream_active = 0
        self._upstream_waiting = 0
        self._executor: concurrent.futures.ThreadPoolExecutor | None = None
        self._selection_cache = _SelectionCache(
            max_entries=(
                cache_max_entries
                if cache_max_entries is not None
                else get_cache_max_entries()
            ),
            ttl_s=cache_ttl_s if cache_ttl_s is not None else get_cache_ttl_s(),
        )

        # Lazy SDK handles (only populated when backend == "sdk")
        self._sdk_service: Any = None
        self._sdk_renderer: Any = None
        self._sdk_samplers: dict[str, Any] = {}

    def _get_executor(self) -> concurrent.futures.ThreadPoolExecutor:
        if self._executor is not None:
            return self._executor
        with self._lock:
            if self._executor is None:
                pool_size = max(self.max_workers, self.max_upstream_concurrency)
                self._executor = concurrent.futures.ThreadPoolExecutor(
                    max_workers=pool_size,
                    thread_name_prefix="readout-worker",
                )
            return self._executor

    def get_runtime_metrics(self) -> dict[str, Any]:
        """Return live concurrency, queue, cache, and dynamic prefetch telemetry."""
        with self._metrics_lock:
            active = self._upstream_active
            waiting = self._upstream_waiting
        cache_stats = self._selection_cache.stats()
        base_prefetch = get_prefetch_limit()
        # Automatically throttle UI background prefetch to 0 when >= 50% upstream capacity is busy
        busy_ratio = (active + waiting) / max(1, self.max_upstream_concurrency)
        recommended_prefetch = 0 if busy_ratio >= 0.5 else base_prefetch
        return {
            "upstream_active": active,
            "upstream_waiting": waiting,
            "upstream_limit": self.max_upstream_concurrency,
            "cache_entries": cache_stats["entries"],
            "cache_hits": cache_stats["hits"],
            "cache_misses": cache_stats["misses"],
            "recommended_prefetch_limit": recommended_prefetch,
        }

    @property
    def backend(self) -> str:
        return self._explicit_backend or get_backend()

    @property
    def oai_base_url(self) -> str:
        return (self._explicit_oai_base_url or get_oai_base_url()).rstrip("/")

    def _get_http_client(self) -> httpx.Client:
        if self._http_client is not None:
            return self._http_client
        with self._lock:
            if self._http_client is None:
                self._http_client = httpx.Client(
                    timeout=httpx.Timeout(self.timeout_s, connect=20.0),
                    limits=httpx.Limits(
                        max_connections=32,
                        max_keepalive_connections=16,
                        keepalive_expiry=60.0,
                    ),
                )
                self._owns_http_client = True
            return self._http_client

    def close(self) -> None:
        with self._lock:
            if self._executor is not None:
                try:
                    self._executor.shutdown(wait=False, cancel_futures=True)
                except Exception:
                    pass
                self._executor = None
            if self._http_client is not None and self._owns_http_client:
                try:
                    self._http_client.close()
                finally:
                    self._http_client = None
            if self._sdk_service is not None:
                try:
                    self._sdk_service.__exit__(None, None, None)
                except Exception:
                    pass
                self._sdk_service = None
                self._sdk_samplers.clear()

    def __enter__(self) -> "ReadoutEngine":
        return self

    def __exit__(self, *_exc: Any) -> None:
        self.close()

    def _sample_oai(
        self,
        adapter: dict[str, Any],
        prompt: str,
        *,
        temperature: float,
        top_p: float,
        max_tokens: int,
        api_key: str | None,
    ) -> str:
        resolved_key, _source = resolve_api_key(api_key)
        if not resolved_key:
            raise RuntimeError(
                "Missing Tinker API key. Set TINKER_API_KEY, pass the X-Tinker-API-Key header, "
                "or log in to ~/.tinker/credentials.json."
            )

        url = f"{self.oai_base_url}/chat/completions"
        payload = {
            "model": adapter["uri"],
            "messages": [{"role": "user", "content": prompt}],
            "temperature": temperature,
            "top_p": top_p,
            "max_tokens": max_tokens,
            "reasoning_effort": adapter.get("reasoning_effort", "low"),
        }
        headers = {
            "Authorization": f"Bearer {resolved_key}",
            "Content-Type": "application/json",
        }
        client = self._get_http_client()
        resp: httpx.Response | None = None
        total_attempts = 1 + self.max_retries

        with self._metrics_lock:
            self._upstream_waiting += 1
        acquired = False
        try:
            acquired = self._upstream_sem.acquire(timeout=self.queue_timeout_s)
        finally:
            with self._metrics_lock:
                self._upstream_waiting = max(0, self._upstream_waiting - 1)
                if acquired:
                    self._upstream_active += 1

        if not acquired:
            raise EngineOverloadedError(
                "Readout is handling a burst of requests right now. Please retry in a few seconds, "
                "or supply your own Tinker API key (X-Tinker-API-Key) in Settings.",
                retry_after_s=5,
            )

        try:
            for attempt in range(total_attempts):
                try:
                    resp = client.post(url, json=payload, headers=headers)
                    if resp.status_code in (429, 502, 503, 504) and attempt + 1 < total_attempts:
                        retry_hdr = _parse_retry_after_seconds(resp.headers.get("retry-after"))
                        base_delay = 0.5 * (2**attempt)
                        delay = retry_hdr if retry_hdr is not None else min(4.0, base_delay)
                        jitter = random.uniform(0.0, 0.25)
                        time.sleep(delay + jitter)
                        continue
                    break
                except (httpx.RemoteProtocolError, httpx.ReadError, httpx.ConnectError):
                    if attempt + 1 < total_attempts:
                        delay = min(3.0, 0.4 * (2**attempt)) + random.uniform(0.0, 0.2)
                        time.sleep(delay)
                        continue
                    raise
        finally:
            with self._metrics_lock:
                self._upstream_active = max(0, self._upstream_active - 1)
            self._upstream_sem.release()

        assert resp is not None
        if resp.status_code == 429:
            retry_after = int(_parse_retry_after_seconds(resp.headers.get("retry-after")) or 5)
            snippet = resp.text[:300].replace(resolved_key, "[REDACTED]")
            raise UpstreamRateLimitError(
                f"Upstream model rate limit reached (HTTP 429). Retry in ~{retry_after}s, "
                f"or add your own Tinker API key in Settings (BYOK) for dedicated capacity. Detail: {snippet}",
                retry_after_s=retry_after,
            )
        if resp.status_code >= 400:
            snippet = resp.text[:400].replace(resolved_key, "[REDACTED]")
            raise RuntimeError(f"Tinker OAI API error ({resp.status_code}): {snippet}")

        data = resp.json()
        choices = data.get("choices") or []
        if not choices:
            return ""
        msg = choices[0].get("message") or {}
        content = msg.get("content") or ""
        return strip_outer_markdown_fence(str(content))

    def _sample_sdk(
        self,
        adapter: dict[str, Any],
        prompt: str,
        *,
        temperature: float,
        top_p: float,
        max_tokens: int,
        seed: int | None,
    ) -> str:
        import tinker  # type: ignore
        from tml_renderers import chat, renderers  # type: ignore
        from tml_renderers import tinker as tml_tinker  # type: ignore

        uri = adapter["uri"]
        effort = float(adapter.get("effort", DEFAULT_EFFORT))
        with self._lock:
            if self._sdk_service is None:
                self._sdk_service = tinker.ServiceClient(display_name="readout")
                self._sdk_service.__enter__()
            if self._sdk_renderer is None:
                self._sdk_renderer = renderers.Inkling2(effort=effort)
            sampler = self._sdk_samplers.get(uri)
            if sampler is None:
                sampler = self._sdk_service.create_sampling_client(model_path=uri).result(timeout=self.timeout_s)
                self._sdk_samplers[uri] = sampler
            renderer = self._sdk_renderer

        msgs = chat.OpenAIMessage.from_openai_chat_dicts([{"role": "user", "content": prompt}])
        spans, parser = renderer.render_for_completion(msgs)
        model_input = tml_tinker.token_spans_to_tinker_model_input(spans)
        params = tinker.SamplingParams(
            max_tokens=max_tokens,
            temperature=temperature,
            top_p=top_p,
            seed=seed if seed is not None else 42,
            stop=renderer.stop(),
        )
        resp = sampler.sample(model_input, num_samples=1, sampling_params=params).result(timeout=self.timeout_s)
        seq = resp.sequences[0]
        toks = seq.tokens_np.tolist() if hasattr(seq.tokens_np, "tolist") else list(seq.tokens_np)
        return self._parse_sdk_completion(parser, toks, renderer.tokenizer)

    @staticmethod
    def _parse_sdk_completion(parser: Any, tokens: list[int], tokenizer: Any) -> str:
        try:
            parsed = parser.parse_tokens(tokens)
            parts: list[str] = []
            for msg in getattr(parsed, "messages", []):
                content = getattr(msg, "content", None)
                if content is None or type(content).__name__ != "Text":
                    continue
                text = getattr(content, "text", None)
                if text:
                    parts.append(text)
            if parts:
                return strip_outer_markdown_fence("\n".join(parts))
        except Exception:
            pass
        raw = tokenizer.decode(tokens)
        if "<|content_text|>" in raw:
            raw = raw.rsplit("<|content_text|>", 1)[-1]
        elif "<|content_thinking|>" in raw:
            return ""
        raw = re.sub(r"<\|[a-z_]+\|>", "", raw)
        return strip_outer_markdown_fence(raw)

    def _sample(
        self,
        adapter_id: str,
        prompt: str,
        *,
        temperature: float = 0.2,
        top_p: float = 0.95,
        max_tokens: int = 8192,
        seed: int | None = None,
        api_key: str | None = None,
    ) -> tuple[str, float]:
        adapter = get_adapter(adapter_id)
        t0 = time.monotonic()
        if self.backend == "sdk" and not api_key:
            text = self._sample_sdk(
                adapter,
                prompt,
                temperature=temperature,
                top_p=top_p,
                max_tokens=max_tokens,
                seed=seed,
            )
        else:
            text = self._sample_oai(
                adapter,
                prompt,
                temperature=temperature,
                top_p=top_p,
                max_tokens=max_tokens,
                api_key=api_key,
            )
        return text, time.monotonic() - t0

    def _run_selection_adapter(
        self,
        adapter_id: str,
        *,
        masked_selection: str,
        block_store: dict[str, str],
        prompt: str,
        surrounding_before: str,
        surrounding_after: str,
        det_retry: bool,
        api_key: str | None,
        verify_craft: bool = True,
    ) -> dict[str, Any]:
        t0 = time.monotonic()
        sel_words = len(masked_selection.split())
        # Dynamic token budget prevents runaway thinking loops on short passages
        # while giving ample headroom for multi-paragraph rewrites.
        sel_max_tokens = min(2048, max(640, int(sel_words * 4.5) + 320))
        grounding_ctx = f"{surrounding_before}\n{surrounding_after}".strip()

        raw_out, _ = self._sample(
            adapter_id,
            prompt,
            temperature=0.2,
            top_p=0.95,
            max_tokens=sel_max_tokens,
            api_key=api_key,
        )
        cand = strip_context_echo(
            raw_out,
            surrounding_before,
            surrounding_after,
            original_selection=masked_selection,
        )

        if det_retry:
            retry_max_tokens = min(2560, sel_max_tokens + 384)

            def _retry(retry_prompt: str) -> str:
                r_raw, _ = self._sample(
                    adapter_id,
                    retry_prompt,
                    temperature=0.1,
                    top_p=0.95,
                    max_tokens=retry_max_tokens,
                    seed=143,
                    api_key=api_key,
                )
                return strip_context_echo(
                    r_raw,
                    surrounding_before,
                    surrounding_after,
                    original_selection=masked_selection,
                )

            final_masked, det, retry_meta = apply_det_verify_and_retry(
                source_text=masked_selection,
                candidate_md=cand,
                doc_id=f"selection_{adapter_id}",
                prompt_text=prompt,
                retry_fn=_retry,
                build_retry_prompt_fn=build_det_retry_prompt,
                is_selection=True,
                grounding_context=grounding_ctx,
            )
            retry_triggered = bool(retry_meta["det_retry_triggered"])
        else:
            det = check_pair(
                masked_selection,
                cand,
                doc_id=f"selection_{adapter_id}",
                is_selection=True,
                grounding_context=grounding_ctx,
            )
            if len(cand.split()) == 0:
                det["pass"] = False
                det["blockers"].append("empty_output_truncated_in_thinking")
            final_masked = cand
            retry_triggered = False

        # Inherent prose-craft verification & targeted repair retry:
        # if deterministic fidelity passed but targeted craft defects (e.g. >32w sentence,
        # passive voice, vague qualifier, dense paragraph) still survive, run 1 focused
        # craft-repair retry and keep it iff it passes fidelity and strictly reduces defects.
        craft_defects_count, craft_defect_msgs = _evaluate_selection_craft_defects(
            masked_selection, final_masked
        )
        if det_retry and verify_craft and det["pass"] and craft_defects_count > 0:
            craft_prompt = build_craft_retry_prompt(prompt, final_masked, craft_defect_msgs)
            # When Light Edit (v3_champion) stays too conservative to clear a craft defect,
            # escalate the repair call to Full Rewrite (ai_deslop) for real structural rewriting.
            repair_adapter = "ai_deslop" if adapter_id == "v3_champion" else adapter_id
            repair_max_tokens = min(2560, sel_max_tokens + 384)
            r_raw, _ = self._sample(
                repair_adapter,
                craft_prompt,
                temperature=0.25,
                top_p=0.95,
                max_tokens=repair_max_tokens,
                seed=247,
                api_key=api_key,
            )
            cand_repaired = strip_context_echo(
                r_raw,
                surrounding_before,
                surrounding_after,
                original_selection=masked_selection,
            )
            if len(cand_repaired.split()) > 0:
                det_repaired = check_pair(
                    masked_selection,
                    cand_repaired,
                    doc_id=f"selection_{adapter_id}_craft_retry",
                    is_selection=True,
                    grounding_context=grounding_ctx,
                )
                repaired_defects_count, _ = _evaluate_selection_craft_defects(
                    masked_selection, cand_repaired
                )
                if det_repaired["pass"] and repaired_defects_count < craft_defects_count:
                    final_masked = cand_repaired
                    det = det_repaired
                    craft_defects_count = repaired_defects_count
                    retry_triggered = True

        restored = restore_structured_blocks(final_masked, block_store)
        adapter_meta = get_adapter(adapter_id)
        return {
            "display_label": adapter_meta.get("display_label", adapter_id),
            "short_description": adapter_meta.get("short_description", adapter_meta.get("description", "")),
            "markdown": restored,
            "det_pass": bool(det["pass"]),
            "blockers": list(det["blockers"]),
            "warnings": list(det["warnings"]),
            "prose_slop": compute_prose_slop(final_masked),
            "craft_defects": craft_defects_count,
            "latency_s": round(time.monotonic() - t0, 3),
            "words": len(restored.split()),
            "retry_triggered": retry_triggered,
        }

    @staticmethod
    def _load_voice_summary(use_voice_profile: bool) -> str:
        if not use_voice_profile:
            return ""
        try:
            profile = get_voice_profile()
            return str(profile.get("prompt_summary") or "")
        except Exception:
            return ""

    @staticmethod
    def _resolve_effective_audience(audience: str, use_voice_profile: bool) -> dict[str, Any]:
        raw = (audience or "").strip()
        if raw:
            return resolve_audience(raw)
        if use_voice_profile:
            try:
                profile = get_voice_profile()
                default_aud = str(profile.get("default_audience") or "").strip()
                if default_aud:
                    return resolve_audience(default_aud)
            except Exception:
                pass
        return resolve_audience("")

    @staticmethod
    def _maybe_remember_preference(
        *,
        remember_preference: bool,
        user_guidance: str,
        taste_presets: list[str] | None,
        audience: str,
    ) -> None:
        if not remember_preference:
            return
        clean_guidance = (user_guidance or "").strip()
        clean_presets = [str(p).strip() for p in (taste_presets or []) if str(p).strip()]
        resolved_aud = resolve_audience(audience)
        has_non_default_aud = resolved_aud["value"].lower() != DEFAULT_AUDIENCE.lower()
        if not clean_guidance and not clean_presets and not has_non_default_aud:
            return
        try:
            record_voice_preference(
                note=clean_guidance,
                taste_presets=clean_presets or None,
                audience=resolved_aud["value"] if has_non_default_aud else None,
            )
        except Exception:
            pass

    def polish_selection(
        self,
        selection: str,
        *,
        surrounding_before: str = "",
        surrounding_after: str = "",
        doc_title: str = "",
        user_guidance: str = "",
        taste_presets: list[str] | None = None,
        audience: str = "peer software engineers",
        mode: str = "best_of_2",
        det_retry: bool = True,
        tiebreak_threshold: float = 0.96,
        use_voice_profile: bool = True,
        remember_preference: bool = False,
        api_key: str | None = None,
    ) -> dict[str, Any]:
        """Polish a highlighted selection with optional context, taste presets, and Best-of-2 racing."""
        if not isinstance(selection, str) or not selection.strip():
            raise ValueError("selection must be a non-empty string")
        norm_mode = (mode or "best_of_2").strip().lower()
        if norm_mode not in SELECTION_MODES:
            raise ValueError(f"Unsupported mode {mode!r}; expected one of {sorted(SELECTION_MODES)}")
        extra_models = get_extra_models() if norm_mode == "all_models" else {}
        if norm_mode == "all_models" and self.backend == "sdk" and not api_key:
            raise ValueError("mode='all_models' needs the default 'oai' backend.")

        t0 = time.monotonic()
        voice_profile_text = self._load_voice_summary(use_voice_profile)
        resolved_aud = self._resolve_effective_audience(audience, use_voice_profile)
        effective_audience = resolved_aud["value"]
        self._maybe_remember_preference(
            remember_preference=remember_preference,
            user_guidance=user_guidance,
            taste_presets=taste_presets,
            audience=effective_audience,
        )

        cache_key: str | None = None
        if not remember_preference:
            key_blob = json.dumps(
                {
                    "sel": selection,
                    "before": surrounding_before,
                    "after": surrounding_after,
                    "title": doc_title,
                    "guidance": user_guidance,
                    "presets": sorted(taste_presets or []),
                    "audience": effective_audience,
                    "mode": norm_mode,
                    "extra_models": sorted(extra_models),
                    "det_retry": bool(det_retry),
                    "voice": voice_profile_text,
                },
                sort_keys=True,
                ensure_ascii=False,
            )
            cache_key = hashlib.sha256(key_blob.encode("utf8")).hexdigest()
            cached = self._selection_cache.get(cache_key)
            if cached is not None:
                cached["cache_hit"] = True
                cached["latency_s"] = round(time.monotonic() - t0, 3)
                return cached

        masked_sel, block_store = mask_structured_blocks(selection)
        prompt = build_selection_prompt(
            masked_sel,
            surrounding_before=surrounding_before,
            surrounding_after=surrounding_after,
            doc_title=doc_title,
            user_guidance=user_guidance,
            taste_presets=taste_presets,
            audience=effective_audience,
            voice_profile_text=voice_profile_text,
        )
        sel_sig = score_input_signals(selection)
        preferred = recommend_section_adapter(sel_sig)
        preserve_only = bool(
            taste_presets
            and (
                {str(p).strip().lower().replace("-", "_").replace(" ", "_") for p in taste_presets}
                & {"preserve_voice", "light_touch"}
            )
        )
        verify_craft = not preserve_only

        candidates: dict[str, dict[str, Any]] = {}
        extra_candidates: dict[str, dict[str, Any]] = {}
        skipped_models: list[dict[str, str]] = []
        if norm_mode in ("best_of_2", "all_models"):
            pool = self._get_executor()
            futs = {
                aid: pool.submit(
                    self._run_selection_adapter,
                    aid,
                    masked_selection=masked_sel,
                    block_store=block_store,
                    prompt=prompt,
                    surrounding_before=surrounding_before,
                    surrounding_after=surrounding_after,
                    det_retry=det_retry,
                    api_key=api_key,
                    verify_craft=verify_craft,
                )
                for aid in ("ai_deslop", "v3_champion")
            }
            extra_futs = {
                mid: pool.submit(
                    self._run_selection_adapter,
                    mid,
                    masked_selection=masked_sel,
                    block_store=block_store,
                    prompt=prompt,
                    surrounding_before=surrounding_before,
                    surrounding_after=surrounding_after,
                    det_retry=det_retry,
                    api_key=api_key,
                    verify_craft=False,
                )
                for mid in extra_models
            }
            for aid, fut in futs.items():
                candidates[aid] = fut.result()

            auto_winner, needs_tiebreak, _decision, reason, pair_sim = _select_best_of_2(
                candidates,
                tiebreak_threshold=tiebreak_threshold,
                preferred_adapter=preferred,
            )

            # Extra models only add options. They never win automatically, and one that is
            # unpublished, unavailable or slow must not cost the user the two tested takes.
            seen = {" ".join(c["markdown"].split()) for c in candidates.values()}
            seen.add(" ".join(selection.split()))
            for mid, fut in extra_futs.items():
                label = extra_models[mid]["display_label"]
                try:
                    cand = fut.result()
                except Exception as exc:
                    skipped_models.append({"id": mid, "display_label": label, "reason": str(exc)[:300]})
                    continue
                text = " ".join(cand["markdown"].split())
                if not text or text in seen:
                    skipped_models.append(
                        {"id": mid, "display_label": label, "reason": "No new suggestion for this passage."}
                    )
                    continue
                seen.add(text)
                extra_candidates[mid] = cand
        elif norm_mode == "routed":
            primary = preferred
            cand_primary = self._run_selection_adapter(
                primary,
                masked_selection=masked_sel,
                block_store=block_store,
                prompt=prompt,
                surrounding_before=surrounding_before,
                surrounding_after=surrounding_after,
                det_retry=det_retry,
                api_key=api_key,
                verify_craft=verify_craft,
            )
            candidates[primary] = cand_primary
            if not cand_primary["det_pass"]:
                other = "v3_champion" if primary == "ai_deslop" else "ai_deslop"
                cand_other = self._run_selection_adapter(
                    other,
                    masked_selection=masked_sel,
                    block_store=block_store,
                    prompt=prompt,
                    surrounding_before=surrounding_before,
                    surrounding_after=surrounding_after,
                    det_retry=det_retry,
                    api_key=api_key,
                    verify_craft=verify_craft,
                )
                candidates[other] = cand_other
                auto_winner, needs_tiebreak, _decision, reason, pair_sim = _select_best_of_2(
                    candidates,
                    tiebreak_threshold=tiebreak_threshold,
                    preferred_adapter=primary,
                )
            else:
                auto_winner = primary
                needs_tiebreak = False
                pair_sim = 1.0
                reason = f"Routed selection cleanly to {primary} (1x compute)."
        else:
            candidates[norm_mode] = self._run_selection_adapter(
                norm_mode,
                masked_selection=masked_sel,
                block_store=block_store,
                prompt=prompt,
                surrounding_before=surrounding_before,
                surrounding_after=surrounding_after,
                det_retry=det_retry,
                api_key=api_key,
                verify_craft=verify_craft,
            )
            auto_winner = norm_mode
            needs_tiebreak = False
            pair_sim = 1.0
            reason = f"Explicit single-adapter mode ({norm_mode})."

        result_payload = {
            "mode": norm_mode,
            "audience": resolved_aud["value"],
            "audience_id": resolved_aud["id"],
            "audience_label": resolved_aud["label"],
            "audience_is_custom": bool(resolved_aud["is_custom"]),
            "selection": selection,
            "latency_s": round(time.monotonic() - t0, 3),
            "auto_winner": auto_winner,
            "needs_tiebreak": needs_tiebreak,
            "reason": reason,
            "pair_similarity": pair_sim,
            "candidates": candidates,
            "extra_candidates": extra_candidates,
            "skipped_models": skipped_models,
        }
        if cache_key is not None and any(c.get("det_pass") for c in candidates.values()):
            self._selection_cache.put(cache_key, result_payload)
        return result_payload

    def _run_section_adapter(
        self,
        adapter_id: str,
        *,
        sec_idx: int,
        sec_source_raw: str,
        masked_sec: str,
        block_store: dict[str, str],
        title_line: str,
        status_line: str | None,
        is_whole_doc: bool,
        user_guidance: str,
        taste_presets: list[str] | None,
        audience: str,
        voice_profile_text: str,
        det_retry: bool,
        api_key: str | None,
    ) -> dict[str, Any]:
        t0 = time.monotonic()

        # ai_deslop uses kep_full; v3_champion uses kep_surgical on single ## sections
        if not is_whole_doc and adapter_id == "v3_champion":
            slice_name = "kep_surgical"
            framed_title = title_line if title_line else "# Design Proposal"
            prompt_source = f"{framed_title}\n\n{masked_sec}"
        else:
            slice_name = "kep_full"
            prompt_source = masked_sec

        prompt = build_grounded_prompt(
            prompt_source,
            slice_name=slice_name,
            audience=audience,
            user_guidance=user_guidance,
            taste_presets=taste_presets,
            voice_profile_text=voice_profile_text,
        )
        max_tokens = 8192 if is_whole_doc else 6000

        keep_heading_numbers = bool(
            re.search(
                r"\b(?:keep|preserve|retain)\b.{0,24}\b(?:heading|section)\s+numbers?\b",
                f"{user_guidance} {voice_profile_text}",
                re.I,
            )
        )

        def _postprocess(raw_text: str) -> str:
            text = raw_text.strip()
            if not text:
                return ""
            if not is_whole_doc:
                text = _strip_leading_title_and_status(text)
                if keep_heading_numbers:
                    text = normalize_h2_numbering(sec_source_raw, text)
                else:
                    text = strip_heading_numbers(text)
            else:
                if not keep_heading_numbers:
                    text = strip_heading_numbers(text)
                if status_line:
                    text = _ensure_opening_status(text, status_line)
            return text

        raw_out, _ = self._sample(
            adapter_id,
            prompt,
            temperature=0.2,
            top_p=0.95,
            max_tokens=max_tokens,
            api_key=api_key,
        )
        cand_masked = _postprocess(raw_out)

        if det_retry:
            def _retry(retry_prompt: str) -> str:
                r_raw, _ = self._sample(
                    adapter_id,
                    retry_prompt,
                    temperature=0.1,
                    top_p=0.95,
                    max_tokens=max_tokens,
                    seed=143,
                    api_key=api_key,
                )
                return _postprocess(r_raw)

            final_masked, det, retry_meta = apply_det_verify_and_retry(
                source_text=masked_sec,
                candidate_md=cand_masked,
                doc_id=f"sec_{sec_idx}_{adapter_id}",
                prompt_text=prompt,
                retry_fn=_retry,
                build_retry_prompt_fn=build_det_retry_prompt,
            )
            retry_triggered = bool(retry_meta["det_retry_triggered"])
        else:
            det = check_pair(masked_sec, cand_masked, doc_id=f"sec_{sec_idx}_{adapter_id}")
            if len(cand_masked.split()) == 0:
                det["pass"] = False
                det["blockers"].append("empty_output_truncated_in_thinking")
            final_masked = cand_masked
            retry_triggered = False

        restored = restore_structured_blocks(final_masked, block_store)
        adapter_meta = get_adapter(adapter_id)
        return {
            "display_label": adapter_meta.get("display_label", adapter_id),
            "short_description": adapter_meta.get("short_description", adapter_meta.get("description", "")),
            "markdown": restored,
            "det_pass": bool(det["pass"]),
            "blockers": list(det["blockers"]),
            "warnings": list(det["warnings"]),
            "prose_slop": compute_prose_slop(final_masked),
            "latency_s": round(time.monotonic() - t0, 3),
            "words": len(restored.split()),
            "retry_triggered": retry_triggered,
        }

    def polish_document(
        self,
        markdown: str,
        *,
        origin: str = "unknown",
        mode: str = "best_of_2",
        user_guidance: str = "",
        taste_presets: list[str] | None = None,
        audience: str = "peer software engineers",
        det_retry: bool = True,
        tiebreak_threshold: float = 0.96,
        use_voice_profile: bool = True,
        remember_preference: bool = False,
        api_key: str | None = None,
    ) -> dict[str, Any]:
        """Polish a full Markdown document across all ``##`` sections concurrently."""
        if not isinstance(markdown, str) or not markdown.strip():
            raise ValueError("markdown must be a non-empty string")
        norm_mode = (mode or "best_of_2").strip().lower()
        if norm_mode not in VALID_MODES:
            raise ValueError(f"Unsupported mode {mode!r}; expected one of {sorted(VALID_MODES)}")

        t0 = time.monotonic()
        voice_profile_text = self._load_voice_summary(use_voice_profile)
        resolved_aud = self._resolve_effective_audience(audience, use_voice_profile)
        effective_audience = resolved_aud["value"]
        self._maybe_remember_preference(
            remember_preference=remember_preference,
            user_guidance=user_guidance,
            taste_presets=taste_presets,
            audience=effective_audience,
        )
        title_line, preamble, status_line, raw_sections = split_document(markdown)
        is_whole_doc = len(raw_sections) == 0

        units: list[tuple[str, str]]
        if is_whole_doc:
            units = [(title_line.lstrip("#").strip() or "Document", markdown.strip())]
        else:
            units = raw_sections

        # Pre-compute section signals and masked sources
        sec_meta: list[dict[str, Any]] = []
        for idx, (heading, sec_md) in enumerate(units):
            sig = score_input_signals(sec_md)
            masked_sec, block_store = mask_structured_blocks(sec_md)
            sec_meta.append(
                {
                    "sec_idx": idx,
                    "heading": heading,
                    "source_markdown": sec_md,
                    "masked_sec": masked_sec,
                    "block_store": block_store,
                    "signals": sig,
                    "preferred": recommend_section_adapter(sig, origin=origin),
                }
            )

        # Dispatch all (section, adapter) tasks concurrently in the shared bounded pool
        section_candidates: list[dict[str, dict[str, Any]]] = [{} for _ in units]
        pool = self._get_executor()

        if norm_mode == "best_of_2":
            futs: dict[tuple[int, str], concurrent.futures.Future[dict[str, Any]]] = {}
            for info in sec_meta:
                for aid in ("ai_deslop", "v3_champion"):
                    futs[(info["sec_idx"], aid)] = pool.submit(
                        self._run_section_adapter,
                        aid,
                        sec_idx=info["sec_idx"],
                        sec_source_raw=info["source_markdown"],
                        masked_sec=info["masked_sec"],
                        block_store=info["block_store"],
                        title_line=title_line,
                        status_line=status_line,
                        is_whole_doc=is_whole_doc,
                        user_guidance=user_guidance,
                        taste_presets=taste_presets,
                        audience=effective_audience,
                        voice_profile_text=voice_profile_text,
                        det_retry=det_retry,
                        api_key=api_key,
                    )
            for (sec_idx, aid), fut in futs.items():
                section_candidates[sec_idx][aid] = fut.result()

        elif norm_mode == "routed":
            def _run_routed_one(info: dict[str, Any]) -> dict[str, dict[str, Any]]:
                primary = info["preferred"]
                res: dict[str, dict[str, Any]] = {}
                cand1 = self._run_section_adapter(
                    primary,
                    sec_idx=info["sec_idx"],
                    sec_source_raw=info["source_markdown"],
                    masked_sec=info["masked_sec"],
                    block_store=info["block_store"],
                    title_line=title_line,
                    status_line=status_line,
                    is_whole_doc=is_whole_doc,
                    user_guidance=user_guidance,
                    taste_presets=taste_presets,
                    audience=effective_audience,
                    voice_profile_text=voice_profile_text,
                    det_retry=det_retry,
                    api_key=api_key,
                )
                res[primary] = cand1
                # Cross-adapter fallback if primary fails deterministic verification
                if not cand1["det_pass"]:
                    other = "v3_champion" if primary == "ai_deslop" else "ai_deslop"
                    res[other] = self._run_section_adapter(
                        other,
                        sec_idx=info["sec_idx"],
                        sec_source_raw=info["source_markdown"],
                        masked_sec=info["masked_sec"],
                        block_store=info["block_store"],
                        title_line=title_line,
                        status_line=status_line,
                        is_whole_doc=is_whole_doc,
                        user_guidance=user_guidance,
                        taste_presets=taste_presets,
                        audience=effective_audience,
                        voice_profile_text=voice_profile_text,
                        det_retry=det_retry,
                        api_key=api_key,
                    )
                return res

            futs_r = {info["sec_idx"]: pool.submit(_run_routed_one, info) for info in sec_meta}
            for sec_idx, fut in futs_r.items():
                section_candidates[sec_idx] = fut.result()

        else:
            # Explicit single-adapter mode ("ai_deslop" or "v3_champion")
            futs_s = {
                info["sec_idx"]: pool.submit(
                    self._run_section_adapter,
                    norm_mode,
                    sec_idx=info["sec_idx"],
                    sec_source_raw=info["source_markdown"],
                    masked_sec=info["masked_sec"],
                    block_store=info["block_store"],
                    title_line=title_line,
                    status_line=status_line,
                    is_whole_doc=is_whole_doc,
                    user_guidance=user_guidance,
                    taste_presets=taste_presets,
                    audience=effective_audience,
                    voice_profile_text=voice_profile_text,
                    det_retry=det_retry,
                    api_key=api_key,
                )
                for info in sec_meta
            }
            for sec_idx, fut in futs_s.items():
                section_candidates[sec_idx][norm_mode] = fut.result()

        # Select per-section winners & assemble section reports
        section_results: list[dict[str, Any]] = []
        winning_chunks: list[str] = []

        for info in sec_meta:
            idx = info["sec_idx"]
            cands = section_candidates[idx]
            if "ai_deslop" in cands and "v3_champion" in cands:
                winner, needs_tb, mcp_decision, reason, pair_sim = _select_best_of_2(
                    cands,
                    tiebreak_threshold=tiebreak_threshold,
                    preferred_adapter=info["preferred"],
                )
            else:
                sole = next(iter(cands))
                winner = sole
                needs_tb = False
                mcp_decision = "routed" if norm_mode == "routed" else "single"
                reason = (
                    f"Routed directly to {sole} (1x compute)."
                    if norm_mode == "routed"
                    else f"Explicit single-adapter mode ({sole})."
                )
                pair_sim = 1.0

            winner_md = cands[winner]["markdown"].strip()
            if not winner_md:
                winner_md = info["source_markdown"].strip()
            winning_chunks.append(winner_md)

            section_results.append(
                {
                    "sec_idx": idx,
                    "heading": info["heading"],
                    "mcp_decision": mcp_decision,
                    "mcp_reason": reason,
                    "winner": winner,
                    "needs_agent_tiebreak": needs_tb,
                    "pair_similarity": pair_sim,
                    "src_prose_slop": float(info["signals"]["prose_slop"]),
                    "source_markdown": info["source_markdown"],
                    "candidates": cands,
                }
            )

        # Stitch full rewritten document cleanly
        if is_whole_doc:
            stitched = winning_chunks[0].strip()
            if status_line:
                stitched = _ensure_opening_status(stitched, status_line)
            rewritten_markdown = stitched + "\n"
        else:
            stitched_parts: list[str] = []
            if title_line:
                stitched_parts.append(title_line)
            cleaned_preamble = strip_html_comments_outside_fences(preamble).strip() if preamble else ""
            if cleaned_preamble:
                stitched_parts.append(cleaned_preamble)
            stitched_parts.extend(winning_chunks)
            stitched = "\n\n".join(p for p in stitched_parts if p).strip()
            if status_line:
                stitched = _ensure_opening_status(stitched, status_line)
            rewritten_markdown = stitched + "\n"

        # Whole-document masked deterministic verification & Slop/Voice Scorecard
        masked_full_src, _ = mask_structured_blocks(markdown)
        masked_full_out, _ = mask_structured_blocks(rewritten_markdown)
        full_det = check_pair(masked_full_src, masked_full_out, doc_id="document")
        crisp_picks = sum(1 for sec in section_results if sec["winner"] == "ai_deslop")
        steady_picks = sum(1 for sec in section_results if sec["winner"] == "v3_champion")
        scorecard = compute_scorecard(
            markdown,
            rewritten_markdown,
            crisp_picks=crisp_picks,
            steady_picks=steady_picks,
        )

        return {
            "rewritten_markdown": rewritten_markdown,
            "wall_latency_s": round(time.monotonic() - t0, 3),
            "mode": norm_mode,
            "audience": resolved_aud["value"],
            "audience_id": resolved_aud["id"],
            "audience_label": resolved_aud["label"],
            "audience_is_custom": bool(resolved_aud["is_custom"]),
            "sections": section_results,
            "verification": {
                "masked_det_pass": bool(full_det["pass"]),
                "blockers": list(full_det["blockers"]),
                "warnings": list(full_det["warnings"]),
                "src_prose_slop": compute_prose_slop(markdown),
                "out_prose_slop": compute_prose_slop(rewritten_markdown),
            },
            "scorecard": scorecard,
        }


DocPolishEngine = ReadoutEngine

_DEFAULT_ENGINE_LOCK = threading.Lock()
_DEFAULT_ENGINE: ReadoutEngine | None = None


def get_default_engine() -> ReadoutEngine:
    """Return the shared process-wide ReadoutEngine instance."""
    global _DEFAULT_ENGINE
    if _DEFAULT_ENGINE is None:
        with _DEFAULT_ENGINE_LOCK:
            if _DEFAULT_ENGINE is None:
                _DEFAULT_ENGINE = ReadoutEngine()
    return _DEFAULT_ENGINE
