#!/usr/bin/env bash
# Bootstrap the development PostgreSQL server (infra/compose) in one step. From Git Bash:
#   bash infra/scripts/dev-db-bootstrap.sh
# (Not a pnpm script: on Windows the first `bash` on PATH is WSL's, not Git Bash.)
#
#   1. bootstrap-pg.sh: the 13 service databases and DM-18's six (plan §B4); no kalakar_campaign,
#      which is for CI only.
#   2. Any login role without a password in .env gets a random one, appended to .env
#      (development only; .env is never committed).
#   3. set-pg-passwords.sh: every login role's password set from .env (plan §B4.4).
#   4. Proof: every role logs in over TCP with its new password, and DM-08's and DM-09's shipped
#      passwords are refused.
#
# The server must be running (`pnpm dev:up`) and hold no kalakar_ database yet; to start again,
# `pnpm dev:reset` deletes all development data. Steps 1, 3 and 4 run in a throwaway client
# container on the Compose network, with the repository mounted read-only.
set -euo pipefail
export MSYS_NO_PATHCONV=1 # Git Bash: do not rewrite /repo in docker arguments

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ROOT_MOUNT="$( (cd "$ROOT" && pwd -W) 2>/dev/null || printf '%s' "$ROOT")"
ENV_FILE="$ROOT/.env"
# The same image as the server (infra/compose/compose.yaml), for its psql.
IMAGE="postgres:16.16-trixie@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a"
NETWORK="kalakar_default"

[ -f "$ENV_FILE" ] || { echo "no .env (copy .env.example and fill it in)" >&2; exit 1; }
env_value() { grep -E "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2- || true; }
super_pw="$(env_value POSTGRES_SUPERUSER_PASSWORD)"
[ -n "$super_pw" ] || { echo "POSTGRES_SUPERUSER_PASSWORD is empty in .env" >&2; exit 1; }

client() { # run a command in a client container as the superuser
  docker run --rm --tmpfs /var/lib/postgresql/data --network "$NETWORK" -v "$ROOT_MOUNT:/repo:ro" --env-file "$ROOT_MOUNT/.env" \
    -e PGHOST=postgres -e PGPORT=5433 -e PGUSER=postgres -e PGPASSWORD="$super_pw" \
    -e PGCONNECT_TIMEOUT=10 "$IMAGE" "$@"
}

existing="$(client psql -X -At -d postgres -c "SELECT count(*) FROM pg_database WHERE datname LIKE 'kalakar\_%'")"
if [ "$existing" != 0 ]; then
  echo "the development server already has $existing kalakar_ database(s); nothing done." >&2
  echo "To rebuild it: pnpm dev:reset, pnpm dev:up, then run this again." >&2
  exit 1
fi

# 1
client bash /repo/infra/scripts/bootstrap-pg.sh

# 2
roles="$(client psql -X -At -d postgres -c \
  "SELECT rolname FROM pg_roles WHERE rolcanlogin AND rolname LIKE 'kalakar\_%' ORDER BY 1")"
added=0
while IFS= read -r role; do
  var="PGPW_$(printf '%s' "$role" | tr 'a-z' 'A-Z')"
  if [ -z "$(env_value "$var")" ]; then
    if [ "$added" = 0 ]; then
      printf '\n# PostgreSQL login roles (dev-db-bootstrap.sh, %s). Development only.\n' "$(date +%F)" >>"$ENV_FILE"
    fi
    printf '%s=%s\n' "$var" "$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9')" >>"$ENV_FILE"
    added=$((added + 1))
  fi
done <<<"$roles"
echo "dev-db-bootstrap: $added password(s) generated into .env"

# 3
client bash /repo/infra/scripts/set-pg-passwords.sh

# 4
client bash -c '
  set -u
  fail=0; n=0
  while IFS= read -r role; do
    var="PGPW_$(printf "%s" "$role" | tr a-z A-Z)"
    if PGUSER="$role" PGPASSWORD="${!var}" psql -X -At -d postgres -c "SELECT 1" >/dev/null 2>&1; then
      n=$((n + 1))
    else
      echo "  login FAILED: $role" >&2; fail=1
    fi
  done < <(psql -X -At -d postgres -c "SELECT rolname FROM pg_roles WHERE rolcanlogin AND rolname LIKE '"'"'kalakar\_%'"'"' ORDER BY 1")
  for pair in kalakar_logistics_migrator:migrator_pw kalakar_logistics_app:app_pw \
              kalakar_hub_migrator:set-by-secret-manager kalakar_hub_app:set-by-secret-manager; do
    if PGUSER="${pair%%:*}" PGPASSWORD="${pair#*:}" psql -X -At -d postgres -c "SELECT 1" >/dev/null 2>&1; then
      echo "  shipped password STILL WORKS: ${pair%%:*}" >&2; fail=1
    fi
  done
  [ "$fail" = 0 ] && echo "dev-db-bootstrap: $n roles log in with their new passwords; the 4 shipped passwords are refused"
  exit "$fail"'
