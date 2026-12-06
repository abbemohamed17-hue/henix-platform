#!/usr/bin/env bash
# Recreate a local test database: Supabase-like roles + auth stub, then every migration.
# Needs a local Postgres 15+. Default: postgres://postgres@localhost:54322
set -euo pipefail
DB="${1:-henix_test}"
PGURL="${PGURL:-postgres://postgres@localhost:54322}"
cd "$(dirname "$0")/.."
psql "$PGURL/postgres" -q -c "drop database if exists $DB with (force)" -c "create database $DB"
psql "$PGURL/$DB" -q -v ON_ERROR_STOP=1 -f supabase/local/00-bootstrap.sql 2>&1 | grep -v NOTICE || true
for f in supabase/migrations/*.sql; do
  psql "$PGURL/$DB" -q -v ON_ERROR_STOP=1 -f "$f" 2>&1 | grep -v NOTICE || true
done
echo "database $DB ready"
