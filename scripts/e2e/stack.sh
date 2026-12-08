#!/usr/bin/env bash
# Starts a throwaway local Supabase stack with this repo's migrations and seed, for the end-to-end
# test and the attack scripts. Writes .env.e2e with the local URL and keys. LOCAL ONLY.
# Usage: scripts/e2e/stack.sh [scratch-dir]
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"; DIR="${1:-/tmp/henix-stack}"
rm -rf "$DIR"; mkdir -p "$DIR"; cd "$DIR"
npx --yes supabase@latest init --force >/dev/null
mkdir -p supabase/migrations
# the CLI only runs files named <digits>_name.sql: 0031_x -> 003100_x, 0031b_x -> 003101_x
for f in "$REPO"/supabase/migrations/*.sql; do
  b=$(basename "$f"); n=${b%%_*}; rest=${b#*_}
  case "$n" in *[a-z]) v=$(printf '%04d%02d' "$((10#${n%?}))" "$(( $(printf '%d' "'${n: -1}") - 96 ))");; *) v=$(printf '%04d00' "$((10#$n))");; esac
  cp "$f" "supabase/migrations/${v}_${rest}"
done
cp "$REPO/supabase/seed.sql" supabase/seed.sql
npx --yes supabase@latest start -x studio,realtime,imgproxy,edge-runtime,logflare,vector,supavisor,mailpit,postgres-meta
npx --yes supabase@latest status -o env > status.env
set -a; . ./status.env; set +a
cat > "$REPO/.env.e2e" <<ENV
NEXT_PUBLIC_SUPABASE_URL=$API_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY=$ANON_KEY
SUPABASE_SERVICE_ROLE_KEY=$SERVICE_ROLE_KEY
SUPABASE_URL=$API_URL
SERVICE_KEY=$SERVICE_ROLE_KEY
DB_URL=$DB_URL
NEXT_PUBLIC_APP_URL=http://localhost:3000
PDF_LINK_SECRET=e2e-only-$(date +%s)-not-a-real-secret
ENV
echo "stack ready: $API_URL, database $DB_URL"
