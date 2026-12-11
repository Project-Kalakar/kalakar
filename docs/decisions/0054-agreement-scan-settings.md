# 0054 · Signed agreement scans: what is hashed, and the scan's settings

- **Date:** 11 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 11 December
  2026, as built. Nothing here is a real-world figure; each is a setting of the software and can be
  changed in one place. The founder also confirmed that Artisan using the S3 client package Media
  already pins (same version) is not a new dependency.
- **Asked for:** task 1.74, recording a signed agreement (decision 0044)

## What DM-05 settles

Decision 0044 left open which file `document_hash` pins for a paper agreement. DM-05 §08 settles it:
"`document_hash` pins the exact rendered PDF, so a template edited later cannot silently change what an
artisan is held to." So the hash is the **printed PDF's**, the document the artisan signed, and
`document_ref` is where the **scan** of the signed paper is kept (0044). The console computes the
PDF's SHA-256 in the browser; the PDF itself is not sent or kept. The scan goes to Artisan's own
bucket.

## Settings chosen (confirmed by the founder)

| Setting | Chosen | Why |
|---|---|---|
| What a scan may be | PDF, JPEG or PNG | What a phone camera or a scanner makes; no format that needs a decoder of its own |
| Largest scan | 20 MB | A multi-page scan at a readable resolution fits; nothing larger is needed for paper |
| An upload link lives | 15 minutes | Time to send one file from a phone on a weak signal |
| A link that opens a scan lives | 60 seconds | Long enough to open it, too short to pass around |
| Copies left with the artisan, as the form first shows | 2 | F-04 in DM-05: "the agreement signed in Hindi and explained verbally, two copies". The person can change it |
| A scan once sent | can never be replaced | The bucket refuses a second file at the same key; a mistake is corrected by a new agreement version |

## Consequences

- If the founder changes any of these, it is one constant each (`AGREEMENT_SCAN_*` in
  `packages/contracts/src/artisan.ts`, `SCAN_*_SECONDS` in `services/artisan/src/application/scans.ts`).
- Development and tests keep scans on MinIO (`ARTISAN_AGREEMENT_BUCKET`, unset means off, which the
  health page says). At deploy it is a private S3 bucket in Mumbai (1.65), never one of Media's.
- Only SUPER_ADMIN and FOUNDER hold the new permission `artisan.agreement.scan.view` (step-up;
  catalogue version 8). A role made later can be given it only by a founder.
