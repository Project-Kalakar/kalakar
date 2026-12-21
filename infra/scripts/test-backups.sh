#!/usr/bin/env bash
# Run from Git Bash or Linux. No port, network, named volume, development env or live database.
set -euo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/../.."
source infra/scripts/test-containers.sh
unset launch
KLK_TEST_OWNER=$(new_owner)
test_traps
mount="$(pwd -W 2>/dev/null || pwd)"
args=(--rm --network none --label "kalakar.owner=$KLK_TEST_OWNER" --label kalakar.test=suite
  --mount "type=bind,src=$mount/infra/scripts,dst=/scripts,readonly" --tmpfs /work:rw,mode=1777
  --workdir /work --entrypoint timeout)
docker run "${args[@]}" --user postgres \
  --mount "type=bind,src=$mount/hosts/seed/src/config.ts,dst=/host-config.ts,readonly" \
  --tmpfs /var/lib/postgresql/data:rw,uid=999,gid=999,mode=0700 \
  kalakar-test/postgres:16.16 --kill-after=10s 300 bash /scripts/backup-probe.sh postgres
