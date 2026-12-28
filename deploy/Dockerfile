# syntax=docker/dockerfile:1

# Stage 1: Build single-file Readout UI bundle
FROM node:22-alpine AS ui-builder
WORKDIR /build/studio_ui
ENV NODE_OPTIONS="--max-old-space-size=1536"
COPY studio_ui/package.json studio_ui/package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi
COPY studio_ui/ ./
RUN npm run build && (cp dist/readout.html dist/app.html 2>/dev/null || cp dist/index.html dist/app.html)

# Stage 2: Minimal Python 3.13 runtime for FastAPI + Streamable HTTP MCP + OAI Tinker backend
FROM python:3.13-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8080 \
    READOUT_BACKEND=oai \
    READOUT_RPM=30 \
    READOUT_APP_HTML=/app/studio_ui/dist/readout.html \
    READOUT_DATA_DIR=/tmp/readout-data

WORKDIR /app

COPY pyproject.toml ./
COPY deploy/README.md ./deploy/README.md
COPY serving/ ./serving/
COPY mcp_server/ ./mcp_server/
COPY specs/routed_mcp_server.md ./specs/routed_mcp_server.md
COPY --from=ui-builder /build/studio_ui/dist/app.html ./studio_ui/dist/readout.html

RUN pip install --no-cache-dir --upgrade pip \
    && pip install --no-cache-dir .

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:' + __import__('os').environ.get('PORT', '8080') + '/healthz', timeout=3)"

CMD ["sh", "-c", "uvicorn serving.web_app:app --host 0.0.0.0 --port ${PORT:-8080}"]
