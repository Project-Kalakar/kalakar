# 0099 · Shipments, delivery, the order saga's fulfilment, and a stand-in courier

- **Date:** 17 December 2026
- **Decided by:** Claude Code, under decision 0094 (the founder: make the building choices for a fully
  working site, and record them; stand-ins for the aggregator and its couriers until the end)
- **Confirmed by:** the founder, 18 December 2026 (decision 0102)
- **Asked for:** tasks 3.11, 3.13, 3.19, 3.20, 3.32; stage 2's exit test (2.45, 2.47); DM-12 §07, §08,
  §10; DM-18 §06; DM-08 §10, §11; DM-03 §04

## What exists now

1. **Shipments (Order, DM-12 §07).** When an order is paid, one shipment is made for each confirmed
   object, to the order's one address. The hub dispatches a piece at a time (DM-09's dispatch record is
   per piece), so each piece travels, is delivered and starts its maker's seven days on its own. A
   shipment moves forward only: `ItemDispatched` or the courier's pick-up makes it dispatched, a transit
   scan in transit, the delivery scan delivered, citing that scan's event as its evidence. A late scan
   moves nothing back but still reaches the timeline. A lost or returned parcel ends its shipment with
   its `SHIP.` reason.
2. **The timeline (DM-12 §08)** gains the hub's facts (checked by hand, packed, handed to the courier)
   and the courier's (in transit, delivered), each keyed by the event that told it, so a fact told twice
   is written once.
3. **`OrderDelivered`** for each delivered shipment: its pieces, the delivered instant and the
   shipment's gross. **Its tax is 0 and its net the gross until the accountant's rates exist**: the tax
   split is the invoice's (DM-04), and no invoice can be issued before then. The order is delivered
   when its last confirmed object is. **`OrderClosed`** seven days after delivery with no return open
   (F-14), by an hourly sweep.
4. **ENG-01's fulfilment (DM-18 §06).** `OrderPaid` routes the order: each piece's posture is asked of
   SVC-03, and Order is told fulfilment has started (paid → fulfilling). A hub-held piece starts at its
   inspection, a village-held one at its maker's confirmation. Each fact about a piece (ready report,
   batch sealed, intake, batch reconciled and matched, QC passed, packed, dispatched, delivered) is
   recorded as that step's own attempt, the piece in its request; a later fact passes the steps nobody
   reported (`skipped`). The saga is where its slowest piece is, and completes on `OrderClosed`. The
   saga store keeps one pending attempt per step name, which is why each fact is a decided attempt and
   not a waiting one.
5. **A QC failure outright (F-03; task 3.32).** A one-of-one has no sibling to offer, and re-sourcing
   waits for a piece its maker has not made, so the ranked resolution's one open path is the refund:
   `find_sibling` fails, `offer_customer_choice` is skipped, and the money for that piece goes back
   (`REFUND.QC_FAILED`, before any invoice). The order is cancelled (`ORDER.QC_FULL_REFUND`) when it was
   the last piece; otherwise the piece is let go (`ALLOC.QC_FAILED`) with its unsent parcel and the rest
   go on. The apology credit is logged `manual_required` while `fulfilment.policy`'s figure is null. A
   minor failure is rework at the hub and changes nothing here.
6. **A stand-in courier and aggregator** (Logistics, development only, with the stand-in pincode
   master `LOGISTICS_SERVICEABILITY=stand-in`, refused in production): when a sold piece is packed, a
   label is booked from the packing's own size and weight (courier `STANDIN`, a tracking number derived
   from the packing's event, so telling it again books nothing more); the hub's handover is its pick-up;
   a job every minute carries each of its parcels one step (in transit, out for delivery, delivered).
   Each step is a scan in the stand-in's own words, mapped by Logistics' seed into DM-08's vocabulary
   and recorded by the same recorder a real courier's signed webhook uses. **Its rate card is synthetic
   and labelled** (divisor 5000, and a quoted freight of ₹50 a parcel), approved by no person: its
   approver names the stand-in it came from, as DM-18's seeds name their source. It acts as the courier
   feed's own principal.
7. **The ledger's money (DM-03 §04).** A capture: Dr 1100 · Cr 2400. A reconciled settlement: Dr 1000
   net, Dr 6200 the fee and its tax, Cr 1100 gross. A refund of money taken before any invoice: Dr 2400
   · Cr 1100, because no revenue was recognised and the gateway nets the refund against what it owes us.
   A refund through a credit note reverses revenue, which is not built: it is parked for a person rather
   than marked done. The reserve is still funded by a person (decision 0083), not from each settlement.

## Not yet

- The village leg on the buyer's timeline (left the cluster, arrived at the hub): reported, never
  confirmed, from the batch topic.
- DM-18's `NOT_RECONCILED` path for a piece missing at reconciliation, and an artisan who does not
  confirm in time: a person's, until their compensations are built.
- Returns (3.12, 3.29): next.
- The real aggregator, its labels, rate cards and couriers (tasks 2.06, 2.07; at the end).
