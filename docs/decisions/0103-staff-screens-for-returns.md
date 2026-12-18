# 0103 · Staff screens for returns: the queues, the decision, the hub's receipt

- **Date:** 18 December 2026
- **Decided by:** Claude Code, under decision 0094 (the founder: make the building choices for a fully
  working site, and record them)
- **To be confirmed by:** the founder
- **Asked for:** the founder's session-23 list, item 6 (staff screens in the admin and hub consoles to decide
  and receive returns); decision 0100's choice 4; DM-12 §09 (F-14)

## What exists now

1. **Two queues in Order (SVC-09)**, `ORDER_RETURNS.queue(caller, which)`, oldest first, at most 200:
   - `to_decide`: every return asked and not yet decided, for a person holding `order.view`;
   - `to_receive`: every return approved and not yet received, for a person holding `hub.intake`.

   Each item carries the order's and the piece's references, the claim, when it was asked, when the piece
   was delivered and when its seven days end, whether the claim can be approved, and whether it is a test
   account's. Nothing of the buyer: no name, no address, no e-mail.
2. **The admin console's "Returns" section** (shown to `order.view`): each asked return, with the claim in the
   buyer's words. The person chooses **Approve** (offered only for damage in transit and a piece not as
   described, and only to `order.return.approve`) or **Decline** (to `order.return.reject`). Nothing is chosen
   until they choose. They write the reasons the buyer will read, up to 2,000 characters. A claim F-14 never
   takes back says so beside it.
3. **The hub console's "Returns" page** (Follow-up, beside Exceptions): each approved return on its way back.
   Opening one shows its piece, order and claim, and two buttons: **Claim confirmed** and **Claim not
   confirmed**. Either records the receipt (`ReturnReceived`), which decision 0100 already built.
4. **Refusals in words** in both backends: an unknown return, one decided meanwhile, a claim that cannot be
   approved, reasons left empty, a return not approved or already received.

## Choices made

1. **The queues are Order's**, not a report built elsewhere: Order owns the return requests (DM-12), so it
   answers who may see them, with SVC-01's permit, as for every other read.
2. **`order.view` opens the admin queue**, because deciding needs to see the request first, and both
   `order.return.approve` and `order.return.reject` are DM-02's own. The hub's queue opens to `hub.intake`, the
   permission `receive` already asks for.
3. **The decision is never a default:** neither radio is chosen when the form opens.
4. **The receipt is its own step on the Returns page**, not part of the hub's intake scan. The physical
   arrival may still be recorded at intake as a `courier_return` (DM-09), but the return's outcome is the
   inspection's answer to the buyer's claim, which intake does not ask.
5. **No design exists for either screen.** The admin section uses the console's kit; the hub page uses the
   hub console's own parts (its table, its notice, the Exceptions page's buttons). Both are for the founder to
   design later (decision 0051), and are restyled then.
6. **The buyer's page is unchanged:** an approved return still says "Return requested." until the hub
   receives it, then "We have it back."; a declined one shows the reasons. Showing an approval's reasons to the
   buyer, and telling them how to send the piece, waits for a return label and a courier pick-up, which
   come with the shipping aggregator, and for a DM-12 version that keeps a buyer's note (CLAUDE.md, Next).

## Tests

Order's queue (both queues, the permission each asks, oldest first, gone once decided or received, an unknown
queue refused); both backends' routes, their wire forms and refusals; the journey now decides its return in
the admin console and receives it at the hub, and the buyer's page then says "We have it back."
