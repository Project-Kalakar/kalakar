# 0073 · Batches: what may travel, who times a departure, and how a disagreement is settled

- **Date:** 13 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079)
- **Asked for:** task 2.02 (DM-08 §04–§07, §12)

## Choices made

1. **A batch** takes one planned departure and keeps it. A departure is accepted up to three days after its
   day, because a phone's time older than that is refused anyway (DM-00 §07). It is made in draft, opened to
   pieces, then sealed, dispatched, confirmed on the road, recorded at the hub, checked line by line,
   reconciled and closed. An arrival nobody confirmed on the way passes through "in transit" by itself.
2. **What may travel.** A piece still with its maker, of that cluster:
   - stock the hub keeps, unsold: yes, as new stock;
   - stock kept in the village, unsold: no, it stays until it is sold;
   - a sold or made-to-order piece: only against its order, which comes with orders (stage 3) and
     commissions (stage 5), so it is refused for now;
   - a retired, rejected or lost one: never. (DM-06 §03 has a rejected piece come back after its rework; DM-09
     would refuse to look at it. Changed by decision 0075, request R-0031.)

   Each piece is asked about again at the seal, and one retired, rejected or lost meanwhile leaves the batch
   by itself. One object is on one batch at a time.
3. **A line needs the declared weight and the number of the signed paper receipt,** because DM-08 requires
   both. So no piece is put on a batch automatically: the screen offers the pieces that could go, and a person
   adds each when it is handed over. DM-08's `logistics.assignment` (orders, ready reports) will prepare
   that list in stage 3, not write lines.
4. **A departure is always timed by the phone that saw it leave:** its own time, and what its clock read when
   it was sent, so the server measures how far out it was. DM-07's chain link for it cannot exist without one
   (R-0018 is the same rule for ready reports).
5. **A disagreement** is owned by whoever raised it, and settled by somebody else, with step-up: resolved, or
   written off with the loss. Who raises it also says the day it should be settled by: no document sets a
   number of days, so none is built in.
6. **The freight** is spread over the lines by their declared weight, to the last paisa. A batch with no
   freight entered closes only when the person says it cost nothing: silence is not a figure (DM-08 §07).
7. **No `BATCH.` or `DISC.` code is written** (DM-08 §15 item 3), so real accounts have none and test accounts a
   labelled synthetic one each, as for every other namespace (0058, 0061, 0063, 0072). Until they are
   written, a real batch can travel, arrive and be reconciled when everything matches, and cannot be closed,
   abandoned, or disputed. DM-08 asks that hub assistants write the `DISC.` codes beside DM-09's `QC.` ones.
8. **The events carry the manifest's lines** (line, piece, kind) on sealing, departure and arrival, not only on
   sealing: Piece, Provenance and the hub each act per piece, and Provenance hears no other batch message.
9. **Piece moves a piece to "on the road" when its batch leaves. It does not move it when the batch arrives.**
   DM-08 says Piece marks "has been at the hub" on `BatchArrived`, and DM-09 says it does so on
   `ItemReceived`. The second is per object: a piece missing from the carton would otherwise be marked, for
   good, as held by us, which is the claim the tag makes to a buyer. It waits for the hub's intake (2.10).

## Consequences

- New machine `system:logistics.recorder` with `batch.record` (permission catalogue 12): run `--seed` before the
  next start.
- A missing piece written off in a batch stays "on the road" in Piece until Piece has a way to write it off;
  DM-18 gives that to the order's saga (ENG-01, stage 3). Until then it is corrected by hand.
- An abandoned batch spends its departure for good (request R-0028).
