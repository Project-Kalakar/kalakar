# 0092 · The delivery promise (ENG-04), as built

- **Date:** 16 December 2026
- **Decided by:** Claude Code, with the founder's formula of session 19 ("the ship-by date is the later of
  now plus promise.policy's hours for the piece's posture and a village piece's next batch departure,
  closures skipped; delivery is ship-by plus the courier's transit days; no confirmation-SLA or hub-queue
  extension while those figures are null"); **to be confirmed by the founder**
- **Asked for:** task 3.21; plan stage 3 item 5; DM-18 §09 (T-18.11, T-18.12); D-26, D-27.

## What exists now

`engines/promise` (`@kalakar/eng-promise`) on DM-18's `kalakar_eng_promise` as shipped, and two reads it
asks of other services at the moment it computes (DM-18 §09: nothing mirrored, nothing consumed):

- SVC-03's `PIECE_TRAVEL`, already there: each piece's posture, place and cluster.
- SVC-11's new `PROMISE_INPUTS`: a cluster's first **planned** departure on or after a day (DM-08's
  `batch_departure_next_for_cluster`; a closure has already suppressed the departures it covers), and a
  pincode's rows in the local master with the latest completed sync.

## The computation

1. **promise.policy** is the version in force at the instant of computation (v1, DM-18's seed: hub-held
   24–48 hours, village-held 168, made to order 240–504; the confirmation SLA, the hub's queue threshold and
   the confidence method null).
2. **Each piece's dispatch-by day** is now plus its path's **latest** hours, as an IST calendar day. A
   village piece's is no earlier than its cluster's next planned departure. The null figures add nothing.
3. **The path a piece takes now:** at the hub, the hub's (whatever its posture, so a village piece that has
   arrived waits for no departure); with its maker, or on a batch towards the hub, the village's, which
   waits for the cluster's next departure (for a piece already on a batch this is later than it will be,
   never earlier); made to order, its own, naming no departure (DM-18 M24). With a courier, a customer, on
   its way back or lost: no promise (`PROMISE.NOT_PROMISABLE`). The path is what is recorded as the
   piece's `stock_posture`.
4. **Several pieces** quote the slowest (D-26); of two as slow, the first asked for.
5. **Delivery** runs from the dispatch-by day plus the fastest serviceable courier's least transit days to
   the slowest's most: the courier is chosen at dispatch, so the range covers every courier that may take
   it. No serviceable courier: `unserviceable`, blocked before payment (F-12).
6. **Confidence** is null, not assessed (DM-18 M30), while the policy has no method.

## What is recorded

A checkout's and a revision's computation, in one transaction with each piece's own date and departure
(DM-18's commit check holds the slowest). A product page's lookup is computed and not recorded (DM-18 §09).
An unserviceable answer at checkout is recorded with no pieces.

## Refused by name, nothing recorded

`PROMISE.NO_SYNC` (no serviceability master was ever synced: decision 0090, so in development and in
production **no order can be placed until the aggregator's master is synced**), `PROMISE.NO_DEPARTURE` (a
village piece whose cluster has no planned departure in the calendar), `PROMISE.UNKNOWN_PIECE`,
`PROMISE.NOT_PROMISABLE`, `PROMISE.BAD_PINCODE`, `PROMISE.BAD_REQUEST`, `PROMISE.NO_POLICY`.

## Choices made, for the founder to confirm

1. The **latest** hours of each path, not the earliest: a promise that errs late (D-26's "honestly").
2. A departure on the day of computation still counts, whatever the hour.
3. **Staleness:** DM-08 §09 says checkout reads the master below a `logistics.serviceability` staleness
   ceiling and re-confirms live above it. DM-08 ships no version of that rule and there is no live call
   until the aggregator (2.07), so ENG-04 reads the master as it stands. The ceiling is a question for the
   founders when the aggregator is chosen.
4. **Visible to buyers** (when Order and the checkout pages use it): the dates themselves, as above.

## Found on the way

SVC-11's nightly sync (session 19, 0090) counted a withdrawn pincode as changed but not as seen, so a
night on which a courier withdrew more pincodes than its master listed was refused whole by DM-08's
`serviceability_sync_changed_le_seen`, and the master would have stayed as it was. A withdrawn pincode is
now counted as examined; a test covers such a night.
