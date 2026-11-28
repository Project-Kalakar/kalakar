#!/usr/bin/env bash
# Throwaway MongoDB test servers for the data-model files (decision 0004; checklist 0.20).
#
# The app uses MongoDB Atlas. These containers exist only while a schema or suite runs in them:
#   - the server is MongoDB 8.0 (what Atlas Free/Flex runs), a replica set of one (rs0), as the
#     app's transactions need;
#   - the 4.4 legacy shell applies each schema, as root against `admin`, as the suites do
#     (plan §B4);
#   - the 3.6 legacy shell runs each behavioural suite (`suite` below).
# Never `mongosh`: it stores 1 as int32 where the suites expect a double (decision 0004).
#
#   bootstrap-mongo.sh up NAME               start server NAME and wait until it is PRIMARY
#   bootstrap-mongo.sh apply NAME DM-nn...   apply DM-10, DM-15 and/or DM-16 with the 4.4 shell
#   bootstrap-mongo.sh suite NAME DM-nn      run one behavioural suite with the 3.6 shell
#   bootstrap-mongo.sh check NAME            replica-set state, kalakar_ databases, users, roles
#   bootstrap-mongo.sh down NAME             delete the container
#   bootstrap-mongo.sh clock NAME            epoch seconds seen by the suite shell, then the server
#   bootstrap-mongo.sh all NAME              up, apply all three, check (the four databases)
#
# Fixed by the data-model files, not secrets: the administrator root/rootpw and port 27018
# (DM-16's schema and suite hard-code 127.0.0.1:27018 and root/rootpw), and DM-16's own users'
# passwords. DM-10's and DM-15's service passwords are generated per container, kept inside it
# in /etc/klk-test-passwords, and given to its schema and its suite. No port is published: only
# containers sharing the server's network namespace can reach it.
set -euo pipefail
export MSYS_NO_PATHCONV=1 # Git Bash: do not rewrite /repo, /etc, ... in docker arguments

# Pinned by digest (decision 0003). Versions: server 8.0.38, shells 4.4.30 and 3.6.23.
# run-suites.sh replaces them with the infra/test-images builds of the same bases.
SERVER_IMAGE="${KLK_MONGO_SERVER_IMAGE:-mongo:8.0@sha256:479e85ced54ffb8a40dade1dcde2da2a9ae858515b9415e9cc54bfb8f0575d01}"
SCHEMA_SHELL_IMAGE="${KLK_MONGO_SCHEMA_SHELL_IMAGE:-mongo:4.4@sha256:4be76f674fc4b27859816811b8baa3c51830eb1dbf4ca81a51e26b79edd662ef}"
SUITE_SHELL_IMAGE="${KLK_MONGO_SUITE_SHELL_IMAGE:-mongo:3.6@sha256:146c1fd999a660e697aac40bc6da842b005c7868232eb0b7d8996c8f3545b05d}"
PORT=27018

# KLK_SHELL_FAKETIME=+365d runs both legacy shells with their clock moved (checklist 0.28; needs
# the test images, which carry libfaketime). Every date the MongoDB files use is the shell's
# (`new Date()`; none reads $$NOW or $currentDate). mongod's own clock cannot be moved: it hangs
# at start under libfaketime (tried 28 Nov 2026). Only `apply`, `suite` and `clock` use the moved
# clock (they set FAKE_CLOCK); `up` does not: the 4.4 shell hangs under libfaketime while it
# initiates the replica set, and setting up is no fixture.
SHELL_ENV=()
if [ -n "${KLK_SHELL_FAKETIME:-}" ]; then
  SHELL_ENV=(-e LD_PRELOAD=/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1
    -e "FAKETIME=$KLK_SHELL_FAKETIME" -e FAKETIME_DONT_FAKE_MONOTONIC=1)
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# Docker Desktop on Windows needs D:/... for a bind mount; Linux uses the path as it is.
ROOT_MOUNT="$( (cd "$ROOT" && pwd -W) 2>/dev/null || printf '%s' "$ROOT")"

usage() { sed -n '2,/^set -euo/p' "${BASH_SOURCE[0]}" | sed '$d' | sed 's/^# \{0,1\}//' >&2; exit 2; }

