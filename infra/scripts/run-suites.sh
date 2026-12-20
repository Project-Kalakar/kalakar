#!/usr/bin/env bash
# Run data-model behavioural suites, each in its own fresh container, exactly as the suites
# expect (checklist 0.26, 0.28; plan §B8 stage 0 step 6).
#
#   run-suites.sh --out DIR [--clock-ahead] [--jobs N] (DM-nn ... | --pg | --mongo | --all)
#
#   --out DIR       raw output of each suite goes to DIR/<suite>.txt (DM-17's Merkle verifier to
#                   DIR/DM-17-merkle.txt); setup logs to DIR/<suite>.setup.txt; one line per
#                   suite in DIR/runs.txt. Judge them with infra/tools/read-suite-results.mjs.
#   --clock-ahead   the clock one year ahead (FAKETIME=+365d), to prove no fixture is
#                   date-bound. PostgreSQL: the server and every client. MongoDB: both legacy
#                   shells, which supply every date the suites use; mongod cannot be shifted
#                   (it hangs under libfaketime). The offset is measured, and a run whose clock
#                   is not where it was asked to be fails.
#   --jobs N        suites run side by side (default 4).
#
# PostgreSQL: kalakar-test/postgres:16.16, socket /tmp, port 5433, password-less superuser and
# app logins (trust), as the suites need; only the suite's own schema is applied
# (bootstrap-pg.sh --only). MongoDB: bootstrap-mongo.sh (8.0 replica set on 27018, root/rootpw,
# 4.4 shell for the schema, 3.6 shell for the suite). The images come from
# build-test-images.sh. No container publishes a port. Files are never edited.
#
# Exit status: 0 when every suite ran to its end (whatever it reported), otherwise the first
# failing worker's status (including 124 for timeout), or 128 + signal on cancellation.
set -uo pipefail
export MSYS_NO_PATHCONV=1

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ROOT_MOUNT="$( (cd "$ROOT" && pwd -W) 2>/dev/null || printf '%s' "$ROOT")"
source "$ROOT/infra/scripts/test-containers.sh"
unset launch
PG_IMAGE="kalakar-test/postgres:16.16"
FAKETIME_LIB="/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1"
OFFSET="+365d"
OFFSET_DAYS=365

PG_SUITES=(DM-00 DM-01 DM-02 DM-03 DM-04 DM-05 DM-06 DM-07 DM-08 DM-09 DM-11 DM-12 DM-13 DM-14 DM-17 DM-18)
MONGO_SUITES=(DM-10 DM-15 DM-16)

OUT="" CLOCK=0 JOBS=4 SUITES=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --out) OUT="$2"; shift ;;
    --clock-ahead) CLOCK=1 ;;
    --jobs) JOBS="$2"; shift ;;
    --pg) SUITES+=("${PG_SUITES[@]}") ;;
    --mongo) SUITES+=("${MONGO_SUITES[@]}") ;;
    --all) SUITES+=("${PG_SUITES[@]}" "${MONGO_SUITES[@]}") ;;
    DM-[0-9][0-9]) SUITES+=("$1") ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done
[ -n "$OUT" ] && [ "${#SUITES[@]}" -gt 0 ] || { sed -n '2,/^set -uo/p' "$0" | sed '$d;s/^# \{0,1\}//' >&2; exit 2; }
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
: >"$OUT/runs.txt"

# kalakar_<db> and the suite file for each PostgreSQL data model (as bootstrap-pg.sh).
pg_target() { # DM-nn -> "database|suite path"
  case "$1" in
    DM-00) echo "kalakar_switch_test|packages/flags/tests/integration/DM-00_switch_primitive.sql" ;;
    DM-01) echo "kalakar_vault|services/privacy-vault/tests/integration/DM-01_behavioural_tests.sql" ;;
    DM-02) echo "kalakar_identity|services/identity/tests/integration/DM-02_behavioural_tests.sql" ;;
    DM-03) echo "kalakar_ledger|services/ledger/tests/integration/DM-03_behavioural_tests.sql" ;;
    DM-04) echo "kalakar_payment|services/payment/tests/integration/DM-04_behavioural_tests.sql" ;;
    DM-05) echo "kalakar_artisan|services/artisan/tests/integration/DM-05_behavioural_tests.sql" ;;
    DM-06) echo "kalakar_piece|services/piece/tests/integration/DM-06_behavioural_tests.sql" ;;
    DM-07) echo "kalakar_provenance|services/provenance/tests/integration/DM-07_behavioural_tests.sql" ;;
    DM-08) echo "kalakar_logistics|services/logistics/tests/integration/DM-08_behavioural_tests.sql" ;;
    DM-09) echo "kalakar_hub|services/hub-ops/tests/integration/DM-09_behavioural_tests.sql" ;;
    DM-11) echo "kalakar_availability|services/availability/tests/integration/DM-11_behavioural_tests.sql" ;;
    DM-12) echo "kalakar_order|services/order/tests/integration/DM-12_behavioural_tests.sql" ;;
    DM-13) echo "kalakar_corporate|services/corporate/tests/integration/DM-13_behavioural_tests.sql" ;;
    DM-14) echo "kalakar_campaign|services/campaign/tests/integration/DM-14_behavioural_tests.sql" ;;
    DM-17) echo "kalakar_audit|services/audit/tests/integration/DM-17_behavioural_tests.sql" ;;
    DM-18) echo "postgres|engines/_dm-18/tests/integration/DM-18_behavioural_tests.sql" ;;
    *) return 1 ;;
  esac
}

