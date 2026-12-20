#!/usr/bin/env bash
# Deterministic failure and ownership probes. A docker function replaces the CLI, including
# in child Bash processes. No access to a real daemon is needed for these tests.
set -euo pipefail
cd "$(dirname "$0")"
source ./test-containers.sh
export probe
probe=$(mktemp -d)
trap 'rm -f "$probe"/{calls,DM-00.txt,DM-00.setup.txt,DM-00.server.txt,runs.txt}; rmdir "$probe"' EXIT
export cid=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
export token=0123456789abcdef0123456789abcdef
docker() {
  echo "$*" >>"$probe/calls"
  case "$1" in
    run)
      echo "$cid"
      if [ "$mode" = launch ]; then return 125; fi ;;
    container) echo "$cid ${KLK_TEST_OWNER:-$token} suite" ;;
    ps)
      if [[ "$*" == *"label=kalakar.test=suite"* || "$*" == *"id=$cid"* ]]; then echo "$cid"; fi ;;
    rm) [ "$mode" != cleanup ] ;;
    logs) echo 'server diagnostics' ;;
    exec)
      case "$*" in
        *'/proc/1/comm') echo postgres ;;
        *'extract(epoch'*) date +%s ;;
        *'CREATE DATABASE'*) echo 'setup diagnostics'; if [ "$mode" = setup ]; then return 9; fi ;;
        *'timeout 900'*)
          echo 'suite diagnostics'
          case "$mode" in
            timeout) return 124 ;;
            failure) return 17 ;;
            signal) kill -TERM "$BASHPID" ;;
          esac ;;
        *'server_version'*) echo 16.16 ;;
      esac ;;
    *) return 99 ;;
  esac
}
export -f docker
export mode
unset KLK_TEST_OWNER
mode=ownership
fail() { echo "failed: $mode $*" >&2; exit 1; }
if remove_owned duplicate "$(new_owner)" suite; then fail 'foreign owner accepted'; fi
if remove_owned duplicate "$token" mongo; then fail 'wrong kind accepted'; fi
if grep -q '^rm ' "$probe/calls"; then fail 'removed a foreign server'; fi
remove_owned duplicate "$token" suite
grep -qx "rm -fv $cid" "$probe/calls" || fail 'did not remove by verified ID with volumes'

check() {
  local expected="$2" status=0
  mode="$1"
  : >"$probe/calls"
  bash run-suites.sh --out "$probe" DM-00 || status=$?
  [ "$status" = "$expected" ] || fail "exit $status, expected $expected"
  grep -Eq '^run .*--rm .*kalakar.owner=[a-f0-9]{32} .*--tmpfs /var/lib/postgresql/data' "$probe/calls" || fail 'missing disposable mount or owner'
  grep -qx "rm -fv $cid" "$probe/calls" || fail 'no cleanup'
  if [ "$mode" = setup ]; then grep -q 'setup diagnostics' "$probe/DM-00.setup.txt" || fail 'setup log'; fi
  if [ "$mode" = failure ]; then grep -q 'suite diagnostics' "$probe/DM-00.txt" || fail 'suite log'; fi
  echo "passed $mode"
}
check success 0
check launch 125
check setup 9
check failure 17
check timeout 124
check signal 143
check cleanup 1
