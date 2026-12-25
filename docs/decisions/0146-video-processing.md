# 0146 · Processing private videos on the test host

25 December 2026 · Codex · **To be confirmed** · 1.62 · §B8, 0047, 0144 and 0145

## Where it runs

Run a single job on the isolated Seed host. Register it only in the test
environment with an explicit storage endpoint. Require a synthetic video
receipt and asset, the same subject and uploader, matching policy evidence
and no fence. Recover the rule in force when the upload opened. A grant
must still cover anyone seen or heard and must predate the upload. Check
again before writes. Do not enable this worker on a shared stack.

Use the existing pipeline authority. Catalogue 19 describes its expanded
work. It gives nobody new access. Register distinct audit actions for a
clean master, rejection and entry into the review queue. Keep earlier
actions unchanged. The normal deployment seed must precede a host refresh.

## Processing

- Run one phase of one asset per invocation. Ignore overlapping invocations.
  Walk in ID order and wrap so a blocked file cannot starve the next one.
  A process-local guard is sufficient only for this single test host.
- Read quarantine length and type before decoding. Accept MP4 and QuickTime
  with matching file brands. Use a fixed MOV demuxer, local files only,
  disabled external data references and no shell. Keep only one picture
  track and an optional audio track. Reject ambiguity. Strip the source
  tags, chapters, extra data, subtitles and attachments. Let FFmpeg apply
  orientation. Produce H.264 with optional AAC. Keep silence when silent.
- Use `video.measurements.v1` for the three pinned gates. A 720-pixel
  minimum short edge is a consequence of the required outputs and no
  enlargement. The disposable worker caps files at 64 MiB and clips at
  120 seconds. These are test resource ceilings. They do not set live
  upload terms. Limit both dimensions to 4096, the area to 4096 × 2160
  and individual tool allocations to 128 MiB. Limit each call to 90 seconds
  and its captured output to 256 KiB. Limit codec and filter threads.
- Check each generated MP4 independently. Examine the container boxes,
  streams, codec, tags, side data and chapters. Allow only structural
  fields and standard handler names. Save location presence flags only.
  Refuse an audio track that extends beyond its picture. Check the clean
  duration, codec choice and rendition dimensions. Check the JPEG with
  the existing image metadata reader.
- Store and read back a private master before replacing the raw upload
  with a zero-length verdict. Preserve enough information to resume across
  that boundary. A changed digest, unexpected length, absent receipt or
  inconsistent verdict stops the transition. Sweep matching empty markers
  in batches after link expiry and the existing five-minute allowance.
  Never sweep a raw video, a fenced record or a pending receipt.
- Measure source length, playback duration and the corrected short edge.
  Failed gates produce reasons. Generate private 720p and 480p MP4s and
  a JPEG poster only on success. For work in progress burn the 0047 label
  into both videos and take the poster from the labelled HD rendition.
  Check existing writes on retry. A mixed or mismatching set stops review.
  Commit each state change with its audit and any rejection event.
  No publication, approval or playback is part of this worker.

## Before any real upload

Verify the production decoder build and codec rights, font, orientation,
HDR and audio handling with authorised samples. Confirm the limits, WIP
appearance, rights to voices and likenesses, and removal of location and
other metadata on supported phones. Require a hardened worker with sandbox
and total memory, CPU and disk limits. The per-call bounds above cannot
provide those. Prove process recovery, removal of abandoned workspaces,
principal locking, writer draining and revocation across all hosts. Keep
2.51 disconnected. Review, playback and CDN withdrawal need their own
verification. No production rule or founder approval is supplied here.
