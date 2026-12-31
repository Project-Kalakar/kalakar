# Kalakar · Founder review after Session 45

31 December 2026 · Pending review · 25 records, grouped by what changes

The previous 38 answers stand. Decisions 0084–0093 were accepted in
[0094](../decisions/0094-the-founders-answers-session-21.md). The console design instruction
0143 and GitHub instruction 0150 also stand. No repeat vote is needed.

These are design choices. Agreeing in chat cannot activate a rule, grant
access, accept legal wording, spend money, deploy a service or substitute
for two distinct people in the console. Reply by group or individual ID.
If you want a change, name the exception. Anything unanswered stays open.

## Two choices to consider first

**1 · Contact privacy** · [0166](../decisions/0166-notification-contact-boundary.md)

Should the notification service eventually be able to retrieve **one
verified phone number or email address for one authorised delivery**?

- **A · Recommended.** Accept the design for further implementation and
  testing. Bind access to the recipient, exact message, channel, purpose and
  current contact. Record the access before releasing the value. On a
  changed or uncertain destination, withhold the send. No general lookup,
  no use of an order address and no staff impersonation.
- **B.** Keep notifications inside Kalakar and defer external contact access.
- **C.** Revise the design before implementation. Specify the concern.

This is a proposal only. R-0009 remains open. No option enables live sending.

**2 · Buyer SMS costs** · Part of 0158, separate from the interface in group 6

The build plan includes fallback SMS after email. The
[draft](notification-delivery-v1-draft.md) uses email alone for buyers.
Which buyer messages should attempt a paid SMS if email fails?

- **A · Recommended for launch.** No paid fallback. Keep email and the inbox.
- **B.** Account security only.
- **C.** Account security and order updates.
- **D.** Specify another set or defer until prices and consent requirements are known.

This choice covers buyers only. Leave marketing out of SMS unless separately
reviewed. Actual charges, providers, wording and console activation require
their own checks. Quiet hours and the weekly limit are explicit choices
when writing the console rule.

## Implementation choices

**3 · Video and privacy** · [0144](../decisions/0144-dm-15-video-and-erasure.md), [0145](../decisions/0145-admin-video-transfer.md), [0146](../decisions/0146-video-processing.md), [0147](../decisions/0147-video-review.md), [0148](../decisions/0148-video-playback.md), [0151](../decisions/0151-video-encoder-tags.md), [0167](../decisions/0167-private-video-previews.md)

Keep uploads, processing, second-person review and playback on the
isolated test host. Remove encoder labels. Require valid permission and
consent on each private preview read, bound to the staff session. A revoked
link cannot recall bytes already delivered. Live limits, rights and launch
checks remain outstanding.

**4 · Staff tools** · [0149](../decisions/0149-provenance-and-gi.md), [0152](../decisions/0152-staff-catalogue.md), [0153](../decisions/0153-registration-switch.md), [0154](../decisions/0154-staff-inbox.md)

Keep scoped provenance and geographical indication checks, Catalogue,
a personal staff inbox and a protected self-registration control. Field
registration remains independent. Custom builds stay unavailable.

**5 · Financial controls and hub standards** · [0155](../decisions/0155-payouts-and-ledger.md), [0156](../decisions/0156-hub-standards-review.md), [0157](../decisions/0157-invoice-register.md), [0161](../decisions/0161-pricing-register.md)

Keep manual payout records and ledger checks, explicit review of each
packing or inspection draft, the invoice register with unconfirmed rates
blocked, and reviewed craft price classes. No actual payment, price, rate
or standard is being approved here.

**6 · Message review and buyer inbox** · [0158](../decisions/0158-notification-registers.md), [0159](../decisions/0159-notification-drafts.md), [0160](../decisions/0160-sample-template-review.md), [0165](../decisions/0165-buyer-payment-messages.md)

Keep separate template versions, review of the exact sample wording and
two-person approval. Show invoice issued, payment failed and refund completed
only to the matching buyer after checking recorded facts. Exclude bank
data, reasons and amounts from these messages. The older database version
keeps the payment consumer disabled.

**7 · Orders and returns** · [0162](../decisions/0162-staff-return-review.md), [0163](../decisions/0163-staff-orders.md), [0164](../decisions/0164-hub-return-inspection.md)

Keep the order register and recorded payment view separate from decisions
on pending returns. Protect notes, require the correct staff permissions,
and let authorised hub staff inspect an approved return. A register lookup
does not contact a payment provider.

**8 · Recovery safeguards** · [0168](../decisions/0168-erasure-inventory-recovery.md), [0169](../decisions/0169-isolated-mongo-recovery.md)

Recheck the original Media inventory and both storage locations before
interpreting an interrupted cleanup. This cannot delete a file. Restore the
five synthetic MongoDB databases onto an empty server with the source
stopped. The deployment restore still needs operational evidence.

## Earlier requirements with details still open

**9 · Artisan access** · [0141](../decisions/0141-artisan-availability-on-the-website.md), [0142](../decisions/0142-artisan-email-invitations.md)

The requirements are already confirmed. For later implementation, should
a verified artisan be able to update only their own pieces, preserving
holds and existing orders, with staff follow-up for conflicts? Should
invites expire, be revocable and single-use, with phone verification and
only ARTISAN access? Offline participation remains available. L.02 and
R-0045 still apply.

## Requires separate action

- **Before Stage 5** · Confirm corporate advance accounting, reconciliation
  and tax treatment with the accountant. Keep custom-order automation deferred.
- **Before real invoicing and intake** · Confirm GST and invoice details
  with the accountant and notices, consent, retention and licensing with counsel.
- **Before launch** · Swayam handles accounts, credential rotation, provider
  contracts, repository visibility and console approvals. Operations verifies
  independent storage, backups and recovery. Commercial values, video rules,
  demonstrations and the printed story card remain separate.
- See [the full list of open questions](../../CLAUDE.md#open-questions-for-the-founder)
  and [the checklist](../../BUILD_CHECKLIST.md). Never provide credentials in chat.
