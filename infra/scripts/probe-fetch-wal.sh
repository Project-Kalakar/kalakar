#!/usr/bin/env bash
# Only PostgreSQL inside the synthetic backup probe may call this helper.
set -euo pipefail
umask 077
[[ -e /.dockerenv && "$PWD" = /work/replay && "$(stat -f -c %T .)" = tmpfs ]] || exit 2
[[ $# = 2 && "$1" =~ ^[0-9A-F]{24}$ && "$2" = pg_wal/RECOVERYXLOG ]] || exit 1
setdir="/work/staging/wal-$KALAKAR_PG_SYSTEM_ID-$1"
[[ -f "$setdir/wal.cms" ]] || exit 1
(cd "$setdir" && sha256sum -- wal.cms | cmp -s - SHA256SUMS)
openssl cms -decrypt -binary -inform DER -recip /work/synthetic.crt -inkey /work/synthetic.key \
  -in "$setdir/wal.cms" -out /work/fetched
sha256sum < /work/fetched | cmp -s - "$setdir/SOURCE"
mv /work/fetched "$2"
