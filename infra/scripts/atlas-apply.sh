#!/usr/bin/env bash
# Applies DM-10, DM-15 and/or DM-16, unchanged, to the founder's Atlas cluster in development
# (decisions 0094 and 0095; request R-0002), as the login in .env's MONGODB_URI.
#
#   bash infra/scripts/atlas-apply.sh check            each database's collection count
#   bash infra/scripts/atlas-apply.sh apply DM-10 ...  apply the schemas named (refused if not empty)
#
#   bash infra/scripts/atlas-apply.sh upgrade-media-1.2  only after the offline preflight (0144)
#   bash infra/scripts/atlas-apply.sh upgrade-notification-1.3  offline preflight first (0159)
# Each schema runs in the 4.4 legacy shell (decision 0004) after infra/atlas/schema-preamble.js,
# which records instead of sending the createRole and createUser that Atlas refuses. The URI is
# read from .env and handed to the container through its environment; it is never printed.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ROOT_MOUNT="$(cd "$ROOT" && { pwd -W 2>/dev/null || pwd; })"
SHELL_IMAGE="${KLK_MONGO_SCHEMA_SHELL_IMAGE:-mongo:4.4@sha256:4be76f674fc4b27859816811b8baa3c51830eb1dbf4ca81a51e26b79edd662ef}"

usage() { sed -n '2,10p' "$0" >&2; exit 2; }

uri="$(grep -m1 '^MONGODB_URI=' "$ROOT/.env" | cut -d= -f2- || true)"
[ -n "$uri" ] || { echo "atlas-apply: MONGODB_URI is not set in .env" >&2; exit 1; }
# The shell's own database is admin, as the containers' runner gives it.
case "$uri" in
  *'/?'*) uri="${uri/\/\?//admin?}" ;;
  */) uri="${uri}admin" ;;
  *'?'*) uri="${uri/\?//admin?}" ;;
  *) uri="${uri}/admin" ;;
esac
export KLK_ATLAS_URI="$uri"

# Anything a shell or driver message quotes of the address loses its credentials.
mask() { sed -E 's#(mongodb(\+srv)?://)[^@/]*@#\1<hidden>@#g'; }

shell() { # mongo arguments after the URI
  MSYS_NO_PATHCONV=1 docker run --rm --tmpfs /data/db --tmpfs /data/configdb -e KLK_ATLAS_URI -v "$ROOT_MOUNT:/repo:ro" -w /repo \
    "$SHELL_IMAGE" sh -c 'exec mongo --quiet "$KLK_ATLAS_URI" "$@"' mongo "$@" 2>&1 | mask
  return "${PIPESTATUS[0]}"
}

schema_of() {
  case "$1" in
    DM-10) echo services/catalogue/src/infrastructure/migrations/0001_dm-10_schema.js ;;
    DM-15) echo services/media/src/infrastructure/migrations/0001_dm-15_schema.js ;;
    DM-16) echo services/notification/src/infrastructure/migrations/0001_dm-16_schema.js ;;
    *) echo "atlas-apply: unknown data model $1" >&2; exit 2 ;;
  esac
}
databases_of() {
  case "$1" in
    DM-10) echo kalakar_catalogue ;;
    DM-15) echo kalakar_media ;;
    DM-16) echo kalakar_notification kalakar_support ;;
  esac
}

count_js() { # database names
  local list="" d
  for d in "$@"; do list="$list'$d',"; done
  echo "[${list%,}].forEach(function (d) { print(d + ' ' + db.getSiblingDB(d).getCollectionNames().length); })"
}

cmd_check() {
  shell --eval "$(count_js kalakar_catalogue kalakar_media kalakar_notification kalakar_support kalakar_search)"
}

upgrade_media() {
  shell --eval "var MIGRATOR_PW='unused';" infra/atlas/schema-preamble.js services/media/src/infrastructure/migrations/0002_dm-15_migration_v1_2.js
}

upgrade_notification() {
  shell --eval "var MIGRATOR_PW='unused';" infra/atlas/schema-preamble.js services/notification/src/infrastructure/migrations/0002_dm-16_migration_v1_3.js
}

cmd_apply() {
  [ "$#" -gt 0 ] || usage
  local dm schema counts
  for dm in "$@"; do schema_of "$dm" >/dev/null; done
  for dm in "$@"; do
    schema="$(schema_of "$dm")"
    # shellcheck disable=SC2046
    counts="$(shell --eval "$(count_js $(databases_of "$dm"))")"
    if printf '%s\n' "$counts" | grep -qv ' 0$'; then
      echo "atlas-apply: $dm refused, its database is not empty:" >&2
      printf '%s\n' "$counts" >&2
      exit 1
    fi
    # The passwords the schemas would give their own users: never used on Atlas.
    if ! shell --eval "var KLK_MIGRATOR_PW='unused', KLK_APP_PW='unused', MIGRATOR_PW='unused', APP_PW='unused';" \
      infra/atlas/schema-preamble.js "$schema" infra/atlas/schema-postscript.js; then
      echo "atlas-apply: FAILED: $dm" >&2
      exit 1
    fi
    if [ "$dm" = DM-15 ]; then upgrade_media; fi
    if [ "$dm" = DM-16 ]; then upgrade_notification; fi
    echo "atlas-apply: ok  $dm  $schema"
  done
}

[ "$#" -gt 0 ] || usage
case "$1" in
  check) cmd_check ;;
  upgrade-media-1.2) [ "$#" = 1 ] || usage; upgrade_media ;;
  upgrade-notification-1.3) [ "$#" = 1 ] || usage; upgrade_notification ;;
  apply) shift; cmd_apply "$@" ;;
  *) usage ;;
esac
