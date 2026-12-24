# 0127 · Inventory both copies before erasing an image

24 December 2026 · Codex · **Option C confirmed by Swayam on 25 December 2026** · part of 2.51, DM-15 §09, R-0044

For an authorised erasure request, automatically locate every version of the image
in both storage regions. Stop if the match or inventory is uncertain. This decision
covers the read-only inventory and grants no permission to delete images.

Prepare a read-only inventory for a separate erasure executor. Keep it outside the
ordinary upload and review paths. Accept only the current ErasureCompleted event
with a matching principal in both the payload and aggregate, a matching sample
scope and an image depicting that person. Require a purged quarantine and a master.
Stop for a published, in-flight or rejected asset. Withdraw approved pictures first.

List every version and delete marker under the exact master, variant and public
keys. Include historical profiles missing from the current record. Refuse an
ambiguous listing, an unversioned object, a duplicate version or a key without
an actual binary version in each region. Preserve each region's own version IDs.
The two deployment buckets must be independently verified in their named regions.
Test with synthetic buckets on a single disposable MinIO server.

This gives the executor a plan to persist before any destructive work. It grants
no deletion capability, records no purge and consumes no event. Never wire a
consumer that cannot finish or recover. R-0044 needs a way to fence new uploads
and publication, retain the plan across interruptions and deal with rejected
likenesses. Deployment also requires real replication, a dedicated executor,
post-deletion verification, CDN invalidation, the DM-15 transaction and downstream
AssetErased consumers. Keep 2.51 open and follow 0048.
