# 0010 · Where the data-model files the plan does not place are copied

- **Date:** 28 November 2026
- **Decided by:** the founder
- **Asked for:** stage 0, tasks 0.14–0.16 (plan §B3, §B8 stage 0 step 4)

## Question

The plan places each service's schema (`src/infrastructure/migrations/0001_dm-NN_schema.*`) and
suite (`tests/integration/`), and the digest copy (`docs/data-model/`). It does not say where
three things go: DM-18's single file for six engines, DM-02's and DM-09's upgrade-only
migrations, and the DM-00 switch primitive.

## Answer

| File | Goes to |
|---|---|
| `DM-18_schema.sql` | `engines/_dm-18/migrations/0001_dm-18_schema.sql`, once. Owned by none of the six engines; each engine's README points there |
| `DM-18_behavioural_tests.sql` | `engines/_dm-18/tests/integration/DM-18_behavioural_tests.sql` |
| `DM-02_migration_v1_2.sql`, `DM-09_migration_v1_2.sql` | **Not copied.** They upgrade a 1.1 database only (plan §B6, DM-09). `MANIFEST.md` lists them as deliberately not copied, with their md5 |
| `DM-00_switch_primitive.sql` | `packages/flags/tests/integration/DM-00_switch_primitive.sql`, beside the package that implements `switch_engaged()`. Run alone in its own container (it creates DM-14's role names) |

Placed by Claude Code from the files themselves, and told to the founder at the same time:

- `DM-17_merkle_verify.py` goes to `services/audit/tests/integration/`. Its header says "SVC-18
  Audit", it connects to `kalakar_audit`, and its 28 assertions are part of DM-17's
  PostgreSQL count (202 + 28 = 230 of the stated 307; the other 77 are ClickHouse's).
- DM-17's ClickHouse files go to `services/analytics/` (the founder's instruction):
  `src/infrastructure/migrations/0001_dm-17_analytics_schema.sql`,
  `src/infrastructure/clickhouse/DM-17_analytics_users.xml`,
  `tests/integration/DM-17_analytics_tests.py`.

## Consequences

- Every copied name is matched by a `-text` line in `.gitattributes` (decision 0006); no new
  line is needed.
- The DM-02 and DM-09 suites exclude their migration checks (plan §B8 table), so not copying
  the upgrade files changes no count.
