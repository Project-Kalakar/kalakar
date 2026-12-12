# 0072 · The cluster calendar: how far ahead, closures, and what cannot be published yet

- **Date:** 13 December 2026
- **Decided by:** Claude Code, while the founder was away; **to be confirmed by the founder** (the horizon
  by operations, DM-08 §15 item 4)
- **Asked for:** task 2.01 (DM-08 §03)

## Choices made

1. **Twenty-six weeks ahead,** topped up every night at 02:30 India time. DM-08 §15 calls this "the obvious
   answer" and leaves it to operations: it is the furthest date a delivery promise can be quoted, and it is
   one constant.
2. **The cluster's weekday stays Artisan's** (DM-05); Artisan now tells other services each cluster's
   weekday and whether it is active (`CLUSTER_RHYTHM`), with no caller because a nightly run asks. A changed
   weekday never moves a departure already made: the new day begins the week after the last one, so no week
   has two. A cluster that is not active gets no new departures.
3. **A closure** needs `batch.calendar.edit` in the cluster. It takes away the planned departures inside its
   window from today on, never one a batch already uses and never a day that has passed; narrowing, widening
   or removing it brings them back or takes them away. Two closures may not cover the same day; one may begin
   the day another ends.
4. **The calendar is kept as it stood.** A departure already missed keeps its reason, so a closure that
   caused one cannot be removed or moved off it; it can be ended early.
5. **Closure codes:** no `CAL.` code is written (DM-08 §15 item 3), so as for every other namespace (0058,
   0061, 0063) real accounts get none and test accounts a labelled synthetic one. Operations writes them;
   DM-08's own example is `CAL.WINTER_ROAD_CLOSURE`.
6. **Couriers are read, not written:** DM-08 gives the service no right to add one, and the real list comes
   with the shipping aggregator (2.07). The list is empty until then.
7. **Not published:** `ClusterCalendarChanged` (request R-0026: it must be keyed by a batch, and a closure has
   none).
8. **In production a test account changes nothing here,** because DM-08 cannot mark its rows (request R-0025).

## Consequences

- The screens for this are the ops console's (2.17, 2.18); until then it is reached through the service's
  contract.
- `kalakar_logistics` is now one of the databases the host test searches for personal values. A closure's
  `note` is free text a person types: the screen that takes it must say to name no one.
