#!/usr/bin/env bash
# Proves a backup can be restored: dumps a database, restores it into a fresh database and
# compares row counts and the ledger sums. LOCAL ONLY by default; never point RESTORE_URL at production.
set -euo pipefail
SRC="${SOURCE_URL:-postgresql://postgres:postgres@127.0.0.1:55432/postgres}"
ADMIN="${ADMIN_URL:-postgresql://postgres:postgres@127.0.0.1:55432/postgres}"
case "$ADMIN" in *127.0.0.1*|*localhost*) ;; *) echo "restore target must be local"; exit 1;; esac
DUMP="$(mktemp -d)/henix.dump"; TARGET=henix_restore_check
# pg_dump must not be older than the server: use the database container's own tools when given
PGD="pg_dump"; PGR="pg_restore"
if [ -n "${DB_CONTAINER:-}" ]; then PGD="docker exec -i $DB_CONTAINER pg_dump"; PGR="docker exec -i $DB_CONTAINER pg_restore"; SRC_IN="${SOURCE_IN:-postgresql://postgres:postgres@127.0.0.1:5432/postgres}"; else SRC_IN="$SRC"; fi
start=$(date +%s)
$PGD "$SRC_IN" -Fc --no-owner --schema=public --schema=auth --schema=storage > "$DUMP"
psql "$ADMIN" -qc "drop database if exists $TARGET" -c "create database $TARGET"
RESTORE="${ADMIN%/*}/$TARGET"
# a Supabase project already has these; a bare restore target needs them before the dump goes in
psql "$RESTORE" -qc "create schema if not exists extensions" -c "create extension if not exists pgcrypto with schema extensions" -c 'create extension if not exists "uuid-ossp" with schema extensions' -c "create extension if not exists pg_trgm with schema extensions" 2>/dev/null || true
# roles (anon, authenticated, service_role, supabase_*) exist cluster-wide, so grants restore as well
RESTORE_IN="${SRC_IN%/*}/$TARGET"
$PGR -d "$RESTORE_IN" --no-owner < "$DUMP" 2> /tmp/restore.err || true
q="select concat_ws(' ', (select count(*) from stock_moves), (select coalesce(sum(qty_bags),0) from stock_moves), (select count(*) from orders), (select count(*) from invoices), (select coalesce(sum(amount_minor),0) from customer_payments), (select count(*) from audit_log), (select count(*) from auth.users), (select count(*) from pg_policies where schemaname='public'), (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'))"
a=$(psql "$SRC" -Atc "$q"); b=$(psql "$RESTORE" -Atc "$q")
echo "source:   $a"; echo "restored: $b"; echo "dump size: $(du -h "$DUMP" | cut -f1), seconds: $(( $(date +%s) - start ))"
echo "restore errors: $(grep -c 'error:' /tmp/restore.err || true) (details in /tmp/restore.err)"
psql "$ADMIN" -qc "drop database $TARGET"
[ "$a" = "$b" ] && echo "RESTORE OK: counts, ledger sum, payments, audit, users and policies match" || { echo "RESTORE MISMATCH"; exit 1; }
