(function(){const t=document.createElement("link").relList;if(t&&t.supports&&t.supports("modulepreload"))return;for(const s of document.querySelectorAll('link[rel="modulepreload"]'))r(s);new MutationObserver(s=>{for(const n of s)if(n.type==="childList")for(const d of n.addedNodes)d.tagName==="LINK"&&d.rel==="modulepreload"&&r(d)}).observe(document,{childList:!0,subtree:!0});function i(s){const n={};return s.integrity&&(n.integrity=s.integrity),s.referrerPolicy&&(n.referrerPolicy=s.referrerPolicy),s.crossOrigin==="use-credentials"?n.credentials="include":s.crossOrigin==="anonymous"?n.credentials="omit":n.credentials="same-origin",n}function r(s){if(s.ep)return;s.ep=!0;const n=i(s);fetch(s.href,n)}})();const h="https://readout-mcp.onrender.com/mcp",f="https://github.com/pranavc28/readout",H="https://github.com/pranavc28/readout/releases/download/v1.2.0/readout-plugin-v1.2.0.zip",y="https://raw.githubusercontent.com/pranavc28/readout/main/install.sh",a={platform:"claude",subVariant:{claude:"claude-code",chatgpt:"chatgpt-apps",antigravity:"ag-cli"},showcaseStep:0,insideTab:"audiences",audienceIdx:0};function b(e=24,t="#0038FF"){return`<svg xmlns="http://www.w3.org/2000/svg" viewBox="61 60 900 900" width="${e}" height="${e}" fill="none" aria-hidden="true">
    <path d="M159.5 284 H611 C736 284 778 385 778 475 H725 C650 475 610 535 610 555 C610 515 603 441 518 441 H159.5 A78.5 78.5 0 0 1 159.5 284 Z" fill="${t}" />
    <rect x="81" y="523" width="478" height="151" rx="75.5" fill="${t}" />
    <rect x="81" y="747" width="478" height="151" rx="75.5" fill="${t}" />
    <path d="M806 123 C806 181 865 253 941 253 C865 253 806 330 806 388 C806 330 750 253 674 253 C750 253 806 181 806 123 Z" fill="${t}" />
  </svg>`}const o={claude:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2v20"/><path d="m4.93 4.93 14.14 14.14"/><path d="M2 12h20"/><path d="m19.07 4.93-14.14 14.14"/></svg>',chatgpt:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a4.5 4.5 0 0 1 4.16 2.8A4.5 4.5 0 0 1 19.5 13a4.5 4.5 0 0 1-2.34 5.95A4.5 4.5 0 0 1 12 21a4.5 4.5 0 0 1-4.16-2.8A4.5 4.5 0 0 1 4.5 11a4.5 4.5 0 0 1 2.34-5.95A4.5 4.5 0 0 1 12 3Z"/><circle cx="12" cy="12" r="2.6"/></svg>',antigravity:'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 4.5 19.5h4.2l1.6-3.7h3.4l1.6 3.7h4.2L12 3Z"/><path d="M10.9 12.2h2.2"/></svg>',copy:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',check:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',users:'<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',sliders:'<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/></svg>',chart:'<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>',doc:'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>',spark:'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/></svg>',shield:'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>',feather:'<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z"/><line x1="16" y1="8" x2="2" y2="22"/><line x1="17.5" y1="15" x2="9" y2="15"/></svg>',download:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',gdocs:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z" fill="#4285F4"/><path d="M14 2v5h5l-5-5Z" fill="#A1C2FA"/><rect x="7.5" y="10.5" width="9" height="1.6" rx="0.8" fill="#FFFFFF"/><rect x="7.5" y="13.7" width="9" height="1.6" rx="0.8" fill="#FFFFFF"/><rect x="7.5" y="16.9" width="6" height="1.6" rx="0.8" fill="#FFFFFF"/></svg>'},T=[{name:"Peer software engineers",docs:"Design docs, RFCs, KEPs, architecture specs",defaults:"Direct active voice, concrete mechanisms, explicit failure modes & trade-offs, declarative headings, zero AI filler or bold-leadin bullet soup.",invariants:"Code blocks, CLI flags, API signatures, URLs, Mermaid diagrams, tables, RFC 2119 keywords (MUST / SHOULD / MAY), and exact numbers."},{name:"Staff & principal engineers",docs:"Cross-org RFCs, trade-off memos, system strategy docs",defaults:"Decision- and invariant-first framing; explicit blast radius, scalability bounds, operational cost, and rejected alternatives; zero basics recap.",invariants:"Quantitative SLOs, p99 latencies, failure domains, dependency contracts, migration and rollback constraints."},{name:"Engineering leadership",docs:"Executive memos, roadmap briefs, incident summaries",defaults:"BLUF (Bottom Line Up Front)—decision, business impact, timeline, risks, and named DRIs in the opening section; scannable without implementation trivia.",invariants:"Named DRIs/owners, target dates, headcount/cost/SLO figures, explicit asks, and risk mitigations."},{name:"External OSS contributors",docs:"Public RFCs, Swift/Rust/K8s/Python proposals, migration guides",defaults:"Welcoming, self-contained prose free of internal acronyms; clear motivation, runnable examples, and compatibility steps.",invariants:"Public API signatures, CLI flags, version/compatibility constraints, deprecation timelines, proposal IDs (KEP/SE/PEP), links."},{name:"PhD students in engineering",docs:"IEEE/ACM/NeurIPS/USENIX papers, thesis chapters, rebuttals",defaults:"Rigorous, claim-calibrated academic precision; explicit formulation, assumptions, baselines, and limitations; strips hype and transition fluff.",invariants:"LaTeX math ($...$, $$...$$), theorems/lemmas/proofs, \\cite{}/\\ref{}/\\label{}, error bars, CIs, p-values, sample sizes, and benchmark tables."},{name:"Students",docs:"Course essays, lab reports, study guides, project write-ups",defaults:"Claim-first topic sentences, logical progression from premise to evidence, key terms defined on first use, tighter prose without flattening voice.",invariants:"Exact quotes, APA/MLA/Chicago citations, SI units & measurements, equations, and experimental scope limits."},{name:"Medical students",docs:"Clinical notes (H&P, SOAP, progress), case presentations",defaults:"Structured, concise, objective clinical clarity and AMA person-first style; clear reasoning linking findings to differential without fluff.",invariants:"Vitals, labs, exact units, medication dosages/routes/frequencies, pertinent negatives, and diagnostic uncertainty qualifiers."}],L=[{title:"Route right from chat",desc:"Finish a draft in Claude, ChatGPT, or Antigravity and say “Send that to Readout.” It opens straight onto your draft with zero copy-paste.",docTitle:"Write-Through Cache RFC",audience:"Staff SWEs",activeTab:"suggestions",renderDoc:()=>`
      <h3 class="ro-doc-h2">## Cache Invalidation Strategy</h3>
      <p class="ro-doc-p">
        <span class="cue-mark">It is worth noting that</span> in order to leverage a seamless cache invalidation paradigm across regions,
        stale entries are evicted by the background worker before read replicas serve traffic under
        <code>--max-staleness=250ms</code>.
      </p>
      <p class="ro-doc-p">
        Failover preserves p99 read latency below <code>18 ms</code> while bounding replica lag during regional drains.
      </p>
      <div class="ro-locked-bar">
        <span>Locked verbatim:</span>
        <span>2 Mermaid diagrams · 1 SLO table · 4 CLI flags</span>
      </div>
    `,renderInspector:()=>`
      <div class="ro-sugg-card active">
        <div class="ro-sugg-head">
          <span class="ro-sev">High · AI hedge</span>
          <span class="ro-tighten-btn">Tighten</span>
        </div>
        <p class="ro-sugg-text">Cut “It is worth noting that in order to leverage…” and lead with the worker eviction mechanism.</p>
      </div>
      <div class="ro-sugg-card">
        <div class="ro-sugg-head">
          <span class="ro-sev blue">Med · Passive voice</span>
          <span class="ro-tighten-btn" style="background:#edf1f9;color:#111318;">Tighten</span>
        </div>
        <p class="ro-sugg-text">Name the actor directly: “The background worker evicts stale entries…”</p>
      </div>
    `},{title:"See where to tighten",desc:"Even zero-slop human drafts get instant offline coaching on long sentences (>32w), wordy phrasing, passive voice, and AI filler.",docTitle:"Write-Through Cache RFC",audience:"Staff SWEs",activeTab:"suggestions",renderDoc:()=>`
      <h3 class="ro-doc-h2">## Cache Invalidation Strategy</h3>
      <p class="ro-doc-p">
        <span class="cue-mark">It is worth noting that in order to leverage a seamless cache invalidation paradigm</span> across regions,
        <span class="cue-mark-blue">stale entries are evicted by the background worker</span> before read replicas serve traffic under
        <code>--max-staleness=250ms</code>.
      </p>
      <div class="cue-chips">
        <span class="cue-chip">AI hedge</span>
        <span class="cue-chip">Wordy phrase</span>
        <span class="cue-chip blue">Passive voice</span>
        <span class="cue-chip blue">Flag locked · --max-staleness=250ms</span>
      </div>
    `,renderInspector:()=>`
      <div class="ro-sugg-card active">
        <div class="ro-sugg-head">
          <span class="ro-sev">High · 39 words</span>
          <span class="ro-tighten-btn">Tighten</span>
        </div>
        <p class="ro-sugg-text">Sentence exceeds 32 words and stacks an AI hedge with a passive clause.</p>
      </div>
      <div class="ro-sugg-card">
        <div class="ro-sugg-head">
          <span class="ro-sev emerald">Fidelity</span>
          <span style="font-size:11.5px;font-weight:600;color:var(--emerald);">5 / 5 locked</span>
        </div>
        <p class="ro-sugg-text">Code blocks, flags, Mermaid diagrams, and numeric bounds stay untouched.</p>
      </div>
    `},{title:"Compare two takes inline",desc:"Two fine-tuned Inkling-2-Mini LoRAs run in parallel: Full Rewrite cuts fluff and bullet soup; Light Edit keeps your phrasing.",docTitle:"Write-Through Cache RFC",audience:"Staff SWEs",activeTab:"rewrite",renderDoc:()=>`
      <h3 class="ro-doc-h2">## Cache Invalidation Strategy</h3>
      <p class="ro-doc-p">
        <span class="diff-del">It is worth noting that in order to leverage a seamless cache invalidation paradigm across regions, stale entries are evicted by the background worker</span>
        <span class="diff-add">The background worker evicts stale entries across regions</span>
        before read replicas serve traffic under <code>--max-staleness=250ms</code>.
      </p>
      <div class="ro-inline-diff-bar">
        <span class="ro-accept-pill">Accept</span>
        <span class="ro-dismiss-pill">Dismiss</span>
        <span style="color:var(--ink-muted);margin-left:4px;">--max-staleness=250ms preserved</span>
      </div>
    `,renderInspector:()=>`
      <div class="ro-sugg-card active">
        <div class="ro-sugg-head">
          <span class="ro-sev blue">Full Rewrite</span>
          <span style="font-size:11.5px;font-weight:700;color:var(--blue);">Selected</span>
        </div>
        <p class="ro-sugg-text">Cuts AI framing, hedging, and bullet soup for direct active voice.</p>
      </div>
      <div class="ro-sugg-card">
        <div class="ro-sugg-head">
          <span class="ro-sev" style="background:#eef1f7;color:#4e5668;">Light Edit</span>
          <span style="font-size:11.5px;font-weight:600;color:var(--ink-muted);">Compare</span>
        </div>
        <p class="ro-sugg-text">Tightens cadence while preserving your original phrasing and structure.</p>
      </div>
    `},{title:"Save your voice & scorecard",desc:"Reusable taste rules persist to your local voice.md across tools, and every pass ends with a before/after Scorecard.",docTitle:"Write-Through Cache RFC",audience:"Staff SWEs",activeTab:"voice",renderDoc:()=>`
      <h3 class="ro-doc-h2">## Cache Invalidation Strategy</h3>
      <p class="ro-doc-p">
        The background worker evicts stale entries across regions before read replicas serve traffic under
        <code>--max-staleness=250ms</code>. Failover holds p99 read latency under <code>18 ms</code> during regional drains.
      </p>
      <div class="ro-locked-bar" style="background:var(--emerald-soft);border-color:rgba(11,138,85,0.25);color:var(--emerald);">
        <span>Ready to export · Send back to chat or Export to Google Docs</span>
      </div>
    `,renderInspector:()=>`
      <div class="ro-score-row">
        <strong>Voice Directness</strong>
        <span class="ro-score-val">46 → 85 (+84.8%)</span>
      </div>
      <div class="ro-score-row">
        <strong>Prose Slop</strong>
        <span class="ro-score-val">3.85 → 0.95 (-75.3%)</span>
      </div>
      <div class="ro-voice-item">
        <span>Saved to <code>voice.md</code>: Lead RFCs with failure modes &amp; latency bounds</span>
        <span class="ro-sev emerald">Saved</span>
      </div>
    `}];function l(e){return e.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;")}function v(e,t){return`
    <div class="code-block">
      <div class="code-block-head">
        <span>${l(e)}</span>
        <button class="code-copy-btn" type="button" data-copy="${l(t)}">
          ${o.copy}<span>Copy</span>
        </button>
      </div>
      <pre><code>${l(t)}</code></pre>
    </div>
  `}function F(){const e=a.platform,t=a.subVariant[e];if(e==="claude"){const r=`
      <div class="sub-tabs" role="tablist" aria-label="Claude surfaces">
        <button type="button" class="sub-tab ${t==="claude-code"?"active":""}" data-sub="claude-code">Claude Code</button>
        <button type="button" class="sub-tab ${t==="claude-web"?"active":""}" data-sub="claude-web">Claude.ai</button>
        <button type="button" class="sub-tab ${t==="claude-desktop"?"active":""}" data-sub="claude-desktop">Claude Desktop</button>
      </div>
      <span class="install-badge">Zero local setup · Hosted MCP</span>
    `;if(t==="claude-code")return`
        <div class="install-card-top">${r}</div>
        <div class="steps-list">
          <div class="step-row">
            <div class="step-num">1</div>
            <div class="step-body">
              <h3>Add the Readout plugin from the Claude Code marketplace</h3>
              <p>Installs the hosted Streamable HTTP MCP server, Readout skill, and <code>voice.md</code> memory rules in two commands.</p>
              ${v("Terminal — Claude Code Plugin",`claude plugin marketplace add pranavc28/readout
claude plugin install readout@readout`)}
            </div>
          </div>
          <div class="step-row">
            <div class="step-num">2</div>
            <div class="step-body">
              <h3>Or register the remote MCP endpoint directly</h3>
              <p>Prefer a single MCP registration without marketplace setup? Run this instead:</p>
              ${v("Terminal — Direct MCP",`claude mcp add --transport http --scope user readout ${h}`)}
            </div>
          </div>
          <div class="step-row">
            <div class="step-num">3</div>
            <div class="step-body">
              <h3>Draft normally and send any document to Readout</h3>
              <p>Your rules save automatically to <code>~/.claude/readout/voice.md</code> (with optional repo-level <code>.readout/voice.md</code>).</p>
            </div>
          </div>
        </div>
        ${g('"Draft a short caching RFC and send it to Readout for staff & principal engineers"')}
      `;if(t==="claude-web")return`
        <div class="install-card-top">${r}</div>
        <div class="steps-list">
          <div class="step-row">
            <div class="step-num">1</div>
            <div class="step-body">
              <h3>Open Connectors in Claude.ai</h3>
              <p>Go to <strong>Settings → Connectors</strong> and click <strong>Add custom connector</strong>.</p>
            </div>
          </div>
          <div class="step-row">
            <div class="step-num">2</div>
            <div class="step-body">
              <h3>Paste the hosted Readout MCP URL</h3>
              <p>Name the connector <strong>Readout</strong> and paste the Streamable HTTP endpoint below. No API key or OAuth token needed.</p>
              ${v("Remote MCP URL",h)}
            </div>
          </div>
          <div class="step-row">
            <div class="step-num">3</div>
            <div class="step-body">
              <h3>Enable Readout in any conversation</h3>
              <p>Readout opens inline inside Claude so you can tighten passages, compare Full Rewrite vs Light Edit, and return the Scorecard directly to chat.</p>
            </div>
          </div>
        </div>
        ${g('"Open this draft in Readout and show me where to tighten it"')}
      `;const s=JSON.stringify({mcpServers:{readout:{command:"npx",args:["-y","mcp-remote",h]}}},null,2);return`
      <div class="install-card-top">${r}</div>
      <div class="steps-list">
        <div class="step-row">
          <div class="step-num">1</div>
          <div class="step-body">
            <h3>Add via Connectors (fastest)</h3>
            <p>In Claude Desktop, open <strong>Settings → Connectors</strong> and paste <code>${h}</code> directly.</p>
          </div>
        </div>
        <div class="step-row">
          <div class="step-num">2</div>
          <div class="step-body">
            <h3>Or install via 1-line script / <code>claude_desktop_config.json</code></h3>
            <p>Run the installer for Claude Desktop, or add this block to your config file and restart Claude Desktop:</p>
            ${v("Terminal — Auto-configure Claude Desktop",`curl -fsSL ${y} | bash -s -- --target claude-desktop`)}
            ${v("claude_desktop_config.json",s)}
          </div>
        </div>
      </div>
      ${g('"Polish this memo with Readout for engineering leadership and return the scorecard"')}
    `}if(e==="chatgpt"){const r=`
      <div class="sub-tabs" role="tablist" aria-label="ChatGPT & OpenAI surfaces">
        <button type="button" class="sub-tab ${t==="chatgpt-apps"?"active":""}" data-sub="chatgpt-apps">ChatGPT Apps</button>
        <button type="button" class="sub-tab ${t==="codex-cli"?"active":""}" data-sub="codex-cli">OpenAI Codex CLI</button>
      </div>
      <span class="install-badge">OpenAI Apps SDK + MCP Apps</span>
    `;return t==="chatgpt-apps"?`
        <div class="install-card-top">${r}</div>
        <div class="steps-list">
          <div class="step-row">
            <div class="step-num">1</div>
            <div class="step-body">
              <h3>Open Apps &amp; Connectors in ChatGPT</h3>
              <p>Go to <strong>Settings → Apps &amp; Connectors</strong> in ChatGPT. If you don't see custom connectors yet, enable <strong>Developer Mode</strong> under Advanced settings.</p>
            </div>
          </div>
          <div class="step-row">
            <div class="step-num">2</div>
            <div class="step-body">
              <h3>Create a connector pointing to Readout</h3>
              <p>Click <strong>Create</strong> (or <strong>Add Connector</strong>), set the name to <strong>Readout</strong>, and paste the live Streamable HTTP MCP URL below:</p>
              ${v("ChatGPT Connector MCP URL",h)}
            </div>
          </div>
          <div class="step-row">
            <div class="step-num">3</div>
            <div class="step-body">
              <h3>Select Readout in chat and route any draft</h3>
              <p>Readout speaks both the <strong>OpenAI Apps SDK</strong> (<code>window.openai</code>) and <strong>SEP-1865 MCP Apps</strong>, rendering its highlighter and scorecard cleanly inside your ChatGPT thread.</p>
            </div>
          </div>
        </div>
        ${g('"Send the draft above to Readout for peer software engineers"')}
      `:`
      <div class="install-card-top">${r}</div>
      <div class="steps-list">
        <div class="step-row">
          <div class="step-num">1</div>
          <div class="step-body">
            <h3>Install the Readout skill and remote MCP server in Codex</h3>
            <p>Connects OpenAI Codex CLI straight to the hosted server with zero local Python or API key setup.</p>
            ${v("Terminal — OpenAI Codex CLI",`npx skills add pranavc28/readout
codex mcp add readout --url ${h}`)}
          </div>
        </div>
        <div class="step-row">
          <div class="step-num">2</div>
          <div class="step-body">
            <h3>Or use the 1-line installer</h3>
            <p>Automatically configures <code>~/.codex/skills/readout</code> and registers the hosted MCP server:</p>
            ${v("Terminal — 1-line installer",`curl -fsSL ${y} | bash -s -- --target codex`)}
          </div>
        </div>
      </div>
      ${g('"Inspect docs/architecture.md with Readout and polish the weak sections"')}
    `}const i=`
    <div class="sub-tabs" role="tablist" aria-label="Antigravity install options">
      <button type="button" class="sub-tab ${t==="ag-cli"?"active":""}" data-sub="ag-cli">1-Line Installer</button>
      <button type="button" class="sub-tab ${t==="ag-zip"?"active":""}" data-sub="ag-zip">Release Zip</button>
    </div>
    <span class="install-badge">Native Plugin &amp; Skill</span>
  `;return t==="ag-cli"?`
      <div class="install-card-top">${i}</div>
      <div class="steps-list">
        <div class="step-row">
          <div class="step-num">1</div>
          <div class="step-body">
            <h3>Run the Antigravity plugin installer</h3>
            <p>Installs the Readout plugin manifest, <code>readout</code> skill, <code>AGENTS.md</code> rules, and hosted MCP config into <code>~/.gemini/config/plugins/readout</code>.</p>
            ${v("Terminal — Antigravity Plugin",`curl -fsSL ${y} | bash -s -- --target antigravity`)}
          </div>
        </div>
        <div class="step-row">
          <div class="step-num">2</div>
          <div class="step-body">
            <h3>Reload plugins in Antigravity</h3>
            <p>Open <strong>Plugins Manager</strong> and reload. Readout connects <code>readout_app</code> directly to <code>${h}</code>—no local Python, <code>uvx</code>, or Tinker API key required.</p>
          </div>
        </div>
        <div class="step-row">
          <div class="step-num">3</div>
          <div class="step-body">
            <h3>Open Readout right in your auxiliary side pane</h3>
            <p>Whenever you draft Markdown in chat, ask Antigravity to send it to Readout. Edits and your before/after Scorecard sync straight back to your agent, and preferences save to <code>voice.md</code>.</p>
          </div>
        </div>
      </div>
      ${g('"Route the design doc we just wrote into Readout with 4 tightening suggestions"')}
    `:`
    <div class="install-card-top">${i}</div>
    <div class="steps-list">
      <div class="step-row">
        <div class="step-num">1</div>
        <div class="step-body">
          <h3>Download the pre-packaged Antigravity plugin bundle</h3>
          <p>Includes <code>plugin.json</code>, <code>mcp_config.json</code> (pre-pointed at the live hosted MCP server), the <code>readout</code> skill, and <code>rules/AGENTS.md</code>.</p>
          <div class="install-alt-row" style="margin-top:10px;">
            <a class="btn btn-primary btn-sm" href="${H}" target="_blank" rel="noopener">
              ${o.download}<span>Download readout-plugin-v1.2.0.zip</span>
            </a>
            <a class="install-alt-link" href="${f}/releases" target="_blank" rel="noopener">View all releases ↗</a>
          </div>
        </div>
      </div>
      <div class="step-row">
        <div class="step-num">2</div>
        <div class="step-body">
          <h3>Unzip into your Antigravity plugins folder</h3>
          <p>Extract the archive into <code>~/.gemini/config/plugins/readout</code> and reload plugins in Antigravity.</p>
          ${v("Terminal — Unzip plugin bundle",`mkdir -p ~/.gemini/config/plugins/readout
unzip readout-plugin-v1.2.0.zip -d ~/.gemini/config/plugins/readout`)}
        </div>
      </div>
    </div>
    ${g('"Route the draft we just wrote into Readout for PhD students in engineering"')}
  `}function g(e){const t=e.replace(/^"|"$/g,"");return`
    <div class="code-prompt-card">
      <div>
        <div class="code-prompt-label">Try your first prompt after installing</div>
        <div class="code-prompt-text">${l(e)}</div>
      </div>
      <button type="button" class="copy-mini" data-copy="${l(t)}">
        ${o.copy}<span>Copy prompt</span>
      </button>
    </div>
  `}function E(){if(a.insideTab==="audiences"){const e=T[a.audienceIdx];return`
      <div>
        <div style="font-size:13px;font-weight:700;color:var(--blue);margin-bottom:12px;">
          7 researched defaults + custom audiences
        </div>
        <div class="audience-chips">
          ${T.map((t,i)=>`
              <button type="button" class="audience-chip ${i===a.audienceIdx?"active":""}" data-audience="${i}">
                ${l(t.name)}
              </button>
            `).join("")}
        </div>
        <div class="audience-detail">
          <h4>${l(e.name)}</h4>
          <p style="font-size:13px;color:var(--ink-muted);margin-bottom:10px;">${l(e.docs)}</p>
          <p>${l(e.defaults)}</p>
          <div class="invariant-box">
            <strong>Domain invariants locked verbatim</strong>
            ${l(e.invariants)}
          </div>
        </div>
      </div>
    `}return a.insideTab==="voice"?`
      <div>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
          <div>
            <div style="font-size:17px;font-weight:700;letter-spacing:-0.02em;">voice.md memory</div>
            <div style="font-size:13.5px;color:var(--ink-muted);">Taste note &gt; repo .readout/voice.md &gt; personal voice.md &gt; Audience</div>
          </div>
          <span class="doc-pill" style="background:var(--blue-tint);color:var(--blue);border:0;">Portable Markdown</span>
        </div>
        <div class="voice-rows">
          <div class="voice-row">
            <div>
              <strong>Lead with failure modes &amp; latency bounds</strong>
              <span>Applied automatically before Claude or Antigravity drafts</span>
            </div>
            <div class="ios-toggle" aria-hidden="true"></div>
          </div>
          <div class="voice-row">
            <div>
              <strong>Preserve RFC 2119 keywords (MUST / SHOULD / MAY)</strong>
              <span>Enforced in Always Preserve rules</span>
            </div>
            <div class="ios-toggle" aria-hidden="true"></div>
          </div>
          <div class="voice-row">
            <div>
              <strong>Avoid passive voice in rollout &amp; migration steps</strong>
              <span>Distilled automatically from your inline taste notes</span>
            </div>
            <div class="ios-toggle" aria-hidden="true"></div>
          </div>
          <div class="voice-row">
            <div>
              <strong>Team override · .readout/voice.md</strong>
              <span>Layers repository style rules on top of personal defaults</span>
            </div>
            <div class="ios-toggle" aria-hidden="true"></div>
          </div>
        </div>
      </div>
    `:`
    <div>
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;">
        <div>
          <div style="font-size:17px;font-weight:700;letter-spacing:-0.02em;">Slop, Voice &amp; Clarity Scorecard</div>
          <div style="font-size:13.5px;color:var(--ink-muted);">Computed deterministically offline (&lt;5 ms) after every pass</div>
        </div>
        <span class="delta-pill">5 / 5 Fidelity Pass</span>
      </div>
      <table class="score-table">
        <thead>
          <tr>
            <th>Metric</th>
            <th>Before</th>
            <th>After</th>
            <th>Change</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Voice Directness</strong> (0–100)</td>
            <td>46.0</td>
            <td>85.0</td>
            <td><span class="delta-pill">+84.8%</span></td>
          </tr>
          <tr>
            <td><strong>Prose Slop Score</strong></td>
            <td>3.85</td>
            <td>0.95</td>
            <td><span class="delta-pill">-75.3%</span></td>
          </tr>
          <tr>
            <td><strong>Long Sentences</strong> (&gt;32w)</td>
            <td>11</td>
            <td>2</td>
            <td><span class="delta-pill">-81.8%</span></td>
          </tr>
          <tr>
            <td><strong>Wordy Phrases</strong></td>
            <td>13</td>
            <td>1</td>
            <td><span class="delta-pill">-92.3%</span></td>
          </tr>
          <tr>
            <td><strong>Bold-Leadin Bullets</strong></td>
            <td>16</td>
            <td>3</td>
            <td><span class="delta-pill">-81.3%</span></td>
          </tr>
          <tr>
            <td><strong>AI Hedges &amp; Buzzwords</strong></td>
            <td>16</td>
            <td>1</td>
            <td><span class="delta-pill">-93.8%</span></td>
          </tr>
        </tbody>
      </table>
    </div>
  `}function D(){const e=L[a.showcaseStep];return`
    <div class="horizon-stage">
      <div class="stage-window">
        <div class="ro-toolbar">
          <div class="ro-toolbar-left">
            <span class="ro-brand">
              ${b(18,"#0038FF")}
              <span>readout</span>
            </span>
            <span class="ro-divider" aria-hidden="true"></span>
            <span class="ro-doc-title">${l(e.docTitle)}</span>
            <span class="ro-chat-pill">From chat</span>
          </div>

          <div class="ro-segmented" aria-hidden="true">
            <span class="active">Rendered</span>
            <span>Markdown</span>
            <span>Split</span>
          </div>

          <div class="ro-toolbar-right">
            <span class="ro-chip-btn">${l(e.audience)} ▾</span>
            <span class="ro-chip-btn">${o.gdocs}<span>Google Docs</span></span>
            <span class="ro-chip-btn primary">Full Rewrite</span>
          </div>
        </div>

        <div class="ro-split">
          <div class="ro-doc-pane">
            ${e.renderDoc()}
          </div>
          <div class="ro-inspector">
            <div class="ro-inspector-tabs">
              <span class="ro-inspector-tab ${e.activeTab==="suggestions"?"active":""}">
                Suggestions <span class="ro-tab-count">4</span>
              </span>
              <span class="ro-inspector-tab ${e.activeTab==="rewrite"?"active":""}">
                Full Rewrite
              </span>
              <span class="ro-inspector-tab ${e.activeTab==="voice"?"active":""}">
                My Voice
              </span>
            </div>
            <div class="ro-inspector-body">
              ${e.renderInspector()}
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="step-selector" role="tablist" aria-label="How Readout works">
      ${L.map((t,i)=>`
          <button type="button" class="step-col ${i===a.showcaseStep?"active":""}" data-showcase="${i}">
            <span class="step-col-title">${l(t.title)}</span>
            <span class="step-col-desc">${l(t.desc)}</span>
          </button>
        `).join("")}
    </div>
  `}function j(){const e=document.getElementById("app");e&&(e.innerHTML=`
    <div class="nav-wrap">
      <header class="nav-pill" id="nav-pill">
        <a href="#top" class="brand-link" aria-label="readout home">
          ${b(24,"currentColor")}
          <span>readout</span>
        </a>
        <nav class="nav-links" aria-label="Primary">
          <a href="#install">Install</a>
          <a href="#how-it-works">How it works</a>
          <a href="#inside">Inside Readout</a>
          <a href="#privacy">Privacy</a>
        </nav>
        <div class="nav-actions">
          <a class="btn btn-ghost btn-sm" href="${f}" target="_blank" rel="noopener">GitHub ↗</a>
          <a class="btn btn-primary btn-sm" href="#install">Install plugin</a>
        </div>
      </header>
    </div>

    <aside class="section-rail" id="section-rail" aria-label="Section progress">
      <button type="button" class="rail-dot active" data-jump="#top" aria-label="Overview"></button>
      <button type="button" class="rail-dot" data-jump="#install" aria-label="Install"></button>
      <button type="button" class="rail-dot" data-jump="#how-it-works" aria-label="How it works"></button>
      <button type="button" class="rail-dot" data-jump="#inside" aria-label="Inside Readout"></button>
      <button type="button" class="rail-dot" data-jump="#privacy" aria-label="Privacy"></button>
    </aside>

    <main id="top">
      <!-- 1. Hero (Pompom pure white 2-column split) -->
      <section class="hero" data-section="0">
        <div class="container">
          <div class="hero-grid">
            <div>
              <div class="eyebrow">
                ${b(16,"#0038FF")}
                <span>readout.ai · Plugin for Claude, ChatGPT &amp; Antigravity</span>
              </div>
              <h1 class="hero-title">
                A sharper editor <span class="serif-accent">inside</span> the AI you already use.
              </h1>
              <p class="hero-copy">
                Install Readout in 30 seconds and turn AI drafts, RFCs, papers, and clinical notes into direct, human prose—without touching a single code block, equation, or metric.
              </p>
              <div class="hero-platform-bar">
                <button type="button" class="hero-platform-chip" data-jump-platform="claude">
                  ${o.claude}
                  <span>Claude</span>
                  <span class="arrow">↓</span>
                </button>
                <button type="button" class="hero-platform-chip" data-jump-platform="chatgpt">
                  ${o.chatgpt}
                  <span>ChatGPT</span>
                  <span class="arrow">↓</span>
                </button>
                <button type="button" class="hero-platform-chip" data-jump-platform="antigravity">
                  ${o.antigravity}
                  <span>Antigravity</span>
                  <span class="arrow">↓</span>
                </button>
              </div>
              <div class="hero-cta-row">
                <a class="btn btn-primary" href="#install">Install the plugin</a>
                <a class="btn btn-soft" href="#how-it-works">See how it works</a>
              </div>
              <div class="hero-footnote">
                <span>Hosted live over MCP</span>
                <span class="dot"></span>
                <span>Zero local Python, GPU, or API keys</span>
                <span class="dot"></span>
                <span>MIT open source</span>
              </div>
            </div>

            <div class="hero-stack" aria-label="Example documents polished by Readout">
              <div class="doc-card">
                <div class="doc-card-left">
                  <div class="doc-avatar amber">
                    ${o.doc}
                    <span class="doc-badge-count">3</span>
                  </div>
                  <div class="doc-meta">
                    <div class="doc-title">Cache Invalidation RFC</div>
                    <div class="doc-sub is-amber">3 passages to tighten · 2 Mermaid blocks locked</div>
                  </div>
                </div>
                <span class="doc-pill">Staff SWEs</span>
              </div>

              <div class="doc-card">
                <div class="doc-card-left">
                  <div class="doc-avatar blue">${o.spark}</div>
                  <div class="doc-meta">
                    <div class="doc-title">NeurIPS Rebuttal — Section 4</div>
                    <div class="doc-sub is-blue">Voice directness +85% · LaTeX &amp; citations intact</div>
                  </div>
                </div>
                <span class="doc-pill">PhD Eng</span>
              </div>

              <div class="doc-card">
                <div class="doc-card-left">
                  <div class="doc-avatar emerald">${o.shield}</div>
                  <div class="doc-meta">
                    <div class="doc-title">Q3 Roadmap Executive Memo</div>
                    <div class="doc-sub is-emerald">Full Rewrite accepted · Slop 3.85 → 0.95</div>
                  </div>
                </div>
                <span class="doc-pill">Leadership</span>
              </div>

              <div class="doc-card">
                <div class="doc-card-left">
                  <div class="doc-avatar slate">${o.feather}</div>
                  <div class="doc-meta">
                    <div class="doc-title">My Voice (voice.md)</div>
                    <div class="doc-sub">12 style rules synced across Claude &amp; Antigravity</div>
                  </div>
                </div>
                <span class="doc-pill">Local file</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- 2. Install Instructions (Claude, ChatGPT, Antigravity) -->
      <section class="install-section" id="install" data-section="1">
        <div class="container">
          <div class="install-header">
            <div>
              <div class="eyebrow">Install as a plugin</div>
              <h2 class="section-heading">Up and running in 30 seconds.</h2>
              <p class="section-lead">
                Pick your platform below. Every plugin connects directly to Readout's hosted Streamable HTTP MCP server—nothing to self-host, compile, or configure.
              </p>
            </div>
            <div class="mcp-url-pill" title="Hosted Readout MCP endpoint">
              <span class="status-dot" aria-hidden="true"></span>
              <code>${h}</code>
              <button type="button" class="copy-mini" data-copy="${h}">
                ${o.copy}<span>Copy URL</span>
              </button>
            </div>
          </div>

          <div class="platform-tabs" role="tablist" aria-label="Choose your platform">
            <button type="button" class="platform-tab ${a.platform==="claude"?"active":""}" data-platform="claude">
              <div class="platform-icon">${o.claude}</div>
              <div>
                <span class="platform-tab-name">Claude</span>
                <span class="platform-tab-sub">Claude Code, Claude.ai &amp; Desktop</span>
              </div>
            </button>

            <button type="button" class="platform-tab ${a.platform==="chatgpt"?"active":""}" data-platform="chatgpt">
              <div class="platform-icon">${o.chatgpt}</div>
              <div>
                <span class="platform-tab-name">ChatGPT</span>
                <span class="platform-tab-sub">ChatGPT Apps &amp; OpenAI Codex</span>
              </div>
            </button>

            <button type="button" class="platform-tab ${a.platform==="antigravity"?"active":""}" data-platform="antigravity">
              <div class="platform-icon">${o.antigravity}</div>
              <div>
                <span class="platform-tab-name">Antigravity</span>
                <span class="platform-tab-sub">Plugin &amp; skill for Antigravity</span>
              </div>
            </button>
          </div>

          <div class="install-card" id="install-card">
            ${F()}
          </div>

          <div class="universal-strip">
            <div class="universal-strip-left">
              <strong>Using multiple tools or Cursor?</strong>
              <span>Auto-detects Antigravity, Claude Code, Claude Desktop, Codex, and Cursor in one command.</span>
            </div>
            <div class="universal-cmd">
              <code>curl -fsSL ${y} | bash</code>
              <button type="button" class="copy-mini" data-copy="curl -fsSL ${y} | bash">
                ${o.copy}<span>Copy</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- 3. How It Works (Trajectory pastel horizon frame + floating terminal + 4-step strip) -->
      <section class="showcase-section" id="how-it-works" data-section="2">
        <div class="container">
          <div class="showcase-head">
            <div>
              <div class="eyebrow">How it works</div>
              <h2 class="section-heading">The easiest way to de-slop a draft.</h2>
            </div>
            <p class="section-lead">
              Keep drafting in chat. When a doc needs teeth, Readout opens inline inside your host with two fine-tuned Inkling-2-Mini LoRAs and a strict fidelity gate.
            </p>
          </div>

          <div id="showcase-mount">
            ${D()}
          </div>
        </div>
      </section>

      <!-- 4. Inside Readout (Pompom 3-card switcher + elevated visual panel) -->
      <section class="inside-section" id="inside" data-section="3">
        <div class="container">
          <div class="eyebrow">Inside Readout</div>
          <h2 class="section-heading">Calibrated to your readers—and your taste.</h2>
          <p class="section-lead">
            Audience defaults kick in automatically underneath your personal <code>voice.md</code> rules, and every session ends with measurable proof of what got tighter.
          </p>

          <div class="inside-grid">
            <div class="inside-tabs" role="tablist" aria-label="Inside Readout features">
              <button type="button" class="inside-tab ${a.insideTab==="audiences"?"active":""}" data-inside="audiences">
                <div class="inside-tab-icon">${o.users}</div>
                <div>
                  <div class="inside-tab-title">7 Built-in Audiences</div>
                  <div class="inside-tab-desc">Peer SWEs, staff engineers, leadership, OSS contributors, PhD papers, students, and clinical notes—each with domain invariants locked.</div>
                </div>
              </button>

              <button type="button" class="inside-tab ${a.insideTab==="voice"?"active":""}" data-inside="voice">
                <div class="inside-tab-icon">${o.sliders}</div>
                <div>
                  <div class="inside-tab-title">Personalized voice.md</div>
                  <div class="inside-tab-desc">Stop repeating style rules in every thread. Readout distills your feedback into a human-editable Markdown file read before drafting.</div>
                </div>
              </button>

              <button type="button" class="inside-tab ${a.insideTab==="scorecard"?"active":""}" data-inside="scorecard">
                <div class="inside-tab-icon">${o.chart}</div>
                <div>
                  <div class="inside-tab-title">Slop, Voice &amp; Clarity Scorecard</div>
                  <div class="inside-tab-desc">Exact before/after numbers across voice directness, prose slop, long sentences, wordy phrases, passive voice, and fidelity.</div>
                </div>
              </button>
            </div>

            <div class="inside-panel" id="inside-panel">
              ${E()}
            </div>
          </div>
        </div>
      </section>

      <!-- 5. Dark Governance / Fidelity & Privacy Band (Trajectory light-to-dark shift) -->
      <section class="dark-band" id="privacy" data-section="4">
        <div class="container">
          <div class="dark-pill">Deterministic Fidelity Gate</div>
          <h2 class="section-heading">Your voice, tightened on your terms.</h2>
          <p class="section-lead">
            AI rewrites usually break technical docs by mangling CLI flags, dropping equations, or flattening numbers. Readout treats factual preservation as a hard gate, not a suggestion.
          </p>

          <div class="dark-split">
            <div class="pipeline-card">
              <div class="pipeline-step">
                <div class="pipeline-badge">01</div>
                <div>
                  <h4>Mask structured blocks</h4>
                  <p>Markdown pipe tables, fenced code blocks, and Mermaid diagrams are extracted and masked before inference ever sees them.</p>
                </div>
              </div>
              <div class="pipeline-step">
                <div class="pipeline-badge">02</div>
                <div>
                  <h4>Dual public LoRA race</h4>
                  <p><strong>Full Rewrite</strong> (<code>ai_deslop_rpo</code>) and <strong>Light Edit</strong> (<code>v3_champion_rpo</code>) run in parallel on permanent public Inkling-2-Mini weights.</p>
                </div>
              </div>
              <div class="pipeline-step">
                <div class="pipeline-badge">03</div>
                <div>
                  <h4>Deterministic verify &amp; retry</h4>
                  <p>Code, CLI flags, URLs, LaTeX, citations, clinical units, and heading hierarchy are checked verbatim—auto-retrying on any violation.</p>
                </div>
              </div>
            </div>

            <div class="dark-rows">
              <div class="dark-row">
                <h3>Zero factual drift</h3>
                <p>Held-out evaluations hit 18/18 deterministic pass on AI drafts (slop down from 2.13 to 0.41) and 38/40 pass on dense human RFCs and Swift proposals.</p>
              </div>
              <div class="dark-row">
                <h3>Private, distilled voice memory</h3>
                <p><code>voice.md</code> stores only reusable style rules (like “lead with blast radius”)—never raw private documents, clinical PHI, credentials, or secrets.</p>
              </div>
              <div class="dark-row">
                <h3>Open source &amp; self-hostable</h3>
                <p>Use the live hosted MCP server free with zero setup, or run the 150 MB zero-GPU Docker container on your own infrastructure in one command.</p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>

    <!-- 6. Footer + Trajectory Pastel Horizon Banner -->
    <footer class="footer-top">
      <div class="container">
        <div class="footer-grid">
          <div class="footer-col">
            <div style="display:flex;align-items:center;gap:9px;font-family:var(--font-brand);font-weight:800;font-size:20px;color:#ffffff;margin-bottom:10px;">
              ${b(22,"#FFFFFF")}
              <span>readout</span>
            </div>
            <p style="margin:0;font-size:14.5px;color:var(--dark-muted);max-width:290px;line-height:1.55;">
              De-slop and sharpen technical docs, papers, and memos inside Claude, ChatGPT, and Antigravity.
            </p>
          </div>
          <div class="footer-col">
            <h4>Install</h4>
            <ul>
              <li><a href="#install" data-jump-platform="claude">Claude (Code / Web / Desktop)</a></li>
              <li><a href="#install" data-jump-platform="chatgpt">ChatGPT &amp; Codex</a></li>
              <li><a href="#install" data-jump-platform="antigravity">Antigravity Plugin</a></li>
            </ul>
          </div>
          <div class="footer-col">
            <h4>Product</h4>
            <ul>
              <li><a href="#how-it-works">How it works</a></li>
              <li><a href="#inside">7 Audiences &amp; voice.md</a></li>
              <li><a href="#privacy">Fidelity &amp; Privacy</a></li>
            </ul>
          </div>
          <div class="footer-col">
            <h4>Resources</h4>
            <ul>
              <li><a href="${f}" target="_blank" rel="noopener">GitHub Repository ↗</a></li>
              <li><a href="${f}/releases" target="_blank" rel="noopener">Plugin Releases (v1.2.0) ↗</a></li>
              <li><a href="./privacy.html">Privacy Policy</a></li>
              <li><a href="${f}/blob/main/LICENSE" target="_blank" rel="noopener">MIT License ↗</a></li>
            </ul>
          </div>
        </div>
      </div>
    </footer>

    <div class="footer-horizon">
      <div class="container footer-horizon-inner">
        <div class="footer-meta-bar">
          <span>readout.ai © 2026</span>
          <span>Remote MCP · MIT Open Source · Inkling-2-Mini LoRAs</span>
        </div>
        <div class="footer-wordmark">
          ${b(86,"rgba(255,255,255,0.94)")}
          <span>readout</span>
        </div>
      </div>
    </div>
  `,z())}function x(){document.querySelectorAll(".platform-tab").forEach(t=>{t.classList.toggle("active",t.dataset.platform===a.platform)});const e=document.getElementById("install-card");e&&(e.innerHTML=F())}function B(){const e=document.getElementById("showcase-mount");e&&(e.innerHTML=D())}function M(){document.querySelectorAll(".inside-tab").forEach(t=>{t.classList.toggle("active",t.dataset.inside===a.insideTab)});const e=document.getElementById("inside-panel");e&&(e.innerHTML=E())}async function O(e,t){try{await navigator.clipboard.writeText(e)}catch{const d=document.createElement("textarea");d.value=e,d.style.position="fixed",d.style.opacity="0",document.body.appendChild(d),d.select(),document.execCommand("copy"),d.remove()}const i=t.querySelector("span"),r=i?i.textContent:"";t.classList.add("copied");const s=t.querySelector("svg"),n=s?s.outerHTML:"";s&&(s.outerHTML=o.check),i&&(i.textContent="Copied"),window.setTimeout(()=>{t.classList.remove("copied");const d=t.querySelector("svg");d&&n&&(d.outerHTML=n),i&&r&&(i.textContent=r)},1600)}function z(){document.addEventListener("click",w=>{var A,R;const c=w.target;if(!c)return;const p=c.closest("[data-copy]");if(p){const m=p.dataset.copy??"";O(m,p);return}const u=c.closest("[data-jump-platform]");if(u){w.preventDefault();const m=u.dataset.jumpPlatform;a.platform=m,x(),(A=document.getElementById("install"))==null||A.scrollIntoView({behavior:"smooth"});return}const k=c.closest("[data-platform]");if(k){a.platform=k.dataset.platform,x();return}const C=c.closest("[data-sub]");if(C){a.subVariant[a.platform]=C.dataset.sub,x();return}const $=c.closest("[data-showcase]");if($){a.showcaseStep=Number($.dataset.showcase??0),B();return}const S=c.closest("[data-inside]");if(S){a.insideTab=S.dataset.inside,M();return}const I=c.closest("[data-audience]");if(I){a.audienceIdx=Number(I.dataset.audience??0),M();return}const P=c.closest("[data-jump]");if(P){const m=P.dataset.jump;m&&((R=document.querySelector(m))==null||R.scrollIntoView({behavior:"smooth"}))}});const e=document.getElementById("nav-pill"),t=document.getElementById("section-rail"),i=document.getElementById("privacy"),r=document.querySelector(".footer-top"),s=Array.from(document.querySelectorAll("[data-section]")),n=Array.from(document.querySelectorAll(".rail-dot")),d=()=>{const w=window.scrollY+window.innerHeight*.35;let c=0;if(s.forEach((p,u)=>{p.offsetTop<=w&&(c=u)}),n.forEach((p,u)=>p.classList.toggle("active",u===c)),i&&e&&t){const p=i.getBoundingClientRect().top,u=(r??i).getBoundingClientRect().bottom,k=p<=72&&u>=40,C=p<=window.innerHeight*.5&&u>=window.innerHeight*.5;e.classList.toggle("over-dark",k),t.classList.toggle("over-dark",C)}};window.addEventListener("scroll",d,{passive:!0}),d()}j();
