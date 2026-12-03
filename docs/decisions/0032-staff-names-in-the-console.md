# 0032 · The console shows who a member of staff is, one person at a time

- **Date:** 4 December 2026
- **Decided by:** the founder
- **Asked for:** the verification of Codex's work (session 9), tasks 1.21 and 1.22

## Question

The staff list and the approvals showed only account IDs, so the wrong person could be suspended or
approved. May Identity (SVC-01) read a member of staff's name, and the address a pending invitation is
for, from the vault?

## Answer

**Yes: only when someone presses "Show", has stepped up, and every reading is logged.** Names of staff,
and the emails of one's own pending invitations.

## Consequences

- Two grants of DM-01 §06 widen: SVC-01 may detokenise `full_name` and `email` of the `identity` class.
  `--seed` widens them where they were seeded without it, and only these two.
- It needs `privacy.token.detokenize` (step-up), which SUPER_ADMIN and FOUNDER hold and ADMIN does not.
  The vault asks again itself and writes the log row in the transaction that reads the value.
- A DM-01 grant is per service and class, not per kind of person, so the vault would also let SVC-01 read
  a buyer's or an artisan's name or email of that class. SVC-01's code reads only `user_kind = 'staff'`
  rows and the caller's own pending invitations, and a test holds each.
- Until now a test held that SVC-01 reads nothing back. It now lists every grant that may read, so that
  the next one is seen. DM-01 §01 keeps sign-in and personal data apart; this decision narrows that gap
  for these two classes, and a stolen SVC-01 could use it only through a person's step-up.
- The value is held in the page while it is shown, and nowhere else.
