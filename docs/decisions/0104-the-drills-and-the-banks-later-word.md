# 0104 · The two drills, run through the stand-ins, and the bank's later word on the stand-in's page

- **Date:** 18 December 2026
- **Decided by:** Claude Code, under decision 0094 (the founder: make the building choices for a fully
  working site, and record them)
- **Confirmed by Swayam on 24 December 2026.** Option C keeps both the automated
  browser tests and the manual laptop walkthrough for late payments and refunds
  after failed quality checks. Both use simulated payments.
- **Asked for:** tasks 3.31 (a late-payment drill runs its encoded path) and 3.32 (a QC-fail refund runs its
  encoded path); plan §B8 stage 3's exit; the founder's session-23 list, item 4

## What exists now

1. **The bank's later word on the stand-in's page** (development and tests only, as the whole stand-in is;
   refused in production with it). Once the buyer has chosen, the page offers what a bank may still say, as
   Razorpay documents it:
   - a UPI payment the bank has not answered: **taken** or **refused**;
   - a payment the bank declined: **taken after all** (Razorpay: "payment.failed can be followed by
     payment.captured"), which is the late-capture drill.

   The page offers each answer only where it can happen, and a request for anything else goes back to the
   page. After an answer the browser goes to the buyer's order. The pay buttons are offered only while the
   payment is open.
2. **The late-capture drill in the journey (3.31):** the buyer pays, the bank declines, and the browser leaves
   checkout before the failure is told. ENG-01 then releases the piece and puts it back in the bag, and the
   order waits for a late capture. The bank then takes the same payment after all. ENG-01 asks SVC-08 to
   re-bind the released piece (born confirmed, F-16), Order is paid, and the piece leaves the bag. The rest of
   the journey (QC, packing, dispatch, delivery, the return) follows from that late-paid order.
3. **The QC-fail refund drill in the journey (3.32):** a second piece of the same maker, made, priced,
   documented and listed in the consoles, bought alone and paid at once. The hub receives it, and its
   inspection records a major finding (the labelled sample code `QC.SAMPLE_CRACK`), so it goes to quarantine.
   ENG-01 cancels the one-piece order (`ORDER.QC_FULL_REFUND`) and refunds it whole through the stand-in. The
   stand-in tells the refund later, as Razorpay would, and the buyer's order page then says the ₹2,500 has
   been refunded.

## Choices made

1. **Where the drills run.** The founder asked for them to be run on the laptop's development stack. That
   stack has no staff account yet, and nothing the founders must approve is in force: no QC checklist, no
   packing specification, no prices under `pricing.bands`. A piece cannot be listed or inspected there until
   the founders sign in and approve those themselves, which Claude Code never does for them. So the drills run
   where every other end-to-end check runs: the journey, on the same host program with every module, real
   PostgreSQL and MongoDB in containers, the consoles in Chromium, and the stand-ins, in CI on every push (plan
   §B0.6). On the development stack a person runs them by hand, as `docs/runbooks/drills.md` says, once the
   founders' accounts and approvals exist.
2. **Which branch each drill takes.** The late capture re-binds, because nobody else holds the piece: the
   journey leaves checkout before the failure is told. Checkout would otherwise hold the piece again for the
   same buyer, and SVC-08 rightly counts any live hold as taken, so the capture would be refunded instead. The
   refund branch, a late capture refunded because the piece found another buyer, is ENG-01's integration test.
   The QC refund takes the one-piece branch (the order cancelled whole); the one-of-several branch (that line's
   price refunded) is ENG-01's integration test.
3. **A tick needs CI:** 3.31 and 3.32 are ticked when the journey with both drills is green on GitHub.
