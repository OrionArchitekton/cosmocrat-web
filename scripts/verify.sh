#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# Deterministic verification entrypoint for the nightly runner.
# Cosmocrat Web - Next.js application

export SITE_ENV="${SITE_ENV:-staging}"
if [ "$SITE_ENV" != "production" ] && [ -z "${NEXT_PUBLIC_SITE_URL:-}" ]; then
  export NEXT_PUBLIC_SITE_URL="http://127.0.0.1:3000"
fi

npm ci --no-audit --no-fund
npm run typecheck
npm run lint
npm test
npm run build
npm run size
