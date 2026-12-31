# 0168 · Read-only checks after an interrupted Media erasure

31 December 2026 · Codex · **To be confirmed** · 2.51, 0127, 0144 and R-0044

An empty listing can follow a successful removal, an incomplete original
inventory or a lookup in the wrong place. Check the original evidence
before interpreting either listing.

Use the same version checks when preparing and rereading a stored
inventory. Require a master and an actual binary version of every named
key in each region, including historical keys. Keep delete markers
separate. Reject duplicates, malformed IDs and ambiguous destinations.
Compare only the region, key, version and marker. A fresh listing may
contain fewer versions. An unknown version or a changed marker stops
the comparison.

Read a pending DM-15 1.2 plan and its session and receipt in one MongoDB
snapshot. Check the event, person, synthetic scope, fences, session
revision, matching receipt details, expiry and order of the evidence.
Check both the asset ID and upload reference. Refuse existing completion
records. Require the following facts for each disposition.

- **Stored** · The retained master belongs to this asset. All known
  variants and previously published copies must be covered. A rejection
  at the processing gate can precede creation of variants.
- **No master** · Intake rejected the upload without retaining a master
  or any output. The plan and both listings must be empty.
- **Unreceived** · The upload expired without any receipt. The plan and
  both listings must be empty.

Keep storage calls outside the retryable database transaction. Read a
second snapshot after them and stop if any evidence changed. Return only
the disposition and a count of versions still present. This internal
check has no route, job, event subscription or deletion capability.

The check compares records. It cannot prove that writers stopped or
that storage replication drained. It cannot authorise erasure or record
completion. Keep 2.51 open for principal locking, outstanding links,
quarantine and version removal, real replication, invalidation evidence
and recovery through the final transaction. Preserve 0048 and 0127.
