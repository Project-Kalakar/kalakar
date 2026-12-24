#!/usr/bin/env bash
# Invoked only inside test-backups.sh's isolated container.
set -euo pipefail
[[ -e /.dockerenv && "$PWD" = /work && "$(stat -f -c %T .)" = tmpfs ]] || exit 2
umask 077
export LC_ALL=C KALAKAR_BACKUP_DIR=/work/staging KALAKAR_BACKUP_CERT=/work/synthetic.crt
mkdir -m 700 staging
openssl req -x509 -newkey rsa:3072 -nodes -days 1 -subj /CN=synthetic \
  -out "$KALAKAR_BACKUP_CERT" -keyout synthetic.key 2>/dev/null
backup() { bash /scripts/backup.sh "$@"; }
decrypt() {
  openssl cms -decrypt -binary -inform DER -recip "$KALAKAR_BACKUP_CERT" -inkey synthetic.key -in "$1"
}
refuse() {
  if "$@" >refusal.log 2>&1; then echo "probe: unexpected success at line ${BASH_LINENO[0]}" >&2; exit 1; fi
}
clean() {
  [[ -z "$(find staging -mindepth 1 -maxdepth 1 -type d -name '.partial.*')" ]]
}
postgres_probe() {
  export PGUSER=postgres PGPORT=5433 PGHOST=/tmp
  initdb -E UTF8 --locale=C --auth=trust --no-sync >/dev/null
  KALAKAR_PG_SYSTEM_ID=$(pg_controldata | awk '/^Database system identifier:/ {print $NF}')
  export KALAKAR_PG_SYSTEM_ID
  cat >> "$PGDATA/postgresql.conf" <<'PG'
listen_addresses = ''
port = 5433
unix_socket_directories = '/tmp'
archive_mode = on
archive_command = 'bash /scripts/backup.sh wal %f'
checkpoint_completion_target = 0.0
PG
  pg_ctl -l /work/server.log -w start
  trap 'pg_ctl -m immediate -w stop >/dev/null || true' EXIT
  # The production inventory, made from the host's own list by test-backups.sh.
  sed -n "s/^  '\\(kalakar_[a-z_]*\\)',$/\\1/p" /host-config.ts > inventory
  [[ "$(wc -l < inventory)" = 19 ]]
  for db in $(cat inventory); do createdb "$db"; done
  psql -X -v ON_ERROR_STOP=1 -d kalakar_vault -c "CREATE TABLE backup_probe AS SELECT 'synthetic marker' AS value"
  local file=0000000100000000000000AB
  local wal="/work/synthetic/pg_wal/$file" stored="staging/wal-$KALAKAR_PG_SYSTEM_ID-$file"
  refuse backup wal ../postgresql.conf
  KALAKAR_PG_SYSTEM_ID=0 refuse backup postgres
  (
    exec 7>staging/.postgres.lock
    flock -n 7
    refuse backup postgres
  )
  KALAKAR_BACKUP_CERT=/work/missing.crt refuse backup postgres
  (
    pg_basebackup() { printf 'incomplete'; return 43; }
    pg_dump() { printf 'synthetic'; }
    export -f pg_basebackup pg_dump
    if backup postgres; then echo 'probe: failed base published'; exit 1; else [[ $? = 43 ]]; fi
  )
  clean
  chmod 755 staging
  refuse backup postgres
  chmod 700 staging
  (
    pg_dump() { printf 'incomplete'; return 42; }
    export -f pg_dump
    if backup postgres; then echo 'probe: failed pg_dump published'; exit 1; else [[ $? = 42 ]]; fi
  )
  clean
  [[ -z "$(find staging -name 'postgres-*')" ]]
  # A disposable segment for idempotence checks. The real archive command runs below too.
  mkdir -p synthetic/global synthetic/pg_wal
  cp "$PGDATA/global/pg_control" synthetic/global
  (
  export PGDATA=/work/synthetic
  printf synthetic > "$wal"
  KALAKAR_PG_SYSTEM_ID=0 refuse backup wal "$file"
  [[ ! -e staging/wal-0-$file ]]
  (
    exec 7>staging/.wal.lock
    flock -n 7
    refuse backup wal "$file"
  )
  backup wal "$file"
  decrypt "$stored/wal.cms" | cmp - "$wal"
  local first
  first=$(sha256sum "$stored/wal.cms")
  backup wal "$file"
  [[ "$(sha256sum "$stored/wal.cms")" = "$first" ]]
  printf changed > "$wal"
  refuse backup wal "$file"
  printf synthetic > "$wal"
  printf broken >>"$stored/wal.cms"
  refuse backup wal "$file"
  )
  echo 'probe: cluster, directory, producer failure and WAL retry guards passed'
  backup postgres
  local sets=(staging/postgres-*) set
  [[ ${#sets[@]} = 1 ]]
  set="${sets[0]}"
  (cd "$set" && sha256sum -c --quiet SHA256SUMS)
  [[ "$(wc -l < "$set/SHA256SUMS")" = 20 ]]
  for db in $(cat inventory); do
    decrypt "$set/$db.cms" >"$db.dump"
    pg_restore --list "$db.dump" >/dev/null
  done
  decrypt "$set/base.tar.gz.cms" >base.tar.gz
  tar -tzf base.tar.gz >files
  grep -qx PG_VERSION files
  local archived
  archived=$(psql -XAt -d postgres -c 'select last_archived_wal from pg_stat_archiver')
  [[ -n "$archived" && -f "staging/wal-$KALAKAR_PG_SYSTEM_ID-$archived/wal.cms" ]]
  createdb synthetic_restore
  pg_restore -xt backup_probe -d synthetic_restore --exit-on-error kalakar_vault.dump
  [[ "$(psql -XAt -d synthetic_restore -c 'SELECT value FROM backup_probe')" = 'synthetic marker' ]]
  refuse backup postgres
  clean
  echo 'probe: 19 encrypted pg_dumps, restored row, physical base and real WAL passed'
  replay_probe
}

probe_sql() {
  psql -XAtq -v ON_ERROR_STOP=1 -d "$1" -c "$2"
}

# Recover a fresh cluster solely from the base and the archived WAL. Prove both
# sides of the stop point with transactions absent from the base.
replay_probe() {
  local segment db
  for db in $(cat inventory); do
    probe_sql "$db" "CREATE TABLE replay_probe AS SELECT current_database() AS source"
  done
  probe_sql postgres "SELECT pg_create_restore_point('synthetic_stop')" >/dev/null
  probe_sql kalakar_vault "UPDATE replay_probe SET source = 'too late'"
  segment=$(probe_sql postgres 'SELECT pg_walfile_name(pg_current_wal_insert_lsn())')
  [[ "$segment" =~ ^[A-F0-9]{24}$ ]]
  probe_sql postgres 'SELECT pg_switch_wal()' >/dev/null
  for _ in {1..120}; do
    [[ -f "staging/wal-$KALAKAR_PG_SYSTEM_ID-$segment/wal.cms" ]] && break
    sleep 0.25
  done
  [[ -f "staging/wal-$KALAKAR_PG_SYSTEM_ID-$segment/wal.cms" ]]
  pg_ctl -m fast -w stop
  trap - EXIT

  mkdir -m 700 replay
  (
    cd replay
    local target=pg_wal/RECOVERYXLOG
    local archive="/work/staging/wal-$KALAKAR_PG_SYSTEM_ID-$segment"
    mkdir pg_wal
    refuse bash /scripts/probe-fetch-wal.sh "../$segment" "$target"
    refuse bash /scripts/probe-fetch-wal.sh "$segment" elsewhere
    [[ ! -e elsewhere ]]
    mv "$archive/SOURCE" "$archive/SOURCE.good"
    printf broken >"$archive/SOURCE"
    refuse bash /scripts/probe-fetch-wal.sh "$segment" "$target"
    mv "$archive/SOURCE.good" "$archive/SOURCE"
    mv "$archive/SHA256SUMS" "$archive/checksums.good"
    printf broken >"$archive/SHA256SUMS"
    refuse bash /scripts/probe-fetch-wal.sh "$segment" "$target"
    mv "$archive/checksums.good" "$archive/SHA256SUMS"
    [[ ! -e "$target" ]]
    rmdir pg_wal
  )
  tar -xzf base.tar.gz -C replay
  [[ -s replay/backup_label ]]
  export PGDATA=/work/replay PGPORT=5434
  cat >> "$PGDATA/postgresql.conf" <<'PG'
port = 5434
archive_mode = off
restore_command = 'bash /scripts/probe-fetch-wal.sh %f %p'
recovery_target_name = 'synthetic_stop'
recovery_target_action = 'promote'
PG
  touch "$PGDATA/recovery.signal"
  trap 'pg_ctl -m immediate -w stop >/dev/null || true' EXIT
  pg_ctl -l /work/replay.log -w start || { tail -30 replay.log; exit 1; }
  for _ in {1..120}; do
    [[ "$(probe_sql postgres 'SELECT pg_is_in_recovery()')" = f ]] && break
    sleep 0.25
  done
  [[ "$(probe_sql postgres 'SELECT pg_is_in_recovery()')" = f ]]
  [[ "$(probe_sql postgres 'SELECT system_identifier FROM pg_control_system()')" = "$KALAKAR_PG_SYSTEM_ID" ]]
  [[ "$(probe_sql kalakar_vault 'SELECT value FROM backup_probe')" = 'synthetic marker' ]]
  for db in $(cat inventory); do
    [[ "$(probe_sql "$db" 'SELECT source FROM replay_probe')" = "$db" ]]
  done
  echo 'probe: archived WAL replay through the named restore point passed in 19 databases'
}
mongo_probe() {
  export HOME=/work KALAKAR_ENV=test KALAKAR_MONGO_CONFIG=/work/tools.json
  local uri='mongodb://127.0.0.1:27017/?directConnection=true'
  (
    export KALAKAR_ENV=production KALAKAR_MONGO_HOST=synthetic.mongodb.net
    local good="mongodb+srv://$KALAKAR_MONGO_HOST/" bad
    printf '{"uri":"%s"}\n' "$good" >tools.json
    backup mongo-check
    KALAKAR_ENV=development refuse backup mongo-check
    for bad in "mongodb://$KALAKAR_MONGO_HOST/" "mongodb+srv://other.mongodb.net/" \
        "${good}admin" "${good}?tls=false" "${good}#fragment"; do
      printf '{"uri":"%s"}\n' "$bad" >tools.json
      refuse backup mongo-check
    done
    printf '{"uri":"mongodb+srv://unrelated.invalid/"}\n' >tools.json
    KALAKAR_MONGO_HOST=unrelated.invalid refuse backup mongo-check
  )
  refuse backup mongo-check
  printf '{"uri":"%s"}\n' "$uri" >tools.json
  mongod --dbpath /data/db --bind_ip 127.0.0.1 --logpath /work/server.log --fork
  refuse backup mongo
  mongosh --quiet --norc "$uri" --eval '
    for (const name of ["catalogue","media","notification","support","search"]) {
      db.getSiblingDB("kalakar_" + name).probe.insertOne({ synthetic: name });
    }
  ' >/dev/null
  KALAKAR_ENV=production refuse backup mongo
  chmod 644 tools.json
  refuse backup mongo
  chmod 600 tools.json
  (
    mongodump() { printf partial; return 44; }
    export -f mongodump
    if backup mongo; then echo 'probe: failed mongodump published'; exit 1; else [[ $? = 44 ]]; fi
  )
  clean
  [[ -z "$(find staging -name 'mongo-*')" ]]
  backup mongo
  local sets=(staging/mongo-*) set db
  [[ ${#sets[@]} = 1 && "${sets[0]}" = staging/mongo-synthetic-* ]]
  set="${sets[0]}"
  (cd "$set" && sha256sum -c --quiet SHA256SUMS)
  [[ "$(wc -l < "$set/SHA256SUMS")" = 5 ]]
  for db in catalogue media notification support search; do
    decrypt "$set/kalakar_$db.cms" >"$db.archive.gz"
    mongorestore --quiet --gzip --archive="$db.archive.gz" \
      --nsFrom="kalakar_$db.*" --nsTo="restored_$db.*"
  done
  mongosh --quiet --norc "$uri" --eval '
    for (const name of ["catalogue","media","notification","support","search"]) {
      if (db.getSiblingDB("restored_" + name).probe.countDocuments({synthetic:name}) !== 1) quit(1);
    }
  ' >/dev/null
  echo 'probe: five encrypted MongoDB archives and synthetic restores passed'
}
case "$1" in
  postgres) postgres_probe ;;
  mongo) mongo_probe ;;
  *) exit 2 ;;
esac
