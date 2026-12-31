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

# Only the five fixed names are inputs to sha256sum. The manifest is data.
# The negative cases run this function under "if", so check every exit explicitly.
mongo_set() (
  cd "$1" || return 1
  shopt -s nullglob dotglob
  local files=(*) expected=() name file
  [[ ${#files[@]} = 6 && -f SHA256SUMS && ! -L SHA256SUMS ]] || return 1
  for name in catalogue media notification search support; do
    file="kalakar_$name.cms"
    [[ -s "$file" && -f "$file" && ! -L "$file" ]] || return 1
    expected+=("$file")
  done
  sha256sum -- "${expected[@]}" | cmp - SHA256SUMS
)

mongo_set_checks() {
  local set=$1
  mongo_set "$set"
  cp -R "$set" missing
  mv missing/kalakar_media.cms outside.cms
  refuse mongo_set missing
  cp -R "$set" extra
  touch extra/.unexpected
  refuse mongo_set extra
  cp -R "$set" linked
  mv linked/kalakar_media.cms media.cms
  ln -s ../media.cms linked/kalakar_media.cms
  refuse mongo_set linked
  mv linked/SHA256SUMS manifest
  ln -s ../manifest linked/SHA256SUMS
  mv media.cms linked/kalakar_media.cms
  refuse mongo_set linked
  cp -R "$set" repeated
  (cd repeated && { head -n 4 SHA256SUMS; head -n 1 SHA256SUMS; } >duplicate && mv duplicate SHA256SUMS)
  refuse mongo_set repeated
  cp -R "$set" swapped
  mv swapped/kalakar_support.cms temporary.cms
  mv swapped/kalakar_search.cms swapped/kalakar_support.cms
  mv temporary.cms swapped/kalakar_search.cms
  refuse mongo_set swapped
  cp -R "$set" modified
  printf changed >>modified/kalakar_notification.cms
  refuse mongo_set modified
  echo 'probe: MongoDB inventory and checksum refusals passed'
}

# Both servers are disposable children of this probe, entirely on tmpfs.
mongo_ready() {
  for _ in {1..15}; do
    if mongosh --quiet --norc "$1" --eval 'db.runCommand({ping:1})' >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.2
  done
  echo 'probe: MongoDB did not start' >&2
  return 1
}

# mongosh supplies results from another JS realm. Compare the literal JSON
# representation of these fixed synthetic rows, names and options.
mongo_assert() {
  mongosh --quiet --norc "$1" --eval '
    const equal = (actual, expected) =>
      require("assert").strictEqual(JSON.stringify(actual), JSON.stringify(expected));
  '"$2" >/dev/null
}

mongo_recovery() {
  local set=$1 name
  local target='mongodb://127.0.0.1:27018/?directConnection=true'
  mongo_set_checks "$set"
  # Finish every decryption privately before starting the recovery server.
  mkdir -m 700 decrypted restored
  for name in catalogue media notification search support; do
    decrypt "$set/kalakar_$name.cms" >"decrypted/$name.archive.gz"
  done
  mongod --dbpath /work/restored --bind_ip 127.0.0.1 --port 27018 --logpath /work/restore.log --fork
  mongo_ready "$target"
  mongo_assert "$target" '
    const opts = db.adminCommand({getCmdLineOpts:1}).parsed;
    equal(opts.storage.dbPath, "/work/restored");
    equal(opts.net.port, 27018);
    equal(db.adminCommand({listDatabases:1, nameOnly:true}).databases
      .filter(d => !["admin","config","local"].includes(d.name)).length, 0);
  '
  for name in catalogue media notification search support; do
    mongorestore --quiet --uri="$target" --stopOnError --gzip \
      --archive="decrypted/$name.archive.gz" --nsInclude="kalakar_$name.*"
  done
  mongo_assert "$target" '
    const names = ["catalogue","media","notification","search","support"].map(n => "kalakar_" + n);
    const actual = db.adminCommand({listDatabases:1, nameOnly:true}).databases
      .map(d => d.name).filter(n => !["admin","config","local"].includes(n));
    equal(actual.sort(), names);
    for (const name of names) {
      const restored = db.getSiblingDB(name);
      equal(restored.getCollectionNames(), ["probe"]);
      const rows = restored.probe.find().sort({_id:1}).toArray();
      equal(rows, [
        {_id:1, synthetic:name, state:"original"},
        {_id:2, synthetic:name + "-second", state:"original"}
      ]);
      const index = restored.probe.getIndexes().find(i => i.name === "unique_marker");
      equal(index?.unique, true);
      equal(index.key, {synthetic:1});
      const options = restored.getCollectionInfos({name:"probe"})[0].options;
      equal(options.validator, {synthetic:{$type:"string"}});
    }
  '
  echo 'probe: five encrypted MongoDB archives recovered on an empty server with indexes and validators'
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
  mongod --dbpath /data/db --bind_ip 127.0.0.1 --logpath /work/server.log &
  local source_pid=$!
  mongo_ready "$uri"
  refuse backup mongo
  mongosh --quiet --norc "$uri" --eval '
    for (const name of ["catalogue","media","notification","support","search"]) {
      const source = db.getSiblingDB("kalakar_" + name);
      source.createCollection("probe", {validator:{synthetic:{$type:"string"}}});
      source.probe.createIndex({synthetic:1}, {name:"unique_marker", unique:true});
      source.probe.insertMany([
        {_id:1, synthetic:source.getName(), state:"original"},
        {_id:2, synthetic:source.getName() + "-second", state:"original"}
      ]);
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
  local sets=(staging/mongo-*)
  [[ ${#sets[@]} = 1 && "${sets[0]}" = staging/mongo-synthetic-* ]]
  mongo_assert "$uri" '
    for (const name of ["catalogue","media","notification","support","search"]) {
      const probe = db.getSiblingDB("kalakar_" + name).probe;
      equal(probe.updateMany({}, {$set:{state:"later"}}).modifiedCount, 2);
      probe.insertOne({_id:3, synthetic:"late", state:"later"});
      equal(probe.countDocuments({state:"later"}), 3);
    }
  '
  kill -TERM "$source_pid"
  wait "$source_pid"
  [[ -f /data/db/mongod.lock && ! -s /data/db/mongod.lock ]]
  echo 'probe: source stopped after later writes to five databases'
  mongo_recovery "${sets[0]}"
}
case "$1" in
  postgres) postgres_probe ;;
  mongo) mongo_probe ;;
  *) exit 2 ;;
esac
