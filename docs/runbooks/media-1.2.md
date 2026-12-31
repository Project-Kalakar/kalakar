# Upgrading Media from DM-15 1.1 to 1.2

See [0144](../decisions/0144-dm-15-video-and-erasure.md). No change has been
made to the development Atlas database in session 27. No video rule ships.

## Disposable checks

Use Git Bash here. Give each test run its own output path. Run these steps
in order, with no other integration tests running. Keep the raw reports.

```bash
pnpm manifest:check
bash infra/scripts/test-media-reader.sh
bash infra/scripts/run-suites.sh --out scratch-real --jobs 1 --all
pnpm suites:read scratch-real --all
bash infra/scripts/run-suites.sh --out scratch-ahead --jobs 1 --clock-ahead --all
pnpm suites:read scratch-ahead --all
pnpm --filter @kalakar/mongo test:integration
pnpm --filter @kalakar/svc-media test:integration
```

Use paths under D:/Kalakar-temp instead of relative paths on the laptop.
Use `DM-15` in place of `--all` for a targeted run. The disposable runner
uses `base` to install just 0001, then `suite` for the 304 original probes
and 1.2 fixture preparation. The 4.4 shell installs 0002 over the populated
database. The 3.6 shell runs 222 new probes. Reapply 0002 to check a retry.
The 1.1 search reload stays pinned to 0001. Only disposable servers may run
these probes. The tests deliberately plant defects.

The normal bootstrap command `apply` and Testcontainers install both versions
without fixtures. The empty database must have nine collections, 18 invariants
and zero intake policies. The application can find and insert a purge plan,
and cannot update or delete it. A migration failure stops the bootstrap.

## Existing development Atlas database

1. Schedule a maintenance window. Stop all application writers, expiry jobs,
   relays and storage callbacks. Confirm the target with operations. Record
   the deployed application revision. Make an encrypted recovery copy and
   verify it on a separate restore before proceeding. Do not put a URI or
   client secret in a command line, ticket or log.
2. Check `pnpm manifest:check` and `bash infra/scripts/atlas-apply.sh check`.
   Confirm the 1.1 database has the expected eight collections. Verify strict
   validators, existing grants and indexes, run the stored pipelines and
   resolve any returned IDs privately. Check the cluster supports collMod.
   Use the 4.4 shell. Do not relax validation if a command is unavailable.
3. With the writers still stopped, use
   `bash infra/scripts/atlas-apply.sh upgrade-media-1.2` exactly once.
   The preamble uses the existing development login (0095). On an empty
   cluster use `apply DM-15` instead. Never run 0001 over existing data.
   Do not send legacy-shell role commands to Atlas. Production requires
   separate identities under R-0002. Extend only the Media application role
   with find and insert on purge_plan, with no bypass or delete grant.
4. Verify nine collections, strict/error validators, 18 empty invariant
   results, the two named plan indexes, matching row counts and unchanged
   policy versions. Confirm no other service received privileges. Check
   the built host's image routes with synthetic data before resuming traffic.
5. A partial failure must keep writers stopped. Capture the failing step
   without documents. Recheck the recovery copy. Fix the platform issue and
   rerun only 0002 if the metadata is still a recognised 1.1/1.2 mix. On
   unexpected drift or failed reconciliation, restore into a separate
   database and verify it before a controlled switch. Never drop or overwrite
   the original. Do not downgrade a database containing 1.2 records.

## Testing multipart uploads in isolation

[0145](../decisions/0145-admin-video-transfer.md) is available only to
synthetic uploaders on the test host with an explicit storage endpoint and
a two-person test rule. Use the fixtures in the suites. Do not set test mode
on a shared stack. All test bytes are invented. Run one suite at a time.

```bash
pnpm build
pnpm --filter @kalakar/svc-media test:integration
pnpm --filter @kalakar/host-seed test:integration
pnpm --filter @kalakar/host-seed test:journey video-upload.spec.ts
```

The Media tests use disposable MongoDB and MinIO. The host test uses the
authenticated admin route and signs against MinIO. The browser journey
intercepts storage and the API to exercise interrupted requests reliably.
Catalogue 18 and the additional audit actions require the standard
`host-seed --seed` deployment step on the next host refresh. This step
does not approve an intake rule. No change to the founder's database here.

If a transfer fails, retry the displayed step. A lost completion response
requires checking the receipt. Do not start another upload. A cancellation
may leave an empty marker until expiry. If cleanup fails, inspect the
expiry job and retry it on the same isolated test stack. Never manually
remove quarantine keys, remove fences or edit outbox rows. Discard test
containers through their own run's teardown only.

## Checking video processing in isolation

