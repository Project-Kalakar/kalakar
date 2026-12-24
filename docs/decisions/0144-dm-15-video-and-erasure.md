# 0144 · DM-15 1.2 · Media storage, video evidence and interrupted erasure

25 December 2026 · Codex · **To be confirmed** · 0094, 0127, R-0006 and R-0044 · plan §B15

## Scope and compatibility

This is the separate model revision for 1.60. Install 0001 followed by 0002 on
a fresh database. Apply only 0002 to an existing 1.1 database with writers
stopped. The [runbook](../runbooks/media-1.2.md) covers retries and preflight.
Keep both delivered files, their copies, 304 original assertions and six search
templates unchanged. The stage 0 total for current DM-15 is 526 with the 222 new
assertions. Sources, service copies and hashes are in the [manifest](../data-model/MANIFEST.md).
The reference plan stays immutable. No video policy, limits, consent or erasure
has been put into effect.

## Media contract

- An image-only policy stays valid. A new permanent two-person policy can opt in
  by specifying all four video settings. Use the minimum display short edge in
  pixels after rotation, maximum duration in milliseconds, maximum source bytes
  and a nonblank detector version. All numbers are positive BSON int32. The
  session pins these fields. Look up the effective version when opening, before
  signing. A session cannot exceed its size limit. If actual bytes differ, stop
  processing and investigate. The stored pipelines detect absent, stale or
  mismatched policy evidence. They cannot authorise an upload.
- Accept MP4 and QuickTime declarations for video. Keep only an MP4 master,
  H.264 video and AAC audio if present. Silent recordings stay silent. The
  detector records source byte length, duration and corrected dimensions.
  Resolution passes at or above the minimum. Duration and bytes pass at or below
  the maxima. All three verdicts are mandatory before review. A failed gate
  cannot reach a usable state. The still-image profile matrix stays independent.
- Preserve the original `master/<uuid>`. Require `720p.mp4`, `480p.mp4` and
  `poster.jpeg` under `variant/<uuid>/`. The public prefix remains `pub/<uuid>/`.
  The labels refer to the short edge, including on a phone held upright.
  Both renditions retain the master's duration and audio choice. All three
  outputs for work in progress must be watermarked (0047). Confirm the lower
  resolution limit before enabling production. Do not silently upscale.
- Record whether container or stream location was present. Never retain coordinates
  or raw probe output. Require independent clean results for the master and every
  output, including rotation, metadata, location, extra tracks, timed data,
  attachments and chapters. These fields record evidence. Actual decoding,
  stripping, track selection, output inspection and bounded resource use are 1.62.
- `artisan_at_work` requires an artisan and one likeness principal.
  `piece_video` and `work_in_progress` require a piece. The current model can
  represent at most one identifiable person per file. Reject additional people,
  unidentified voices or missing permission. At review verify the current
  likeness decision, sequence and notice and record the check. Require a reviewer
  other than the uploader, including an audio check. Added review codes
  `MEDIA.AUDIBLE_NAME`, `MEDIA.AUDIBLE_LOCATION` and `MEDIA.UNCONSENTED_VOICE`.
  An audio check does not establish a legal right to publish a voice. Counsel
  still needs to settle consent and codec licensing.

## Integration boundary

The three existing Media events gain version 2 on the same topic. Kind is optional
for old messages. Video requires explicit kind and matching subject. Approval
names exactly the three output profiles. The JSON schemas widen the original enums.
The event definitions check the combinations when writing and reading. The
original v1 fixtures remain byte-identical. No decision to publish AssetErased
or consume ErasureCompleted under 2.51.

Piece accepts only a primary photograph. A work-in-progress video can produce
a MakingRecorded link. DM-07 stores the same asset UUID and withholds a withdrawn
link by a separate row, preserving history. DM-10 has no asset field. Catalogue
and Search return references to pieces. The buyer backend joins Media pictures
for the results, profile, piece and making history. Restrict that join, intake,
preview, review and queues to images outside an erasure fence. Refuse to
acknowledge a likeness withdrawal involving a live video until video unpublication
exists. Playback, withdrawal, upload and staff video screens remain 1.61–1.64.
Do not activate video while these safeguards are incomplete.

## Interrupted erasure

A fence identifies the erasure event on the session and asset. An open session
must expire under the fence. A late upload never becomes a receipt. Refuse
publication while fenced. Preserve the trigger through completion. A received
upload retains its session even after its likeness reference is cleared.
Separate three dispositions.

- **stored** requires the master and a complete two-region version inventory,
  including historical keys, delete markers and every required output.
- **no_master** requires a rejected intake and evidence of empty quarantine.
  No invented master, object version or zero-byte placeholder as proof.
- **unreceived** requires a fenced expired session with no asset. No fabricated
  asset or receipt.

The permanent `purge_plan` is keyed by UUID with one plan per asset. Only find
and insert are granted to the application. No update or removal by either service
role. It records the frozen session revision, bucket identities, closed multipart
uploads, empty quarantine, drained replication and the sealed inventory. No
personal fields. New `purge_record` completions reference the plan, match its
versions and record two final empty checks and a later CDN invalidation.
Preserve existing 1.1 proof. Retain rejected gate results and coded reasons on
the erased asset. Remove the media and both likeness references.

Validators protect individual documents. Stored invariants detect inconsistencies
between them. The executor still needs to serialize new intake by principal,
drain writers and outstanding links, fence affected rows with version checks,
recheck both regions and actual CDN acknowledgements, and commit the final records
and outbox together. Resume only a validated, sealed plan. Unknown versions,
late replication, a changed destination or ambiguous evidence must stop execution.
The new comparison is read-only. No delete capability or event claim under 0127.
Leave 2.51 open until the executor and real replication are verified.
