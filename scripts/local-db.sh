#!/usr/bin/env bash
# Recreate a local test database: Supabase-like roles + auth stub, then every migration.
# Needs a local Postgres 15+. Default: postgres://postgres@localhost:54322
set -euo pipefail
DB="${1:-henix_test}"
PGURL="${PGURL:-postgres://postgres@localhost:54322}"
cd "$(dirname "$0")/.."
psql "$PGURL/postgres" -q -c "drop database if exists $DB with (force)" -c "create database $DB"
# a failing migration must fail the run (the old "| grep || true" hid errors)
run() { local out rc=0; out=$(psql "$PGURL/$DB" -q -v ON_ERROR_STOP=1 -f "$1" 2>&1) || rc=$?; grep -v NOTICE <<< "$out" || true; [ $rc -eq 0 ] || { echo "FAILED: $1"; exit 1; }; }
run supabase/local/00-bootstrap.sql
for f in supabase/migrations/*.sql; do run "$f"; done
echo "database $DB ready"
