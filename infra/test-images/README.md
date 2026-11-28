# infra/test-images

Images used **only** to run the data-model files in throwaway containers (checklist 0.26, 0.28):
each is a pinned base image (decision 0003) plus exact-version packages. Never used by the app.

| Image (local tag) | Base | Adds | Why |
|---|---|---|---|
| `kalakar-test/postgres:16.16` | `postgres:16.16-trixie` (decision 0011) | `python3`, `libfaketime` | `DM-17_merkle_verify.py`; the clock one year ahead |
| `kalakar-test/mongo-server:8.0.38` | `mongo:8.0` (decision 0004) | `libfaketime` | the clock one year ahead |
| `kalakar-test/mongo-shell:4.4.30` | `mongo:4.4` | `libfaketime` | applies the MongoDB schemas |
| `kalakar-test/mongo-shell:3.6.23` | `mongo:3.6` | `libfaketime` | runs the MongoDB suites |

Build all four: `bash infra/scripts/build-test-images.sh` (CI does this before the suites).

`libfaketime` does nothing unless `LD_PRELOAD` names it; `infra/scripts/run-suites.sh
--clock-ahead` sets `LD_PRELOAD` and `FAKETIME=+365d` on the server and on every client process,
so the server and the shells all see the same shifted clock.

The package versions are pinned. When a distribution drops a pinned version, the build fails;
update the pin on purpose (decision 0003) and record it in the build log.