# Where each data model's files are in the repository (docs/data-model/MANIFEST.md).
folder_of() {
  case "$1" in
    DM-10) echo services/catalogue ;;
    DM-15) echo services/media ;;
    DM-16) echo services/notification ;;
    *) echo "not a MongoDB data model: $1" >&2; exit 2 ;;
  esac
}
schema_of() { echo "$(folder_of "$1")/src/infrastructure/migrations/0001_$(echo "$1" | tr 'A-Z' 'a-z')_schema.js"; }
suite_of() { echo "$(folder_of "$1")/tests/integration/$1_behavioural_tests.js"; }

# Run a legacy shell in the server's network namespace, repository mounted read-only.
legacy_shell() { # image, name, then mongo arguments
  local image="$1" name="$2"
  shift 2
  local -a env=()
  if [ -n "${FAKE_CLOCK:-}" ] && [ "${#SHELL_ENV[@]}" -gt 0 ]; then env=("${SHELL_ENV[@]}"); fi
  docker run --rm --network "container:$name" -v "$ROOT_MOUNT:/repo:ro" -w /repo \
    ${env[@]+"${env[@]}"} "$image" timeout "${KLK_SHELL_TIMEOUT:-900}" mongo --quiet --port "$PORT" "$@"
}
as_root() { # image, name, then mongo arguments
  local image="$1" name="$2"
  shift 2
  legacy_shell "$image" "$name" -u root -p rootpw --authenticationDatabase admin "$@"
}

# The --eval that gives a data model its service passwords (empty for DM-16, which fixes its own).
eval_for() { # name, DM-nn
  local pw
  pw="$(docker exec "$1" cat /etc/klk-test-passwords)"
  # shellcheck disable=SC1090
  eval "$pw"
  case "$2" in
    DM-10) echo "var KLK_MIGRATOR_PW='$DM10_MIGRATOR', KLK_APP_PW='$DM10_APP';" ;;
    DM-15) echo "var MIGRATOR_PW='$DM15_MIGRATOR', APP_PW='$DM15_APP';" ;;
    *) echo "" ;;
  esac
}

cmd_up() {
  local name="$1"
  docker rm -f "$name" >/dev/null 2>&1 || true
  # Auth with a replica set needs a key file; it is made inside the container and never leaves.
  docker run -d --name "$name" --label kalakar.test=mongo \
    -e MONGO_INITDB_ROOT_USERNAME=root -e MONGO_INITDB_ROOT_PASSWORD=rootpw \
    --entrypoint bash "$SERVER_IMAGE" -c '
      set -e
      head -c 756 /dev/urandom | base64 -w0 > /etc/klk-keyfile
      chmod 400 /etc/klk-keyfile && chown mongodb:mongodb /etc/klk-keyfile
      r() { head -c 18 /dev/urandom | base64 | tr -dc A-Za-z0-9; }
      printf "DM10_MIGRATOR=%s\nDM10_APP=%s\nDM15_MIGRATOR=%s\nDM15_APP=%s\n" "$(r)" "$(r)" "$(r)" "$(r)" \
        > /etc/klk-test-passwords
      exec docker-entrypoint.sh mongod --replSet rs0 --keyFile /etc/klk-keyfile \
        --port '"$PORT"' --bind_ip_all' >/dev/null

  # Wait for the image's first-run setup (root user, on a temporary server) to finish: PID 1
  # becomes mongod itself only after it; then for the root login.
  local i
  for i in $(seq 1 90); do
    if [ "$(docker exec "$name" cat /proc/1/comm 2>/dev/null)" = mongod ] &&
      as_root "$SCHEMA_SHELL_IMAGE" "$name" admin --eval 'db.adminCommand({ ping: 1 }).ok' 2>/dev/null | grep -qx 1; then
      break
    fi
    [ "$i" = 90 ] && { echo "server $name did not start" >&2; docker logs --tail 30 "$name" >&2; exit 1; }
    sleep 2
  done
  as_root "$SCHEMA_SHELL_IMAGE" "$name" admin --eval "
    var s = db.adminCommand({ replSetGetStatus: 1 });
    if (s.code === 94) {  // NotYetInitialized
      var r = rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: '127.0.0.1:$PORT' }] });
      if (!r.ok) { throw new Error('rs.initiate: ' + tojson(r)); }
    }
    var n = 0;
    while (!db.isMaster().ismaster) { if (++n > 120) { throw new Error('no PRIMARY'); } sleep(500); }
  " >/dev/null
  echo "bootstrap-mongo: $name up, MongoDB $(as_root "$SCHEMA_SHELL_IMAGE" "$name" admin --eval 'db.version()'), replica set rs0, PRIMARY"
}

