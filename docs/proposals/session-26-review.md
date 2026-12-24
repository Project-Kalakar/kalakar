# Swayam’s review after session 26

**Completed 25 December 2026 · 38 of 38 questions answered.** Swayam chose Option B
for question 37 (save artisan applications offline and upload manually later) and
Option C for all other questions. These choices do not activate rules, change permissions
or authorise payments. Deployment and professional reviews remain separate.

| Review questions | Decision records |
|---|---|
| 1–2 | 0139–0140 · Corporate sourcing and advances |
| 3–4 | 0103–0104 · Returns and payment drills |
| 5–7 | 0106–0108 · Availability, reliability and payout testing |
| 8–9 | 0109 · Return notes and address labels were reviewed separately |
| 10–38 | 0110–0138 · One record per question |

Additional instructions from questions 5, 15 and 29 are recorded in 0141–0143.
Artisan availability updates and email invitations remain to be built under L.02.
The six console design previews still need application integration.

## What would unblock work now

- **GitHub Actions.** Check the organisation’s billing or spending limit. The jobs
  stopped before any code ran. Once Actions can run, verify both jobs and both
  data-model clocks. Leave the private repository and its permissions as they are.
- **Laptop walkthrough.** Follow the [account setup](../runbooks/accounts-on-the-laptop.md)
  for your SUPER_ADMIN and separate FOUNDER account. Use separate browser sessions.
  One writes the drafts and the other reviews them in the console. Check the hold
  rules, craft checklists, packing specification, reason codes and notification rule.
  Then follow the [manual drills](../runbooks/drills.md). Only you operate these accounts.
- **Corporate desk.** Swayam chose ready-made pieces and manually reviewed custom
  enquiries ([0139](../decisions/0139-corporate-sourcing.md)). Verify transfers
  manually, keep their history and prevent duplicate credits. Automate later
  ([0140](../decisions/0140-corporate-bank-transfer-advances.md)). Before stage 5,
  confirm accounting, reconciliation and tax treatment with the accountant.

## Confirmed during review

Swayam confirmed [the returns workflow](../decisions/0103-staff-screens-for-returns.md).
Staff decide each request with a reason. The hub inspects approved returns on arrival.
The admin design includes returns under Orders. The [hub preview](../design/supplement/hub.html)
follows Exceptions and Shipments.

Swayam confirmed [both payment and refund drills](../decisions/0104-the-drills-and-the-banks-later-word.md).
Keep the automated browser tests and the [manual walkthrough](../runbooks/drills.md).
Both use simulated payments.

Swayam confirmed [availability confidence](../decisions/0106-synthetic-availability-confidence.md)
based on recent confirmation, artisan reliability and similar pieces. Live scoring remains open.
Artisans must also be able to [mark their own pieces Available or Not available](../decisions/0141-artisan-availability-on-the-website.md)
on the website. This is pending under L.02.

Swayam confirmed [automatic monthly artisan reliability scoring](../decisions/0107-synthetic-monthly-reliability.md)
using on-time dispatch, quality check pass rates and response times to orders. The live
formula and starting treatment for new artisans remain open.

Swayam confirmed [simulated time for payout tests](../decisions/0108-journey-business-time.md).
Verify that an early payout is blocked, advance only the test ledger by seven days
and check eligibility again. No real money moves.

Swayam confirmed [optional return explanations](../decisions/0109-order-address-label-and-return-note.md).
Buyers select a reason and can add a note. Only authorised staff can read it while the
request is pending. Collecting real notes still requires legal review.

Swayam confirmed [optional labels for saved addresses](../decisions/0109-order-address-label-and-return-note.md).
Buyers can choose Home, Office or no label.

Swayam confirmed [automatic retention updates when an order closes](../decisions/0110-order-closure-retention.md).
Only extend the deadline if the new one is later. Affected deletion requests must be
submitted, reviewed and approved again. The duration awaits legal review.

Swayam confirmed [full builds by default](../decisions/0111-development-image-rebuild.md).
If disk space blocks a local build, reuse verified development images only with unchanged
dependencies and build configuration. Keep existing Docker data intact. Use clean builds for releases.

Swayam confirmed [automatic test cleanup](../decisions/0112-disposable-test-storage.md).
Each run may remove only its own verified temporary resources, including after failures
and interruptions where possible. Keep reports, error logs and all existing project data.

Swayam confirmed [protected corporate gifting enquiries](../decisions/0113-gifting-enquiry-storage.md).
Protect contact details, company names and messages. Restrict access to authorised staff.
Give each enquiry a unique reference and prevent duplicates on retry. Enquiries create no
orders or stock reservations. Real submissions still await legal and access review.

Swayam confirmed [manual review of smaller gifting enquiries](../decisions/0114-sample-gifting-form.md).
Keep the advertised minimum at 25 gifts. Accept enquiries for 1–24 gifts and issue a
reference number without promising a price or fulfilment.

Swayam confirmed [verified artisan account links](../decisions/0115-verified-artisan-account.md).
Offline registration remains available. Staff should be able to [invite artisans by email](../decisions/0142-artisan-email-invitations.md)
to create an account with artisan permissions only. This feature is pending under L.02 and R-0045.

Swayam confirmed [traffic limits by activity](../decisions/0116-gateway-rate-limits.md).
Authentication and gifting enquiries share a stricter limit than browsing. Excess requests
can resume automatically as capacity returns. Set the actual limits before deployment.

