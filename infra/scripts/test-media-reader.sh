#!/usr/bin/env bash
# Run under the pinned Node (pnpm exec bash ... on Unix, pnpm exec node on Windows).
# Every output below is synthetic. The real reports are never touched.
set -euo pipefail
unset GITHUB_STEP_SUMMARY
out=$(mktemp -d)
trap 'rm -f "$out/DM-15.txt"; rmdir "$out"' EXIT
reader=(node infra/tools/read-suite-results.mjs)
if [ -n "${MSYSTEM:-}" ]; then
  reader=("$(cygpath -u "$(pnpm exec node -p 'process.execPath')")" infra/tools/read-suite-results.mjs)
fi
base='DM-15: 304 passed, 0 failed, 304 assertions'
video='DM-15 1.2: 222 passed, 0 failed, 222 assertions'
probe() {
  local expected="$1" result=0 report
  shift
  printf '%s\n' "$@" > "$out/DM-15.txt"
  report=$("${reader[@]}" "$out" DM-15) || result=$?
  if [ "$result" != "$expected" ] || [[ "$report" != *'| DM-15 | 526 |'* ]]; then
    echo "media summary probe failed: $*" >&2
    exit 1
  fi
}
probe 0 "$base" "$video"
probe 1 "$base"
probe 1 "$video"
probe 1 "$base" "$video" "$base"
probe 1 "$base" "$video" "$video"
probe 1 'DM-15: 305 passed, 0 failed, 305 assertions' 'DM-15 1.2: 221 passed, 0 failed, 221 assertions'
probe 1 'DM-15: 303 passed, 0 failed, 304 assertions' "$video"
probe 1 "$base" 'DM-15 1.2: 223 passed, 0 failed, 222 assertions'
probe 1 "$base" 'DM-15 1.2: 221 passed, 1 failed, 222 assertions'
echo '9 media summary probes passed'
