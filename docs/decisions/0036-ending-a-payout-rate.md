# 0036 · Ending a payout rate early takes two people

- **Date:** 4 December 2026
- **Decided by:** the founder
- **Asked for:** the verification of Codex's work (session 9), task 1.28

## Question

Decision 0029 asks for a second person to lower an agreed rate. One person could still record the same
amount, or a higher one, with an end date earlier than the one agreed. Should that need two people?

## Answer

**Yes.** A rate that ends earlier than the one before it needs a reason and the same second-person
approval as a decrease (`artisan.payout_rate.decrease`).

## Consequences

- The row's kind stays what the amounts say (`correction` or `increase`); `approved_by` names the
  second person. DM-05 allows it on any row.
- A later end, or none, needs one person. DM-05 §07 wants no friction on a rise.
