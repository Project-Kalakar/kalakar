# 0100 · Returns: the buyer's request, a person's decision, the hub's inspection

- **Date:** 17 December 2026
- **Decided by:** Claude Code, under decision 0094 (the founder: make the building choices for a fully
  working site, and record them)
- **Confirmed by:** the founder, 18 December 2026 (decision 0102)
- **Asked for:** tasks 3.12, 3.29; DM-12 §09 (F-14); the design's return page (Account.dc.html, screen 20)

## What exists now

1. **The buyer asks** (`/account/orders/<order>/return`): one or more of their delivered pieces, within
   seven days of that piece's delivery, with one of F-14's four claims. Each piece is one request (DM-12
   allows one return an object). Order records it, tells the timeline, and publishes `ReturnRequested`.
   The order does not close while a return is open.
2. **A person decides**, with their reasoning kept as F-14's training data: damage in transit and a piece
   not as described may be approved (`order.return.approve`); anything may be declined
   (`order.return.reject`). The reasoning of a decline is what the buyer reads as the answer. Audited
   (`return_request` `decided`).
3. **The hub receives** the object back and records whether the claim was confirmed (`hub.intake`). A
   confirmed transit-damage claim pays its maker in full regardless (F-14, DM-12's constraint), and
   `ReturnReceived` says so. Audited (`return_request` `received`).
4. **The refund** of a returned piece goes back through a credit note against its invoice (D-33), which
   waits for the accountant's rates: Payment refuses it by name (`PAYMENT.CREDIT_NOTE_FIRST`) until then,
   and the page says the refund follows once its credit note is issued.

## Choices made

1. **The design and DM-12 disagree about two claims.** The design's form says natural variation "we'll
   still take it back" and a changed mind "is allowed". DM-12's policy (F-14) declines both, and the
   data model is the business's rule. The page keeps all four reasons, so the buyer can say what
   happened, and words those two honestly: they can be asked, a person reads every request, and they are
   not taken back. **A question for the founder** (CLAUDE.md, Open questions).
2. **The design's free-text note** ("Anything we should know?") is left out: DM-12 has no place for a
   buyer's words on a return, and keeping them would be personal data with no retention rule.
3. **The window** is seven days from the latest delivery scan of the order's parcels, as each piece's own
   delivery sets its own; the request itself is checked against that piece's delivery.
4. **Staff screens** for deciding and receiving a return are not built yet: the contract
   (`ORDER_RETURNS`) exists and is tested; the admin and hub consoles' pages come with their restyle from
   the founder's designs.
