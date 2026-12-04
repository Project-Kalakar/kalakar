# 0039 · How Media makes an upload safe: quality, limits, animation, watermark

- **Date:** 4 December 2026
- **Decided by:** the founder
- **Asked for:** task 1.32 (session 10)

DM-15 and decision 0031 say what is checked and what is made. They do not say how good the encoded
pictures are, how large a picture may be once decoded, what happens to an animated file, or what the
watermark DM-15 requires on work in progress looks like. Four questions were asked; the founder
chose the recommended answer each time.

## Answers

| Question | Answer |
|---|---|
| Quality | The **master** is a JPEG at quality 95 with full colour detail (4:4:4), or a PNG when the upload was lossless (PNG, lossless WebP) or has any transparency. **Variants** use sharp's defaults, written out in the code: JPEG 80, WebP 80, AVIF 50. A JPEG variant of a transparent picture has a white background. |
| Pixel limit | **50,000,000 pixels.** A larger picture is refused as `MEDIA.SIZE_EXCEEDED`. This covers every phone's normal mode and the 48 and 50 MP modes; the whole picture is held in memory, about 0.6 GB at the limit. |
| Animation | An animated WebP or PNG (APNG), or a HEIC image sequence, is **refused** as `MEDIA.UNSUPPORTED_FORMAT`. A HEIC holding several still pictures is not animated: Media uses its primary picture. |
| Watermark | **None has been chosen, so Media refuses `work_in_progress` uploads** (`MEDIA.WATERMARK_NOT_CHOSEN`) until the founders choose one. To be asked again when provenance's making records are built. |

## Choices made without asking, because nothing anyone sees depends on them

- A picture is turned the way its camera meant (EXIF orientation, or HEIF's own transformations)
  and converted to sRGB through the profile it came with, or Display P3 when its HEIF colour box says
  so. No profile is kept in the master or the variants.
- The raw upload is purged by **overwriting it with an empty file**, not by deleting it: its signed
  link may still be alive, and the link's `If-None-Match: *` refuses a key that exists. The empty file
  records the verdict, so a run stopped between the purge and the database is finished by the next.
  A sweep deletes it five minutes after the link has expired, and also deletes any upload that
  arrived after its session ended.
- The only detector this build has is `resolution.short_edge.v1`. A rule that names any other is
  refused when it is requested, so two people cannot approve a rule that would hold every upload.
