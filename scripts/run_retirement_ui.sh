#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [ ! -d "retirement_buckets/ui/dist" ]; then
  echo "Building Retirement Two-Bucket UI bundle..."
  (cd retirement_buckets/ui && npm run build)
fi

echo "Starting Retirement Two-Bucket Minimum-Capital Planner at http://127.0.0.1:${RB_PORT:-8503}"
exec .venv/bin/python -m retirement_buckets.app
