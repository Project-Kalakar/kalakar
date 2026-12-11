# 0057 · In stage 1, a price is set by hand under a `pricing.bands` v1 with no figures

- **Date:** 11 December 2026
- **Decided by:** the founder
- **Asked for:** 1.46 listings and stage 1's exit ("a piece listed"), session 13

## Question

DM-06 §11 pins a piece's shop price to a `pricing.bands` version (`pricing_rule_version_ref`, ENG-03's).
The pricing engine is stage 2, and nobody has given the bands. How does a piece get a price in stage 1?

## Answer

**Set by hand under a `pricing.bands` v1 that holds no figures**, approved by two founders, as `hold.rules`
v1 was (0041, 0056). Staff type the price; the v1 says the price is a person's decision. A price is never
below the artisan's agreed payout (DM-06's `piece_price_covers_payout` refuses it). The bands, floor and
rounding come in a later version, when the engine is built, and a piece keeps the version it was priced
under.

## Consequences

- Where `pricing.bands` v1 lives and who may write it is settled when this is built (ENG-03's database is
  stage 2), and asked if DM-06, DM-18 and the plan do not settle it.
- No figure is invented: v1 holds none.
