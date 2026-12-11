# Kalakar hub console · pages and content

For Claude Design. This lists every page of the hub console (`web-ops`) and what each page shows. It
says nothing about how pages look: the design is the founder's (decision 0051). Every fact comes from the
build plan (stage 2) and the data models DM-08 (batches and logistics) and DM-09 (hub operations).

---

## Prompt

Kalakar sells handmade objects from India's craft traditions, almost every one a one-of-a-kind piece.
Every piece passes through the Kalakar **hub** (a warehouse) before it reaches a buyer. Pieces arrive
from artisan villages in **batches**, are scanned in, inspected (QC), shelved in **bins**, packed with a
printed story card, and handed to a courier.

The hub console is the warehouse team's app, used all day, standing up, often on a tablet or a phone
with a barcode or QR scanner, sometimes on a desktop. Speed and few taps matter more than anything:
scan, confirm, next. It is built in stage 2.

### All pages

**Shared on every page:** the sign-in gate (staff accounts, as in the admin console), the top bar, the
navigation, the "verify with your authenticator" panel, a "page not found" page and an error page.

1. Today (home)
2. Batches: calendar and list
3. One batch: its manifest, arrival and reconciliation
4. Intake scan
5. QC: inspect a piece
6. Bins: where things are
7. One piece at the hub
8. Packing
9. Dispatch and labels
10. Shipments and tracking
11. Supplies and stock (packaging, inserts, gourmet items)
12. Exception queue

---

## Facts every page follows

1. **A piece is identified by its ID or its tag.** Every piece carries a QR tag; scanning it opens the
   piece. Design for a scan input that is always ready, and for typing the ID when a tag cannot be read
   ("unscannable tag" becomes an exception).
2. **One of a kind:** a piece is never a quantity. Supplies (boxes, inserts, food items) are counted;
   pieces are not.
3. **Problems are codes, never free text.** A QC failure is a list of finding codes from the craft's
   checklist; each code has a severity (minor or major). The verdict must agree with the findings.
4. **Records are never edited.** A QC attempt, a stock movement or a tracking event, once recorded,
   stays. A mistake is corrected by a new record.
5. **Nothing personal is shown.** Pieces, batches and artisans appear by ID and code. A buyer's address
   appears only on the shipping label the courier prints, never in lists.
6. **Every exception has an owner and a due time** (an SLA). Overdue items must stand out.
7. **Quarantine:** a rejected or damaged piece goes to a quarantine bin, which can never feed packing.
8. **Every list has an empty state**, a loading state, and a "try again" on failure. Times are India
   time (IST).

---

## Pages

### 1 · Today

What the team should do now:
- batches arriving today and ones waiting to be reconciled;
- pieces waiting for intake, for QC, for packing, for dispatch (counts, each opening its list);
- open exceptions, and how many are overdue;
- supply lots expiring soon.

### 2 · Batches: calendar and list

A batch is one trip bringing pieces from a cluster (a group of villages) to the hub, by road, on the
cluster's set weekday.

- **Calendar:** departures per cluster by date; closures (holidays, monsoon) when a cluster cannot send.
- **List:** batch ID, cluster, departure date, state (draft, open, sealed, dispatched, in transit,
  arrived, reconciling, disputed, reconciled, closed, cancelled), how many pieces, expected arrival.
- Filters: cluster, state, date.

### 3 · One batch

- **Header:** batch ID, cluster, state, departure and arrival dates, the freight cost of the trip.
- **Manifest (table, fixed once sealed):** one line per piece: piece ID, artisan ID, line kind (a sold
  piece, new stock, a piece returning to its maker), declared weight, the signed paper receipt's
  reference, and once arrived its outcome (matched, missing, damaged, misidentified).
- **Arrival and reconciliation:** progress (scanned against expected), pieces not yet scanned.
- **Discrepancies:** kind (missing, unexpected, damaged, misidentified), the line or unexpected piece,
  reason code, owner, due by, state, loss in rupees; resolving one needs a second person.
- Actions follow the state: seal, mark dispatched, mark arrived, start reconciling, close.

