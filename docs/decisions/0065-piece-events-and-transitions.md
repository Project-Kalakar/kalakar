# 0065 · The piece's events, the transitions it makes itself, and the consumers wired now

- **Date:** 11 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079)
- **Asked for:** task 1.39 (DM-06 §03, §05, §13)

## Choices made

1. **Events defined now:** `PieceStateChanged`, `PieceListed`, `PieceRetired`, `PieceLocationChanged` and
   `PieceReadyReported`, each with its published schema. `SiblingSetChanged` waits for sibling sets
   (stage 5).
2. **What publishes them now:** a ready report (`PieceReadyReported`, field-observed: a phone's time in the
   envelope, its clock's offset in the payload); documentation completed (draft → documented,
   `PieceStateChanged`); withdrawal (→ retired, `PieceRetired`); and the unlisting below. `PieceListed`
   comes with Catalogue's `ListingPublished` (1.46, 1.51); `PieceLocationChanged` with the hub and
   logistics (stage 2). No transition is made that DM-06's matrix does not hold.
3. **Documentation complete** needs `piece.edit` and two things a buyer will be shown: the verification
   reference and an approved primary photograph. The price is not required here; it is set at listing
   (1.46, decision 0057).
4. **Withdrawal** needs `piece.retire` and a `PIECE.` reason. None is written, so as for every other code
   (0058, 0061, 0063) real accounts get none and test accounts a labelled synthetic one.
5. **Consumers wired in Piece:** Media's `AssetApproved` and `AssetWithdrawn` for a `piece_primary` picture
   (the approved one becomes the piece's; withdrawing the one it shows clears it and unlists a listed
   piece in the same transaction; Media takes pictures for any subject, so a picture of a piece Piece
   never held is acknowledged and attaches to nothing, since such a piece will never appear), and Artisan's `ArtisanStatusChanged`: a **suspended** maker's listed
   pieces are unlisted. A paused or retired maker's pieces stay listed: DM-06 §13 names suspension only,
   and a retired maker's finished pieces are still theirs to sell. Not wired, because nothing can publish
   them yet: Catalogue's (1.51), Availability's (stage 3), the hub's and logistics' (stage 2), and
   `AssetErased` (2.51).
6. **Provenance consumes `PieceReadyReported`:** a ready report a phone timed becomes a `ReadinessReported`
   link, its time and offset carried unchanged. A report no device timed cannot be one under DM-07's
   checks, so it is acknowledged without a link (data-model request R-0018); a not-ready report is not a
   fact about the object.

## Consequences

- Every transition and consumer writes its audit record; the consumers act as `system:piece.recorder`.
- The console offers "Documentation complete" and "Withdraw the piece" on a piece's panel.
