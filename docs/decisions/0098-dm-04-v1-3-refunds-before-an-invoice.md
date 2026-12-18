# 0098 · DM-04 revision 1.3: a refund of money taken before any invoice

- **Date:** 17 December 2026
- **Decided by:** Claude Code, under decision 0094 item 12 (the founder allowed new data-model
  versions written beside the old, each with its own decision)
- **Confirmed by:** the founder, 18 December 2026 (decision 0102)
- **Asked for:** tasks 3.03, 3.16, 3.31, 3.32: a late capture's refund and a QC failure's refund

## What was wrong

DM-04 v1.2's `refund_completed_has_credit_note` requires every completed refund to name a credit note,
and a credit note reverses an invoice. DM-04 §13 issues the invoice at dispatch. So money taken for an
order that is never dispatched has no invoice and can have no credit note: a capture after the piece
was sold to someone else (D-30, F-16), a piece that failed its inspection (F-03), an order cancelled
before dispatch. No GST invoice was raised for that money, and its refund could never complete.

## Revision 1.3

Written beside revision 1.2, whose files are unchanged:
`kalakar-reference/02_data-models/DM-04/DM-04_migration_v1_3.sql` and
`DM-04_v1_3_behavioural_tests.sql`, copied byte for byte to
`services/payment/src/infrastructure/migrations/0002_dm-04_migration_v1_3.sql` and
`services/payment/tests/integration/DM-04_v1_3_behavioural_tests.sql`, both in `MANIFEST.md`.

1. `app.refund.before_invoice boolean NOT NULL DEFAULT false`: a refund of money taken before any
   invoice says so. A v1.2 refund, which says nothing, is not one.
2. `refund_completed_has_credit_note` becomes "completed means a credit note, or before an invoice".
3. `refund_before_invoice_has_no_note`: such a refund names no credit note.
4. `refund_before_invoice_ck`, a constraint trigger deferred to commit and enabled always: a refund
   claimed before an invoice is refused (`KLK.REFUND_INVOICED`) when the order has an invoice of its
   own. At commit, so a refund and an invoice written in one transaction are judged together.

## Proof

The v1.2 suite runs unchanged first, on the upgraded schema: **64 of 64**. Then revision 1.3's nine
(V01 to V08, with V07b): the before-invoice refund accepted; the old rule still holding for one that
does not say so; no credit note on such a refund; an invoiced sale refused, also when written in one
transaction with its invoice; an invoiced sale refunded with its credit note as before; a v1.2-style
refund accepted and not claiming; the guard deferred and enabled always. **73 of 73**
(`read-suite-results.mjs` now expects 73 for DM-04).

## How it is applied

- `bootstrap-pg.sh` applies the delivered schema, then each `000N_dm-nn_migration_*.sql` in order.
  `run-suites.sh` runs a model's `DM-nn_v*_behavioural_tests.sql` after its delivered suite, in the
  same database. `check-manifest.mjs` treats any `000N_dm-nn_` file as a data-model copy.
  `.gitattributes` gains `0*_dm-*_migration_*.sql -text`.
- The laptop's development database was upgraded by hand on 17 December 2026 (psql, the copy above);
  the column was absent before and the guard present after.
- Settles nothing in `REQUESTS.md` that was raised there; the need was found building 3.16.