# Days between two epoch-second values, rounded.
days_between() { echo $(((($2 - $1) + 43200) / 86400)); }

clock_ok() { # measured days
  if [ "$CLOCK" = 1 ]; then [ "$1" = "$OFFSET_DAYS" ]; else [ "$1" = 0 ]; fi
}

run_pg() {
  local dm="$1" name target db suite start t0 days
  name="klk-suite-$KLK_TEST_OWNER"
  target="$(pg_target "$dm")"
  db="${target%%|*}"
  suite="${target#*|}"
  local -a env=(-e POSTGRES_HOST_AUTH_METHOD=trust)
  # FAKETIME_DISABLE_SHM: the image's entrypoint switches from root to postgres, and the second
  # user cannot open the first one's libfaketime semaphore.
  [ "$CLOCK" = 1 ] && env+=(-e "LD_PRELOAD=$FAKETIME_LIB" -e "FAKETIME=$OFFSET"
    -e FAKETIME_DONT_FAKE_MONOTONIC=1 -e FAKETIME_DISABLE_SHM=1)
  t0=$(date +%s)
  name=$(docker run -d --rm --name "$name" --label kalakar.test=suite --label "kalakar.owner=$KLK_TEST_OWNER" \
    --tmpfs /var/lib/postgresql/data --entrypoint bash "${env[@]}" \
    -v "$ROOT_MOUNT:/repo:ro" "$PG_IMAGE" \
    -c '(sleep 3600; kill -TERM 1) & exec docker-entrypoint.sh postgres -c port=5433 -c unix_socket_directories=/tmp,/var/run/postgresql') || return $?
  docker logs -f "$name" >"$OUT/$dm.server.txt" 2>&1 &
  local -a ex=(docker exec -e PGHOST=/tmp -e PGPORT=5433 -e PGUSER=postgres -w /repo "$name")
  local i ready=0
  for i in $(seq 1 120); do # PID 1 is postgres only once the image's first-run setup is over
    docker container inspect "$name" >/dev/null || return 1
    if [ "$(docker exec "$name" cat /proc/1/comm 2>/dev/null)" = postgres ] &&
      "${ex[@]}" psql -X -At -d postgres -c 'SELECT 1' >/dev/null 2>&1; then ready=1; break; fi
    sleep 1
  done
  [ "$ready" = 1 ] || { docker logs "$name" >"$OUT/$dm.setup.txt" 2>&1; return 1; }

  start="$("${ex[@]}" psql -X -At -d postgres -c 'SELECT extract(epoch FROM now())::bigint')" || return $?
  days="$(days_between "$(date +%s)" "$start")"
  if ! clock_ok "$days"; then
    echo "clock is ${days} days off, expected $([ "$CLOCK" = 1 ] && echo "$OFFSET_DAYS" || echo 0)" >"$OUT/$dm.setup.txt"
    return 1
  fi

  if [ "$dm" = DM-00 ]; then # an empty database, created as §B4 creates every database
    "${ex[@]}" psql -X -q -v ON_ERROR_STOP=1 -d postgres -c \
      "CREATE DATABASE $db TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'" \
      >"$OUT/$dm.setup.txt" 2>&1 || return $?
  else
    "${ex[@]}" env KLK_LOG_DIR=/tmp/bootstrap-logs bash /repo/infra/scripts/bootstrap-pg.sh --only "$dm" \
      >"$OUT/$dm.setup.txt" 2>&1 || return $?
  fi
  "${ex[@]}" timeout 900 psql -X -d "$db" -f "$suite" >"$OUT/$dm.txt" 2>&1 || return $?
  # A later version's own assertions run after the delivered suite, in the same database
  # (decision 0094): the delivered count first, unchanged, then the new ones.
  local later
  for later in "$ROOT/${suite%/*}/${dm}"_v[0-9]*_behavioural_tests.sql; do
    [ -f "$later" ] || continue
    "${ex[@]}" timeout 900 psql -X -d "$db" -f "${later#"$ROOT/"}" >>"$OUT/$dm.txt" 2>&1 || return $?
  done
  if [ "$dm" = DM-17 ]; then # the second implementation of the hash, over the suite's records
    "${ex[@]}" timeout 900 python3 services/audit/tests/integration/DM-17_merkle_verify.py \
      "-h /tmp -p 5433 -U postgres -d kalakar_audit" >"$OUT/DM-17-merkle.txt" 2>&1 || return $?
  fi
  local version
  version="$("${ex[@]}" psql -X -At -d postgres -c 'SHOW server_version' | cut -d' ' -f1)" || return $?
  echo "$dm postgres-$version clock+${days}d $(($(date +%s) - t0))s" >>"$OUT/runs.txt"
}

