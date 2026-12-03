# 0014 · MongoDB "clock one year ahead": the shells carry the shift

- **Date:** 3 December 2026
- **Decided by:** the founder
- **Asked for:** stage 0, tasks 0.28 and 0.70

## Question

mongod 8.0 hangs under libfaketime, so only the two legacy shells (which apply the schemas and
run the suites) run with the clock one year ahead. No MongoDB schema or suite reads the server's
clock (no `$$NOW`, no `$currentDate`; checked 28 Nov 2026). Is this method accepted?

## Answer

**Accepted.**

## Consequences

- The clock-ahead run of DM-10, DM-15 and DM-16 counts for 0.28 and 0.70 once GitHub has passed
  it.
- If a later revision of one of these files reads the server clock, the method no longer covers
  it: ask again.
