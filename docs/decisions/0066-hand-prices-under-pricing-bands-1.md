# 0066 · Stage 1 prices: typed by a person, under DM-18's seeded `pricing.bands` version 1

- **Date:** 11 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079), who answered its question: the floor is to be a setting, confirmed with the
  revenue model
- **Asked for:** task 1.46 and decision 0057 ("settle where v1 lives from DM-06, DM-18 and the plan, and
  ask if they do not settle it")

## What the documents settle

- **Where v1 lives:** in ENG-03's own database (`kalakar_eng_pricing.app.rule_version`). DM-06 makes a
  piece's `pricing_rule_version_ref` a cross-service reference to it (DM-06 §11). The plan builds ENG-03 in
  stage 2.
- **What v1 holds:** DM-18 §04 **seeds** it, `active`, under the fixed ID
  `019fb970-b840-7000-8000-000000000001`, from blueprint §16: six bands (multipliers by class), a floor of
  ₹800 (`floor_minor` 80,000), no rounding, channel or margin figure, and **an empty craft-to-band map**, so
  that "a craft with no class cannot be priced". Version 2, the map, is drafted from DM-10's taxonomy and
  approved by two people, and is a launch prerequisite (DM-18 §15 item 1; plan §B6: "`pricing.bands` v2
  (two approvers)").

## Where they disagree with 0057

Decision 0057 assumed v1 would hold **no figures** and would be approved by the two founders. DM-18's v1
already exists, carries the blueprint's figures, and was approved by the blueprint itself
(`approved_by: source:blueprint-16`). Nothing here invents a figure; the floor and the bands are the
blueprint's.

## What is built meanwhile

1. A person with `piece.price.set` types the price in whole rupees on the piece, **after step-up**: the
   permission says "within the pricing rules (outside them needs step-up)", and no craft is in any band
   under v1, so every price is outside them.
2. The piece records `pricing.bands@1` (the seeded ID above) as the version it was priced under, as DM-06
   requires; Piece does not read ENG-03's database (it holds only the ID, as every cross-service
   reference does).
3. The price is never below the maker's agreed payout (DM-06's own check). The **floor and the bands are
   not applied**, pending the founder's answer.
4. A listed piece is unlisted to be repriced (a price changes in draft, documented or returned).

## The question

DM-18's v1 says a price is never below ₹800 for a piece listed alone, and bands by craft class once a craft
is classed. Should stage 1 hand prices (a) keep as built (only the payout floor), (b) also refuse a price
below v1's ₹800 floor, or (c) wait for v2's craft map? And is v1 as DM-18 seeded it acceptable to the
founders, in place of the two-founder approval 0057 imagined?
