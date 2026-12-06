# 0042 · The console shows an applicant's or artisan's name and phone on request

- **Date:** 6 December 2026
- **Decided by:** the founder
- **Asked for:** task 1.74, the artisan screens (sessions 10 and 11)

## Questions

1. The console shows an applicant by ID, craft and visit only. May an approver see an applicant's
   name and phone on request, with step-up, each request logged, as decision 0032 does for staff?
2. May staff who can view a verified artisan see that artisan's name and phone the same way, for
   example to call them about an order or a payment?

## Answers

1. **Yes, both name and phone.**
2. **Yes, the same way.**

In both cases: one person at a time, only when asked for, after step-up, and every request recorded
in the audit trail. Lists never show them. The person asking must be allowed to see that applicant or
artisan, in that cluster. A test account sees only test people.

## Consequences

- The name and phone are read from the vault for that one request and are never stored outside it.
- This is a new vault grant that may read. `vault.test.ts` lists every such grant; this decision is
  the one it needs.
