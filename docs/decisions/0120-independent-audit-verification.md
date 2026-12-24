# 0120 · Verify the previous India day's audit records independently

21 December 2026 · Codex · **Option C confirmed by Swayam on 24 December 2026** · 4.09, DM-17 §05 and §08

Independently check the previous day's audit records every day. The verifier has read-only
access and raises a critical alert if verification fails. This checks internal consistency.
Separate checks against protected external evidence are covered by 0121.

Keep the delivered Python verifier and all suite fixtures unchanged. Run a second,
application-side check in SVC-18 at 03:15 India time. For a manual retry use the
normal host command with `--run-job audit.verify_day`.

Use one repeatable-read view. Read raw rows as PostgreSQL JSON, preserving timestamp
microseconds. Merge disposal leaves in audit ID order. Send batches over a pipe to an
isolated Python process with the standard library only. Re-encode the raw rows, compare
each leaf and split the tree recursively, independent of the database's bottom-up fold.
Kept leaves have no raw row to re-encode. Verify their length and ordering. The verifier
returns only the count and root. It receives no database credentials, files of records
or service environment. Drop its stderr and fail closed on timeout or process failure.
The seed image uses the same Python pin as the data-model suite.

Require agreement on the leaf count and root, including empty days. Compare an existing
anchor index too. Raise P1 on verification failure. Agreement proves internal consistency
only. The external version and missing seals are checked separately under 4.08.
This verifier can also read an open day during a test. It cannot seal, approve, dispose
of data or create an anchor.