cmd_apply() {
  local name="$1" dm schema ev
  local FAKE_CLOCK=1
  shift
  [ "$#" -gt 0 ] || usage
  for dm in "$@"; do
    schema="$(schema_of "$dm")"
    [ -f "$ROOT/$schema" ] || { echo "missing schema: $schema" >&2; exit 1; }
    ev="$(eval_for "$name" "$dm")"
    local out
    if [ -n "$ev" ]; then
      out="$(as_root "$SCHEMA_SHELL_IMAGE" "$name" admin --eval "$ev" "$schema" 2>&1)" ||
        { echo "FAILED: $dm schema" >&2; printf '%s\n' "$out" | tail -20 >&2; exit 1; }
    else
      out="$(as_root "$SCHEMA_SHELL_IMAGE" "$name" admin "$schema" 2>&1)" ||
        { echo "FAILED: $dm schema" >&2; printf '%s\n' "$out" | tail -20 >&2; exit 1; }
    fi
    echo "  ok  $dm  $schema"
  done
}

cmd_suite() {
  local name="$1" dm="$2" suite ev
  local FAKE_CLOCK=1
  suite="$(suite_of "$dm")"
  [ -f "$ROOT/$suite" ] || { echo "missing suite: $suite" >&2; exit 1; }
  ev="$(eval_for "$name" "$dm")"
  # DM-15's suite load()s its schema again (section X, search templates), by default as
  # 'DM-15_schema.js' in the working directory; it takes SCHEMA_PATH for a copy elsewhere.
  [ "$dm" = DM-15 ] && ev="$ev var SCHEMA_PATH='$(schema_of DM-15)';"
  # The suite's own output is printed as it is; its total is read by the result reader (0.27).
  if [ -n "$ev" ]; then
    as_root "$SUITE_SHELL_IMAGE" "$name" admin --eval "$ev" "$suite"
  else
    as_root "$SUITE_SHELL_IMAGE" "$name" admin "$suite"
  fi
}

cmd_check() {
  local name="$1"
  as_root "$SCHEMA_SHELL_IMAGE" "$name" admin --eval '
    var s = rs.status();
    print("replica set " + s.set + ": " + s.members.map(function (m) { return m.name + " " + m.stateStr; }).join(", "));
    var dbs = db.adminCommand({ listDatabases: 1 }).databases
      .map(function (d) { return d.name; }).filter(function (n) { return /^kalakar_/.test(n); }).sort();
    print(dbs.length + " kalakar_ databases: " + dbs.join(", "));
    var users = db.getSiblingDB("admin").getUsers().map(function (u) { return u.user; })
      .filter(function (u) { return /^kalakar_/.test(u); }).sort();
    print(users.length + " kalakar_ users: " + users.join(", "));
    var roles = db.getSiblingDB("admin").getRoles().map(function (r) { return r.role; })
      .filter(function (r) { return /^kalakar_/.test(r); }).sort();
    print(roles.length + " kalakar_ roles: " + roles.join(", "));'
}

cmd_down() { docker rm -f "$1" >/dev/null 2>&1 || true; echo "bootstrap-mongo: $1 removed"; }

# Epoch seconds as the suite shell sees them, then as the server sees them.
cmd_clock() {
  local FAKE_CLOCK=1
  as_root "$SUITE_SHELL_IMAGE" "$1" admin --eval \
    'print(Math.floor(new Date().getTime() / 1000) + " " + Math.floor(db.adminCommand({ isMaster: 1 }).localTime.getTime() / 1000))'
}

[ "$#" -ge 2 ] || usage
command="$1"
shift
case "$command" in
  up) cmd_up "$1" ;;
  apply) cmd_apply "$@" ;;
  suite) [ "$#" = 2 ] || usage; cmd_suite "$1" "$2" ;;
  check) cmd_check "$1" ;;
  down) cmd_down "$1" ;;
  clock) cmd_clock "$1" ;;
  all) cmd_up "$1"; cmd_apply "$1" DM-10 DM-15 DM-16; cmd_check "$1" ;;
  *) usage ;;
esac
