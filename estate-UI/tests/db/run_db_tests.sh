#!/usr/bin/env bash
# Needs a scratch PostgreSQL (16 recommended) reachable with the standard PG* environment variables.
# NOT live Supabase: auth, storage and vault are stand-ins from standins.sql. Usage: tests/db/run_db_tests.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
DB="ep_phone_auth_test_$$"
createdb "$DB"; trap 'dropdb --if-exists "$DB"' EXIT
export PGDATABASE="$DB"
psql -v ON_ERROR_STOP=1 -q -f tests/db/standins.sql
for f in supabase/migrations/000{1..9}_*.sql; do echo "applying $f"; psql -v ON_ERROR_STOP=1 -q -f "$f"; done
psql -v ON_ERROR_STOP=1 -f tests/db/native_phone_auth_test.sql
