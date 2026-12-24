# 0109 · DM-12 revision 1.3, address label and return note

19 December 2026 · Codex · **Return notes and address labels confirmed by Swayam on 24 December 2026** · decisions 0094, 0100 and 0101

Swayam chose Option C for saved delivery addresses. Buyers can label an address Home or
Office or save it without a label.

Swayam chose Option C for return requests. Buyers select a reason and may add a written
explanation. Only authorised staff can read it. Discard access to the explanation when
staff approve or decline the return. Legal review is still required before collecting real notes.

The reference folder stays untouched. The new sources live in `docs/data-model/versions/DM-12`.
The manifest check requires the exact two pairs alongside all delivered files. Revision 1.2 still runs
all 239 probes. Revision 1.3 adds 15 with a separate summary.
The migration extends the existing always-on return guard after all its 1.2 checks, preserving
the eight guards and their trigger settings.

An address can be Home, Office or unlabelled. The existing grant permits retirement only. A note is
optional. Only synthetic orders in development and tests may collect one pending legal advice. Tell
the buyer to avoid personal details. Staff review one note on request under the existing return and
vault permissions. Never include its words in an event, audit diff, queue or timeline.

Keep a note only while its return awaits a decision. The vault holds the sealed message under the
buyer's operational message_body grant for SVC-09. Order stores its token and a separate one-use key
bound to the request. On either decision a database trigger discards both atomically. The remaining
vault ciphertext cannot be opened from the live data. A failed request retains no key in Order.
Backup retention and permission to collect real notes remain legal questions.
