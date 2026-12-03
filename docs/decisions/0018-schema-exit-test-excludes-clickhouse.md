# 0018 · Task 0.67 does not include DM-17's ClickHouse schema

- **Date:** 3 December 2026
- **Decided by:** the founder
- **Asked for:** stage 0, task 0.67 ("every schema applies cleanly")

## Question

Every PostgreSQL and MongoDB schema applies in CI. DM-17's ClickHouse schema has never been
applied; the plan runs its suite only once analytics is built. Does 0.67 include it?

## Answer

**No.** ClickHouse comes with analytics.

## Consequences

- 0.67 is ticked on the GitHub runs of 3 December 2026 (`data-models` 1 to 3: all 18 PostgreSQL
  and MongoDB schemas and the switch primitive apply; DM-18's own failure is a test, not its
  schema).
- The ClickHouse schema is applied and its 77 checks run when analytics is built, before anything
  relies on it.
