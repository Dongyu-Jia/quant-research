# Multi-stage production Dockerfile for Track 1 Wealth Management Workbench
# Works directly on Google Cloud Run, Fly.io, Render, Railway, or any Docker VPS.

# Stage 1: Build React + TypeScript + Plotly UI
FROM node:22-slim AS ui-builder
WORKDIR /build/ui
COPY wealth_management/ui/package*.json ./
RUN npm ci --no-audit --no-fund
COPY wealth_management/ui/ ./
RUN npm run build

# Stage 2: Lightweight Python runtime with FastAPI + Quant Libraries + ib_async
FROM python:3.12-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    WM_HOST=0.0.0.0 \
    PORT=8501

WORKDIR /app

# Build tools needed by some scientific wheels if absent
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    curl \
    && rm -rf /var/lib/apt/lists/*

COPY wealth_management/requirements.txt ./wealth_management/requirements.txt
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r wealth_management/requirements.txt

COPY pyproject.toml README.md ./
COPY wealth_management/ ./wealth_management/
# Remove node_modules/source bloat and copy clean built dist from stage 1
RUN rm -rf wealth_management/ui/node_modules wealth_management/ui/dist
COPY --from=ui-builder /build/ui/dist ./wealth_management/ui/dist

# Non-root security user
RUN useradd -m -u 1000 quant && \
    mkdir -p /app/wealth_management/data/cache && \
    chown -R quant:quant /app
USER quant

EXPOSE 8501

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -f http://127.0.0.1:${PORT}/api/health || exit 1

CMD ["python", "-m", "wealth_management.app"]
