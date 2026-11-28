#!/usr/bin/env bash
# Set every PostgreSQL login role's password from the secret store (plan §B4.4; checklist 0.21).
#
# Run after bootstrap-pg.sh. The schemas create their LOGIN roles with no password, except DM-08
# (migrator_pw / app_pw) and DM-09 (set-by-secret-manager), which must be replaced. This sets
# them all with ALTER ROLE; no schema file is touched.
#
# Connects as a superuser through libpq's environment (PGHOST, PGPORT, PGUSER, PGPASSWORD).
# Each role's password comes from the environment variable PGPW_<ROLE NAME IN CAPITALS>, for
# example PGPW_KALAKAR_VAULT_APP. In development those are in .env (dev-db-bootstrap.sh writes
# them); in production, the server's secret store (plan §B10).
#
# All or nothing: if any login role has no variable, nothing is changed and the missing names
# are listed. Passwords reach psql through its environment (\getenv), never a command line, and
# are never printed.
set -euo pipefail

roles="$(psql -X -At -d postgres -c \
  "SELECT rolname FROM pg_roles WHERE rolcanlogin AND rolname LIKE 'kalakar\_%' ORDER BY 1")"
[ -n "$roles" ] || { echo "set-pg-passwords: no kalakar_ login roles (run bootstrap-pg.sh first)" >&2; exit 1; }

var_of() { printf 'PGPW_%s' "$(printf '%s' "$1" | tr 'a-z' 'A-Z')"; }

missing=()
while IFS= read -r role; do
  var="$(var_of "$role")"
  if [ -z "${!var:-}" ]; then missing+=("$var"); fi
done <<<"$roles"
if [ "${#missing[@]}" -gt 0 ]; then
  echo "set-pg-passwords: nothing changed; no password for ${#missing[@]} role(s):" >&2
  printf '  %s\n' "${missing[@]}" >&2
  exit 1
fi

count=0
while IFS= read -r role; do
  var="$(var_of "$role")"
  # \getenv (psql 15+) reads the password from the environment into a psql variable, so it is
  # never on a command line; :'pw' quotes it as a literal and :"role" quotes the identifier.
  psql -X -q -v ON_ERROR_STOP=1 -d postgres -v role="$role" >/dev/null <<SQL
\getenv pw $var
ALTER ROLE :"role" PASSWORD :'pw';
SQL
  count=$((count + 1))
done <<<"$roles"
echo "set-pg-passwords: $count login roles set from the secret store"
