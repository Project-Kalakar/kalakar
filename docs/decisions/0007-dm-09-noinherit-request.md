# 0007 · Log DM-09's missing `NOINHERIT`

- **Date:** 28 November 2026
- **Decided by:** the founder
- **Asked for:** stage 0, task 0.18

## Question

OK to log DM-09's missing `NOINHERIT` in `docs/data-model/REQUESTS.md`?

## Answer

Yes. `kalakar_hub_migrator` and `kalakar_hub_app` are created `LOGIN` only; every other service
uses `LOGIN NOINHERIT` (DM-00 §04). The entry asks for the fix at DM-09's next revision. The
schema is used as shipped until then (rule 2).
