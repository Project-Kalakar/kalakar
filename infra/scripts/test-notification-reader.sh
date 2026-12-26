#!/usr/bin/env bash
# Run under the pinned Node (pnpm exec bash ... on Unix, pnpm exec node on Windows).
# Every output below is synthetic. The real reports are never touched.
set -euo pipefail
unset GITHUB_STEP_SUMMARY
out=$(mktemp -d)
trap 'rm -f "$out/DM-16.txt"; rmdir "$out"' EXIT
reader=(node infra/tools/read-suite-results.mjs)
if [ -n "${MSYSTEM:-}" ]; then
  reader=("$(cygpath -u "$(pnpm exec node -p 'process.execPath')")" infra/tools/read-suite-results.mjs)
fi
base='PASSED 575 of 575'
review='DM-16 1.3: 67 passed, 0 failed, 67 assertions'
probe() {
  local expected="$1" result=0 report
  shift
  printf '%s\n' "$@" > "$out/DM-16.txt"
  report=$("${reader[@]}" "$out" DM-16) || result=$?
  if [ "$result" != "$expected" ] || [[ "$report" != *'| DM-16 | 642 |'* ]]; then
    echo "notification summary probe failed: $*" >&2
    exit 1
  fi
}
probe 0 "$base" "$review"
probe 1 "$base"
probe 1 "$review"
probe 1 "$base" "$review" "$base"
probe 1 "$base" "$review" "$review"
probe 1 "$review" "$base"
probe 1 "$base" 'PASSED incomplete' "$review"
probe 1 "$base" "$review" 'DM-16 1.3: incomplete'
probe 1 'PASSED 574 of 575' "$review"
probe 1 "$base" 'DM-16 1.3: 66 passed, 0 failed, 67 assertions'
probe 1 'PASSED 574 of 574' 'DM-16 1.3: 68 passed, 0 failed, 68 assertions'
probe 1 'PASSED 574 of 575 — 1 FAILED' "$review"
probe 1 'PASSED 575 of 575 — 1 FAILED' "$review"
probe 1 'PASSED 576 of 575' "$review"
probe 1 "$base" 'DM-16 1.3: 67 passed, 1 failed, 67 assertions'
probe 1 "$base" 'DM-16 1.3: 66 passed, 1 failed, 67 assertions'
probe 1 "$base" 'DM-16 1.3: 67 passed, 0 failed, 68 assertions'
echo '17 notification summary probes passed'
