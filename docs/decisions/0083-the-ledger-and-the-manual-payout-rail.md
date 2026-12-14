# 0083 · The ledger and the manual payout rail as built

- **Date:** 14 December 2026
- **Decided by:** Claude Code, at the founder's request to work without stopping; **confirmed by the founder** on 14 December 2026 ("confirm all for now";
  changes, if any, to follow)
- **Asked for:** tasks 2.26 to 2.32 (DM-03; blueprint §15)

## Choices made

1. **The chart is blueprint §15's,** 23 accounts. The blueprint gives 6000 to 6500 as one row, "Shipping ·
   packaging · gateway fees · breakage and returns losses · apology credits · inbound freight"; DM-03 confirms
   6200 (gateway fees), 6300 (breakage) and 6500 (inbound freight), so the six are numbered in that order. DM-03
   §03 says "nineteen accounts", which no reading of the table gives; the code follows the table.
2. **What posts, now:** an invoice's tax (Dr 2400 or 2100 · Cr 2200), its credit note (the reverse, citing the
   invoice's posting), a delivery (Dr 2400 · Cr 4000 the net; Dr 5000 · Cr 2000 each maker's payout), a payout
   paid (Dr 2000 · Cr 1010), and money a founder moves at the bank between 1000 and 1010. Captures, settlements,
   refunds, damage, stock and freight wait for their producers (stages 3 and 5).
3. **One payout for each piece delivered,** due on the seventh India day after delivery. DM-03 allows several
   pieces on a payout; one each keeps each maker's seven days their own, as ENG-05 counts them.
4. **The payout is what Piece agreed,** never decided here. Piece now pins it (`agreePayout`): the maker's rate
   for the craft in force that day, from Artisan, with the rate's version. A piece delivered with nothing agreed
   is not posted at all: the event waits, parked, for a person.
5. **The manual rail (2.29):** the console lists what is due; one founder approves a payout, the other starts it
   ("I am paying this one now"), pays it from the bank, and types the bank's reference. The two must be different
   people, every time, until Finance sets the bulk threshold (blueprint §13). A payout is not started before its
   day, because until then the buyer may still return the piece. A failure is recorded with DM-03's class, and the
   payout can be started again.
6. **The reserve (2.30)** is funded by settlements once there is a gateway. Until then a founder records money moved
   into it at the bank (`opening_balance` or `correction`, after step-up). A payout is never paid from an empty
   reserve: the release is refused, and nothing is posted.
7. **The trial balance (2.31)** runs at 00:30 India time, once a day: every line ever posted adds up, and every
   posting's hash follows from the one before it and from its own lines. A broken chain or unequal totals raise an
   alarm; so does a reserve that will not cover the next fourteen days, which also publishes
   `ReserveShortfallForecast`, keyed by the first payout it falls short of.
8. **New permission `payout.record`** (system only) and the principal `system:ledger.recorder`; approving and paying
   use the existing `payout.release` (step-up), the reserve `payout.reserve.adjust` (step-up asked here). Catalogue 15.
9. **In production a test account posts and pays nothing,** because there is one set of books and one reserve.
10. **`OrderDelivered` is defined now** (DM-12's), so that the ledger can be tested; nothing publishes it until
    Order is built in stage 3. The stage 2 exit test therefore needs a stand-in for the delivery (a question for the
    founder).

11. **The admin console's Payouts section** lists what is owed, with Approve, "I am paying this one now", the bank's
    reference or why it failed; the reserve, with money recorded as moved at the bank; and each day's trial
    balance. A piece's panel has "Agree the maker's payout at today's rate" beside its price.

## Left for later

- Advances (stage 5), payout batches covering several payouts, and the earnings statement a maker reads.
- The chart of accounts' balances page (the contract has it; no screen yet).