For [0146](../decisions/0146-video-processing.md) install FFmpeg and ffprobe
on the test runner with libx264, AAC, drawtext and an available font.
Confirm the two executables are on the PATH for pnpm. CI uses Ubuntu's
FFmpeg and DejaVu packages. Check the master and both short edges, silent
playback and a labelled WIP poster using the Media integration suite above.
It generates only synthetic silent video in temporary storage. Catalogue
19 supersedes 18 on the next standard host refresh.

Check [0151](../decisions/0151-video-encoder-tags.md) on the runner’s FFmpeg
version. Older encoders may write a compressor label after tag removal.
The worker copies the packets to a new container and inspects the result.
Run the Media suite with the tagged fixture and verify identical packets.
Budget private temporary space for the intermediate files as well as the
final movies. Never accept a residual label to get through a failed review.

The test job is `media-video-intake`. Run it once to remove raw material
and again to check gates and produce private files. A missing rule,
mismatching receipt, changed grant, fence or storage discrepancy needs
investigation. Preserve evidence. Never repair it by editing the state.
On transient storage failure restore access and retry the job. It checks
the master digest and resumes a partial set of renditions. Keep raw probe
output and tool error streams out of logs. After link expiry plus five
minutes `media-quarantine-sweep` can remove matched empty verdict markers.
An outstanding raw object under a stale grant remains private pending an
authorised retention or erasure operation.

## Reviewing recordings in the isolated test suite

See [0147](../decisions/0147-video-review.md). The test host shares one
serial queue across approval, staff withdrawal and the likeness consumer.
Keep one host only. Catalogue 20 updates the permission descriptions.
Use the same disposable Media and host checks as above, including the
browser journey in `picture-display.spec.ts`. The tests supply synthetic
identities without enrolling anyone on the development stack.

An uploader can see the receipt. A different reviewer must watch the
recording and confirm sound or silence. The desk shows private HD playback
through a [session-bound preview](../decisions/0167-private-video-previews.md).
Refresh a stale card, including after a restart. The same staff session
can request a byte range until expiry. Another session cannot reuse the
ticket. Check the original link again after a decision or withdrawal.
It must no longer return bytes. Keep ticket values out of logs and
screenshots. A missing grant or changed
notice prevents publication. Reject any recording with unconsented people,
names or locations including spoken information. A new grant needs a
fresh upload. Never treat a test identity's attestation as a live approval.

After an interrupted publish check all three copies against the private
files, the state, audit and event. Keep access blocked on any discrepancy.
Retry a failed invalidation before acknowledging a withdrawal. No manual
edits to approvals, grants, processed events or storage versions. A
withdrawal keeps private copies and cannot serve as an erasure receipt.

## Checking playback on the test host

For [0148](../decisions/0148-video-playback.md), use the same isolated
checkout, FFmpeg and disposable storage. After building, run in sequence

```bash
pnpm --filter @kalakar/svc-bff-buyer test
pnpm --filter @kalakar/web-buyer test
pnpm --filter @kalakar/svc-gateway test
pnpm --filter @kalakar/svc-media test:integration
pnpm --filter @kalakar/host-seed test:journey
```

The main journey uses a generated silent clip on a synthetic listing.
With H.264 support it plays the actual outputs at 1440 and 390 pixels.
Verify the poster, no automatic movie requests, byte window responses,
withdrawal, subsequent 404 and absence after reload. The separate display
journeys use an isolated loopback fixture for maker and verification
layouts. Keep the same single Playwright worker. Test the consent sequence,
notice and withdrawal during an outstanding read against Media directly.
These checks do not cover the live CDN or recovery of downloaded bytes.

## Rechecking saved inventories in isolation

See [0168](../decisions/0168-erasure-inventory-recovery.md). Run the Media
unit and integration suites in a disposable checkout. The recovery tests
use synthetic fixtures, MongoDB and two local versioned buckets. Verify
the initial master and every required historical key in both regions.
Include an empty expired upload, an intake rejection, a rejected master,
a late object version, a receipt linked by the wrong ID and a change
during the listings. The inspection should write no completion record.
Do not interpret a zero count as authority to acknowledge an event.

## Before enabling video or erasure

Keep all video intake and playback disabled until 1.61–1.64 are verified.
The service must check the current rule and grant in the write path. Stored
invariants are independent detection, never an authorisation mechanism.
Keep 2.51 disconnected pending the principal lock, executor, verified
replication, CDN confirmation and end-to-end retry drills. Re-list against
the sealed inventory on every resume. A new or changed version blocks
completion. Never infer an empty bucket from a failed request. Do not mark
ErasureCompleted processed until every affected session has a safe disposition.
