# 0062 · Provenance as built: the recorder, what it consumes, and the public page

- **Date:** 11 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079)
- **Asked for:** tasks 1.40–1.44 (DM-07)

## Choices made

1. **A machine of its own, `system:provenance.recorder`,** holding one new machine-only permission,
   `provenance.record` (permission catalogue version 9). It starts a piece's chain when `PieceCreated`
   arrives and appends what other services report, and every append writes its audit record under it
   (DM-17 §03), as Artisan's and Media's consumers do. No person can hold the permission. Each link's own
   `actor` is the person behind the upstream event (who created the piece, who approved the picture), so
   the chain says who acted and the audit trail says which machine wrote it.
2. **What it consumes now:** `PieceCreated` (the header, the reference, the genesis link),
   `PublicProfileChanged` (the maker's public fields, decision 0060), `AssetApproved` (a work-in-progress
   picture of a piece becomes a `MakingRecorded` link) and `AssetWithdrawn` (the page withholds it).
   Not wired, because nothing can publish them yet and a consumer that cannot act would mark events done
   that it never handled: `AssetErased` (task 2.51), `PieceReadyReported` (task 1.39), and the batch, hub,
   order and corporate events (stages 2, 3 and 5). **`ErasureCompleted` is not consumed:** plan §B6 does not
   list it for DM-07, Provenance holds no vault token (no link carries `artisan_name_token`), and an erasure
   reaches the page through Artisan's `PublicProfileChanged` with `PRIVACY.ERASED`.
3. **The verification reference** is drawn with Node's CSPRNG and DM-07 §04's rejection sampling; the
   database checks the same check symbol. The public lookup reads what a person types in any case, ignores
   spaces and hyphens, and reads O as 0 and I or L as 1 (Crockford's decoding); a mistyped character fails
   the check and finds nothing.
4. **A link appended in a race** is run again from the new tip (DM-00 §22), on a serialization failure or
   on the chain's unique index in whichever partition caught it; a reference that collides is drawn again.
5. **The public page's read** (`PROVENANCE_PAGE`) is built and tested now; the buyer site that serves it is
   task 1.52. It shows a verified claim until a withdrawal cites it, and the work-in-progress pictures with
   "withheld" where Media withdrew one.
6. **Staff see a piece's whole chain** (Provenance in the console) with whether it still verifies
   (`app.verify_chain`). The daily and quarterly walks that record `chain_verification_run` are stage 4 (plan
   §B6), not built here.

## Consequences

- A `--seed` is needed after this change: the new permission and machine are rows in Identity.
- The page currently answers for a test account's piece too; whether the buyer site labels or hides those
  is settled with 1.52.
