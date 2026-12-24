# 0125 · Event delivery and failed payments

24 December 2026 · Codex · **Option C confirmed by Swayam on 25 December 2026** · 4.13, plan §B12, admin brief §21

Show failed payments, payment gateway errors, delayed or stuck system updates and
errors handling incoming courier notifications. Keep the monitoring page read-only.

Use the design's trailing 24 hours. Count intents created during the window and still
failed, so a later capture changes the figure. Use the payment register's receipt time
for gateway calls. Separate invalid signatures, stale and unknown calls (including those
answered with 200) from ignored duplicates. Payment checks order access and applies
the caller's sample scope to both counts. The admin route requires audit access.

The host checks audit access before reporting system-wide totals. Read the existing
relay sources independently. Lag is the age in seconds of the oldest queued event,
floored at zero for clock skew. Unavailable counts stay visibly incomplete. No message
payloads, provider identifiers or error strings. Never retry or replay from this page.

DM-08 does not retain rejected courier calls. Count raw webhook handler responses by
service in a bounded in-memory ring covering the current minute and 1,439 previous
minutes. Show the actual start of observation after a restart. Include exceptions
without changing what reaches the caller. Exclude traffic stopped before the handler.
These HTTP totals can overlap the payment register. They are separate measures.
The business section remains usable if the operational read fails.
