# 0087 · The pricing engine, and the crafts' classes written by two founders

- **Date:** 16 December 2026
- **Decided by:** Claude Code, at the founder's request to work without stopping; **to be confirmed by the
  founder**
- **Asked for:** task 2.42 (DM-18 §08; plan §B6: "`pricing.bands` v2, two approvers"). The checklist has it
  waiting for `pricing.bands` v2. It is built so that the founders can write v2 themselves, from the
  console, without anyone inventing a figure.

## What exists now

ENG-03, `engines/pricing`, on DM-18's `kalakar_eng_pricing`: rule configuration only, as DM-18 §08 says
("no saga instances … ENG-03's database has three tables, and that is the whole of its state").

1. **The bands in force:** DM-18's seeded `pricing.bands@1`, the blueprint's six classes (embroidery and
   painting, jewellery, heritage textiles, metal, wood and pottery, gourmet, gift hampers), their
   multipliers, the ₹800 floor, and **no craft in any class**. Shown in the admin console's new **Pricing**
   section to those who may see pieces (`piece.view`).
2. **A price's range:** for a craft with a class priced on the maker's payout, the payout times the band's
   bottom and top. With no rounding figure (null at version 1) both ends stay inside the band to the whole
   rupee, the bottom rounded up and the top down (DM-00 §05). A range whose top is under the floor is
   flagged: "to be bundled, never listed alone". A craft with no class is refused by name
   (`PRICING.NO_BAND`), and a class priced on unit or component cost (gourmet, hampers) too
   (`PRICING.OTHER_BASIS`): those bases need costs no model holds yet.
3. **The crafts' classes, by two founders:** one founder gives crafts their classes on the Pricing page
   (any craft of the catalogue, or none), which writes a draft of the next version: the version in force
   with **only its craft map replaced**, the blueprint's bands, floor and sources kept. The other founder
   reads the draft's classes on the same page and approves exactly that map in Approvals
   (`engine.rule_version.approve`, two people, as the hub's standards, 0081); the writer puts it in force,
   which ends the version before at that moment. Audited in DM-17's own words for ENG-03:
   `pricing_bands` `version_approved` for the new version and `version_superseded` for the one it ends,
   each under the version's `rule_…` display ID.
4. **In production a test account reads but writes nothing:** there is one set of prices.

## Choices made

1. **Built before v2,** refusing by name until the founders write it, as invoices were built before a GST
   rate (0082). Nothing is figured here: the multipliers and the floor are DM-18's seed of blueprint §16; the
   map is the founders'.
2. **Only the map is written from the console.** The floor is to be a setting confirmed with the revenue
   model (0079); changing a multiplier, the floor, rounding, channel adjustments or the margin floor needs
   its own decision and its own form.
3. **A piece's price is not yet held to its band.** Piece still sets prices by hand under
   `pricing.bands@1` (0066). Holding a price inside its craft's band (and step-up outside it, as
   `piece.price.set` says), and pinning the version in force, is the next step once the founders have
   written v2. Until then the range is shown on the Pricing page for a person to use.
4. **`CraftMerged` and `CraftSplit` are not consumed:** nothing defines or publishes them yet (DM-10's
   catalogue has no merge or split), and a consumer that cannot act is not wired. When they exist, ENG-03's
   `system:eng_pricing.taxonomy_drafter` drafts the re-pointed map for a person to approve (DM-18 §08).
5. **Recomputing listings visibly on a band change** (blueprint §11) waits with point 3: no listed price
   follows a band yet.

## For the founders

- Give each craft its class under Pricing, and approve each other's map. Which craft is which class is a
  commercial judgement (DM-18 §08: "is a Kangra miniature on paper a painting?"), and a launch prerequisite.
