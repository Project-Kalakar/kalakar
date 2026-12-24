# 0106 · Availability confidence on the product page

19 December 2026 · Codex · **Option C confirmed by Swayam on 24 December 2026** · 3.05, DM-11 §04, decision 0102

Show buyers high, moderate or low availability confidence based on how recently the piece was
confirmed, the artisan's reliability and whether similar pieces exist. Swayam also requested
[direct website updates by artisans](0141-artisan-availability-on-the-website.md).
The scoring approach is confirmed. Live weights, thresholds and treatment of new artisans remain open.

Use a fixed, labelled synthetic fixture only in development and tests. The migrator installs it at seed
time. Both provenance fields say fixture:synthetic. No staff identity or founder approval is represented.
Production skips the seed, refuses a database containing the fixture and cannot serve a sample score.
Keep real weights and a new maker's starting value open for the founder.

The following numbers are synthetic test data. Freshness falls from full to zero over 60 whole days.
Weight it 60%, the maker's reliability 30% (half marks without evidence) and sibling membership 10%.
Round to basis points. From 7500 show high, from 5000 moderate, otherwise low. Mark the estimate as a
sample. The separate live staleness rule still controls sale. Hide the purchase action on a lapsed piece.
Sibling sets themselves remain stage 5.

Assess synthetic listings on listing, confirmation, movement, lapse, newer maker metrics, startup and
nightly. Lock by maker across concurrent listings and metrics. Record the rule ID and assessment instant
and emit ConfidenceChanged transactionally for a changed result or lapse. A failing nightly row raises an
alarm and leaves the others running. Read the stored result through SVC-08 for the product page.
