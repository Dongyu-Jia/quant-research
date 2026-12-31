#!/usr/bin/env bash
set -euo pipefail

# One-command deployment to Google Cloud Run (managed HTTPS, auto-scaling, zero server ops)
# Prerequisites: `gcloud auth login` and `.env` containing GEMINI_API_KEY + WM_ACCESS_PASSWORD

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

PROJECT_ID="${GOOGLE_CLOUD_PROJECT:-}"
REGION="${GCP_REGION:-us-west1}"
SERVICE_NAME="${CLOUD_RUN_SERVICE:-quant-wealth-workbench}"

if [ -f .env ]; then
  set -a
  source .env
  set +a
fi

if [ -z "${PROJECT_ID}" ]; then
  echo "ERROR: Please set GOOGLE_CLOUD_PROJECT in .env or environment before deploying."
  exit 1
fi

if [ -z "${WM_ACCESS_PASSWORD:-}" ]; then
  echo "ERROR: Please set WM_ACCESS_PASSWORD in .env before deploying to a public Cloud Run URL."
  exit 1
fi

echo "Deploying ${SERVICE_NAME} to Google Cloud Run (project=${PROJECT_ID}, region=${REGION})..."
gcloud run deploy "${SERVICE_NAME}" \
  --source . \
  --project "${PROJECT_ID}" \
  --region "${REGION}" \
  --platform managed \
  --allow-unauthenticated \
  --memory 2Gi \
  --cpu 2 \
  --timeout 180 \
  --min-instances 0 \
  --max-instances 2 \
  --set-env-vars "WM_ACCESS_PASSWORD=${WM_ACCESS_PASSWORD},GEMINI_API_KEY=${GEMINI_API_KEY:-},GEMINI_MODEL=${GEMINI_MODEL:-gemini-3.8-flash},ALPACA_API_KEY=${ALPACA_API_KEY:-},ALPACA_API_SECRET=${ALPACA_API_SECRET:-}"
