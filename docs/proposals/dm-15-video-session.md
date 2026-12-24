# DM-15 revision session · video and erasure

**Session 27 update · 25 December 2026** · The model and compatibility work
is in [0144](../decisions/0144-dm-15-video-and-erasure.md). See the
[upgrade runbook](../runbooks/media-1.2.md) and [verification log](../build-log/2026-12-25.md).
1.60 awaits GitHub. The storage operations and recovery drills under 2.51
and the application features below remain open. The original brief follows.

Prepared 24 December 2026. This is a work plan for the separate data-model session
in §B15. It changes no validator, asset, media policy or approval. Video still blocks
launch. Read R-0006 and R-0044 in `docs/data-model/REQUESTS.md` before starting.

## Preserve the existing model

1. Reproduce DM-15 1.1 on a disposable replica set at each clock. Preserve the original
   304 assertions, schema, search templates and manifest exactly. Start a new version
   in `docs/data-model/versions/DM-15` under 0094. Supply an upgrade, an independent
   executable suite and a numbered decision. Include an existing document of every
   state in the upgrade tests. Confirm validators, indexes, role grants and invariants
   after both an upgrade and an empty bootstrap.
2. Cover all entry points. `infra/scripts/bootstrap-mongo.sh` applies the schema with
   the 4.4 shell. The 3.6 suite reloads that schema through SCHEMA_PATH for the search
   template cases. Keep that path pinned to 1.1. Run later assertions separately and
   require each summary exactly once. Check `packages/testing/src/mongo.ts`, the
   disposable runner, `infra/scripts/atlas-apply.sh` and the app's clause catalogue.
   Plan an explicit upgrade for existing Atlas data. Never rebootstrap a live database.
3. Add immutable LF copies and their md5s, update the result reader and run the
   manifest check from a fresh checkout. Plant individual validator, migration,
   counter and permission faults after passing controls. Repeat all suites on both
   clocks, the application checks, integrations and browser journey. Verify both
   GitHub jobs and both model clocks before counting 1.60.

## Acceptance cases for the new version

- Admit MP4 and QuickTime video uploads and H.264/AAC MP4 masters only under a
  video-enabled rule. Existing image-only rules keep working. Test missing, wrong
  and out-of-range duration, byte and dimension limits with synthetic policy data.
  Test the exact boundary of each gate and independently recompute the verdict.
  Never invent launch thresholds or put a rule into force.
- Distinguish artisan_at_work, piece_video and work_in_progress by subject and
  kind. A portrait or artisan at work always requires a principal. Require a current
  likeness grant for every depicted person and refuse footage the model cannot
  represent. Include audible names, places and unconsented voices at review.
- Separate poster and rendition profiles from the still-image format matrix. Require
  both 720p and 480p renditions and a poster with their own keys. Test missing,
  repeated and cross-asset keys, rotation, location in container and stream metadata,
  extra tracks, attachments, chapters and timed metadata. Keep work-in-progress
  watermark requirements on the poster and both renditions.
- Prove rejection and quarantine cleanup on interrupted multipart transfers and
  processing. Address R-0044 including late completions after erasure. Extend the
  inventory's key allowlist only alongside the new validator. Prove both storage
  regions, historical versions, deletion markers, cache invalidation and restart
  safety before any event acknowledgement.
- Version the media events. The current AssetApproved contract requires image
  profiles. Preserve v1 replay, and prevent video from satisfying DM-06's primary
  photograph condition in `services/piece/src/events/subjects.ts`. DM-07's asset
  reference is a UUID in the immutable chain. Exercise withholding a video without
  editing any historic link. DM-10 has no asset field. Check Catalogue, Search and
  the buyer page joins for assumptions about thumbnails and public image URLs.

## After the model

Proceed with 1.61–1.64 only after the revision. Test presigned multipart uploads
from the admin console, one bounded ffmpeg job at a time, human review and playback
on profiles, product pages and work in progress. Verify the poster, no preloading,
no autoplay with sound and byte ranges through the eventual CDN. The approved
limits, real consent wording, codec licensing and launch demonstration remain open.
