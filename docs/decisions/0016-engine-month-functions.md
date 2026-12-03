# 0016 · The monthly partition job also calls the six engines' functions

- **Date:** 3 December 2026
- **Decided by:** the founder
- **Asked for:** stage 0, task 0.64
- **Adds to:** plan §B9 (month partitions)

## Question

Plan §B9's monthly job lists six functions, one each in identity, vault, payment, logistics, hub
and audit. DM-18 also gives each of the six engines its own function, `app.add_month(date)`, and
the engines' month partitions end in December 2027 like the rest. ENG-04's `promise_computation`
and `promise_computation_piece` are among them and are not `processed_event` tables. Should the
monthly job call the engines' functions too?

## Answer

**Yes.**

## Consequences

- The job covers twelve databases. It runs each function as the database's `_migrator`, under
  `SET LOCAL ROLE …_owner`, because every schema grants its function to its owner alone.
- The horizon alarm (from 1 September 2027) still covers every month-partitioned table of all
  nineteen databases. Seven have no month function and need the data-model revision before
  October 2027 (plan §B9): ledger, artisan, piece, provenance, availability, order and corporate.
- The same revision is needed for `processed_event` in identity, vault, payment, logistics and
  hub: their month functions extend another table and not that one.
