# 0114 · Gifting enquiry intake before the corporate desk

21 December 2026 · Codex · **Option C for smaller enquiries confirmed by Swayam on 24 December 2026** · 1.57, 0070, 0079, 0094, 0113

Keep the advertised corporate gifting minimum at 25 gifts. Accept enquiries for 1–24 gifts
for manual review. Give the customer a reference number on successful submission. The receipt
confirms only that the enquiry was received. It promises no price or fulfilment.

Keep the buyer design's fields, optional phone and message, first-name thank-you, receipt
and reset. The tiers and the offer starting at 25 remain the founder's words (0079). As in
the prototype, a positive estimate below 25 can still be an enquiry. It promises no quote.
Use a real request reference instead of the prototype's random number, and link to the
crafts because a named collection may be absent.

The only available mode is a clearly labelled sample in development and tests. Use fictional
values with an address at example.test. Validate again on the server, require a same-origin
POST, and use the India calendar. Keep the nonce in the tab for retries. Return no form values
and show the receipt only after commit. No mail, message, account or approval follows.

SVC-14 is the first part of Corporate. It calls the vault as a system principal with only
`corporate.enquiry.receive` (machine-only, permission catalogue 16). Its issue-only grants cover name, email, phone and free
text (company and message). The corporate contact's UUID is reserved before tokenisation.
Identity tokens follow the identity clock, free text follows the operational clock. The new
DM-13 row is the record of the sample tick, timestamp, DM-01 purpose and exact words by hash.
This does not publish a legal notice or give permission for a real reply or marketing.
Only the consented submission creates the receipt and audit. Use DM-00's existing req_
prefix. Add GiftingEnquiryReceived to the corporate topic alongside the original catalogue.

Production has no intake contract and the site hides the form. Before opening it, settle the
English and Hindi notices, retention (including abandoned submissions), access for replying
and withdrawal with counsel. Record real consent through DM-01 against those notices.
Keep the permissions for accessing real contacts separate from intake.
