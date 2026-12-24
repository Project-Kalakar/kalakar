# Swayam’s review after session 26

## What would unblock work now

- **GitHub Actions.** Check the organisation’s billing or spending limit. The jobs
  stopped before any code ran. Once Actions can run, verify both jobs and both
  data-model clocks. Leave the private repository and its permissions as they are.
- **Laptop walkthrough.** Follow the [account setup](../runbooks/accounts-on-the-laptop.md)
  for your SUPER_ADMIN and separate FOUNDER account. Use separate browser sessions.
  One writes the drafts and the other reviews them in the console. Check the hold
  rules, craft checklists, packing specification, reason codes and notification rule.
  Then follow the [manual drills](../runbooks/drills.md). Only you operate these accounts.
- **Corporate desk.** Decide whether to source only finished pieces or bring forward
  the minimal made-to-order engine. With the accountant, settle how a bank-transfer
  advance is recorded and reconciled. Stage 5 needs both answers.

## Building choices awaiting confirmation

These are implementation decisions. Confirming them does not grant a role, change a
rule in force or authorise a payment. The draft choices can be reviewed by group.

| Area | What to review | Records |
|---|---|---|
| Returns | Staff decision and receipt screens, late payment and failed QC drills | [0103](../decisions/0103-staff-screens-for-returns.md), [0104](../decisions/0104-the-drills-and-the-banks-later-word.md) |
| Supply | Sample confidence and maker reliability measures, the test-only payout clock | [0106](../decisions/0106-synthetic-availability-confidence.md), [0107](../decisions/0107-synthetic-monthly-reliability.md), [0108](../decisions/0108-journey-business-time.md) |
| Privacy | Sealed sample notes, optional address labels and retention after closure | [0109](../decisions/0109-order-address-label-and-return-note.md), [0110](../decisions/0110-order-closure-retention.md) |
| Local builds | Low-space image recovery and disposable test storage | [0111](../decisions/0111-development-image-rebuild.md), [0112](../decisions/0112-disposable-test-storage.md) |
| Gifting and access | Tokenised sample enquiries, receipt page and explicitly linked artisan accounts | [0113](../decisions/0113-gifting-enquiry-storage.md), [0114](../decisions/0114-sample-gifting-form.md), [0115](../decisions/0115-verified-artisan-account.md) |
| Gateway | Request budgets and response headers | [0116](../decisions/0116-gateway-rate-limits.md), [0117](../decisions/0117-http-security-headers.md) |
| Operational checks | Provenance sampling, redacted metrics, independent audit checks and locked daily anchors | [0118](../decisions/0118-provenance-verification.md), [0119](../decisions/0119-host-observability.md), [0120](../decisions/0120-independent-audit-verification.md), [0121](../decisions/0121-locked-audit-anchors.md) |
| Recovery | Encrypted PostgreSQL and MongoDB staging and evidence for Monitoring | [0122](../decisions/0122-nightly-postgres-backups.md), [0123](../decisions/0123-nightly-mongo-backups.md), [0126](../decisions/0126-recovery-and-daily-checks.md), [0128](../decisions/0128-synthetic-wal-replay.md) |
| Monitoring | Business definitions, failed payments, webhook counts and queue lag | [0124](../decisions/0124-business-monitoring.md), [0125](../decisions/0125-event-and-payment-monitoring.md) |
| Pictures | Inventory before erasure. The executor remains off pending R-0044 and real storage | [0127](../decisions/0127-media-version-inventory.md) |
| Picture review | Expiring previews and retrying a status check | [0135](../decisions/0135-picture-review-and-upload-progress.md) |
| Artisans | Visitor checks, private contacts, agreements and saved rate requests | [0136](../decisions/0136-artisan-visits-and-records.md) |
| Offline visits | Preparation expiry, queue preservation and interrupted sends | [0137](../decisions/0137-offline-visit-queue.md) |
| Pieces | Manual holds, separate sale and location fields, print retries | [0138](../decisions/0138-piece-register-and-tag-record.md) |
| Admin design | Sign-in, navigation, verification, display choices and approval cards | [0129](../decisions/0129-admin-access-and-navigation.md), [0131](../decisions/0131-approval-desk-and-reveal.md) |
| Access and records | Account filters, invitations, permission levels and read-only audit searches | [0132](../decisions/0132-staff-and-roles.md), [0133](../decisions/0133-audit-record-filters.md) |
| Rights requests | Manual deadlines and second-person erasure review | [0134](../decisions/0134-rights-request-queue.md) |
| Returns | Apply the account’s sample scope to both queues, decisions and receipts | [0130](../decisions/0130-return-sample-boundary.md) |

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
