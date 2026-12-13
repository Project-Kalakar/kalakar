# 0064 · Ready reports and condition notes, as built

- **Date:** 11 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079)
- **Asked for:** task 1.38 (DM-06 §08), under decision 0058 (built before the codes exist)

## Choices made

1. **Who reports a piece ready:** someone holding `artisan.availability.confirm_on_behalf` in the maker's
   cluster, recorded as the actor, with the maker as `on_behalf_of` (DM-06 §08 keeps them apart so the
   maker's responsiveness is not credited to the coordinator). Only a piece kept in the village (village
   stock or made to order) and still with its maker can be reported; a hub-held piece is refused.
2. **A phone's time (DM-00 §07):** a report may carry the phone's time and what its clock read when it was
   sent. The phone's time is kept as it said it (`client_occurred_at`), the server measures how far out
   its clock was (`clock_offset_ms`), and the fact is dated by the phone's time corrected by that offset.
   More than 72 hours from the server's time is refused ("set its time and report again"), never clamped.
   A report made in the console has no phone time and is `confirmed`; one from a phone is `reported`. The
   console sends none yet: the offline capture of ready reports belongs with the artisan's own app or a
   field form like 1.76's, which is not built.
3. **The sixty-day sweep's date** (`last_ready_reported_at`) moves only forward: a late report of an older
   moment never makes a piece look staler.
4. **Condition notes** need `piece.edit` in the maker's cluster and craft. Natural variation is never a
   defect (severity none, refused otherwise, in words). A damage note needs its photograph, and Piece asks
   Media that the picture is a condition picture of this piece and is still evidence (not rejected,
   withdrawn or erased); where pictures are off, a damage note is refused. A correction cites the note it
   corrects, and a note can be corrected once, so the chain never forks; nothing is edited.
5. **Codes:** as decided (0058), the real lists are empty and test accounts get labelled synthetic ones,
   for condition notes and for a not-ready report's reason alike. No real note can be recorded yet.

## Consequences

- Ready reports are published as `PieceReadyReported` with task 1.39, which also wires Provenance's
  `ReadinessReported` link.
- The console shows a piece's reports and notes from its row in Pieces.
