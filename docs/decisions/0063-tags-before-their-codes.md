# 0063 · Tags: recorded now, retired only with written codes, the printed QR image later

- **Date:** 11 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079)
- **Asked for:** task 1.37 (DM-06 §07)

## What was needed

DM-06 §07: a tag is a sticker whose QR code points at the piece's verification reference, with no
identifier of its own. "A reprint is a retirement with a reason code plus an insert." Three things were
open: who records a tag, which codes a retirement carries (none is written: the suite's own fixture uses
`TAG.WATER_DAMAGE`, which is not a register), and what is printed.

## Design chosen

1. **Piece keeps the reference** Provenance minted (`VerificationReferenceMinted`), set once by the new
   machine `system:piece.recorder` under the new machine-only permission `piece.record` (catalogue 10),
   audited. A second, different reference for the same piece is refused and left for the relay to park:
   it would mean two chains for one object, which DM-07 makes impossible.
2. **Recording a tag needs `piece.edit`** in the maker's cluster and craft, and the reference must exist:
   there is nothing to print before it does. One live tag at a time; the caller's tag ID makes a retry the
   same tag.
3. **Retirement codes as for GI and condition notes (0058, 0061):** the real list is empty; a labelled
   synthetic `TAG.SYNTHETIC_REASON` is accepted from test accounts only. So no real tag can be reprinted
   until operations writes the codes. If the founder prefers, three codes that only restate DM-06's own
   endings (`TAG.REPLACED`, `TAG.DAMAGED`, `TAG.DESTROYED`) would unblock reprints without inventing a
   cause; that is a question, not done.
4. **What the console shows** is the reference and the path the QR points at, `/verify/<reference>`
   (DM-07 §08). The shop's address is the domain, still to be chosen (1.67), and printing a QR image needs
   either a QR library (a new dependency) or the label printer's own software, which is the hub's choice
   (stage 2). Until then the tag is recorded as put on, and nothing is printed from the console.

## Consequences

- The journey records a tag on its hub-held piece once the relay has delivered the reference.
- Tags appear in the console's Pieces table beside the reference.
