#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [ ! -d "wealth_management/ui/dist" ]; then
  echo "Building Wealth Growth UI bundle..."
  (cd wealth_management/ui && npm run build)
fi

if [ ! -d "retirement_buckets/ui/dist" ]; then
  echo "Building Retirement Forever UI bundle..."
  (cd retirement_buckets/ui && npm run build)
fi

echo "Starting Unified Compounding Ark Suite (财富增厚 × 退休永续) at http://127.0.0.1:${WM_PORT:-8501}"
exec .venv/bin/python -m wealth_management.app
