# 0124 · Read-only business monitoring

21 December 2026 · Codex · **Option C confirmed by Swayam on 25 December 2026** · 4.12, plan §B12, admin brief §21

Give authorised staff one read-only dashboard covering sales, orders, returns, artisan
performance, pending payouts, dispatch times, corporate enquiries and operational issues.
Confirm the exact measures and artisan performance criteria before using real data.

Use the previous complete India calendar month, matching the maker observation window
(0107). Take paid orders placed that month, including any subsequently cancelled. Show
mean value at payment in paise rounded half up for display, the share of delivered orders
with at least one return received, and mean elapsed days to first dispatch among dispatched
orders. Count each order once. Later deliveries and returns can change the figures.
Show no data for empty denominators.

For the sample only, count makers with evidence whose observed pieces were all on time and
passed first inspection (0107). No production score or target. Show enquiries, quotes and
corporate orders separately by current stage. Do not infer conversion or identify contacts.
Leave the pipeline unavailable where corporate intake is off.

Reuse the payout engine’s due list including overdue payments. Flag a running, awaiting
or compensating order or payout once if its recorded deadline has passed or it has an
open exception. Do not infer a deadline from age. Add other engines when they run.

Use each service's typed read and the verified caller's sample scope. Require audit access,
order, artisan and payout viewing and corporate lead management. Show when the reads started.
The page refreshes on request. The reads are independent and do not constitute a single
database snapshot. No replay, approval, transfer or other operation on this screen.