run_mongo() {
  local dm="$1" name t0 clock shell_days server_days
  name="klk-suite-$KLK_TEST_OWNER"
  local -a env=(KLK_SERVER_LOG="$OUT/$dm.server.txt" KLK_MONGO_SERVER_IMAGE=kalakar-test/mongo-server:8.0.38
    KLK_MONGO_SCHEMA_SHELL_IMAGE=kalakar-test/mongo-shell:4.4.30
    KLK_MONGO_SUITE_SHELL_IMAGE=kalakar-test/mongo-shell:3.6.23)
  [ "$CLOCK" = 1 ] && env+=(KLK_SHELL_FAKETIME="$OFFSET")
  local bm=(env "${env[@]}" bash "$ROOT/infra/scripts/bootstrap-mongo.sh")
  t0=$(date +%s)
  { "${bm[@]}" up "$name" && "${bm[@]}" apply "$name" "$dm"; } >"$OUT/$dm.setup.txt" 2>&1 || return $?
  name=$(owned_id "$name" "$KLK_TEST_OWNER" mongo) || return 1
  clock="$("${bm[@]}" clock "$name" 2>>"$OUT/$dm.setup.txt" | tail -n 1)" || return $?
  shell_days="$(days_between "$(date +%s)" "${clock%% *}")"
  server_days="$(days_between "$(date +%s)" "${clock##* }")"
  if ! clock_ok "$shell_days" || [ "$server_days" != 0 ]; then
    echo "clock: shell ${shell_days} days, server ${server_days} days off" >>"$OUT/$dm.setup.txt"
    return 1
  fi
  "${bm[@]}" suite "$name" "$dm" >"$OUT/$dm.txt" 2>&1 || return $?
  local version
  version="$(docker exec "$name" mongod --version 2>/dev/null | sed -n 's/^db version v//p')" || return $?
  echo "$dm mongo-$version shells-clock+${shell_days}d server-clock+${server_days}d $(($(date +%s) - t0))s" >>"$OUT/runs.txt"
}

run_one() {
  local dm="$1" status
  export KLK_TEST_OWNER="$2"
  test_traps
  rm -f "$OUT/$dm.txt" "$OUT/$dm.setup.txt" "$OUT/$dm.server.txt"
  case " ${MONGO_SUITES[*]} " in
    *" $dm "*) run_mongo "$dm" ;;
    *) run_pg "$dm" ;;
  esac || {
    status=$?
    echo "$dm FAILED ($status, see $dm.setup.txt and $dm.txt)" >>"$OUT/runs.txt"
    return "$status"
  }
}

# A signal to just the coordinator must also unblock docker exec and legacy shells.
# Wait for workers to finish their own EXIT traps, including a launch still in flight.
declare -A workers=()
cancel() {
  local status="$1" pid
  trap '' HUP INT TERM
  for pid in "${!workers[@]}"; do
    kill -TERM "$pid" 2>/dev/null || true
    finish_tests "${workers[$pid]}" || echo "cleanup failed for worker $pid" >&2
  done
  wait
  exit "$status"
}
trap 'cancel 129' HUP
trap 'cancel 130' INT
trap 'cancel 143' TERM

reap() {
  local pid status=0
  wait -n -p pid || status=$?
  [ "$failed" != 0 ] || failed=$status
  unset 'workers[$pid]'
}

echo "run-suites: ${#SUITES[@]} suite(s), clock $([ "$CLOCK" = 1 ] && echo "$OFFSET" || echo real), $JOBS at a time, output in $OUT"
failed=0
for dm in "${SUITES[@]}"; do
  owner=$(new_owner) || exit 1
  run_one "$dm" "$owner" &
  workers[$!]="$owner"
  if [ "${#workers[@]}" -ge "$JOBS" ]; then reap; fi
done
while [ "${#workers[@]}" -gt 0 ]; do reap; done
sort "$OUT/runs.txt"
exit "$failed"
