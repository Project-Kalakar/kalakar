#!/usr/bin/env bash
# Create every PostgreSQL database and apply its data-model schema, exactly as plan §B4 says
# and as the suites were run (checklist 0.19).
#
#   bootstrap-pg.sh                 the 13 service databases, then DM-18's six engine databases
#   bootstrap-pg.sh --with-campaign also kalakar_campaign (DM-14): CI and tests only, never
#                                   production (plan §B4.7)
#   bootstrap-pg.sh --only DM-nn    one data model only (DM-14 and DM-18 included), for a
#                                   suite's own fresh server (plan §B8 stage 0 step 6)
#
# Connects as a superuser through libpq's environment: PGHOST, PGPORT, PGUSER (a superuser),
# PGPASSWORD if needed. The schemas need superuser: they create roles and CREATE EXTENSION
# btree_gist (plan §B4.3). Run it against an empty server: it stops at the first error, and a
# database that already exists is an error.
#
# Never edits a schema. Each file is applied as copied (docs/data-model/MANIFEST.md), the
# delivered schema first and then any later version's upgrade (`000N_dm-nn_migration_*.sql`,
# decisions 0094 and 0098); run
# `pnpm manifest:check` first if in doubt. Each psql run's output goes to a log file in
# $KLK_LOG_DIR (default: a new temporary folder); on failure its last lines are shown.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LOG_DIR="${KLK_LOG_DIR:-$(mktemp -d)}"
mkdir -p "$LOG_DIR"

WITH_CAMPAIGN=0
ONLY=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --with-campaign) WITH_CAMPAIGN=1 ;;
    --only)
      [[ "${2:-}" =~ ^DM-[0-9]{2}$ ]] || { echo "--only needs DM-nn" >&2; exit 2; }
      ONLY="${2#DM-}"
      shift
      ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done
[ -z "$ONLY" ] || [ "$ONLY" != 14 ] || WITH_CAMPAIGN=1

# database name (after kalakar_) | service folder | DM number — plan §B4.7, in its order.
SERVICE_DATABASES=(
  "vault|privacy-vault|01"
  "identity|identity|02"
  "ledger|ledger|03"
  "payment|payment|04"
  "artisan|artisan|05"
  "piece|piece|06"
  "provenance|provenance|07"
  "logistics|logistics|08"
  "hub|hub-ops|09"
  "availability|availability|11"
  "order|order|12"
  "corporate|corporate|13"
  "audit|audit|17"
)
if [ "$WITH_CAMPAIGN" = 1 ]; then
  SERVICE_DATABASES+=("campaign|campaign|14")
fi
ENGINE_SCHEMA="engines/_dm-18/migrations/0001_dm-18_schema.sql"

psql_run() { # log-name, then psql arguments
  local log="$LOG_DIR/$1.log"
  shift
  if ! psql -X -q -v ON_ERROR_STOP=1 "$@" >"$log" 2>&1; then
    echo "FAILED: psql $* (log: $log)" >&2
    tail -n 20 "$log" >&2
    exit 1
  fi
}

server="$(psql -X -At -d postgres -c 'SHOW server_version')"
echo "bootstrap-pg: PostgreSQL $server, logs in $LOG_DIR"

# §B4.1: each service database from template0, UTF8, C collation; then its schema as superuser.
for entry in "${SERVICE_DATABASES[@]}"; do
  IFS='|' read -r name folder dm <<<"$entry"
  if [ -n "$ONLY" ] && [ "$dm" != "$ONLY" ]; then continue; fi
  db="kalakar_$name"
  schema="services/$folder/src/infrastructure/migrations/0001_dm-${dm}_schema.sql"
  [ -f "$ROOT/$schema" ] || { echo "missing schema: $schema" >&2; exit 1; }
  psql_run "create-$db" -d postgres \
    -c "CREATE DATABASE $db TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'"
  psql_run "$db" -d "$db" -f "$ROOT/$schema"
  # A later version written beside the delivered one (decision 0094): its upgrade, in order.
  for upgrade in "$ROOT/services/$folder/src/infrastructure/migrations/"0[0-9][0-9][0-9]_dm-"${dm}"_migration_*.sql; do
    [ -f "$upgrade" ] || continue
    psql_run "$db-$(basename "$upgrade" .sql)" -d "$db" -f "$upgrade"
    echo "  ok  $db  $(basename "$upgrade")"
  done
  echo "  ok  $db  DM-$dm"
done

# §B4.2: DM-18 runs against the postgres database; it creates and \connects its six databases.
if [ -z "$ONLY" ] || [ "$ONLY" = 18 ]; then
  [ -f "$ROOT/$ENGINE_SCHEMA" ] || { echo "missing schema: $ENGINE_SCHEMA" >&2; exit 1; }
  psql_run "dm-18-engines" -d postgres -f "$ROOT/$ENGINE_SCHEMA"
  echo "  ok  kalakar_eng_{order,corporate,pricing,promise,payout,commission}  DM-18"
fi

count="$(psql -X -At -d postgres -c "SELECT count(*) FROM pg_database WHERE datname LIKE 'kalakar\_%'")"
echo "bootstrap-pg: done, $count kalakar_ databases"
