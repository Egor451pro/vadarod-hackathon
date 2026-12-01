#!/usr/bin/env bash
set -euo pipefail

# Usage: API_DOMAIN=example.com ./scripts/deploy-vps.sh
# Run on the VPS from the repo root (branch test).

if [[ -z "${API_DOMAIN:-}" ]]; then
  echo "API_DOMAIN is required" >&2
  exit 1
fi

if [[ ! -f .env ]]; then
  echo ".env missing — copy .env.example and fill secrets" >&2
  exit 1
fi

docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml exec -T api npx tsx src/db/migrate.ts
docker compose -f docker-compose.prod.yml exec -T api npx tsx src/db/seed.ts
SMOKE_BASE_URL="https://${API_DOMAIN}" node scripts/smoke.mjs
