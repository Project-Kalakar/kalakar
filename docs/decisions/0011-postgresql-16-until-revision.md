# 0011 · PostgreSQL 16 now; 19 after a data-model revision

- **Date:** 28 November 2026
- **Decided by:** the founder
- **Asked for:** stage 0, task 0.19 onward (decision 0003 said: if a suite fails on 19, stop,
  run it on 16, and report)
- **Changes:** decision 0003, for PostgreSQL only

## Question

Every PostgreSQL schema applies cleanly on PostgreSQL 19.0, but five behavioural checks fail
there. Which PostgreSQL should development, CI and production use for now?

## Evidence (28 Nov 2026)

Each suite run in its own fresh container with only its own schema applied
(`bootstrap-pg.sh --only`), schema and suite exactly as copied (md5 in `MANIFEST.md`):

| Server | Result |
|---|---|
| 16.16 | Every suite at its stated total, none failing: DM-01 92, 02 88, 03 64, 04 64, 05 84, 06 214, 07 212, 08 176, 09 175, 11 202, 12 239, 13 385, 14 361, 17 202, 18 488; switch primitive 14 |
| 17.12 | All of the above except DM-12 N04 (238/239), 3 runs of 3 |
| 18.7 | Five checks fail: DM-07 R20, R21 (210/212); DM-13 R26 (384/385); DM-14 A15 (360/361); DM-18 G5 (487/488) |
| 19.0 | The same five as 18.7; everything else passes |

**Cause of the 18+ failures:** from PostgreSQL 18, the constraints generated for a foreign key
that references a partitioned table are named `<name>_1`, `<name>_2` where 16 and 17 name them
`<name>1`, `<name>2` (shown directly: `pc_a_fkey1` on 16.16, `pc_a_fkey_1` on 19.0). DM-07's
rename loop and DM-00's Gate 4 pattern (`_fkey[0-9]*$`) were written for the old form. On 18+,
DM-07's supersession clones keep generated names (`provenance_event_supersedes_fk_5`, not
`…_fk_p05`), and Gate 4 no longer sees a planted generated name. Request R-0003.

**Cause of the 17 failure:** DM-12's test helper `t.gate_shape()` uses `array_agg(… ORDER BY
1)`, which orders by the constant 1, so the array's order is whatever order the catalogue
returns; N04 compares it with a fixed order. A test-file defect, not a schema one. Request
R-0004.

## Answer

**PostgreSQL 16.16** for development, CI and production, pinned by digest
(`postgres:16.16-trixie@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a`).
It is what the data models were executed against, and every suite passes on it. It is supported
until November 2028.

Move to PostgreSQL 19 when a data-model revision (R-0003) makes the schemas and suites work with
18+'s naming, and every suite passes on 19.

## Consequences

- Decision 0003's "latest stable" stays for everything else (Node 26, pnpm 12, packages).
- Docker Compose, `dev-db-bootstrap.sh` and CI use 16.16. The development server built on 19.0
  in this session was deleted and rebuilt on 16.16 (`pnpm dev:reset`); it held only the empty
  schemas.
- Agrees with plan §B2 (PostgreSQL 16) again; no plan disagreement remains for PostgreSQL.
- The 19.0 image stays on the laptop for the move.
