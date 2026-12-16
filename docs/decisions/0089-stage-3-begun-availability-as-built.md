# 0089 · Stage 3 begun while stage 2's exit test waits; availability as built

- **Date:** 16 December 2026
- **Decided by:** Claude Code, at the founder's request ("don't stop just keep building, i will tell you
  when to stop"); **to be confirmed by the founder**
- **Asked for:** plan stage 3, item 1 (`availability`, with reservations under SERIALIZABLE); tasks 3.01,
  3.02, 3.04, 3.06 (DM-11).

## Why now

Every stage 2 task left waits for the founders or an account: the delivery question for the exit test,
the accountant's GST rates (2.22, and so the exit test's invoice), the WhatsApp, SMS and courier accounts,
the founders' `notification.delivery` v1 and the drafts in `docs/proposals/`. The plan's next stage needs
none of these for its first item, and building Order (stage 3) also answers the exit test's delivery
question for real: Order is what publishes `OrderDelivered`. **Plan disagreement:** CLAUDE.md says to follow
the plan stage by stage; stage 2 is not done (its exit test has not passed), and stage 3 is begun.

## What exists now

SVC-08, `services/availability`, on DM-11's `kalakar_availability` as shipped.

1. **The mirror of SVC-03's pieces** (`availability.piece_mirror`, 3.06): `PieceListed` (the maker,
   posture and place asked of SVC-03's own read, because the event does not carry them), `PieceStateChanged`
   and `PieceRetired` (never `reserved` or `sold`, which are this service's own decisions echoed),
   `PieceLocationChanged`, and `PieceReadyReported` (a "ready" report confirms the piece, clears a lapse, and
   records who reported it for which maker). A piece taken off sale while held releases its hold
   (`RESV.PIECE_WITHDRAWN`).
2. **A hold** (3.01, 3.02): one piece for one cart for fifteen minutes, made under SERIALIZABLE with the
   piece's row locked; two carts asking at once get one hold and one refusal by name (`AVAIL.NOT_AVAILABLE`),
   never a wait. Each piece's events are numbered without gaps for DM-06's mirror.
3. **Payment's revalidation** (3.02): the hold must still be the cart's and in its fifteen minutes; from then
   on no timer applies (the sweep cannot see a payment in flight).
4. **Endings:** the hold sweep every 30 seconds (`RESV.HOLD_TTL`), each hold alone; a buyer's removal
   (`RESV.CART_REMOVED`); always unbinding first and telling every piece with its next number.
5. **The sixty days** (3.04): nightly at 02:00 India time, `availability.village_staleness` read live (60 days
   at version 1): a village piece unconfirmed that long is lapsed, its hold released (`RESV.PIECE_LAPSED`),
   and `ConfidenceChanged` tells the shop; a piece at the hub never lapses; a ready report or the hub clears it.
6. **Five events defined** on `kalakar.demand.availability.v1` (DM-11 §10), their schemas published.
7. **A contract, `AVAILABILITY`,** for SVC-09: what is free, reserve, begin payment, release from the cart.
8. **Piece records the decisions** (`piece.availability`, DM-06 §13): reserved, sold and back on sale, each
   piece's events at their turn, one ahead held in DM-06's queue.

## Choices made

1. **One piece per hold.** DM-11 lets a one-of-one listing hold one piece; quantities are for sibling sets,
   which are stage 5 (plan §B6).
2. **No Redis** (plan §B6: "the reservation row decides").
3. **A guest's hold** names Order's own principal as actor; a signed-in buyer's names the buyer.
4. **A "not ready" report confirms nothing;** only "ready" moves the sixty days. Every report is made by a
   person for a maker who has no account, so each confirmation is recorded as delegated.
5. **Confidence stays "not assessed"** (null): `availability.confidence` ships with no version (task 3.05
   waits for the founders' weights).
6. **Not yet:** confirmation and late capture (3.03, with SVC-10's payment events and Razorpay), a payment's
   release and its two-hour abandonment, the corporate commitment (stage 5), the reliability mirror
   (`ReliabilityRecomputed`, which matters only once confidence has weights), and Order's consumption of these events (SVC-09).
