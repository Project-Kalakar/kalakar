# 0162 · Staff review of returns

29 December 2026 · Codex · **To be confirmed** · 0100, 0103, 0109, 0129, 0143

Use the Orders prototype's return list and the supplemental decision
panel. Keep the existing Returns navigation entry. Show the oldest
pending request first. The service returns up to 200 at a time. Show
how many are visible. Never infer an overall count at the limit.
Keep request IDs and dates in IST, the order, piece and reason visible
at both widths. Move focus to review when a row is selected.
Withhold the whole list on a scope or state mismatch. Lock selection and
refresh during a write so a late response cannot discard a newer review.
Move focus back to the heading on refresh or successful submission.

Nothing is chosen for the reviewer. Offer approval only for damage in
transit or an object not as described, with the corresponding right.
Offer decline only with its separate right. Require a reason the buyer
can read. The hub still decides the inspection outcome on physical
receipt. Do not imply a refund before the required credit note.

Hide the optional note action without the relevant sample status and
vault permission. An explicit read requires the existing server checks
and step-up, with manual retry. Switching requests or refreshing clears
the revealed text and unsaved decision. Hide the note before submitting
a decision, including a failed submission. Never echo it into a reason.
The existing database trigger removes access on either decision.
Real notes remain subject to legal review under 0109.
