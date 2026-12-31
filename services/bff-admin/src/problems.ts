import type { BffResponse } from '@kalakar/contracts';
import { accessProblem, problem } from '@kalakar/staff-bff';

/** The admin console's refusals in words: the ones every console meets, then its own. */
export function domainProblem(error: unknown): BffResponse | undefined {
  const access = accessProblem(error);
  if (access !== undefined) return access;
  if (!(error instanceof Error) || !('code' in error) || typeof error.code !== 'string') return;
  switch (error.code) {
    case 'AUTH.WEAK_PASSWORD':
    case 'AUTH.LEAKED_PASSWORD':
    case 'AUTH.REUSED_PASSWORD':
      return problem(422, 'Choose a different password', { code: error.code });
    case 'AUTH.LEAK_CHECK_UNAVAILABLE':
      return problem(503, 'Password checking is unavailable', { code: error.code });
    case 'INVITE.NOT_USABLE':
      return problem(409, 'This invitation cannot be used', { code: error.code });
    // The hub's standards (decision 0081): the same words as the hub console's (bff-ops).
    case 'HUB.BAD_ENTRY':
    case 'HUB.BAD_STANDARD':
      return problem(422, 'Check the items, the codes and the layers', { code: error.code });
    case 'HUB.WRITTEN_MEANWHILE':
      return problem(409, 'Someone wrote another version meanwhile: look, then write again', {
        code: error.code,
      });
    case 'HUB.UNKNOWN_DRAFT':
      return problem(404, 'That draft is not waiting to be put in force', { code: error.code });
    case 'HUB.APPROVAL_REQUIRED':
      return problem(403, 'The other founder approves it first, and its writer puts it in force', {
        code: error.code,
      });
    case 'HUB.CODE_MEANS_OTHERWISE':
      return problem(409, 'A code keeps its meaning: use a new code for a new meaning', {
        code: error.code,
      });
    case 'HUB.TEST_ACCOUNT':
      return problem(403, 'A test account changes nothing where real pieces are', {
        code: error.code,
      });
    case 'PRIVACY.UNKNOWN_PERSON':
    case 'PRIVACY.UNKNOWN_REQUEST':
      return problem(404, 'The subject or request was not found', { code: error.code });
    case 'PRIVACY.BAD_VALUE':
      return problem(422, 'A value is too long or not valid, or a date is in the future', {
        code: error.code,
      });
    case 'PRIVACY.ERASURE_PENDING':
      return problem(409, 'An erasure of this person is already open', { code: error.code });
    case 'PRIVACY.ERASED':
      return problem(409, 'This person has already been erased', { code: error.code });
    case 'PRIVACY.SYNTHETIC_MISMATCH':
      return problem(409, 'A test account and a real person cannot be mixed', { code: error.code });
    case 'PRIVACY.REAL_DATA_ON_LOCAL_KEYS':
    case 'PRIVACY.NO_ACTIVE_KEY':
    case 'PRIVACY.KEYS_BUSY':
      return problem(503, 'The privacy vault cannot protect this now', { code: error.code });
    case 'PRIVACY.WRONG_STATE':
      return problem(409, 'The rights request has changed state', { code: error.code });
    case 'PRIVACY.SAME_PERSON':
      return problem(403, 'Another staff member must approve this request', { code: error.code });
    case 'PRIVACY.SUPPRESSION_UNAVAILABLE':
      return problem(503, 'The suppression service is required before erasure can run', {
        code: error.code,
      });
    case 'APPROVAL.UNKNOWN':
      return problem(404, 'Approval request not found', { code: error.code });
    case 'APPROVAL.SAME_PERSON':
      return problem(403, 'Another staff member must decide this request', { code: error.code });
    case 'APPROVAL.WRONG_STATE':
      return problem(409, 'This request is no longer pending', { code: error.code });
    case 'APPROVAL.BAD_JUSTIFICATION':
    case 'APPROVAL.NOT_DUAL_CONTROL':
      return problem(422, 'Check the approval details', { code: error.code });
    case 'MEDIA.NOT_CONFIGURED':
    case 'MEDIA.INTAKE_RULE_REQUIRED':
      return problem(
        503,
        'Image uploads need a configured Media service and an approved intake rule',
        { code: error.code },
      );
    case 'MEDIA.UNKNOWN_UPLOAD':
      return problem(404, 'Upload session was not found', { code: error.code });
    case 'MEDIA.VIDEO_DISABLED':
      return problem(403, 'Video needs a test session and an approved video rule', {
        code: error.code,
      });
    case 'MEDIA.VIDEO_INCOMPLETE':
      return problem(409, 'The video parts are incomplete or have changed', { code: error.code });
    case 'MEDIA.AUDIO_REVIEW_REQUIRED':
      return problem(422, 'Review the whole video and confirm the sound check before publishing', {
        code: error.code,
      });
    case 'MEDIA.REVIEW_MISMATCH':
      return problem(422, 'Choose a review decision for this kind of file', { code: error.code });
    case 'MEDIA.VIDEO_UPSCALE':
      return problem(422, 'The video rule must support a 720p rendition without upscaling', {
        code: error.code,
      });
    case 'MEDIA.VIDEO_PART':
      return problem(422, 'This part is outside the video', { code: error.code });
    case 'MEDIA.SIZE_EXCEEDED':
      return problem(413, 'The file exceeds the approved upload limit', { code: error.code });
    case 'MEDIA.BAD_LIKENESS':
    case 'MEDIA.BAD_VARIANTS':
    case 'MEDIA.BAD_ASPECT_RATIOS':
    case 'MEDIA.BAD_UPLOAD_ID':
    case 'MEDIA.BAD_APPROVAL':
      return problem(422, 'Check the Media details', { code: error.code });
    case 'MEDIA.UPLOAD_CONFLICT':
    case 'MEDIA.RULE_CONFLICT':
    case 'MEDIA.RULE_VERSION_NOT_NEXT':
      return problem(409, 'These Media details conflict with an existing record', {
        code: error.code,
      });
    case 'MEDIA.UNKNOWN_DETECTOR':
      return problem(422, 'A gate names a detector Media does not have', { code: error.code });
    case 'MEDIA.WATERMARK_NOT_CHOSEN':
      return problem(409, 'Work-in-progress pictures wait for a watermark to be chosen', {
        code: error.code,
      });
    case 'MEDIA.UNKNOWN_ASSET':
      return problem(404, 'Picture not found', { code: error.code });
    case 'MEDIA.NOT_AWAITING_REVIEW':
    case 'MEDIA.ASSET_CHANGED':
      return problem(409, 'This picture is no longer waiting for review', { code: error.code });
    case 'MEDIA.REVIEWER_IS_UPLOADER':
    case 'MEDIA.REVIEWER_NOT_A_PERSON':
      return problem(
        403,
        'A picture is reviewed by someone other than the person who uploaded it',
        {
          code: error.code,
        },
      );
    case 'MEDIA.LIKENESS_NOT_CONSENTED':
      return problem(409, 'Current likeness consent is required for this person', {
        code: error.code,
      });
    case 'MEDIA.NOT_APPROVED':
      return problem(409, 'Only a published picture can be withdrawn', { code: error.code });
    case 'MEDIA.NOTHING_TO_PUBLISH':
      return problem(409, 'This picture has no variants to publish', { code: error.code });
    case 'PRIVACY.NOTICE_NOT_PUBLISHED':
      return problem(409, 'No consent notice is in force for this purpose and language', {
        code: error.code,
      });
    case 'PRIVACY.ALREADY_GRANTED':
      return problem(409, 'This consent is already granted under the notice in force', {
        code: error.code,
      });
    case 'PRIVACY.NOTHING_TO_WITHDRAW':
      return problem(409, 'There is no granted consent to withdraw', { code: error.code });
    case 'PRIVACY.EVIDENCE_REQUIRED':
      return problem(422, 'A consent given on paper needs the reference of its scan', {
        code: error.code,
      });
    case 'ARTISAN.SWITCH_CHANGED':
      return problem(
        409,
        'The switch changed or is missing. Reload and check it before trying again.',
        { code: error.code },
      );
    case 'ARTISAN.SWITCH_INVALID':
      return problem(
        422,
        'Choose the other state and give a short operational reason without personal details.',
        { code: error.code },
      );
    case 'ARTISAN.SWITCH_ENVIRONMENT':
      return problem(403, 'This account cannot manage switches here.', { code: error.code });
    case 'ARTISAN.UNKNOWN':
      return problem(404, 'Artisan not found', { code: error.code });
    case 'ARTISAN.UNKNOWN_APPLICATION':
      return problem(404, 'Applicant not found', { code: error.code });
    case 'ARTISAN.UNKNOWN_AGREEMENT':
      return problem(404, 'That agreement is not one of this artisan’s', { code: error.code });
    case 'ARTISAN.FIELD_INTAKE_OFF':
      return problem(503, 'Capturing without signal is not set up here yet', { code: error.code });
    case 'ARTISAN.SEALED_UNREADABLE':
      return problem(422, 'This entry from the phone cannot be read: capture the applicant again', {
        code: error.code,
      });
    case 'ARTISAN.SEALED_OTHER_KEY':
      return problem(
        409,
        'This entry was made with an old setup of the phone: capture the applicant again',
        { code: error.code },
      );
    case 'ARTISAN.NOT_THE_VISITOR':
      return problem(403, 'Only the person who captured this applicant can send it', {
        code: error.code,
      });
    case 'ARTISAN.SCANS_OFF':
      return problem(503, 'Signed agreements cannot be stored here yet', { code: error.code });
    case 'ARTISAN.BAD_SCAN':
      return problem(422, 'The scan must be a PDF, JPEG or PNG of at most 20 MB', {
        code: error.code,
      });
    case 'ARTISAN.SCAN_MISSING':
      return problem(409, 'The scan has not arrived: send it again', { code: error.code });
    case 'ARTISAN.SCAN_DIFFERS':
      return problem(409, 'A different scan was sent for this agreement: start the form again', {
        code: error.code,
      });
    case 'ARTISAN.SCAN_ELSEWHERE':
      return problem(409, 'This agreement’s scan is not kept where the console can open it', {
        code: error.code,
      });
    case 'ARTISAN.BAD_AGREEMENT':
      return problem(422, 'Check the agreement: its version, language, copies and signing time', {
        code: error.code,
      });
    case 'ARTISAN.EXPLANATION_REQUIRED':
      return problem(422, 'An agreement signed on paper must have been explained aloud', {
        code: error.code,
      });
    case 'ARTISAN.STALE_AGREEMENT':
      return problem(409, 'A later agreement is already recorded for this artisan', {
        code: error.code,
      });
    case 'ARTISAN.AGREEMENT_CONFLICT':
      return problem(409, 'This agreement was already recorded with other details', {
        code: error.code,
      });
    case 'ARTISAN.SAME_PERSON':
      return problem(403, 'The person who visited cannot decide this applicant', {
        code: error.code,
      });
    case 'ARTISAN.VISIT_REQUIRED':
    case 'ARTISAN.WRONG_STATE':
      return problem(409, 'This applicant is not waiting for a decision', { code: error.code });
    case 'ARTISAN.CLUSTER_NOT_ACTIVE':
      return problem(409, 'The cluster is not active', { code: error.code });
    case 'ARTISAN.BAD_APPLICATION':
      return problem(422, 'Check the applicant details', { code: error.code });
    case 'ARTISAN.BAD_VISIT':
      return problem(
        422,
        'The work must have been seen, at a visit in the last 30 days and not in the future',
        { code: error.code },
      );
    case 'ARTISAN.APPLICATION_CONFLICT':
      return problem(
        409,
        'This phone already belongs to an applicant or artisan with other details, or this form was sent before with others',
        { code: error.code },
      );
    case 'ARTISAN.BAD_CLUSTER':
    case 'ARTISAN.BAD_VILLAGE':
    case 'ARTISAN.BAD_REASON':
    case 'ARTISAN.BAD_CRAFT':
    case 'ARTISAN.BAD_CRAFT_YEARS':
    case 'ARTISAN.BAD_CONSENT_PURPOSE':
      return problem(422, 'Check the artisan details', { code: error.code });
    case 'ARTISAN.BAD_STATUS_REASON':
      return problem(422, 'Any status but active needs a reason code', { code: error.code });
    case 'ARTISAN.PRIMARY_REQUIRED':
      return problem(422, 'The artisan’s first craft must be their primary craft', {
        code: error.code,
      });
    case 'ARTISAN.CRAFT_RETIRED':
      return problem(409, 'This craft is retired for the artisan', { code: error.code });
    case 'ARTISAN.CRAFT_NOT_HELD':
      return problem(409, 'The artisan does not practise this craft', { code: error.code });
    case 'ARTISAN.DISPLAY_NAME_REQUIRED':
      return problem(422, 'A village or a story needs a display name', { code: error.code });
    case 'ARTISAN.PRIVATE_PROFILE_VALUE':
      return problem(422, 'The profile holds something private: a phone, an email or a token', {
        code: error.code,
      });
    case 'ARTISAN.DISPLAY_CONSENT_REQUIRED':
      return problem(409, 'The artisan has not consented to a public profile', {
        code: error.code,
      });
    case 'ARTISAN.DISPLAY_CONSENT_NOT_PROJECTED':
      return problem(409, 'The consent has not reached the artisan record yet: try again shortly', {
        code: error.code,
      });
    case 'ARTISAN.WITHDRAW_DISPLAY_CONSENT':
      return problem(
        409,
        "To stop showing this maker's name, record the withdrawal of their consent to be shown",
        { code: error.code },
      );
    case 'ARTISAN.BAD_RATE':
      return problem(422, 'Check the rate: whole rupees, and an end after its start', {
        code: error.code,
      });
    case 'ARTISAN.BACKDATED_RATE':
      return problem(422, 'A new rate cannot start before the one in force', {
        code: error.code,
      });
    case 'ARTISAN.RATE_REASON_REQUIRED':
      return problem(422, 'A lower rate or an earlier end needs a reason code', {
        code: error.code,
      });
    case 'ARTISAN.RATE_APPROVAL_REQUIRED':
      return problem(403, 'A lower rate or an earlier end needs a second person’s approval', {
        code: error.code,
      });
    case 'ARTISAN.RATE_APPROVAL_UNEXPECTED':
    case 'ARTISAN.DECREASE_REQUIRED':
      return problem(409, 'This change does not lower the rate or end it earlier', {
        code: error.code,
      });
    case 'ARTISAN.STALE_RATE':
      return problem(409, 'The rate changed meanwhile: look at it again', { code: error.code });
    case 'ARTISAN.RATE_CONFLICT':
      return problem(409, 'This rate was already recorded with other terms', {
        code: error.code,
      });
    case 'PIECE.UNKNOWN':
      return problem(404, 'Piece not found', { code: error.code });
    case 'PIECE.BAD_PIECE':
      return problem(422, 'Check the piece: its measurements are whole millimetres and grams', {
        code: error.code,
      });
    case 'PIECE.CONFLICT':
      return problem(409, 'This piece was already created with other details', {
        code: error.code,
      });
    case 'PIECE.ARTISAN_NOT_ACTIVE':
      return problem(409, 'The artisan is not active', { code: error.code });
    case 'PIECE.CRAFT_NOT_PRACTISED':
      return problem(409, 'The artisan does not practise this craft', { code: error.code });
    case 'PIECE.HOLD_RULES_NOT_IN_FORCE':
      return problem(409, 'No hold rules are in force yet: two founders put version 1 in force', {
        code: error.code,
      });
    case 'PIECE.HOLD_RULE_REQUIRED':
      return problem(422, 'A piece held at the hub needs the hold rule that applies', {
        code: error.code,
      });
    case 'PIECE.HOLD_RULE_WITHOUT_HOLD':
      return problem(422, 'A piece kept in the village has no hold rule', { code: error.code });
    case 'PIECE.HOLD_RULES_EXIST':
      return problem(409, 'This version of the hold rules is already in force', {
        code: error.code,
      });
    case 'PIECE.HOLD_RULES_APPROVAL_REQUIRED':
      return problem(403, 'The hold rules need another founder’s approval first', {
        code: error.code,
      });
    case 'PIECE.BAD_TAG':
      return problem(422, 'Check the tag: how the old one ended, and its reason code', {
        code: error.code,
      });
    case 'PIECE.NO_REFERENCE_YET':
      return problem(
        409,
        'The piece has no verification reference yet, so there is nothing to print: try again shortly',
        { code: error.code },
      );
    case 'PIECE.TAG_LIVE':
      return problem(409, 'The piece already has a live tag: reprint it instead', {
        code: error.code,
      });
    case 'PIECE.NO_TAG':
      return problem(409, 'The piece has no live tag to reprint', { code: error.code });
    case 'PIECE.BAD_PRICE':
      return problem(422, 'A price is in whole rupees, above nothing', { code: error.code });
    case 'PIECE.NO_RATE':
      return problem(409, 'The maker has no rate for this craft today: record one first', {
        code: error.code,
      });
    // Invoices (decision 0082).
    case 'PAYMENT.UNKNOWN_INVOICE':
      return problem(404, 'No invoice has that reference', { code: error.code });
    case 'PAYMENT.BAD_ENTRY':
      return problem(422, 'Check the order, the state code and every line', { code: error.code });
    case 'PAYMENT.BAD_GSTIN':
      return problem(422, 'That is not a GSTIN', { code: error.code });
    case 'PAYMENT.BAD_HSN':
      return problem(422, 'An HSN code is 4, 6 or 8 digits', { code: error.code });
    case 'PAYMENT.NO_RATE_IN_FORCE':
      return problem(409, 'No GST rate is in force for that HSN code today', { code: error.code });
    case 'PAYMENT.RATE_NOT_CONFIRMED':
      return problem(409, 'The accountant has not confirmed that rate: no real invoice uses it', {
        code: error.code,
      });
    case 'PAYMENT.MIXED_RATES':
      return problem(409, 'One invoice holds one GST rate: issue two invoices', {
        code: error.code,
      });
    case 'PAYMENT.CESS_NOT_SUPPORTED':
      return problem(409, 'A rate with cess cannot be invoiced yet', { code: error.code });
    case 'PAYMENT.PIECE_TWICE':
      return problem(422, 'A piece is on one line only', { code: error.code });
    case 'PAYMENT.ALREADY_INVOICED':
      return problem(409, 'That piece is already on an invoice not credited', { code: error.code });
    case 'PAYMENT.ALREADY_CREDITED':
      return problem(409, 'That invoice already has its credit note', { code: error.code });
    case 'PAYMENT.IS_CREDIT_NOTE':
      return problem(409, 'A credit note is not credited again', { code: error.code });
    case 'PAYMENT.CONFLICT':
      return problem(409, 'That reference was used with other figures', { code: error.code });
    case 'PAYMENT.SERIES_FULL':
      return problem(409, "This year's series is full: the accountant chooses the next form", {
        code: error.code,
      });
    case 'PAYMENT.NO_COUNTER':
      return problem(503, 'This financial year has no counter: run the seed', { code: error.code });
    case 'PAYMENT.TEST_ACCOUNT':
      return problem(403, 'A test account issues nothing where real invoices are numbered', {
        code: error.code,
      });
    // Returns (decision 0103; F-14).
    case 'ORDER.UNKNOWN_ORDER':
      return problem(404, 'Order unavailable. Refresh orders and try again.', { code: error.code });
    case 'ORDER.UNKNOWN_RETURN':
      return problem(404, 'No return has that reference', { code: error.code });
    case 'ORDER.RETURN_DECIDED':
      return problem(409, 'Someone decided that return meanwhile: look again', {
        code: error.code,
      });
    case 'ORDER.RETURN_NOT_APPROVABLE':
      return problem(
        409,
        'Natural variation and a changed mind are declined, never approved (F-14)',
        { code: error.code },
      );
    case 'ORDER.BAD_REQUEST':
      return problem(422, 'Write the reasons: the buyer reads them as the answer', {
        code: error.code,
      });
    // The in-app centre (task 2.39; decision 0084).
    case 'NOTIFY.TEMPLATE_DENIED':
      return problem(403, 'This account cannot review or publish that message.', {
        code: error.code,
      });
    case 'NOTIFY.TEMPLATE_WORDS':
      return problem(
        400,
        'Use only the listed fields. Remove contact details, links and unsupported characters. Check the email subject.',
        { code: error.code },
      );
    case 'NOTIFY.TEMPLATE_DEPENDENCY':
      return problem(
        409,
        'Withdraw or revise the other channels before removing the in-app words or their fields.',
        { code: error.code },
      );
    case 'NOTIFY.TEMPLATE_BUSY':
      return problem(409, 'Another template is being published. Try again shortly.', {
        code: error.code,
      });
    case 'NOTIFY.TEMPLATE_STALE':
      return problem(409, 'The template, rule or request changed. Refresh and review again.', {
        code: error.code,
      });
    case 'NOTIFY.TEMPLATE_UNAVAILABLE':
      return problem(
        503,
        'Template editing is unavailable until the notification store is upgraded.',
        { code: error.code },
      );
    case 'NOTIFY.RULE_CHANGED':
      return problem(409, 'Refresh the delivery rules. This proposal is no longer available.', {
        code: error.code,
      });
    case 'NOTIFY.RULE_DENIED':
      return problem(403, 'This account cannot put this proposal in force.', { code: error.code });
    case 'NOTIFY.REGISTER_DENIED':
      return problem(403, 'Your account cannot open this register.', { code: error.code });
    case 'NOTIFY.REGISTER_CURSOR':
      return problem(409, 'Reload the register to see the available versions.', {
        code: error.code,
      });
    case 'NOTIFY.UNKNOWN':
      return problem(404, 'That message is not in your centre', { code: error.code });
    case 'NOTIFY.CHANGED':
      return problem(409, 'That message changed as you read it: open it again', {
        code: error.code,
      });
    case 'NOTIFY.NOT_CONFIGURED':
      return problem(503, 'Messages are not running in this deployment', { code: error.code });
    // Paying makers (decision 0083).
    case 'LEDGER.UNKNOWN_PAYOUT':
    case 'LEDGER.UNKNOWN_ARTISAN':
      return problem(404, 'Nothing is owed under that reference', { code: error.code });
    case 'LEDGER.WRONG_STATE':
      return problem(409, 'That payout is not at that step: look again', { code: error.code });
    case 'LEDGER.SAME_PERSON':
      return problem(403, 'The founder who approved a payout never pays it', { code: error.code });
    case 'LEDGER.NOT_DUE':
      return problem(409, 'It is paid on its day, not before: the buyer may still return it', {
        code: error.code,
      });
    case 'LEDGER.RESERVE_SHORT':
      return problem(
        409,
        'The reserve does not hold enough: move money into it at the bank first',
        {
          code: error.code,
        },
      );
    case 'LEDGER.BAD_REFERENCE':
    case 'LEDGER.BAD_ENTRY':
      return problem(422, 'Check the reference and the amount', { code: error.code });
    case 'LEDGER.CONFLICT':
      return problem(409, 'That movement was recorded with other figures', { code: error.code });
    case 'LEDGER.BOOKS_ENVIRONMENT':
      return problem(403, 'This account cannot access the books on this system.', {
        code: error.code,
      });
    case 'LEDGER.TEST_ACCOUNT':
      return problem(403, 'A test account changes nothing where real money is', {
        code: error.code,
      });
    // The pricing engine (decision 0087).
    case 'PRICING.NO_RULE':
      return problem(503, 'No pricing rule is in force: the engine is not set up', {
        code: error.code,
      });
    case 'PRICING.NO_BAND':
      return problem(409, 'This craft has no class yet: the founders give it one under Pricing', {
        code: error.code,
      });
    case 'PRICING.OTHER_BASIS':
      return problem(409, "This craft's class is priced on its cost, not on a maker's payout", {
        code: error.code,
      });
    case 'PRICING.BAD_ENTRY':
    case 'PRICING.BAD_MAP':
      return problem(422, 'Check the crafts, their classes and the amount', { code: error.code });
    case 'PRICING.WRITTEN_MEANWHILE':
      return problem(
        409,
        'The pricing version changed. Refresh and review the current map before writing again.',
        {
          code: error.code,
        },
      );
    case 'PRICING.UNKNOWN_DRAFT':
      return problem(404, 'That draft is not waiting to be put in force', { code: error.code });
    case 'PRICING.APPROVAL_REQUIRED':
      return problem(403, 'The other founder approves it first, and its writer puts it in force', {
        code: error.code,
      });
    case 'PRICING.TEST_ACCOUNT':
      return problem(403, 'A test account changes no rule where real prices are', {
        code: error.code,
      });
    case 'PIECE.PRICE_BELOW_PAYOUT':
      return problem(409, 'A price is never below what the maker is paid for the piece', {
        code: error.code,
      });
    case 'CATALOGUE.REFUSED': {
      // Task 1.49: the rule that refused the write, by its name in the database.
      const rules =
        'rules' in error && Array.isArray(error.rules)
          ? error.rules.filter((rule): rule is string => typeof rule === 'string')
          : [];
      return problem(
        422,
        rules.length === 0
          ? 'The catalogue refused this'
          : `The catalogue refused this under its rule ${rules.join(', ')}`,
        { code: error.code },
      );
    }
    case 'CATALOGUE.NOT_CONFIGURED':
      return problem(503, 'The catalogue is off here', { code: error.code });
    case 'CATALOGUE.UNKNOWN_SUBJECT':
      return problem(404, 'Not found in the catalogue', { code: error.code });
    case 'CATALOGUE.BAD_CRAFT':
    case 'CATALOGUE.BAD_CATEGORY':
    case 'CATALOGUE.BAD_SLUG':
    case 'CATALOGUE.BAD_LISTING':
    case 'CATALOGUE.BAD_COLLECTION':
      return problem(
        422,
        'Check the entry: a slug is lowercase words joined by hyphens, and a name is not blank',
        { code: error.code },
      );
    case 'CATALOGUE.BAD_TEXT':
      return problem(422, 'Check the words: only this kind’s fields, its first one filled in', {
        code: error.code,
      });
    case 'CATALOGUE.CONFLICT':
      return problem(409, 'This was already created with other details', { code: error.code });
    case 'CATALOGUE.SLUG_TAKEN':
      return problem(409, 'That address is taken, now or once: choose another', {
        code: error.code,
      });
    case 'CATALOGUE.SLUG_DIFFERS':
      return problem(409, 'It already has an address: change it on its own first', {
        code: error.code,
      });
    case 'CATALOGUE.CHANGED_MEANWHILE':
      return problem(409, 'Someone changed this meanwhile: look again and retry', {
        code: error.code,
      });
    case 'CATALOGUE.CODE_UNKNOWN':
      return problem(
        422,
        'That reason code has not been written: no real one exists until editorial writes them',
        { code: error.code },
      );
    case 'CATALOGUE.NO_DRAFT':
      return problem(409, 'There is no draft in that language to publish', { code: error.code });
    case 'CATALOGUE.UNKNOWN_CRAFT':
      return problem(409, "The piece's craft is not in the taxonomy yet: create it first", {
        code: error.code,
      });
    case 'CATALOGUE.UNKNOWN_CATEGORY':
      return problem(409, 'Choose an active category', { code: error.code });
    case 'CATALOGUE.UNKNOWN_LISTING':
      return problem(409, 'A listing in the list was not found', { code: error.code });
    case 'CATALOGUE.PIECE_HAS_LISTING':
      return problem(409, 'This piece already has its listing', { code: error.code });
    case 'CATALOGUE.NO_ROOT_TEXT':
      return problem(409, 'Publish its English title first', { code: error.code });
    case 'CATALOGUE.NOT_PUBLISHED':
      return problem(409, 'It is not published', { code: error.code });
    case 'CATALOGUE.PIECE_NOT_READY': {
      const missing =
        'rules' in error && Array.isArray(error.rules)
          ? error.rules.filter((item): item is string => typeof item === 'string')
          : [];
      return problem(
        409,
        `The piece is not ready to be offered${missing.length === 0 ? '' : `: ${missing.join(', ')}`}`,
        { code: error.code },
      );
    }
    case 'PIECE.NO_PRIMARY_PHOTO':
      return problem(409, 'The piece has no approved primary photograph yet', {
        code: error.code,
      });
    case 'PIECE.WRONG_STATE':
      return problem(409, 'The piece is not in a state where this can be done', {
        code: error.code,
      });
    case 'PIECE.BAD_RETIREMENT':
      return problem(422, 'A withdrawal needs its reason code', { code: error.code });
    case 'PIECE.BAD_REPORT':
      return problem(422, 'Check the report: a piece not ready needs its reason code', {
        code: error.code,
      });
    case 'PIECE.BAD_NOTE':
      return problem(422, 'Check the note: its kind, how serious, and its reason code', {
        code: error.code,
      });
    case 'PIECE.NOT_VILLAGE_STOCK':
      return problem(409, 'Only a piece kept in the village is reported ready', {
        code: error.code,
      });
    case 'PIECE.NOT_WITH_ARTISAN':
      return problem(409, 'The piece is no longer with its maker', { code: error.code });
    case 'PIECE.SKEW_EXCEEDED':
      return problem(
        422,
        "The phone's clock is more than three days out: set its time and report again",
        { code: error.code },
      );
    case 'PIECE.VARIATION_IS_NOT_A_DEFECT':
      return problem(
        422,
        'Natural variation is what makes a piece handmade: it is never a defect, so its severity is none',
        { code: error.code },
      );
    case 'PIECE.DAMAGE_NEEDS_PHOTO':
      return problem(422, 'A damage note needs its photograph', { code: error.code });
    case 'PIECE.PHOTO_NOT_OF_PIECE':
      return problem(
        422,
        'That picture is not a condition picture of this piece, or it was withdrawn',
        { code: error.code },
      );
    case 'PIECE.PICTURES_OFF':
      return problem(503, 'Pictures are off here, so a damage note cannot be recorded', {
        code: error.code,
      });
    case 'PIECE.UNKNOWN_NOTE':
      return problem(404, 'The note it corrects was not found on this piece', {
        code: error.code,
      });
    case 'PIECE.NOTE_SUPERSEDED':
      return problem(409, 'That note was already corrected: correct the latest one', {
        code: error.code,
      });
    case 'PIECE.EVIDENCE_CODE_UNKNOWN':
      return problem(
        422,
        'That code has not been written: no real note or not-ready report until operations writes the codes',
        { code: error.code },
      );
    case 'PIECE.TAG_CODE_UNKNOWN':
      return problem(422, 'That code has not been written: choose one of the reasons offered', {
        code: error.code,
      });
    case 'PIECE.TAG_CODE_OTHER_ENDING':
      return problem(422, 'That reason says the old tag ended another way: choose its own', {
        code: error.code,
      });
    case 'PROVENANCE.UNKNOWN_PIECE':
      return problem(404, 'Piece not found', { code: error.code });
    case 'PROVENANCE.NOT_YET':
      return problem(409, "The piece's provenance record has not begun yet: try again shortly", {
        code: error.code,
      });
    case 'PROVENANCE.BAD_REGISTRATION':
      return problem(
        422,
        'Check the registration: every field filled in, a class from 1 to 45, and an expiry after the grant',
        { code: error.code },
      );
    case 'PROVENANCE.CHAIN_BROKEN':
      return problem(
        409,
        'The provenance check failed. Stop and report this piece as a P1 incident.',
        { code: error.code },
      );
    case 'PROVENANCE.CONFLICT':
      return problem(409, 'This was already recorded with other details', { code: error.code });
    case 'PROVENANCE.GI_NUMBER_TAKEN':
      return problem(409, 'A registration with this number is already recorded', {
        code: error.code,
      });
    case 'PROVENANCE.UNKNOWN_REGISTRATION':
      return problem(404, 'GI registration not found', { code: error.code });
    case 'PROVENANCE.GI_REMOVED':
      return problem(409, 'A removed registration cannot change again', { code: error.code });
    case 'PROVENANCE.BAD_CLAIM':
    case 'PROVENANCE.BAD_DECISION':
      return problem(422, 'Check the claim: a refusal or a withdrawal needs its reason code', {
        code: error.code,
      });
    case 'PROVENANCE.GI_CODE_UNKNOWN':
      return problem(
        422,
        'That code has not been written: no GI claim can be made until operations writes the codes',
        { code: error.code },
      );
    case 'PROVENANCE.GI_NOT_IN_FORCE':
      return problem(409, 'The registration is outside its validity dates, lapsed or removed', {
        code: error.code,
      });
    case 'PROVENANCE.GI_OTHER_CRAFT':
      return problem(409, 'The registration is for another craft than the piece', {
        code: error.code,
      });
    case 'PROVENANCE.GI_CLAIMED':
      return problem(409, 'This claim is already waiting for a second person', {
        code: error.code,
      });
    case 'PROVENANCE.GI_VERIFIED':
      return problem(409, 'This piece already has a verified claim to this registration', {
        code: error.code,
      });
    case 'PROVENANCE.GI_VERIFIED_ONCE':
      return problem(
        409,
        'A piece can be verified under a registration only once, and this one was',
        { code: error.code },
      );
    case 'PROVENANCE.UNKNOWN_CLAIM':
      return problem(404, 'GI claim not found', { code: error.code });
    case 'PROVENANCE.SAME_PERSON':
      return problem(403, 'A claim is verified by someone other than the person who made it', {
        code: error.code,
      });
    case 'PROVENANCE.GI_DECIDED':
      return problem(409, 'This claim has already been decided', { code: error.code });
    case 'PROVENANCE.GI_NOT_VERIFIED':
      return problem(409, 'Only the verified claim in force can be withdrawn', {
        code: error.code,
      });
    case 'INVITE.BAD_EMAIL':
      return problem(422, 'Check the staff email address', { code: error.code });
    case 'INVITE.ALREADY_A_USER':
      return problem(409, 'This address already has an account', { code: error.code });
    case 'INVITE.ROLE_NOT_INVITABLE':
    case 'ROLE.BEYOND_OWN_AUTHORITY':
    case 'ROLE.MACHINE':
    case 'ROLE.SELF':
    case 'USER.SELF':
      return problem(403, 'This staff change is refused', { code: error.code });
    case 'ROLE.UNKNOWN':
    case 'USER.UNKNOWN':
      return problem(404, 'The account or role was not found', { code: error.code });
    case 'ROLE.ALREADY_HELD':
    case 'ROLE.NOT_HELD':
    case 'ROLE.LAST_SUPER_ADMIN':
    case 'USER.WRONG_STATE':
      return problem(409, 'This change is unavailable in the current state', { code: error.code });
    default:
      return undefined;
  }
}
