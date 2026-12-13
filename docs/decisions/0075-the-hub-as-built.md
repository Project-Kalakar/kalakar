# 0075 · The hub: who writes its standards, how a verdict is reached, and what goes on the queue

- **Date:** 13 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079)
- **Asked for:** tasks 2.09, 2.10, 2.11, 2.12, 2.14, 2.15 and 2.16 (DM-09)

## Choices made

1. **Hubs** are set by the deployment (`HUB_SEED`, like the clusters); bins are added by hub staff, each with a
   code like `IN-01-01`. A bin holds no more than its capacity, and is taken out of use only when empty.
2. **The checklists and the packing specification are the founders' own words.** One founder writes one in the
   console, the other approves exactly that text in Approvals, the first puts it in force (as hold.rules,
   0056). A checklist also names what can be found wrong and whether each is minor or major; a code keeps that
   meaning for good. Until a craft has a checklist nothing of it can be inspected, and until there is a packing
   specification nothing can be packed. None is written yet: both are still asked of the founder.
3. **The verdict is not asked for.** It follows from what was found: nothing found, with every item walked,
   passes; anything major fails for good and needs a photograph; anything else goes to rework and is looked at
   again under the next number. So a verdict cannot be softer than its own findings (DM-09 §06).
4. **A pass carries the reason `QC.PASSED`,** because DM-09 wants a reason on a pass and no document names one. It
   only restates the verdict.
5. **Damaged, wrong and rejected pieces are kept apart:** they go to a quarantine bin and nothing else does. A
   damaged piece that is then inspected and found good may join the others, and only then be packed.
6. **A piece is received once in its life** (DM-09 §03), always timed by the tablet that scanned it, as a departure
   is by its phone (0073). A tablet more than 72 hours out is refused, and that goes on the queue.
7. **The queue.** Why something is on it only restates its kind (`HUB.DAMAGE_ON_ARRIVAL`), so it needs no new code.
   Settling one needs a `HUB.` reason and a second person; none is written (DM-09 §15), so real accounts have
   none. What the system raises is due in **48 hours**: both worked examples in DM-08 and DM-09 give about two
   days, and no document states a rule.
8. **New permissions:** `hub.view` and `hub.bin.manage`, for the daily-work role; DM-02's list has no key for
   seeing the hub or its bins.
9. **Piece follows the hub:** received, it is at the hub and counts as held by us (D-25); failed for something
   major, it is rejected, off the shop first when it was on it; handed over, it is with the courier.
   **Provenance** writes the intake, every inspection and the dispatch on the piece's chain.
10. **`DamageRecorded`** is published for damage seen on arrival. DM-09 also wants it for a major failure "whose
    code is a damage code", and nothing says which codes are.

## Consequences

- New machine `system:hub.recorder` with `hub.record`; permission catalogue 14. Run `--seed`.
- A rejected piece no longer goes on a batch (this changes 0073 item 2): DM-09 settles a major failure for good
  and receives a piece only once, so one that came back could not be looked at (request R-0031).
- DM-09 cannot mark a test account's rows, so in production a test account changes nothing here (request R-0032).
- Not consumed by Logistics, though the plan lists them: `ItemReceived`, `ItemPacked` and `DamageRecorded`. DM-08
  has nothing for the first and the last to change, and a parcel's label needs its courier, which comes with 2.07.
- Supplies by lot (gift boxes, tea) wait for stage 5, as the plan says.
