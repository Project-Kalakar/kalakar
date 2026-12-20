#!/usr/bin/env bash
# Exercise the real daemon using the pinned suite images. The wrapper substitutes a failing
# command inside just this probe's disposable server. Never edit a delivered file.
set -euo pipefail
cd "$(dirname "$0")"
export MSYS_NO_PATHCONV=1
out=${1:?pass a fresh output directory}
mkdir "$out"
export out mode
docker() {
  if [[ "$1" = run && "$2" = -d ]]; then
    local id
    id=$(command docker "$@") || return $?
    echo "$id" >"$out/$mode.id"
    command docker container inspect --format '{{range .Mounts}}{{println .Type}}{{end}}' "$id" >"$out/$mode.mounts" || return $?
    echo "$id"
  elif [[ "$mode" = setup && "$1" = exec && "$*" = *'CREATE DATABASE'* ]]; then
    command docker exec "$(cat "$out/$mode.id")" bash -c 'echo expected-setup-failure >&2; exit 43'
  elif [[ "$1" = exec && "$*" = *'timeout 900 psql'* ]]; then
    local id
    id=$(cat "$out/$mode.id") || return 1
    case "$mode" in
      failure) command docker exec "$id" bash -c 'echo expected-failure >&2; exit 42' ;;
      timeout) command docker exec "$id" timeout 1 sleep 10 ;;
      *) command docker "$@" ;;
    esac
  else
    command docker "$@"
  fi
}
export -f docker

check_removed() {
  local id remaining
  id=$(cat "$out/$1.id")
  [[ "$id" =~ ^[0-9a-f]{64}$ ]]
  remaining=$(docker ps -aq --no-trunc --filter "id=$id")
  [ -z "$remaining" ] || { echo "failed: $1 server left" >&2; exit 1; }
  if grep -qx volume "$out/$1.mounts"; then echo "failed: $1 allocated a volume" >&2; exit 1; fi
  echo "passed $1"
}

for mode in success setup failure timeout; do
  status=0
  bash run-suites.sh --out "$out/$mode" DM-00 || status=$?
  case "$mode" in
    success) [ "$status" = 0 ] ;;
    setup) [ "$status" = 43 ] && grep -q expected-setup-failure "$out/setup/DM-00.setup.txt" || exit 1 ;;
    failure) [ "$status" = 42 ] && grep -q expected-failure "$out/$mode/DM-00.txt" || exit 1 ;;
    timeout) [ "$status" = 124 ] ;;
  esac
  check_removed "$mode"
done

# The same suite in two processes. Cancel one during startup. The other must still pass.
mode=peer bash run-suites.sh --out "$out/peer" DM-10 &
peer=$!
mode=cancel bash run-suites.sh --out "$out/cancel" DM-10 &
victim=$!
for i in {1..120}; do
  if [ -s "$out/peer.mounts" ] && [ -s "$out/cancel.mounts" ]; then break; fi
  sleep 0.25
done
[ -s "$out/peer.mounts" ] && [ -s "$out/cancel.mounts" ] || exit 1
kill -TERM "$victim"
status=0
wait "$victim" || status=$?
[ "$status" = 143 ]
check_removed cancel
wait "$peer"
check_removed peer
