# 0013 · R-0005: DM-18 is revised first; CI stays red on it until then

- **Date:** 3 December 2026
- **Decided by:** the founder
- **Changed by:** decision 0020, the same day: R-0005 was fixed in the repository, so there is
  nothing to stay red. R-0001, R-0003 and R-0004 still follow in a later revision.

## Question

From 1 December 2026 DM-18's check T15 fails on the real clock (request R-0005). Is the
revision being arranged now, and with R-0001, R-0003 and R-0004? Until it lands, should CI stay
red on DM-18 or report a known failure?

## Answer

1. **The DM-18 revision (R-0005) is arranged now. R-0001 (DM-09), R-0003 (PostgreSQL 18+) and
   R-0004 (DM-12) follow later**, in their own revision. None of those three affects PostgreSQL
   16.16 (decision 0011).
2. **`data-models` stays red** on DM-18 until the revision lands. The result reader gets no
   exception.

## Consequences

- Any other failing suite, or any other failing DM-18 check, is new and is reported. The job
  summary lists every suite, so it is visible beside the red.
- 0.28, 0.46, 0.68 and 0.70 wait for the revision. Stage 0 cannot exit before it.