### 4 · Intake scan

The main arrival screen, used piece after piece.

- Scan or type the piece; choose how it arrived (on a cluster batch, dropped directly, a courier return,
  a corporate component).
- The result: matches its manifest line, or not on this batch (unexpected), or already received
  (a piece is received exactly once).
- Condition on arrival: sound, damaged, wrong item (damaged or wrong needs a note, and a photo).
- Put it in a bin (scan or choose the bin).
- A running tally for the batch: received, expected, problems.

### 5 · QC: inspect a piece

- The piece: ID, craft, photos, its earlier QC attempts (attempt 1, 2…).
- **The checklist** for its craft, in the version in force (shown, e.g. "Checklist v3"): each item to
  check; the number of items checked.
- **Findings:** add finding codes from the checklist's list (each shows minor or major).
- **Verdict:** passed, failed (minor), failed (major), with its reason code; must agree with the
  findings. A photo of the piece.
- After: passed → to a "ready" bin; failed minor → back for rework; failed major → quarantine and an
  exception.
- Overriding a QC result is a separate, elevated action.

### 6 · Bins

- **List:** bin code (like `A-01-02`), zone (intake, QC, ready, packing, dispatch, quarantine, supply),
  kind (shelf, pallet, cage, cabinet), capacity and how full, active or not.
- **One bin:** the pieces or supply lots in it; move a piece to another bin.
- Add or deactivate a bin.

### 7 · One piece at the hub

Opened by scanning its tag anywhere.

- Piece ID, craft, artisan ID, photos.
- Its state and where it is (two separate facts: e.g. "listed" and "at the hub").
- Its bin, its intake record, its QC attempts with findings, its packing and dispatch records, its
  condition notes, its tag (reprint if damaged).

### 8 · Packing

- **Queue:** pieces ready to pack for an order (piece ID, order ID, how long waiting).
- **Pack a piece:**
  - the packing spec in force and what it requires for the piece's fragility class (robust, moderate,
    fragile, very fragile);
  - the packaging supplies to use, taken from the lot that expires first;
  - print the **story card** (the maker's public story and the craft, as a PDF) and the care
    instructions, both going in every parcel;
  - measure and record the box: length, width, height (mm) and gross weight (g).
- Refused: a piece that has not passed QC, or is in quarantine.

### 9 · Dispatch and labels

- **Queue:** packed pieces waiting for a courier.
- **Dispatch:** the courier and its tracking number (AWB) from the shipping aggregator, "Print label",
  hand over to the courier (who received it), dispatched at.
- Corporate deliveries are dispatched the same way.

### 10 · Shipments and tracking

- **List:** AWB, courier, piece or corporate order, destination pincode, chargeable weight, latest
  status (label generated, picked up, in transit, out for delivery, delivery attempted, delivered,
  returned, lost), last update.
- **One shipment:** its tracking events in order (status, place as city or facility, time).
- Stuck or lost shipments stand out.

### 11 · Supplies and stock

Things that are counted: packaging, branding inserts, gourmet items, consumables.

- **Items:** name, kind, on hand, committed (held for a corporate order), free, reorder point; below
  the reorder point stands out.
- **One item's lots:** lot ID, supplier's lot code, bin, received, remaining, committed, cost per unit,
  expires on, state (available, depleted, expired, written off). First to expire is first out.
- **Movements (read only):** receipt, issue, adjustment up or down, expiry write-off, commit, commit
  release; quantity, who, when.
- Actions: receive a delivery (new lot), adjust after a count (a large adjustment needs approval),
  write off an expired lot.

### 12 · Exception queue

The team's morning routine.

- **List:** kind (intake mismatch, QC major failure, stock shortfall, lot expiring, clock skew, damage on
  arrival, unscannable tag), what it is about (a piece, batch, lot), reason code, owner, due by (overdue
  stands out), state (open, in progress, resolved, escalated), raised at.
- **One exception:** its detail, take it, escalate it, or resolve it with a resolution reason (who and
  when are recorded).
- Filters: kind, state, owner, overdue.
