# 0086 · The payout engine watches the ledger's payouts

- **Date:** 16 December 2026
- **Decided by:** Claude Code, at the founder's request to work without stopping; **to be confirmed by the
  founder**
- **Asked for:** tasks 2.41 to 2.44 (DM-18 §05, §10; plan §B6, §B9). The founder was asked (15 December)
  whether ENG-05 should take the payout scheduling over from the ledger, or watch the ledger's payouts and
  keep the 48-hour list and its saga steps only. The answer slot of session 19's message still held both
  options, so no answer was given.

## Why watching

Taking the scheduling over would change decision 0083, which the founder confirmed: the ledger schedules
each piece's payout on the seventh day itself. Watching changes nothing in the ledger, and everything it
builds is also needed if the founder chooses the other answer: the saga per (order, piece), its deadline,
the exception queue and the 48-hour list. Choosing "take over" later adds the commands to SVC-13; nothing
built now is thrown away.

## What exists now

- **`packages/sagas` (2.41):** DM-18 §05's primitive over the three saga tables of any of the four saga
  engines: a saga started under the rule version in force at its start (one per key, also under a race),
  moved only along the twelve edges, steps written pending with the derived key and decided once (a resume
  sends the same key, a retry a new one), compensations, a person's resolution, the exception queue, and
  open sagas by deadline.
- **`engines/payout`, ENG-05 (2.43):** two consumer groups and an hourly run.
  1. `eng_payout.delivery` on `OrderDelivered`: one `artisan_payout` saga per piece, keyed
     `order_…:piece_…`, **born at the delivered instant**, so its `payout.timing` version is the one in
     force when the maker's clock began (DM-18 §10). `record_delivery_clock` records the promise: the
     India day of delivery plus the version's days (seven at version 1), at its release time (11:00 in
     India). That instant is the saga's deadline.
  2. `eng_payout.payout` on the ledger's `PayoutScheduled`, `PayoutReleased` and `PayoutFailed`:
     `schedule_payout` is decided by the ledger's own schedule, not commanded. A ledger date later than the
     promise goes to the exception queue (`raise_exception`, `PAYOUT.LATE_SCHEDULE`); the deadline stays
     the promise. A payment completes the saga. A failure is recorded with its class
     (`PAYOUT.BAD_BENEFICIARY`, …) and, with `transfer_retry_limit` null, goes to a person
     (`retry_transfer`, manual); the saga is compensating until the payment, whose recorder, a person,
     resolves each failure before it. A payout event before its delivery is refused (`PAYOUT.NO_SAGA`) and
     delivered again.
  3. **The hourly run (2.44):** at a payout's due time it closes the return window (`check_return_window`;
     nothing can open a return before Order publishes `ReturnRequested` in stage 3) and waits for the
     founders' payment on the manual rail; any payout past its due time and unpaid raises
     `payout.overdue`, every hour, until it is paid. Each saga is moved alone.
- **The 48-hour list (2.44):** every open payout due within 48 hours, the late included, soonest first,
  with its step, why it is compensating and how many exceptions wait for a person. Shown in the admin
  console's Payouts section ("Due within 48 hours") to those who may see payouts (`payout.view`); a test
  account sees test payouts only. The monitoring page (task 4.12) will show the same read.

## Choices made

1. **Watch, not command** (above). ENG-05 sends SVC-13 nothing: `verify_obligation`, `check_reserve` and
   `execute_transfer` are not taken. The obligation is recorded at capture (stage 3); the ledger refuses a
   payment from an empty reserve and forecasts a shortfall itself (0083); the founders pay by hand.
2. **`PayoutScheduled` is consumed**, which plan §B6's list for ENG-05 does not name: under this decision it
   is what decides `schedule_payout`. `CorporateOrderDelivered` (stage 5) and `ReturnRequested`,
   `ReturnReceived` (stage 3) are not wired yet, because nothing publishes them.
3. **In production a test event starts nothing**, as the ledger posts nothing for one (0083).
4. **The principal** on the engine's compensations is DM-18's own name, `system:eng_payout.scheduler`. It
   holds no permission and has no role, as 0084 did for SVC-15's principals.
5. **No audit records from the engine.** Its only person is the one who recorded the payment, an act the
   ledger already audits; the engine writes that person on the resolution (DM-18 C09).
6. **The run is every hour from the host's start,** not on the hour; a window closes within an hour of
   11:00.

## Left for later

- Under the other answer: `schedule_payout`, `check_reserve` and `execute_transfer` as commands to SVC-13,
  and the 11:00 release run by `system:eng_payout.scheduler`.
- Returns (stage 3): `hold_for_return`, `cancel_for_return`, and the return window as Order defines it.
- A screen to resolve an exception by hand (the monitoring page, stage 4).
- ENG-03, the pricing engine (2.42), waits for `pricing.bands` v2 from the founders.
