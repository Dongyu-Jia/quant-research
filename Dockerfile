# Multi-stage unified production Dockerfile for 「复利方舟」 (Compounding Ark)
# Serves all 3 apps under ONE domain & port:
#   /             → 财富管理工作台 (Wealth Management)
#   /retirement/  → 退休管理专业版 (Retirement Buckets Workbench)
#   /mobile/      → 退休护照 H5 (Viral Mobile Passport)
# Compatible with Cloudflare Containers (Workers Builds), Cloud Run, Fly.io, Render, Railway.

# Stage 1: Build all 3 Vite + React + TypeScript frontends
FROM node:22-slim AS ui-builder

WORKDIR /build/wealth_ui
COPY wealth_management/ui/package*.json ./
RUN npm ci --no-audit --no-fund
COPY wealth_management/ui/ ./
RUN npm run build

WORKDIR /build/retirement_ui
COPY retirement_buckets/ui/package*.json ./
RUN npm ci --no-audit --no-fund
COPY retirement_buckets/ui/ ./
RUN npm run build

WORKDIR /build/mobile_ui
COPY retirement_buckets/mobile_ui/package*.json ./
RUN npm ci --no-audit --no-fund
COPY retirement_buckets/mobile_ui/ ./
RUN npm run build

# Stage 2: Lightweight Python 3.12 runtime with FastAPI + Quant Libraries
FROM python:3.12-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    WM_HOST=0.0.0.0 \
    PORT=8501

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    curl \
    && rm -rf /var/lib/apt/lists/*

COPY wealth_management/requirements.txt ./wealth_management/requirements.txt
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r wealth_management/requirements.txt

COPY pyproject.toml README.md ./
COPY wealth_management/ ./wealth_management/
COPY retirement_buckets/ ./retirement_buckets/

# Replace source UI folders with lean production dist bundles
RUN rm -rf \
    wealth_management/ui/node_modules wealth_management/ui/dist \
    retirement_buckets/ui/node_modules retirement_buckets/ui/dist \
    retirement_buckets/mobile_ui/node_modules retirement_buckets/mobile_ui/dist \
    retirement_buckets/mobile_ui/.cloudflare

COPY --from=ui-builder /build/wealth_ui/dist ./wealth_management/ui/dist
COPY --from=ui-builder /build/retirement_ui/dist ./retirement_buckets/ui/dist
COPY --from=ui-builder /build/mobile_ui/dist ./retirement_buckets/mobile_ui/dist

# Non-root security user
RUN useradd -m -u 1000 quant && \
    mkdir -p /app/wealth_management/data/cache /app/retirement_buckets/data/cache && \
    chown -R quant:quant /app
USER quant

EXPOSE 8501

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -f http://127.0.0.1:${PORT}/api/health || exit 1

CMD ["python", "-m", "wealth_management.app"]
