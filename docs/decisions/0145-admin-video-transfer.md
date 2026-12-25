# 0145 · Admin multipart video transfers

25 December 2026 · Codex · **To be confirmed** · 1.61 · §B8, 0135, 0143 and 0144

## When it is available

Limit the first implementation to the single test host using its disposable
MongoDB replica set and MinIO. Require an explicit test environment, a storage
endpoint, a synthetic identity, `media.upload` on every operation and a
two-person rule with video limits. Leave the development laptop and production
disabled. No live threshold, rule, account or role assignment ships. The test
fixture uses the existing approval API. Keep the real rule editor image-only
until the application and legal prerequisites in 0144 are met.

Catalogue 18 clarifies the description of `media.upload`. Its sensitivity
and grants stay the same. The three video audit actions are distinct from
the original image actions, which remain unchanged. Use the normal host
seed before starting a rebuilt stack. Do not create a staff account.

## Transfer

The Pictures desk follows the supplied admin Pictures form and progress
design. Show its Video tab to synthetic uploaders with a video rule. Select
the purpose, subject and one likeness principal for anyone seen or heard.
An artisan at work always needs a principal. The form only accepts MP4 or
QuickTime declarations. Treat the contents as untrusted until processing.
Keep the file and progress in memory while switching views, without writing
a link, file, original name or principal to browser storage.

Media owns the session, asset ID and quarantine key. The admin API accepts
open, part, complete and abort. Match the uploader and full original request
on retries. The accepted policy at opening sets the deadline, bytes and gate
settings even if a later rule is published. Check the consent mirror before
opening, signing and recording receipt. A later grant requires starting
again. Filter fenced rows out of lookups and compare version and fence on
the transactional state change. The test host serializes commands by session.
The production intake lock across writers and principals remains open (2.51).

Sign one 8 MiB part at a time with the final part shortened to the remaining
bytes. This is a transport choice. DM-15's largest positive int32 file fits in
256 parts. Keep the original expiry. The browser sends a slice without
credentials or referrer. A retry keeps the same session and repeats only
the failed step. On a lost completion response, check the existing receipt.

Find the active multipart ID by exact key on storage. Stop on an ambiguous
or truncated listing. Rebuild the completion list from storage's ordered
part numbers, lengths and ETags. Only Media can complete the object.
Condition completion on an empty key. Recheck the actual object and the
deadline. After a crash between storage and MongoDB, recover from object
metadata. Record the receipt, received asset and audit together. A user
cancelling after the receipt gets that receipt back.

An abort closes outstanding parts and writes a zero-byte cancellation
marker in the unversioned quarantine. DM-15 has no cancelled session state.
Keep that marker until the deadline to prevent reopening. The expiry job
aborts unfinished parts, checks they are gone, removes the quarantine key
and commits expiry and audit. No asset on cancellation or expiry. A failed
cleanup is retried. An erasure fence transfers responsibility to 2.51.

## Limits of this step

A receipt says only that bytes reached private quarantine. 1.62 must probe,
strip, encode, inspect and dispose of the raw upload. 1.63 and 1.64 still
own review and playback. Before any real use, verify storage permissions,
CORS, lifecycle cleanup for abandoned multipart uploads, transfer recovery,
licensing and consent, the approved policy and the deployment safeguards
in the [Media runbook](../runbooks/media-1.2.md). No public URL or publishing
permission is issued by this change.