Swayam confirmed [browser security tailored to each area](../decisions/0117-http-security-headers.md).
Block other sites from embedding Kalakar pages, restrict staff scripts and forms to their
own site and preserve camera access for the hub scanner. Enforce HTTPS at deployment.

Swayam confirmed [daily and quarterly product history checks](../decisions/0118-provenance-verification.md).
Check up to 1,000 randomly selected histories daily and all histories in each quarterly
backup restore. Raise a critical alert if a check finds a break and preserve the records.

Swayam confirmed [website performance monitoring](../decisions/0119-host-observability.md).
Summarise traffic, response times and failures every minute. Group recurring errors and
keep personal details out of logs. Choose alert delivery and log retention at deployment.

Swayam confirmed [independent daily audit verification](../decisions/0120-independent-audit-verification.md).
A separate process checks the previous day's records for consistency, raises a critical
alert on failure and cannot change or delete records.

Swayam confirmed [locked storage for daily audit evidence](../decisions/0121-locked-audit-anchors.md).
Check it regularly and alert on missing or changed evidence. Retention awaits legal review.

Swayam confirmed [automatic encrypted nightly PostgreSQL backups](../decisions/0122-nightly-postgres-backups.md)
with point-in-time recovery. Production storage, key custody, retention and a restore drill remain open.

Swayam confirmed [automatic encrypted nightly MongoDB backups](../decisions/0123-nightly-mongo-backups.md).
Require all five databases to pass completeness checks before accepting the backup set.

Swayam confirmed [one read-only business dashboard](../decisions/0124-business-monitoring.md)
for authorised staff. Include sales, orders, returns, artisan performance, pending payouts,
dispatch times, corporate enquiries and operational issues. Confirm the measures before
using real data.

Swayam confirmed [payment and system monitoring](../decisions/0125-event-and-payment-monitoring.md).
Show failed payments, gateway errors, delayed or stuck updates and errors handling
incoming courier notifications in a read-only view.

Swayam confirmed [daily system health monitoring](../decisions/0126-recovery-and-daily-checks.md).
Show website and database health, financial balance checks, product history verification,
backup status and the last successful recovery test. Flag missing or overdue reports.

Swayam confirmed [checking every image version before erasure](../decisions/0127-media-version-inventory.md).
Check both storage regions and stop if anything is uncertain. The inventory is read-only.
Deletion remains disabled pending R-0044 and real storage.

Swayam confirmed [isolated backup recovery tests](../decisions/0128-synthetic-wal-replay.md).
Restore synthetic PostgreSQL data and verify changes on both sides of the chosen recovery
point. The production recovery drill remains open.

Swayam confirmed the [responsive admin layout](../decisions/0129-admin-access-and-navigation.md)
with theme and density choices, permission-based navigation and personalised summaries.
Use each console's supplied designs first. [Extend the same patterns](../decisions/0143-console-design-coverage.md)
for missing screens. The [new layouts](../design/supplement/README.md) are offline previews.

Swayam confirmed [separate test and real returns](../decisions/0130-return-sample-boundary.md).
Enforce the separation in both the dashboard and backend for requests, decisions and hub receipts.

Swayam confirmed [approval safeguards and privacy](../decisions/0131-approval-desk-and-reveal.md).
Show reasons and expiry warnings, require a reason for rejection and keep personal details
hidden until authorised staff choose to reveal them. Preserve two-person approval.

Swayam confirmed [staff account management](../decisions/0132-staff-and-roles.md).
Allow account ID search, status filters, permission review, invitations and suspension
for authorised users. Keep personal details hidden by default.

Swayam confirmed [read-only audit searches](../decisions/0133-audit-record-filters.md).
Authorised staff can filter loaded records by date and action and inspect available
before-and-after values. They cannot edit or delete audit records.

Swayam confirmed [a dashboard for personal data requests](../decisions/0134-rights-request-queue.md).
Track deadlines, flag overdue requests and record outcomes. Require a second person's
approval for deletion. Legal deadlines remain open for counsel.

Swayam confirmed [photograph management](../decisions/0135-picture-review-and-upload-progress.md).
Track uploads and review status, keep previews private and time-limited, and check consent.
Require a separate reviewer and a reason for rejection. Retry failed status checks without
uploading the file again.

Swayam confirmed [artisan records and independent verification](../decisions/0136-artisan-visits-and-records.md).
Group profiles, crafts, consents, agreements and payout rates. Protect private contacts
and agreements. A different authorised person must review the application after a visit.

Swayam chose Option B for [offline artisan registration](../decisions/0137-offline-visit-queue.md).
Staff save applications offline and upload them manually once connected. Existing phone
preparation and encryption remain in place under 0055.

Swayam confirmed [individual piece management](../decisions/0138-piece-register-and-tag-record.md).
Keep the artisan, craft, price, condition, location, stock and sale status together for
each piece. Include manual holds, verification tags and controlled reprinting.

## Before accepting real data or money

Keep sample addresses and figures fictional. Counsel needs to settle notices,
withdrawal, retention, image and voice consent and the media licensing questions.
The accountant needs to settle HSN rates, invoice series and tax treatment.
Operations needs the real maker measures, shipping terms, backup custody and recovery
destination, retention, log and alarm routing. Choose a separate production approver,
rotate the previously exposed Atlas and Google credentials, and restrict production
access. Keep secrets out of chat. The complete list remains in
[CLAUDE.md](../../CLAUDE.md#open-questions-for-the-founder).

[Video revision plan](dm-15-video-session.md) · [Checklist](../../BUILD_CHECKLIST.md)
