# 0093 · Order (SVC-09), first part: addresses, carts and the guest cart, checkout to placed

- **Date:** 16 December 2026
- **Decided by:** Claude Code, at the founder's request to build Order without stopping; **to be
  confirmed by the founder**
- **Asked for:** plan stage 3 item 2 ("`order`: cart and merge, addresses as tokens, promise stored on
  the order"); DM-12 §03 to §06, §08, §10; DM-11 §09; D-20.

## What exists now

`services/order` on DM-12's `kalakar_order` as shipped, and the `ORDER` contract for the buyer site:

1. **Addresses** (§03): name, two lines, city and phone are one `postal_address` vault token under the
   buyer's own subject; the pincode and GST state code sit beside it; never rewritten, retired on request.
   **A new vault grant:** SVC-09 may issue `postal_address` tokens and may **not** read them.
2. **A buyer's cart** (§03, D-20): one active cart per buyer; a listed one-of-one added is held for the cart
   by SVC-08 for fifteen minutes; the same piece twice is one line; a piece another cart holds is refused
   by name and no line is kept; a line whose hold ran out stays, shown as no longer held; at most 20 lines.
3. **The guest cart, without Redis.** DM-12 puts the guest cart in Redis; this build has none (0089). A
   guest cart is a UUIDv7 whose holds SVC-08 keeps (DM-11 gives every cart one), made by Order's own
   principal `system:order.guest_cart`; the browser keeps the cart's UUID and its listings. At sign-in
   (`mergeGuestCart`), keyed by the guest cart's UUID in `cart_merge`: each listing the browser names is
   checked against Catalogue (one no longer listed is left behind), its line collapses into the buyer's,
   and SVC-08 moves every live hold of the guest cart in one statement (new `AVAILABILITY.mergeCarts`, with
   `heldFor`). A merge repeated adds nothing and moves nothing.
4. **Checkout to placed** (§04 to §06): each line still listed and priced again from SVC-03 (never the
   cart's price), every piece held for the cart (a hold that ran out is asked for again), ENG-04's
   **checkout** promise for the address's pincode; then in one transaction the order (placed), its lines,
   one allocation per piece binding its reservation (awaiting confirmation), the promise as revision 1 with
   the words the buyer reads, two timeline entries (placed; expected delivery), the cart checked out, and
   `OrderPlaced`. DM-12's commit checks hold the totals, the promise and the counts. Two checkouts of one
   cart make one order. Refused by name: not listed, not available, no price, unserviceable, empty cart,
   another's address.
5. **A hold that ends before payment** (`order.reservations`): a placed order whose reservation expired or
   was released is cancelled (`ORDER.PAYMENT_FAILED`, nothing owed back: no money was taken), every object
   released, the buyer told on the timeline, and `OrderCancelled` written.
6. **Two events defined:** `OrderPlaced`, `OrderCancelled` (DM-12 §10), schemas published.

## Choices made, for the founder to confirm

1. **The guest cart lives in SVC-08's holds and the browser,** not in Redis (above). Its cost: a guest's
   cart is on one browser only, and a line whose hold ran out is remembered only by the browser.
2. **Order's two principals,** `system:order.guest_cart` (a guest's hold) and `system:order.recorder` (an
   order cancelled on SVC-08's word), are named in events and not yet rows in SVC-01, because neither is
   asked for a permission. Registering them is a small change when one is.
3. **Order cannot read an address back.** A saved address shows only its pincode and state on the buyer's
   account page until a read grant is decided (the design shows the whole address). The label is printed
   from the token by SVC-12, which may read it.
4. **Visible to buyers, the promise's words:** "Dispatched by Wednesday 23 December. Delivered between Friday
   25 and Monday 28 December." (`services/order/src/domain/promise-text.ts`). These words are stored as
   what the buyer read.
5. **Without Razorpay, every placed order is cancelled** fifteen minutes after its holds began: payment, the
   only thing that stops the hold's timer (DM-11 D-29), is task 3.14 onward. So no order is paid, fulfilled
   or delivered in development yet.
6. **An order's other holds** are released by SVC-08's own sweep within fifteen minutes; SVC-08 does not
   yet consume `OrderCancelled` (`RESV.ORDER_CANCELLED`).
7. **Not yet:** shipments and `OrderDelivered` (needs a paid order), returns (needs a delivery), the buyer
   site's bag, checkout and orders pages, a payment's confirmation and late capture (3.03, 3.14).
