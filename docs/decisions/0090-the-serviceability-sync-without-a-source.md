# 0090 · The pincode serviceability sync, built before it has a source

- **Date:** 16 December 2026
- **Decided by:** Claude Code, at the founder's request to keep building; **to be confirmed by the founder**
- **Asked for:** task 3.23 ("Pincode serviceability, with its nightly sync (DM-08)"); plan §B9 ("Serviceability
  sync · Nightly (stage 3) · Pull the pincode master into `pincode_serviceability`"). ENG-04 checks every
  promise against a sync (DM-18 §09), and an order cannot exist without its promise (DM-12 O09), so this comes
  before the delivery-promise engine and Order.

## What exists now

`syncServiceability(source)` in SVC-11 (`services/logistics/src/application/serviceability.ts`), on DM-08's
`serviceability_sync` and `pincode_serviceability` as shipped:

1. The master is fetched outside any transaction. A master that breaks DM-08's own rules (an empty one, a
   courier with no pincode, a pincode of another shape or listed twice, a serviceable pincode with no transit,
   an unserviceable one with a transit, a transit ending before it starts, a zone of another shape) is
   **refused whole** (`LOGISTICS.BAD_MASTER`), and nothing is recorded.
2. Every courier it names must already be known: couriers are reference data the service cannot write, seeded
   with the aggregator (2.07). A master naming another is refused (`LOGISTICS.UNKNOWN_COURIER`).
3. Its counts are worked out against what is held, and the sync's own record is written first (it is never
   updated); then every pincode it lists names that sync and its time, and a pincode a covered courier no
   longer lists is **withdrawn**: unserviceable, with no transit.

## Choices made

1. **No source in the host.** The only real master is the shipping aggregator's (task 2.07, waiting for its
   account). A sample master in development would put invented transit days for real pincodes on the
   development site, which is an invented real-world figure (plan §B14, CLAUDE.md rule 5). So the host runs no
   sync yet; the tests use a labelled synthetic source of their own.
2. **Not ticked:** 3.23 is done when the aggregator's master is fetched nightly.
3. **Consequence:** until there is a sync, ENG-04 can promise nothing, and so no order can be placed, in
   development as in production. ENG-04 and Order are built and tested with synthetic syncs in their tests.
