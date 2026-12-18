# 0097 · Payment against a Razorpay stand-in, its failures and the late capture

- **Date:** 17 December 2026
- **Decided by:** Claude Code, under decision 0094 (the founder: make the building choices for a fully
  working site, and record them; Razorpay at the end, a stand-in until then)
- **Confirmed by:** the founder, 18 December 2026 (decision 0102)
- **Asked for:** tasks 3.03, 3.14 to 3.18, 3.19 (its payment steps), 3.27; DM-04 §03 to §11, DM-11 §07
  to §09, DM-12 §04 and §10, DM-18 §06; Checkout.dc.html's paying, failed and late states

## What exists now

1. **One gateway interface** (`services/payment/src/domain/gateway.ts`): an order per intent, the page
   the browser goes to, a webhook read over its exact bytes, the gateway's status, refunds and the
   day's settlements. Razorpay's adapter is written when its account exists: a deployment given
   `RAZORPAY_*` keys refuses to start rather than pretend, and production without them has no gateway,
   so every payment is refused by name (`PAYMENT.GATEWAY_OFF`, shown as "We can't reach the payment
   service right now").
2. **Razorpay's wire form, as its documentation gives it** (read 17 December 2026): the
   `X-Razorpay-Signature` HMAC-SHA256 of the raw body in hex, the `x-razorpay-event-id` dedup key,
   the body's `created_at`. `services/payment/src/infrastructure/razorpay-wire.ts` reads it and is the
   reader production will use. **The replay window is Razorpay's documented retry period**, 24 hours
   after the event's creation, with five minutes either way for the two clocks: a call older than any
   retry may be a capture played again. Exact repeats are refused for ever by DM-04's unpartitioned
   `gateway_event_seen`.
3. **The stand-in** (`stand-in.ts`), development and tests only: Razorpay's order IDs and webhook
   bodies, signed with a secret it makes at start, sent to the same webhook Razorpay would call. Its
   page (`/api/buyer/pay/stand-in`, served by the buyer BFF as Google's stand-in is) offers: paid, UPI
   still waiting on the bank, declined, not enough money, close without paying. It keeps its state in
   memory: after a restart an order it does not know has had no payment. Its settlements carry a
   **labelled synthetic fee** of 2% (`STAND_IN_SYNTHETIC_FEE_BP`), stand-in only, so that a
   settlement's arithmetic has something to subtract; Razorpay's fee comes with the account.
4. **The webhook** (`POST /api/payments/razorpay/webhook`): every call logged in `gateway_event` with
   why (DM-04 §04); only a signed, fresh call that is the first of its event ID changes anything, in
   the transaction that logs it. Unproven calls are answered 401 (the gateway keeps retrying while a
   secret is wrong) and raise an alarm; stale or unreadable ones 400; an order that is not ours, an
   event we do not use, a capture of another amount 200, logged as `rejected_unknown` with the reason.
   A second capture of the same money under a new event ID is `duplicate_ignored`.
5. **Failure classes** from Razorpay's documented `error_reason` values: cancelled or timed out by the
   customer is `user_abandoned`; `insufficient_funds`; a risk check is `fraud_blocked`; a decline,
   failed authentication or OTP is `user_declined`; a bank or server error is `gateway_error`; an
   unknown reason is the buyer's when Razorpay names the customer as its source and the gateway's
   otherwise. **The table is checked again against the account's own list** when Razorpay is
   connected. `gateway_timeout` never comes from a webhook: it is the one failure that may have
   succeeded (DM-04 §03).
6. **Events:** `PaymentCaptured`, `PaymentFailed`, `RefundCompleted` and `SettlementReconciled` (v1),
   keyed by the intent's `pay_` ID; a settlement by its own ID in the `pay_` form, as an invoice with
   no intent is (R-0036). `OrderPaid` (v1) from Order.

## How a payment runs (the choices)

1. **"Pay ₹N" places the order and begins payment** in one click: the intent, then every hold
   revalidated and moved to `payment_pending`, so no hold runs out while the buyer pays (D-29; DM-11's
   `BeginPayment`). A hold already ended refuses the whole order before any is moved
   (`ORDER.HOLD_ENDED`). The browser then goes to the gateway's page and comes back to
   `/checkout?paying=<order>`, which waits for SVC-10's answer: paid (the order page, "Thank you"),
   failed, or paid too late and refunded.
2. **SVC-08 never reads the payment topic** (DM-11 §09): ENG-01 consumes `PaymentCaptured` and
   `PaymentFailed` and commands SVC-08, then Order, then Payment (DM-00 §22's order), each command
   idempotent by the capture or failure it cites, every command issued before the saga's record, so
   a failure at any step leaves the saga as it was and the event delivered again finishes it.
3. **Order is paid** only when it holds the capture and every line has a confirmed object, in either
   arrival order (DM-12 §04), and tells `OrderPaid` once.
4. **A failed payment:** its pieces released at once with the gateway's class (`RESV.PAYMENT_FAILED`),
   so nobody waits on a failure; the pieces put back in the buyer's bag ("cart intact", blueprint
   §11), which the checkout page holds again for fifteen minutes; **the order kept placed**, its
   objects still waiting, for a capture the gateway may still send (Razorpay documents a failure
   followed by a capture). DM-12 counts a released object at commit and nothing leaves `released`, so
   only a waiting object can be re-bound. The order is given up (`ORDER.PAYMENT_FAILED`) when the buyer
   checks the same pieces out again, or two hours after the failure if the gateway then says the
   payment failed for good (blueprint §12's two hours, as DM-11 §07 uses them; asked again two hours
   later while it is pending or cannot answer). A failed order is not paid again: a new try is a new
   order.
5. **The buyer closing the gateway's window** asks the gateway first: a payment in flight is refused
   (`ORDER.STILL_PAYING`), one taken is left to its webhook, and only "nothing was paid" fails the
   intent as `user_abandoned`. A payment pending two hours is asked about by SVC-08's abandonment
   sweep and released only on a terminal answer (DM-11 §07).
6. **A late capture (F-16, D-30; task 3.03):** for a placed order, SVC-08 re-binds every piece if every
   one is still free (new reservations born confirmed, the originals' objects superseded by
   replacements naming them) and the order is paid; if a piece found another buyer, the order is
   cancelled (`ORDER.LATE_CAPTURE_REFUND`) and the payment refunded in full, the apology credit logged
   `manual_required` for a person (`fulfilment.policy` v1's credit is null). A capture for an order
   already given up is refunded and a person told. One refund key per order (`<order>:late_capture_
   refund`), whichever path finds it.
7. **Refunds** are requested once per key, sent to the gateway outside any transaction with our
   refund's ID as its receipt, and completed by the gateway's webhook. A refund of money taken before
   any invoice needs no credit note under DM-04 v1.3 (decision 0098); one of an invoiced sale is refused
   by name (`PAYMENT.CREDIT_NOTE_FIRST`) until credit notes for part of a sale exist.
8. **Settlements** daily at 06:00 India time for the day before: a line per capture and refund of
   ours, matched when the amounts agree; money the books cannot explain keeps the settlement
   `disputed` and tells a person; only a clean one is reconciled and funds the reserve.

## Not yet

- Razorpay's own adapter, its keys and webhook secret, and its checkout window (at deploy).
- The ledger's postings for a capture, a refund and a settlement (with the exit test, 2.47).
- Messages to the buyer about a failure, a refund or a late capture (no provider yet, R-0009); the
  pages say what happened.
- An apology credit's figure (`fulfilment.policy`'s `apology_credit_minor`): a founders' choice.
