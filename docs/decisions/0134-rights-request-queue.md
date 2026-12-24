# 0134 · Rights intake and open requests

24 December 2026 · Codex · **Option C confirmed by Swayam on 25 December 2026** · admin design §8, DM-01 §09

Use a dedicated dashboard for requests to access, correct or delete personal data.
Track deadlines, flag overdue requests and record each outcome and reason. Deletion
requires a second person's approval. Legal deadlines remain subject to counsel's review.

Keep the three supported subject types for lodging a request. The queue can
display a corporate contact, but the intake contract does not accept one.
Keep the existing subject and request field names. Let staff select a copy,
correction or erasure with radio buttons. Retain both times in IST. Do not
default a deadline from the example in the design. The authorised person
provides it and the server checks it. Clear the form after successful receipt.
Keep the linked-subject advice. Discard the old receipt on the next attempt
so a refusal cannot appear alongside a previous success.

Show the open queue returned by the service and a lifecycle key. There is no
history endpoint here. Show the given deadline and, separately, the number
already due and those due in the next seven days, inclusive of the upper
bound. This is a display aid using the browser clock. No legal deadline or
retention calculation is implied.

Expand a row to inspect its scope, disposition, requester and permitted actions.
Distinguish a request waiting for another person from one already approved
and awaiting execution. Flag a conflicting requester and approver. Never offer
execution on that record. Preserve the server's permissions, step-up and
second-person checks. Closing a request still requires an outcome and reason
and is unavailable during execution. Do not infer completed erasure of pictures
from vault status. See R-0044.
