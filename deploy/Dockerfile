# syntax=docker/dockerfile:1

# Single-stage minimal Python 3.13 runtime for FastAPI + Streamable HTTP MCP + OAI Tinker backend.
# Ships the CI-verified single-file Readout UI bundle (serving/assets/readout.html) so Render
# deploys finish in ~20s without Node/Vite OOM pressure on free-tier build hosts.
FROM python:3.13-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080 \
    READOUT_BACKEND=oai \
    READOUT_RPM=20 \
    READOUT_GLOBAL_RPM=180 \
    READOUT_MAX_UPSTREAM_CONCURRENCY=12 \
    READOUT_PREFETCH_LIMIT=1 \
    READOUT_APP_HTML=/app/studio_ui/dist/readout.html \
    READOUT_DATA_DIR=/var/data/readout

WORKDIR /app

COPY pyproject.toml ./
COPY deploy/README.md ./deploy/README.md
COPY serving/ ./serving/
COPY mcp_server/ ./mcp_server/
COPY specs/routed_mcp_server.md ./specs/routed_mcp_server.md
COPY serving/assets/readout.html ./studio_ui/dist/readout.html

RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir .

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:' + __import__('os').environ.get('PORT', '8080') + '/healthz', timeout=3)"

CMD ["sh", "-c", "uvicorn serving.web_app:app --host 0.0.0.0 --port ${PORT:-8080} --timeout-keep-alive 75 --backlog 2048 --limit-concurrency 128 --proxy-headers --forwarded-allow-ips='*'"]
