#!/usr/bin/env bash
# Makes the HEIC fixtures from the pictures sources.ts wrote (see README.md in this folder).
# Run from Git Bash: bash services/media/tests/fixtures/heic/make.sh <the sources folder>
# heif-enc runs in a throwaway Debian container: no HEVC encoder is installed anywhere else.
set -euo pipefail

sources="$1"
here="$(cd "$(dirname "$0")" && pwd)"
# Git Bash needs D:/... paths for -v (CLAUDE.md lessons); Linux keeps the plain path.
to_docker() { (cd "$1" && (pwd -W 2>/dev/null || pwd)); }
image='debian:trixie-slim@sha256:8aa5a7bf5a1955bddbe7d74fcdd0b91ab30e74362a8b73af672b0481b35b44a0'

MSYS_NO_PATHCONV=1 docker run --rm \
  -v "$(to_docker "$sources"):/in:ro" -v "$(to_docker "$here"):/out" "$image" bash -euo pipefail -c '
  apt-get update -qq >/dev/null
  apt-get install -y -qq --no-install-recommends libheif-examples libheif-plugin-x265 >/dev/null
  heif-enc --version
  cd /in
  heif-enc -q 95 gps.jpg -o /out/gps.heic
  heif-enc -q 95 plain.png -o /out/plain.heic
  heif-enc -q 95 p3.png -o /out/p3-icc.heic
  heif-enc -q 95 --colour_primaries 12 --transfer_characteristic 13 p3-values.png -o /out/p3-nclx.heic
  heif-enc -q 95 alpha.png -o /out/alpha.heic
  heif-enc -q 95 red.png green.png -o /out/two.heic
  heif-enc -q 95 -S frame1.png -o /out/sequence.heic
  heif-enc -q 95 --rotate-cw 90 plain.png -o /out/rotated.heic
  for f in /out/*.heic; do echo "== $f"; heif-info "$f" | head -12; done
'
