# 0141 · Artisan availability updates on the website

24 December 2026 · Requirement confirmed by Swayam · L.02, plan §B16, decisions 0106 and 0115

Artisans must be able to mark their own pieces **Available** or **Not available** on
the website. Keep the option for staff to report on their behalf. The artisan website
is still a placeholder. Include both choices when building L.02.

## Implementation details to be confirmed

Use the signed-in artisan's verified account link to check ownership. Record who
reported each change and when. An unavailable report should block new purchases
even if the last confidence estimate was high. An available report should refresh
the confirmation time while respecting holds, sales and other listing rules.
Preserve existing reservations and orders for staff follow-up if a report conflicts.
