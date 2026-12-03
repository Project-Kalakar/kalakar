# 0020 · DM-18's T15 fixture is fixed in the repository, once, on the founder's instruction

- **Date:** 3 December 2026
- **Decided by:** the founder ("update DM-18 test date issue and fix it")
- **Closes:** request R-0005. **Changes:** decision 0013 (the revision was to come from a separate
  data-model session)
- **An exception, for this one change, to** CLAUDE.md rules 1 and 2 and plan §B0.3 (never edit
  `kalakar-reference/` or a test file). The rules stand for everything else.

## What changed

`DM-18_behavioural_tests.sql`, check T15 in `kalakar_eng_order`, one expression:

```sql
-- before
SELECT t.no('T15', 'saga_step_pending_has_no_end', t.step(1, 2,
  'confirm_reservations', 1, '{"ended_at": "2026-12-01T00:00Z"}'));
-- after
SELECT t.no('T15', 'saga_step_pending_has_no_end', t.step(1, 2,
  'confirm_reservations', 1,
  jsonb_build_object('ended_at', clock_timestamp() + interval '1 day')));
```

The end time is now always after the step's start, so only the rule T15 names can refuse the row,
on any date. **No schema, no other check and no count changed: 488.**

| | md5 |
|---|---|
| Before | `262f81375c53411d7fecde4e264609a4` |
| After | `497d5115c3646ef6c126d9f8c2a9c74b` |

The source in `kalakar-reference/02_data-models/DM-18/` and the copy in
`engines/_dm-18/tests/integration/` were changed together and are byte-identical (LF).

## Evidence

- PostgreSQL 16.16, local: **488/488 with the real clock and 488/488 one year ahead.**
- With `saga_step_pending_has_no_end` dropped in a throwaway database, T15 and only T15 fails
  (`accepted`), so the check still proves its rule.

## Left alone

T01 and R12 carry the same literal date. T01 is refused by a guard that runs before any check, and
R12 compares two fixed dates, so neither depends on today; both pass one year ahead.

## Consequences

- DM-18's own document (PDF, HTML source) is not changed and stays v1.2. **At DM-18's next revision
  this change must be carried in**, or the old fixture would come back with the new file.
- The copy of the file outside this repository, in the founder's strategy folder, is not changed.
