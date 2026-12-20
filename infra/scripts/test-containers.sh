#!/usr/bin/env bash
# Sourced by the two data-model runners. Never adopt an existing server by name.
new_owner() { openssl rand -hex 16; }

owned_id() {
  local record id
  [[ "$2" =~ ^[a-f0-9]{32}$ ]] || return 1
  record=$(docker container inspect --format '{{.Id}} {{index .Config.Labels "kalakar.owner"}} {{index .Config.Labels "kalakar.test"}}' "$1") || return 1
  id=${record%% *}
  [[ "$id" =~ ^[a-f0-9]{64}$ && "$record" == "$id $2 $3" ]] || {
    echo "refusing foreign container: $1" >&2
    return 1
  }
  echo "$id"
}

remove_owned() {
  local id
  id=$(owned_id "$@") || return 1
  docker rm -fv "$id" >/dev/null
}

# A launch may have reached Docker even if its client was interrupted before returning an ID.
# Filter first, then verify immutable labels and remove by full ID. Include active mongo clients.
finish_tests() {
  local owner="$1" kind ids id failed=0
  [[ "$owner" =~ ^[a-f0-9]{32}$ ]] || return 1
  local -a scope=()
  if [ -n "${launch:-}" ]; then scope=(--filter "label=kalakar.launch=$launch"); fi
  for kind in shell mongo suite; do
    ids=$(docker ps -aq --no-trunc "${scope[@]}" --filter "label=kalakar.owner=$owner" --filter "label=kalakar.test=$kind") || return 1
    for id in $ids; do
      if ! remove_owned "$id" "$owner" "$kind"; then
        # --rm or a simultaneous signal handler may already have removed it.
        ids=$(docker ps -aq --no-trunc --filter "id=$id") || return 1
        [ -z "$ids" ] || failed=1
      fi
    done
  done
  return "$failed"
}

test_traps() {
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
  trap 'finish_run "$?"' EXIT
}

finish_run() {
  local status="$1"
  trap - EXIT
  trap '' HUP INT TERM
  if ! finish_tests "$KLK_TEST_OWNER"; then
    echo "test cleanup failed for $KLK_TEST_OWNER" >&2
    [ "$status" != 0 ] || status=1
  fi
  exit "$status"
}
