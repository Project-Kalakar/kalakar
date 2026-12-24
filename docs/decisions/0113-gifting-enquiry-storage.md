# 0113 · DM-13 revision 1.2 for website enquiries

21 December 2026 · Codex · **Option C confirmed by Swayam on 24 December 2026** · 0094, R-0023

Protect the contact's name, phone number, email, company name and message in the vault.
Restrict access to authorised staff. Give each enquiry a unique reference and prevent
retries of the same submission from creating duplicates. An enquiry creates no order
and reserves no stock. Real submissions remain disabled pending legal and access review.

Keep the original 385 assertions. Add a separate migration and probes beside the previous
files. Keep the owner's lead, quote, order and self-service rules unchanged. A visitor can
enquire before a staff member owns a lead. A form submission reserves one UUIDv7, the
corporate contact reference in DM-01 and the correlation reference (req_) on the receipt.
Only a digest of the exact submission with a transient high-entropy browser nonce is used
for retries. Retrying the same submission resumes with the same subject after a partial
failure. No contact details or nonce go into that reservation.

The immutable enquiry keeps tokens even for company and message, the choice of occasion,
estimated number of gifts, date and the DM-01 purpose, affirmative choice and hash of the exact sample notice. Dates
are India calendar days. D-05 reserves inventory counts for specific tables (G08).
The estimate on a brief (`estimated_gifts`) is only the visitor's indication of scale. It
cannot reserve a piece or enter a stock calculation. Only synthetic submissions are possible until legal review.
The receipt event and audit are in the same transaction. The new event carries no form
values. No other corporate event can use its key. The website never creates an account,
quote or order. Contact access for staff and the retention and withdrawal procedure for
real enquiries must be settled before collecting real information.
