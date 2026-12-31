# Deploying Readout & MCP Server

- **Live Hosted Web App:** [https://readout-mcp.onrender.com](https://readout-mcp.onrender.com)
- **Live Hosted MCP Endpoint:** `https://readout-mcp.onrender.com/mcp`
- **Repository:** [https://github.com/pranavc28/readout](https://github.com/pranavc28/readout)

Readout serves three surfaces from one lightweight Python container (zero heavy ML/GPU dependencies; calls published public Tinker LoRA adapters via Tinker's OpenAI-compatible HTTP API):

- **Interactive Web App:** `GET /` (single-file bundle, supports server key or BYOK `X-Tinker-API-Key`)
- **REST API:** `/api/status`, `/api/sample`, `/api/inspect`, `/api/check-fidelity`, `/api/scorecard`, `/api/polish-selection`, `/api/polish-document`, `/api/draft`
- **Remote Streamable HTTP MCP Server:** `POST /mcp` (connects Antigravity, Claude Code, Cursor, or any MCP Apps host directly over HTTPS)

---

## Published Tinker Adapters

Both LoRA checkpoints are published (`public=True`, `expires_at=None`) on `thinkingmachines/Inkling-2-Mini:peft:65536:free`:

- **Full Rewrite** (`ai_deslop`): `tinker://2f7714a8-6223-5bf6-838e-303c35a6d4f5:train:0/sampler_weights/ai_deslop_rpo-final-sampler` — Cuts AI filler, pitch-deck framing, and bullet soup for direct voice.
- **Light Edit** (`v3_champion`): `tinker://76d23482-dc8f-52d8-bd0b-8501b84cf4d1:train:0/sampler_weights/v3_champion_rpo-final-sampler` — Refines clarity and flow while preserving your structure and phrasing.

---

## 1. Local Docker (1 Command)

Run from the repository root:

```bash
docker build -f deploy/Dockerfile -t readout .
docker run --rm -p 8080:8080 -e TINKER_API_KEY="$TINKER_API_KEY" readout
```

Open `http://localhost:8080` in your browser, or point an HTTP MCP client at `http://localhost:8080/mcp`.

> Leave `TINKER_API_KEY` unset to run in **BYOK-only** mode where visitors enter their own Tinker key in the Readout web UI (`X-Tinker-API-Key` header).

---

## 2. Fly.io

```bash
fly launch --config deploy/fly.toml --dockerfile deploy/Dockerfile --no-deploy
fly secrets set TINKER_API_KEY="$TINKER_API_KEY"
fly deploy --config deploy/fly.toml --dockerfile deploy/Dockerfile
```

---

## 3. Google Cloud Run

```bash
gcloud run deploy readout \
  --source . \
  --region us-west1 \
  --allow-unauthenticated \
  --set-env-vars "READOUT_BACKEND=oai,READOUT_RPM=30" \
  --set-secrets "TINKER_API_KEY=TINKER_API_KEY:latest"
```

*(If deploying with Cloud Build directly from `deploy/Dockerfile`, submit via `gcloud builds submit --tag gcr.io/$PROJECT_ID/readout -f deploy/Dockerfile .` and pass `--image` to `gcloud run deploy`.)*

---

## 4. Render (Active Production Deployment)

Production is deployed on Render at [https://readout-mcp.onrender.com](https://readout-mcp.onrender.com) (`https://readout-mcp.onrender.com/mcp`).

1. Push [https://github.com/pranavc28/readout](https://github.com/pranavc28/readout) (or your fork) to GitHub.
2. Open Render Dashboard -> **New** -> **Blueprint** (auto-detects root `render.yaml`, or select `deploy/render.yaml`).
3. Set `TINKER_API_KEY` in the Render environment settings for zero-key public access (or leave blank for BYOK mode).

---

## 5. Connecting MCP Hosts

### Hosted Streamable HTTP (Antigravity / Claude Code / Cursor / Codex / ChatGPT / Claude.ai)

```json
{
  "mcpServers": {
    "readout": {
      "type": "http",
      "url": "https://readout-mcp.onrender.com/mcp"
    }
  }
}
```

- **Claude Code CLI:** `claude mcp add --transport http --scope user readout https://readout-mcp.onrender.com/mcp`
- **Codex CLI:** `codex mcp add readout --url https://readout-mcp.onrender.com/mcp`
- **Antigravity Plugin (`mcp_config.json`):** `{"mcpServers": {"app": {"url": "https://readout-mcp.onrender.com/mcp"}}}`
- **Claude Desktop / Claude.ai / ChatGPT:** Add `https://readout-mcp.onrender.com/mcp` directly in Connectors/Apps (or via `npx -y mcp-remote https://readout-mcp.onrender.com/mcp`).

---

## Environment Variables

All `READOUT_*` variables fall back to legacy `DOC_POLISH_*` equivalents if unset.

| Variable | Default | Purpose |
|---|---|---|
| `TINKER_API_KEY` | *(optional)* | Server-side Tinker API key (falls back to `~/.tinker/credentials.json` locally or BYOK `X-Tinker-API-Key` over HTTP) |
| `READOUT_BACKEND` | `oai` | `oai` (portable Tinker OpenAI-compatible HTTP API) or `sdk` (local `tinker.ServiceClient`) |
| `TINKER_OAI_BASE_URL` | `https://tinker.thinkingmachines.dev/services/tinker-prod/oai/api/v1` | Tinker OpenAI-compatible API base URL |
| `READOUT_RPM` | `30` | Per-IP requests/minute rate limit for inference routes (`0` disables) |
| `READOUT_EXTRA_MODELS` | *(empty: off)* | Extra models that suggest edits when `polish_selection` runs with `mode="all_models"`. Use `all`, or a comma-separated list of `inkling_2_small`, `inkling_small`, `inkling_2_mini`, `v3_champion_gspo`, `human_rfc`, `v2_champion`. Each adds at least one upstream call per passage; `inkling_2_small` and `inkling_small` are billed to the key in use, and the trained checkpoints must be published before other keys can call them. |
| `READOUT_APP_HTML` | `studio_ui/dist/readout.html` | Override path to single-file Readout UI HTML bundle (falls back to `studio_ui/dist/studio.html`) |
| `READOUT_DATA_DIR` | *(in-memory only)* | Directory for persisting saved drafts (`<dir>/drafts/*.json`) |
| `READOUT_DEV` | `0` | Set `1` to re-read the Readout HTML bundle on every `GET /` request |
| `READOUT_REPO` | `https://github.com/pranavc28/readout` | Repository URL reported by `/api/status` and `readout://status` |
