#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [ ! -d "wealth_management/ui/dist" ]; then
  echo "Building React UI bundle..."
  (cd wealth_management/ui && npm run build)
fi

echo "Starting Track 1 Wealth Management Workbench at http://127.0.0.1:${WM_PORT:-8501}"
exec .venv/bin/python -m wealth_management.app
