# 0130 · Scope returns to the current account's data

24 December 2026 · Codex · **Option C confirmed by Swayam on 25 December 2026** · 3.12, 0100, 0103, 0109

Keep test and real returns separate in the dashboard and backend. Match the order's
test status to the account's before showing a return, deciding it or recording receipt.

Checking the inputs to Overview found that the Order service authorised staff
before loading the returns queue but selected both sample and ordinary orders.
A decision or hub receipt also looked up a return by ID alone.

Check the order's sample flag against the authority issued for this call. Apply
the predicate before limiting either queue, when finding a delivered piece for
the buyer, and on the locked read and readback for staff actions. Use the same
refusal as an unknown return or non-returnable piece. Do not reveal state or
write an event on a mismatch. Keep the existing permission, ownership, sealed
note, reason, state and timing checks. No changes to existing data.

Exercise a synthetic order with both possible authority flags in an isolated
test. The second flag exists only in the fake permission response. No development
login or approval is used.
