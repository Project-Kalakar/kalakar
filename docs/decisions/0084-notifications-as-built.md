# 0084 · Notifications as built: told once, never silently dropped, and nothing sent yet

- **Date:** 15 December 2026
- **Decided by:** Claude Code, at the founder's request to work without stopping; **to be confirmed by the
  founder**
- **Asked for:** tasks 2.37 to 2.40 (DM-16 §04 to §08, §12, §13), with nothing sent before
  `notification.delivery` v1 is approved and R-0009 is settled

## What exists now

SVC-15, `services/notification`, on MongoDB (`kalakar_notification`, DM-16's schema as delivered). Without
its database it is off, which the health page says; production refuses to start without it unless
`NOTIFICATION_OFF=true`, as Catalogue does.

- **Births (2.40).** Six consumer groups turn events into notifications: the consent mirror
  (`ConsentRecorded`, `ConsentWithdrawn`), the user's first preferences and a second factor enrolled
  (`UserRegistered`, `MfaEnrolled`), a maker's standing (`ArtisanStatusChanged`), a sealed batch and a
  discrepancy (`BatchSealed`, `DiscrepancyRaised`), a failed inspection and damage (`QCFailed`,
  `DamageRecorded`), and payouts (`PayoutScheduled`, `PayoutReleased`). Order events wait for stage 3:
  nothing publishes them, and a consumer that cannot act is not wired.
- **Double sends (2.37).** DM-16's two derived keys: one notification per event, person and category, even
  when the dedup row is lost; one send per notification, channel and template version, under that key every
  retry.
- **Consent and suppression (2.38).** Lifecycle and marketing are queued only under a granted consent, and the
  mirror is read again before every send. Suppression is checked before every lifecycle or marketing send.
  The vault now records an erased person's digests here before it destroys their key.
- **The in-app centre (2.39).** A "Messages" section of the admin console for every signed-in member of staff.

## Choices made

1. **Who a recipient is.** DM-01's principal, the vault's own handle, for the recipient, the preference and
   the consent mirror alike: DM-16's consent re-check joins them, and a maker has no SVC-01 account yet.
   SVC-15 asks the vault for it from the owning service's ID (a new, pseudonymous read, `principalOf`).
   Request R-0039 asks DM-16 to say so.
2. **No rule version, no message.** Until two founders approve `notification.delivery` v1, nothing is
   queued (DM-16 §04). An event that tells nobody writes nothing, not even its dedup row, and the host's log
   says why (`no_rule_version`, `no_template`, `no_category`, `parameter_missing`, `no_consent`).
3. **Test versions.** A real person's message is never queued under a rule version or template marked
   synthetic; a test account's may use either.
4. **Template keys** are DM-16 §08's: `identity.mfa_enrolled`, `artisan.status_changed`, `batch.sealed`,
   `batch.discrepancy`, `hub.qc_failed`, `hub.damage`, `payout.released`, and `payout.scheduled` for a
   scheduled payout, which DM-16 does not name (R-0041). A message's category is its in-app template's.
5. **What a message may show.** Each event offers values, and a template declares the ones it shows; the
   notification carries exactly those (DM-16 I08). A template that asks for one the event cannot give tells
   nobody. On offer:

   | Event | Values |
   |---|---|
   | `MfaEnrolled` | `user` |
   | `ArtisanStatusChanged` | `artisan`, `reason` (when there is one) |
   | `BatchSealed` | `batch`, `departure_date` |
   | `DiscrepancyRaised` | `batch`, `reason`, `piece` (when there is one) |
   | `QCFailed` | `piece`, `reason` (the event's own reason code) |
   | `DamageRecorded` | `piece`, `noticed_date`, `batch` (when there is one) |
   | `PayoutScheduled` | `payout`, `piece`, `amount_minor`, `due_date` |
   | `PayoutReleased` | `payout`, `piece`, `amount_minor` (net), `released_date` |

   An amount is in paise and a date is India's calendar day, as they are; the words around them are the
   founders' templates.
6. **Language and time.** The person's preference; until they choose, Hindi for a maker and English for
   everyone else, in India's time. If the in-app template has no version in that language, the other is used.
   `UserRegistered` carries no language (R-0040), so every account's first preference is English and India's
   time.
7. **No consent, no message.** A lifecycle or marketing message for someone who has not said yes is not
   made at all, not even in the centre: DM-16 gives no in-app reason for it.
8. **Quiet hours and throttles,** when a version sets them: a message for quiet hours waits until they end
   where the person is, unless its category is urgent; in a category with a window, the first waits until the
   window ends (and past quiet hours), and the others in it join it and are sent with it once.
9. **The chain.** The dispatcher runs every 30 seconds. After WhatsApp, the SMS goes at the tenth minute
   whatever became of WhatsApp, even when it failed sooner, as DM-16's worked example has it; after any other
   channel, the next goes once the one before definitely failed or could not be tried. An hour with nothing
   delivered is the ops flag: `NotificationFailed`. A send that may have gone is tried again under its key
   after one minute, then two, up to five. A message the database refuses is reported and left; it never
   stops the others.
10. **Nothing is sent yet.** No provider exists (tasks 2.33 to 2.35) and no reader of contact points
    (R-0009), so the dispatcher tries no channel: a chain that starts ends at its hour with an ops flag, and
    the in-app record stands. The tests use stand-ins of their own; none is in the host.
11. **Erasure.** The vault sends each contact point's digest with its kind and the rights request to
    SVC-15, under the suppression pepper (`local:pepper/suppression` locally, `VAULT_KMS_PEPPER_SUPPRESSION`
    at deploy; R-0008). With SVC-15 off, an erasure still cannot be carried out; with it on, it can, and the
    console's "Execute erasure" completes.
12. **The centre's reader** is the signed-in person, after SVC-01 confirms the session (`account.self.manage`).
    A message's words are those of the in-app template version it was queued under. Buyers and makers will
    read theirs when they can sign in.
13. **System principals.** DM-00's `system:notification.dispatcher` and `.suppression_recorder` are named on
    what they write. They hold no permission, so no role is seeded for them.

## Left for later

- Writing the rule and the templates (task 2.36): two founders, the approver reading the rendered
  preview first (DM-16 §05). Built when the founders approve v1 from the draft in `docs/proposals/`.
- The providers and their receipts' webhooks (2.33 to 2.35), and spam complaints, which come from them.
- The night job that runs DM-16's invariants (the tests run all eleven), and the retention of delivery
  records (DM-16 open item 3).
