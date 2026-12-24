# 0107 · Monthly artisan reliability in development

19 December 2026 · Codex · **Option C confirmed by Swayam on 24 December 2026** · 3.22, DM-05 §09, DM-11 §04

Calculate artisan reliability automatically each month using on-time dispatch, quality check
pass rates and response time to orders. Before launch, agree on the exact measures, weights
and treatment of new artisans. The live dispatch measure should exclude courier delays.

## Development and test calculations

The job and its three internal reads are wired only in development and tests. The job itself refuses
production and writes only for synthetic makers. No real weighting or operational target is assumed.

Use the previous complete India calendar month, identified by first QC time. Revisit it nightly for late
facts. Count a village piece once, with a synthetic paid order at intake. For this sample only, use
receipt at the hub by the original dispatch day as the on-time proxy. This can include transit delay.
Keep the first QC verdict even after rework. Measure response from payment to the first matching maker
confirmation by intake. A report by a delegate counts for the maker. No report means unknown latency.
These proxies need operations review before any real scoring.

The synthetic composite averages the two rates and, where observed, a response component of
10,000 / (1 + mean hours / 24). Store all components, evidence count and score. No evidence gives
zero pieces and zero score. Emit ReliabilityRecomputed in the same transaction only on insertion or
changed evidence. SVC-08 distinguishes an empty window from a poor record using the count (0106).
