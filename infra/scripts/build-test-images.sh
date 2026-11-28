#!/usr/bin/env bash
# Build the four data-model test images (infra/test-images/README.md; checklist 0.26, 0.28).
set -euo pipefail
export MSYS_NO_PATHCONV=1
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# Docker Desktop on Windows needs D:/...; Linux uses the path as it is.
ROOT_NATIVE="$( (cd "$ROOT" && pwd -W) 2>/dev/null || printf '%s' "$ROOT")"
build() { # tag, folder
  echo "build-test-images: $1"
  docker build --quiet --tag "$1" "$ROOT_NATIVE/infra/test-images/$2" >/dev/null
}
build kalakar-test/postgres:16.16 postgres
build kalakar-test/mongo-server:8.0.38 mongo-server
build kalakar-test/mongo-shell:4.4.30 mongo-shell-4.4
build kalakar-test/mongo-shell:3.6.23 mongo-shell-3.6
echo "build-test-images: done"
