# 0163 · Staff order register

29 December 2026 · Codex · **To be confirmed** · 0093, 0097, 0100, 0103, 0109, 0129, 0143

Open Orders under Shop with the existing order viewing permission.
Check the staff actor, scope and access at every read. Keep sample
and non-sample records separate. Use the supplied list, exact lookup
and order layout, with the existing decision queue kept in Returns.

Show twenty orders at a time. Order by placement instant and order UUID
descending. Resolve the last visible reference within the same scope in
PostgreSQL. Keep the state filter across pages. Show buyer, order,
piece and listing references. Leave out names, contact points, addresses,
free text, note keys, explanations and staff reasoning. Do not introduce
a second route to reveal personal information.

Checkout currently sells individual listed pieces. If there are no lines
or one lacks a piece or listing, refuse the detail before reading the
payment. A sibling set or future commission needs its own representation
before this register can display it. Do not silently drop a line.

Read the header, lines, latest promise dates, timeline and return states
in one read-only snapshot. Keep reported and expected facts distinct
from confirmed ones. Share the buyer timeline query to preserve
its tie ordering. Link to the decision queue for pending returns.
Move keyboard focus to the destination heading after opening a record,
changing pages, returning to the list or going to the returns queue.

Show a payment action only for a linked payment. Read its recorded
state on demand from Payment after the order transaction closes.
Never contact the gateway for this display. Compare the payment ID,
order, sample marker and amount. If any differ, or Payment cannot answer,
keep the rest of the order readable and report an unavailable payment.
Do not infer a failure, refund or settlement from an unavailable record.

This is the read side. The prototype's cancel and refund buttons
need separate commands for staff, the authority checks, reconciliation
with existing reservation and payment flows and exact audit evidence.
Existing automatic recovery and authorised return decisions are unchanged.
No new cancellation, refund or buyer contact operation here.
