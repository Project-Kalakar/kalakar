#!/usr/bin/env bash
# Deployment only. See docs/runbooks/backups.md. No keys or database URIs on the command line.
set -euo pipefail
umask 077
export LC_ALL=C

fail() { echo "backup: $1" >&2; exit 1; }
root=${KALAKAR_BACKUP_DIR:?missing private staging directory}
cert=${KALAKAR_BACKUP_CERT:?missing public recovery certificate}
[[ "$root" = /* && -d "$root" && -O "$root" && ! -L "$root" && "$(stat -c %a "$root")" = 700 ]] ||
  fail 'staging directory must be owned by this user with mode 700'
[[ "$cert" = /* && -f "$cert" ]] || fail 'absolute public certificate path required'
openssl x509 -in "$cert" -noout -checkend 0 >/dev/null || fail 'invalid or expired recipient'

# Only this invocation's unpublished files are disposable. Published sets are never replaced.
work=''
discard() {
  if [[ -n "$work" && "$work" = "$root"/.partial.* && -d "$work" ]]; then
    rm -f -- "$work"/*.cms "$work"/SHA256SUMS "$work"/SOURCE
    rmdir -- "$work"
  fi
}
trap discard EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

begin() {
  work=$(mktemp -d "$root/.partial.XXXXXXXXXXXX")
}

encrypt() {
  openssl cms -encrypt -binary -stream -outform DER -aes-256-gcm \
    -recip "$cert" -keyopt rsa_padding_mode:oaep -keyopt rsa_oaep_md:sha256 \
    -out "$work/$1.cms"
}

publish() {
  local name="$1"
  (cd "$work" && sha256sum -- *.cms > SHA256SUMS)
  sync -f "$work"
  [[ ! -e "$root/$name" && ! -L "$root/$name" ]] || fail 'existing archive'
  mv -T -- "$work" "$root/$name"
  work=''
  sync -f "$root"
}

cluster() {
  id=${KALAKAR_PG_SYSTEM_ID:?missing expected PostgreSQL system identifier}
  [[ "$id" =~ ^[0-9]+$ && "${PGDATA:-}" = /* ]] || fail 'invalid PostgreSQL settings'
  local actual
  actual=$(pg_controldata "$PGDATA" | awk '/^Database system identifier:/ {print $NF}')
  [[ "$actual" = "$id" ]] || fail 'wrong PostgreSQL cluster'
  case "$(realpath "$root")/" in "$(realpath "$PGDATA")/"*) fail 'staging inside database' ;; esac
}

wal() {
  local segment="$1"
  [[ "$segment" =~ ^([0-9A-F]{24}(\.partial|\.[0-9A-F]{8}\.backup)?|[0-9A-F]{8}\.history)$ ]] ||
    fail 'invalid WAL name'
  local input="$PGDATA/pg_wal/$segment" name="wal-$id-$segment" source
  [[ -f "$input" && -s "$input" && ! -L "$input" ]] || fail 'missing WAL file'
  exec 8>"$root/.wal.lock"
  flock -n 8 || fail 'another archiver is writing'
  source=$(sha256sum < "$input")
  if [[ -d "$root/$name" ]]; then
    # PostgreSQL can repeat a successfully archived segment after a crash.
    [[ "$source" = "$(cat "$root/$name/SOURCE")" ]] || fail 'WAL name collision'
    (cd "$root/$name" && sha256sum -- wal.cms | cmp -s - SHA256SUMS) || fail 'damaged WAL archive'
    sync -f "$root"
    return
  fi
  begin
  printf '%s\n' "$source" > "$work/SOURCE"
  encrypt wal < "$input"
  publish "$name"
}

postgres() {
  local db actual expected
  local databases=(vault identity ledger payment artisan piece provenance logistics hub
    availability order corporate audit eng_order eng_corporate eng_pricing eng_promise
    eng_payout eng_commission)
  export PGHOST=/tmp PGPORT=5433 PGUSER=postgres
  local sql=(psql -X -wAt -v ON_ERROR_STOP=1 -d postgres)
  [[ "$("${sql[@]}" -c 'SELECT system_identifier FROM pg_control_system()')" = "$id" ]] ||
    fail 'wrong PostgreSQL connection'
  [[ "$("${sql[@]}" -c 'SHOW archive_mode')" = on ]] || fail 'WAL archiving is off'
  [[ "$("${sql[@]}" -c 'SHOW archive_command')" = 'bash /scripts/backup.sh wal %f' ]] ||
    fail 'unexpected WAL archive command'
  expected=$(printf 'kalakar_%s\n' "${databases[@]}" | sort)
  actual=$("${sql[@]}" -c "SELECT datname FROM pg_database WHERE NOT datistemplate AND datname <> 'postgres'" | sort)
  [[ "$actual" = "$expected" ]] || fail 'unexpected PostgreSQL database set'
  begin
  for db in "${databases[@]}"; do
    pg_dump --no-password --format=custom --dbname="kalakar_$db" | encrypt "kalakar_$db"
  done
  # A logical dump is not a starting point for WAL replay. This cluster has no extra tablespaces.
  pg_basebackup --no-password --format=tar --pgdata=- --wal-method=none | gzip -c | encrypt base.tar.gz
}

case "${1:-}" in
  wal) [[ $# = 2 ]] || fail 'expected a WAL filename'; cluster; wal "$2"; exit 0 ;;
  postgres) cluster ;;
  *) fail 'expected postgres or wal' ;;
esac
[[ $# = 1 ]] || fail 'unexpected arguments'
exec 9>"$root/.$1.lock"
flock -n 9 || fail 'nightly backup already running'
postgres
name="$1-$id-$(date -u +%Y%m%dT%H%M%SZ)-${work##*.}"
publish "$name"
echo "backup: staged $name"
