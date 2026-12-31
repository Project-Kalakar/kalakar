import { z } from 'zod';
import {
  orderRegisterQuery,
  orderRegisterPage,
  orderRegisterLookup,
  orderRegisterRecord,
} from './order-register.js';
import {
  templateProposal,
  templateScope,
  templateOptions,
  templatePreview,
  templateTicket,
  templateReceipt,
} from './notification-templates.js';
import {
  firstDeliveryChoices,
  firstDeliveryRequest,
  firstDeliveryActivation,
  templateLookup,
  templateRegister,
  ruleLookup,
  ruleRegister,
} from './notification-register.js';
import {
  agreementEntry,
  agreementScanLink,
  agreementScanLookup,
  agreementScanRequest,
  agreementScanTicket,
  agreementWire,
  applicantApproval,
  applicantLookup,
  applicantRejection,
  applicantWire,
  approvalTicket,
  artisanClusterWire,
  artisanConsentEntry,
  artisanConsentWire,
  artisanCraftChange,
  artisanCraftWire,
  artisanLookup,
  artisanProfileChange,
  artisanStatusChange,
  artisanSummaryWire,
  artisanViewWire,
  clusterLookup,
  consentStateWire,
  craftRefWire,
  fieldApplicantEntry,
  fieldKitRequest,
  fieldKitWire,
  sealedApplicantEntry,
  payoutDecreaseRequest,
  payoutRateEntry,
  payoutRateLookup,
  payoutRateWire,
  personContactWire,
} from './artisan.js';
import {
  holdRulesActivation,
  holdRulesRequest,
  holdRulesWire,
  newPieceWire,
  pieceLookup,
  pieceWire,
  piecesOfArtisan,
  tagCodesWire,
  tagPrint,
  tagReprint,
  conditionNoteEntry,
  conditionNoteWire,
  evidenceCodesWire,
  readyReportEntry,
  readyReportWire,
  pieceRetirement,
  piecePrice,
} from './piece.js';
import {
  catalogueCodesWire,
  categoryRetirementWire,
  categoryViewWire,
  collectionListingsWire,
  collectionPublicationWire,
  collectionUnpublicationWire,
  collectionViewWire,
  catalogueEntryWire,
  craftViewWire,
  listingPublicationWire,
  listingUnpublicationWire,
  listingViewWire,
  newCategoryWire,
  newCollectionWire,
  newCraftWire,
  newListingWire,
  slugChangeWire,
  textDraftWire,
  textLookupWire,
  textPublicationWire,
  textViewWire,
} from './catalogue.js';
export { TEXT_FIELDS } from './catalogue.js';
import {
  giClaimDecision,
  giClaimEntry,
  giClaimWire,
  giClaimWithdrawal,
  giCodesWire,
  giRegistrationChangeWire,
  giRegistrationWire,
  newGiRegistrationWire,
  provenanceWire,
} from './provenance.js';
import {
  mediaAssetLookup,
  mediaAssetView,
  mediaIntakeApproval,
  mediaIntakeProposal,
  mediaIntakePublication,
  mediaIntakePublished,
  mediaIntakeRuleView,
  mediaReviewDecision,
  mediaUploadLookup,
  mediaUploadRequest,
  mediaUploadState,
  mediaUploadTicket,
  videoUploadCommand,
  videoUploadResult,
  mediaWithdrawal,
} from './media.js';

const empty = z.null();
const userRef = z.string().regex(/^user_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
const instant = z.iso.datetime();
const email = z.email().max(254);
const password = z.string().min(1);
const code = z.string().regex(/^[0-9]{6}$/);
const permission = z.string().regex(/^[a-z][a-z0-9_.]+$/);
const uuid = z.uuidv7();
const roleName = z.string().regex(/^[A-Z][A-Z0-9_]{2,31}$/);
const reasonCode = z.string().regex(/^[A-Z]+\.[A-Z_]+$/);
const staffStatus = z.enum(['active', 'suspended', 'locked', 'pending_activation', 'closed']);
const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

const approval = z.object({
  requestId: uuid,
  permission,
  subjectRef: z.string(),
  justification: z.string(),
  requestedBy: userRef,
  requestedAt: instant,
  expiresAt: instant,
});

const auditCursor = uuid.optional();
const auditPageFields = { after: auditCursor };
const auditEntityKey = z.string().regex(/^[A-Za-z0-9_:/.-]+$/);
const auditFilter = z.discriminatedUnion('by', [
  z.strictObject({
    by: z.literal('entity'),
    entityType: z.string().regex(/^[a-z][a-z_]*$/),
    entityId: auditEntityKey,
    ...auditPageFields,
  }),
  z.strictObject({
    by: z.literal('person'),
    person: auditEntityKey,
    as: z.enum(['actor', 'on_behalf_of', 'approver']),
    ...auditPageFields,
  }),
  z.strictObject({
    by: z.literal('request'),
    correlationId: z.string().regex(/^req_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
    ...auditPageFields,
  }),
]);
const auditDiff = z.record(z.string(), z.string().nullable()).nullable();
const auditPage = z.object({
  lines: z.array(
    z.object({
      auditRef: z.string(),
      occurredAt: instant,
      recordedAt: instant,
      service: z.string(),
      entityType: z.string(),
      entityId: z.string(),
      action: z.string(),
      changeKind: z.enum(['create', 'update', 'delete', 'command']),
      actor: z.string(),
      onBehalfOf: z.string().nullable(),
      permissionUsed: z.string(),
      grantedVia: z.enum(['role', 'direct_grant']),
      roleId: z.string().nullable(),
      sessionId: z.string().nullable(),
      elevation: z.enum(['none', 'step_up', 'dual_control', 'break_glass']),
      elevationId: z.string().nullable(),
      approvedBy: z.string().nullable(),
      before: auditDiff,
      after: auditDiff,
      correlationId: z.string(),
      causationId: z.string().nullable(),
      isSynthetic: z.boolean(),
    }),
  ),
  next: uuid.nullable(),
});

const artisanRef = z.string().regex(/^artisan_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
const rightsRef = z.string().regex(/^dsar_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
const subject = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('staff'), ref: userRef }),
  z.strictObject({ type: z.literal('buyer'), ref: userRef }),
  z.strictObject({ type: z.literal('artisan'), ref: artisanRef }),
]);
const requestType = z.enum(['access_export', 'correction', 'erasure']);
const scopeLine = z.object({
  retentionClass: z.string(),
  disposition: z.enum(['shred_now', 'shred_deferred', 'retain', 'not_applicable']),
  tokenCount: z.number().int().nonnegative(),
  basis: z.string().nullable(),
  shredNotBefore: z.string().nullable(),
  executedAt: instant.nullable(),
});
const rightsRequest = z.object({
  requestRef: rightsRef,
  subject: z.object({
    type: z.enum(['staff', 'buyer', 'artisan', 'corporate_contact']),
    ref: z.string(),
  }),
  type: requestType,
  state: z.enum([
    'received',
    'scope_assessed',
    'awaiting_approval',
    'executing',
    'completed',
    'rejected',
    'withdrawn',
    'failed',
  ]),
  requestedBy: z.string(),
  approvedBy: z.string().nullable(),
  receivedAt: instant,
  dueAt: instant,
  scope: z.array(scopeLine),
});
const rightsAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('scope'), requestRef: rightsRef }),
  z.strictObject({ action: z.literal('approve'), requestRef: rightsRef }),
  z.strictObject({ action: z.literal('execute'), requestRef: rightsRef }),
  z.strictObject({ action: z.literal('complete'), requestRef: rightsRef }),
  z.strictObject({
    action: z.literal('close'),
    requestRef: rightsRef,
    outcome: z.enum(['rejected', 'withdrawn', 'failed']),
    reasonCode,
  }),
]);

function operation<I extends z.ZodType, O extends z.ZodType>(
  method: 'GET' | 'POST',
  path: string,
  input: I,
  output: O,
  options: { readonly public?: true; readonly access?: string } = {},
) {
  return { method, path, input, output, ...options };
}

export { REVIEW_VIDEO_PATH, reviewVideoQuery } from './media.js';
export const ADMIN_PREFIX = '/api/admin';
export const ADMIN_ACCESS_COOKIE = '__Secure-kalakar-admin-access';
export const ADMIN_REFRESH_COOKIE = '__Secure-kalakar-admin-refresh';
export const ADMIN_REQUEST_HEADER = 'x-kalakar-admin';

/** Signing in, staying in, stepping up and leaving: the same for every staff console. */
export const staffSessionOperations = {
  session: operation(
    'GET',
    '/session',
    empty,
    z.object({
      userRef,
      isSynthetic: z.boolean(),
      elevatedUntil: instant.nullable(),
      sessionExpiresAt: instant,
      permissions: z.array(permission),
      mayApprove: z.boolean(),
    }),
  ),
  signIn: operation('POST', '/auth/sign-in', z.strictObject({ email, password, code }), empty, {
    public: true,
  }),
  refresh: operation('POST', '/auth/refresh', empty, empty, { public: true }),
  stepUp: operation(
    'POST',
    '/auth/step-up',
    z.strictObject({ code }),
    z.object({ elevatedUntil: instant }),
  ),
  signOut: operation('POST', '/auth/sign-out', empty, empty),
} as const;

// The hub's two standards, written by one founder and approved by the other (DM-09 §04, §07; decisions
// 0075, 0081): the shapes are the hub's own, so a text the hub would refuse is refused here first.
const standardLabel = z.string().trim().min(1).max(200);
export const checklistBodyWire = z.strictObject({
  items: z
    .array(z.strictObject({ item: z.string().regex(/^[a-z0-9_.]{2,64}$/), label: standardLabel }))
    .min(1)
    .max(60),
  findings: z
    .array(
      z.strictObject({
        code: z.string().regex(/^QC\.[A-Z][A-Z_]{1,60}$/),
        severity: z.enum(['minor', 'major']),
        label: standardLabel,
        everyCraft: z.boolean(),
      }),
    )
    .min(1)
    .max(60),
});
const packingLayersWire = z.strictObject({
  layers: z.int().min(1).max(20),
  cornerBlocks: z.boolean(),
  voidFill: z.boolean(),
});
export const packingSpecBodyWire = z.strictObject({
  robust: packingLayersWire,
  moderate: packingLayersWire,
  fragile: packingLayersWire,
  very_fragile: packingLayersWire,
});
const inForce = { version: z.string(), versionNo: z.int(), since: instant };
const hubStandardsWire = z.object({
  checklists: z.array(z.object({ ...inForce, craft: craftRefWire, body: checklistBodyWire })),
  packingSpec: z.object({ ...inForce, body: packingSpecBodyWire }).nullable(),
  drafts: z.array(
    z.object({
      draft: uuid,
      subjectRef: z.string().min(1),
      kind: z.enum(['checklist', 'packing_spec']),
      craft: craftRefWire.nullable(),
      versionNo: z.int(),
      body: z.union([checklistBodyWire, packingSpecBodyWire]),
      writtenBy: userRef,
      writtenAt: instant,
    }),
  ),
});
const standardWriting = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('checklist'),
    draft: uuid,
    craft: craftRefWire,
    body: checklistBodyWire,
    justification: z.string().trim().min(10).max(500),
  }),
  z.strictObject({
    kind: z.literal('packing_spec'),
    draft: uuid,
    body: packingSpecBodyWire,
    justification: z.string().trim().min(10).max(500),
  }),
]);

// Paying makers (decision 0083): the ledger's payouts, its reserve and its daily proof. Amounts are paise
// as decimal text, which a JSON number cannot always hold.
const paiseText = z.string().regex(/^(0|-?[1-9][0-9]*)$/);
const payoutRef = z.string().regex(/^po_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
const day = z.iso.date();
const payoutWire = z.object({
  payout: payoutRef,
  artisan: z.string(),
  piece: z.string(),
  order: z.string(),
  amountMinor: paiseText,
  state: z.enum(['scheduled', 'approved', 'releasing', 'paid', 'failed', 'cancelled', 'held']),
  reasonCode: z.string().nullable(),
  dueOn: day,
  deliveredAt: instant,
  approvedBy: userRef.nullable(),
  releasedBy: userRef.nullable(),
  paidAt: instant.nullable(),
  bankReference: z.string().nullable(),
  attempts: z.int(),
});
/** ENG-03, the pricing engine (decision 0087). */
const craftRef = z.string().regex(/^craft_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
const bandClass = z.string().regex(/^[a-z][a-z_]*$/);
const pricingBandsWire = z.object({
  inForce: z
    .object({
      ruleVersionId: uuid,
      versionNo: z.int(),
      since: instant,
      bands: z.array(
        z.object({
          class: bandClass,
          basis: z.enum(['artisan_payout', 'unit_cost', 'blended_component_cost']),
          minBp: z.int(),
          maxBp: z.int(),
        }),
      ),
      floorMinor: paiseText,
      craftBand: z.record(craftRef, bandClass),
    })
    .nullable(),
  drafts: z.array(
    z.object({
      draft: uuid,
      versionNo: z.int(),
      craftBand: z.record(craftRef, bandClass),
      writtenBy: z.string(),
      writtenAt: instant,
    }),
  ),
});
const pricingVersionWire = pricingBandsWire.shape.inForce.unwrap().extend({
  status: z.enum(['draft', 'active', 'superseded']),
  since: instant.nullable(),
  until: instant.nullable(),
  writtenBy: z.string(),
  writtenAt: instant,
  subjectRef: z
    .string()
    .regex(/^pricing\.bands@[1-9]\d*:[0-9a-f]{64}$/)
    .nullable(),
  currentBase: z.boolean(),
});
const pricingNumber = z.int().positive().max(2147483647);
const priceQuoteWire = z.object({
  ruleVersionId: uuid,
  versionNo: z.int(),
  class: bandClass,
  minMinor: paiseText,
  maxMinor: paiseText,
  floorMinor: paiseText,
  belowFloor: z.boolean(),
});

/** ENG-05's view of one payout (task 2.44). */
const payoutSagaWire = z.object({
  saga: z.string(),
  order: z.string(),
  piece: z.string(),
  status: z.enum(['running', 'awaiting', 'compensating']),
  step: z.string(),
  dueAt: instant,
  overdue: z.boolean(),
  reason: z.string().nullable(),
  openExceptions: z.int(),
});
const reserveWire = z.object({
  balanceMinor: paiseText,
  dueMinor: paiseText,
  coverageBp: z.int().nullable(),
  movements: z.array(
    z.object({
      movement: uuid,
      direction: z.enum(['fund', 'release']),
      amountMinor: paiseText,
      reason: z.enum(['settlement_funding', 'payout_release', 'correction', 'opening_balance']),
      payout: payoutRef.nullable(),
      balanceAfterMinor: paiseText,
      at: instant,
    }),
  ),
});
const trialBalanceWire = z.object({
  businessDate: day,
  debitMinor: paiseText,
  creditMinor: paiseText,
  postings: paiseText,
  chainVerified: z.boolean(),
  coverageBp: z.int().nullable(),
  balanced: z.boolean(),
  ranAt: instant,
});
const accountBalanceWire = z.object({
  code: z.string(),
  name: z.string(),
  type: z.enum(['asset', 'liability', 'revenue', 'expense', 'equity']),
  debitMinor: paiseText,
  creditMinor: paiseText,
});
const onePayout = z.strictObject({ payout: payoutRef });

// Invoices (decision 0082): the register, read and issued by a person until orders exist (stage 3).
// The same rules as SVC-10's own, so that what it would refuse is refused before it is asked.
const crock = '[0-7][0-9A-HJKMNP-TV-Z]{25}';
const invoiceSeries = z.enum(['B2C', 'B2B', 'CN_B2C', 'CN_B2B']);
const hsn = z.string().regex(/^([0-9]{4}|[0-9]{6}|[0-9]{8})$/);
const invoiceBuyerWire = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('consumer'),
    order: z.string().regex(new RegExp(`^order_${crock}$`)),
  }),
  z.strictObject({
    kind: z.literal('corporate'),
    order: z.string().regex(new RegExp(`^corpord_${crock}$`)),
    gstin: z.string().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]{3}$/),
    poReference: z.string().trim().min(1).max(64),
  }),
]);
const invoicePiece = z
  .string()
  .regex(new RegExp(`^piece_${crock}$`))
  .nullable();
const invoiceWire = z.object({
  invoice: uuid,
  number: z.string(),
  series: invoiceSeries,
  financialYear: z.string(),
  serial: paiseText,
  buyer: invoiceBuyerWire,
  placeOfSupply: z.string(),
  grossMinor: paiseText,
  taxMinor: paiseText,
  netMinor: paiseText,
  rateBp: z.int(),
  lines: z.array(
    z.object({
      piece: invoicePiece,
      description: z.string(),
      hsn: z.string(),
      quantity: z.int(),
      grossMinor: paiseText,
      taxMinor: paiseText,
      netMinor: paiseText,
    }),
  ),
  reverses: uuid.nullable(),
  creditedBy: uuid.nullable(),
  issuedAt: instant,
});
const newInvoiceWire = z.strictObject({
  invoice: uuid,
  buyer: invoiceBuyerWire,
  placeOfSupply: z.string().regex(/^[0-9]{2}$/),
  lines: z
    .array(
      z.strictObject({
        piece: invoicePiece,
        description: z.string().trim().min(1).max(300),
        hsn,
        quantity: z.int().min(1).max(2_147_483_647),
        grossMinor: z.string().regex(/^[1-9][0-9]{0,15}$/),
      }),
    )
    .min(1)
    .max(200),
});
const gstRateWire = z.object({
  hsn: z.string(),
  description: z.string(),
  rateBp: z.int(),
  confirmedByCa: z.boolean(),
});

// Returns (decision 0103; F-14, DM-12 §09): the asked ones, decided by a person with reasons.
const RETURN_CLAIMS = [
  'RET.DAMAGED_IN_TRANSIT',
  'RET.MISDESCRIBED',
  'RET.NATURAL_VARIATION',
  'RET.CHANGED_MIND',
] as const;
const returnWire = z.object({
  hasNote: z.boolean(),
  request: uuid,
  order: z.string().regex(new RegExp(`^order_${crock}$`)),
  piece: z.string().regex(new RegExp(`^piece_${crock}$`)),
  claim: z.enum(RETURN_CLAIMS),
  state: z.enum(['requested', 'approved', 'declined', 'received', 'refunded', 'closed']),
  requestedAt: instant,
  deliveredAt: instant,
  windowEndsAt: instant,
  decidedAt: instant.nullable(),
  reasoning: z.string().nullable(),
  approvable: z.boolean(),
  isSynthetic: z.boolean(),
});

// The in-app centre (task 2.39; DM-16 §07): what the signed-in person was told.
const notifRef = z.string().regex(/^notif_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
const inboxWire = z.object({
  items: z.array(
    z.object({
      notification: notifRef,
      category: z.string(),
      text: z.string(),
      locale: z.enum(['en_IN', 'hi_IN']),
      createdAt: instant,
      readAt: instant.nullable(),
      isSynthetic: z.boolean(),
    }),
  ),
  unread: z.int().min(0),
  next: notifRef.nullable(),
});

const registrationSwitch = z.strictObject({
  engaged: z.boolean(),
  changedBy: z.string().nullable(),
  changedAt: instant.nullable(),
  reason: z.string().nullable(),
});

export const adminOperations = {
  registrationSwitch: operation(
    'POST',
    '/switches/artisan-self-registration',
    empty,
    registrationSwitch,
  ),
  setRegistrationSwitch: operation(
    'POST',
    '/switches/artisan-self-registration/change',
    z.strictObject({
      expectedAt: instant,
      engaged: z.boolean(),
      reason: z.string().trim().min(5).max(240),
      code,
    }),
    z.strictObject({ result: registrationSwitch, elevatedUntil: instant }),
  ),
  ...staffSessionOperations,
  overview: operation(
    'POST',
    '/overview',
    empty,
    z.strictObject({
      at: instant,
      synthetic: z.boolean(),
      approvals: z
        .strictObject({ waiting: z.int().nonnegative(), ready: z.int().nonnegative() })
        .nullable()
        .optional(),
      media: z
        .strictObject({ waiting: z.int().nonnegative(), own: z.int().nonnegative() })
        .nullable()
        .optional(),
      payouts: z
        .strictObject({ due: z.int().nonnegative(), overdue: z.int().nonnegative() })
        .nullable()
        .optional(),
      returns: z.int().nonnegative().nullable().optional(),
    }),
  ),
  recoveryMonitor: operation(
    'POST',
    '/monitoring/recovery',
    empty,
    z.object({
      at: instant,
      synthetic: z.boolean(),
      evidence: z.object({
        state: z.enum(['absent', 'invalid', 'verified']),
        reportedAt: instant.nullable(),
        backupAt: instant.nullable(),
        restoredAt: instant.nullable(),
        restoreStartedAt: instant.nullable(),
      }),
      scan: z
        .object({
          checkedAt: instant,
          tables: z.array(
            z.object({
              database: z.string(),
              table: z.string(),
              lastMonth: z.string().nullable(),
              short: z.boolean(),
            }),
          ),
          unavailable: z.array(z.string()),
        })
        .nullable(),
      balance: z
        .object({
          businessDate: day,
          ranAt: instant,
          balanced: z.boolean(),
          chainVerified: z.boolean(),
          dueDay: day,
        })
        .nullable(),
      sample: z
        .object({ completedAt: instant, breaks: z.int().nonnegative(), late: z.boolean() })
        .nullable(),
    }),
  ),
  deliveryMonitor: operation(
    'POST',
    '/monitoring/delivery',
    empty,
    z.object({
      synthetic: z.boolean(),
      at: instant,
      observingSince: instant,
      sources: z.array(
        z.object({
          service: z.string(),
          counts: z
            .object({
              unsent: z.int().nonnegative(),
              parked: z.int().nonnegative(),
              lagSeconds: z.int().nonnegative().nullable(),
            })
            .nullable(),
        }),
      ),
      hooks: z.array(
        z.object({
          service: z.string(),
          refused: z.int().nonnegative(),
          errors: z.int().nonnegative(),
        }),
      ),
      payments: z.object({
        attempts: z.int(),
        failed: z.int(),
        signature: z.int(),
        stale: z.int(),
        unknown: z.int(),
        duplicates: z.int(),
      }),
    }),
  ),
  businessMonitor: operation(
    'POST',
    '/monitoring/business',
    empty,
    z.object({
      at: instant,
      month: z.iso.date(),
      synthetic: z.boolean(),
      orders: z.object({
        paid: z.int(),
        delivered: z.int(),
        returned: z.int(),
        dispatched: z.int(),
        averageMinor: paiseText.nullable(),
        days: z.string().nullable(),
      }),
      supply: z.object({ observed: z.int(), reliable: z.int() }).nullable(),
      pipeline: z
        .array(z.object({ kind: z.string(), stage: z.string(), count: z.int() }))
        .nullable(),
      stuck: z.array(
        z.object({
          engine: z.string(),
          saga: z.string(),
          step: z.string(),
          deadline: instant.nullable(),
          exception: z.boolean(),
        }),
      ),
      due: z.array(
        z.object({ saga: z.string(), step: z.string(), overdue: z.boolean(), dueAt: instant }),
      ),
    }),
  ),
  acceptInvitation: operation(
    'POST',
    '/auth/accept-invitation',
    z.strictObject({ token: secret, password, fullName: z.string().trim().min(1).max(256) }),
    z.object({ userRef, otpauthUri: z.string() }),
    { public: true },
  ),
  completeEnrolment: operation(
    'POST',
    '/auth/complete-enrolment',
    z.strictObject({ email, password, code, newPassword: password.optional() }),
    empty,
    { public: true },
  ),
  rightsRequests: operation('GET', '/rights', empty, z.array(rightsRequest)),
  lodgeRights: operation(
    'POST',
    '/rights/lodge',
    z.strictObject({
      subject,
      type: requestType,
      receivedAt: instant,
      dueAt: instant,
    }),
    z.object({ requestRef: rightsRef, alsoHeldAs: z.array(rightsRequest.shape.subject) }),
  ),
  actOnRights: operation('POST', '/rights/action', rightsAction, empty),
  audit: operation('POST', '/audit/search', auditFilter, auditPage),
  pendingApprovals: operation('GET', '/approvals/inbox', empty, z.array(approval)),
  ownApprovals: operation(
    'GET',
    '/approvals/mine',
    empty,
    z.array(
      approval.extend({
        state: z.enum(['pending', 'approved', 'rejected', 'expired', 'used']),
      }),
    ),
  ),
  requestSuperAdmin: operation(
    'POST',
    '/approvals/super-admin',
    z.strictObject({
      userRef,
      justification: z.string().trim().min(10).max(500),
    }),
    z.object({ requestId: uuid, expiresAt: instant }),
  ),
  decideApproval: operation(
    'POST',
    '/approvals/decide',
    z.strictObject({
      requestId: uuid,
      decision: z.enum(['approved', 'rejected']),
      reasonCode: reasonCode.optional(),
    }),
    empty,
  ),
  requestMediaIntake: operation(
    'POST',
    '/media/intake/request',
    mediaIntakeProposal,
    mediaIntakeApproval,
  ),
  publishMediaIntake: operation(
    'POST',
    '/media/intake/publish',
    mediaIntakePublication,
    mediaIntakePublished,
  ),
  videoUpload: operation('POST', '/media/video', videoUploadCommand, videoUploadResult),
  openMediaUpload: operation('POST', '/media/uploads/open', mediaUploadRequest, mediaUploadTicket),
  confirmMediaUpload: operation(
    'POST',
    '/media/uploads/confirm',
    mediaUploadLookup,
    mediaUploadState,
  ),
  mediaReviewQueue: operation('GET', '/media/review/queue', empty, z.array(mediaAssetView)),
  viewMediaAsset: operation('POST', '/media/assets/view', mediaAssetLookup, mediaAssetView),
  decideMediaAsset: operation('POST', '/media/review/decide', mediaReviewDecision, mediaAssetView),
  withdrawMediaAsset: operation('POST', '/media/assets/withdraw', mediaWithdrawal, mediaAssetView),
  mediaIntakeRule: operation('GET', '/media/intake/current', empty, mediaIntakeRuleView),
  myMediaUploads: operation('GET', '/media/assets/mine', empty, z.array(mediaAssetView)),
  // Artisans (1.74). Capturing an applicant and recording an agreement wait for the founders.
  artisanClusters: operation('GET', '/artisans/clusters', empty, z.array(artisanClusterWire)),
  artisanApplicants: operation(
    'POST',
    '/artisans/applicants',
    clusterLookup,
    z.array(applicantWire.extend({ visitedByCaller: z.boolean() })),
  ),
  captureApplicant: operation(
    'POST',
    '/artisans/applicants/capture',
    fieldApplicantEntry,
    applicantWire,
  ),
  // Field intake with no signal (1.76, decision 0055): a phone's kit, then each sealed entry.
  fieldKit: operation('POST', '/artisans/field-kit', fieldKitRequest, fieldKitWire),
  captureSealedApplicant: operation(
    'POST',
    '/artisans/applicants/capture-sealed',
    sealedApplicantEntry,
    applicantWire,
  ),
  approveApplicant: operation(
    'POST',
    '/artisans/applicants/approve',
    applicantApproval,
    z.object({ artisan: artisanRef }),
  ),
  rejectApplicant: operation('POST', '/artisans/applicants/reject', applicantRejection, empty),
  // One person's name and phone, when asked, after step-up (decision 0042).
  applicantContact: operation(
    'POST',
    '/artisans/applicants/contact',
    applicantLookup,
    personContactWire,
  ),
  artisanContact: operation('POST', '/artisans/contact', artisanLookup, personContactWire),
  artisans: operation('POST', '/artisans/list', clusterLookup, z.array(artisanSummaryWire)),
  artisan: operation('POST', '/artisans/view', artisanLookup, artisanViewWire),
  artisanCrafts: operation('POST', '/artisans/crafts', artisanLookup, z.array(artisanCraftWire)),
  setArtisanCraft: operation('POST', '/artisans/crafts/set', artisanCraftChange, artisanCraftWire),
  artisanAgreements: operation(
    'POST',
    '/artisans/agreements',
    artisanLookup,
    z.array(agreementWire),
  ),
  // Pieces (1.36) and the hold.rules version they are held under (decisions 0041, 0056).
  holdRules: operation('POST', '/pieces/hold-rules', empty, holdRulesWire),
  requestHoldRules: operation(
    'POST',
    '/pieces/hold-rules/request',
    holdRulesRequest,
    approvalTicket,
  ),
  activateHoldRules: operation(
    'POST',
    '/pieces/hold-rules/activate',
    holdRulesActivation,
    holdRulesWire,
  ),
  // The hub's standards (decision 0081): read, written by one founder, put in force by the same
  // founder once the other has approved exactly that text.
  hubStandards: operation(
    'POST',
    '/hub/standards',
    z.strictObject({ crafts: z.array(craftRefWire).max(200) }),
    hubStandardsWire,
  ),
  writeStandard: operation('POST', '/hub/standards/write', standardWriting, approvalTicket),
  activateStandard: operation(
    'POST',
    '/hub/standards/activate',
    z.strictObject({ draft: uuid, approvalId: uuid }),
    empty,
  ),
  createPiece: operation('POST', '/pieces/create', newPieceWire, pieceWire),
  agreePayout: operation('POST', '/pieces/agree-payout', pieceLookup, pieceWire),
  makerBalances: operation(
    'POST',
    '/payouts/balances',
    empty,
    z.array(
      z.strictObject({
        artisan: artisanRef,
        owedMinor: paiseText,
        advancesMinor: paiseText,
        paidMinor: paiseText,
        monthPaidMinor: paiseText,
        monthCount: z.int().nonnegative(),
      }),
    ),
  ),
  openPayouts: operation('POST', '/payouts/open', empty, z.array(payoutWire)),
  payoutsDueSoon: operation('POST', '/payouts/due-soon', empty, z.array(payoutSagaWire)),
  pricingBands: operation('POST', '/pricing/bands', empty, pricingBandsWire),
  pricingVersions: operation(
    'POST',
    '/pricing/versions',
    z
      .strictObject({ before: pricingNumber.optional(), version: pricingNumber.optional() })
      .refine((v) => v.version === undefined || v.before === undefined),
    z.strictObject({
      items: z.array(pricingVersionWire),
      next: pricingNumber.nullable(),
      sampleReadOnly: z.boolean(),
    }),
  ),
  pricingQuote: operation(
    'POST',
    '/pricing/quote',
    z.strictObject({ craft: craftRef, payoutMinor: z.string().regex(/^[1-9][0-9]{0,14}$/) }),
    priceQuoteWire,
  ),
  writePricingBands: operation(
    'POST',
    '/pricing/bands/write',
    z.strictObject({
      draft: uuid,
      basedOn: uuid,
      craftBand: z.record(craftRef, bandClass),
      justification: z.string().trim().min(10).max(500),
    }),
    approvalTicket,
  ),
  activatePricingBands: operation(
    'POST',
    '/pricing/bands/activate',
    z.strictObject({ draft: uuid, approvalId: uuid }),
    empty,
  ),
  approvePayout: operation('POST', '/payouts/approve', onePayout, payoutWire),
  startPayout: operation(
    'POST',
    '/payouts/start',
    z.strictObject({ payout: payoutRef, attempt: uuid }),
    payoutWire,
  ),
  recordPaid: operation(
    'POST',
    '/payouts/paid',
    z.strictObject({
      payout: payoutRef,
      attemptNo: z.int().positive(),
      bankReference: z.string().trim().min(4).max(40),
    }),
    payoutWire,
  ),
  recordFailed: operation(
    'POST',
    '/payouts/failed',
    z.strictObject({
      payout: payoutRef,
      attemptNo: z.int().positive(),
      failure: z.enum([
        'bad_beneficiary',
        'rail_declined',
        'rail_unavailable',
        'insufficient_float',
        'compliance_hold',
      ]),
    }),
    payoutWire,
  ),
  reserve: operation('POST', '/payouts/reserve', empty, reserveWire),
  moveReserve: operation(
    'POST',
    '/payouts/reserve/move',
    z.strictObject({
      movement: uuid,
      direction: z.enum(['fund', 'release']),
      amountMinor: z.string().regex(/^[1-9][0-9]{0,11}$/),
      reason: z.enum(['opening_balance', 'correction']),
    }),
    reserveWire,
  ),
  trialBalances: operation('POST', '/ledger/trial-balances', empty, z.array(trialBalanceWire)),
  ledgerAccounts: operation('POST', '/ledger/accounts', empty, z.array(accountBalanceWire)),
  invoices: operation(
    'POST',
    '/invoices/list',
    z.strictObject({
      series: invoiceSeries,
      financialYear: z.string().regex(/^[0-9]{2}-[0-9]{2}$/),
      below: z
        .string()
        .regex(/^[1-9][0-9]{0,15}$/)
        .nullable(),
    }),
    z.array(invoiceWire),
  ),
  invoice: operation('POST', '/invoices/view', z.strictObject({ invoice: uuid }), invoiceWire),
  issueInvoice: operation('POST', '/invoices/issue', newInvoiceWire, invoiceWire),
  creditInvoice: operation(
    'POST',
    '/invoices/credit',
    z.strictObject({ creditNote: uuid, invoice: uuid }),
    invoiceWire,
  ),
  gstRates: operation('POST', '/invoices/rates', empty, z.array(gstRateWire)),
  orderRegister: operation('POST', '/orders/list', orderRegisterQuery, orderRegisterPage),
  registeredOrder: operation('POST', '/orders/read', orderRegisterLookup, orderRegisterRecord),
  returns: operation('POST', '/returns/list', empty, z.array(returnWire)),
  returnNote: operation(
    'POST',
    '/returns/note',
    z.strictObject({ request: uuid }),
    z.strictObject({ note: z.string().nullable() }),
  ),
  decideReturn: operation(
    'POST',
    '/returns/decide',
    z.strictObject({
      request: uuid,
      approve: z.boolean(),
      reasoning: z.string().trim().min(1).max(2_000),
    }),
    empty,
  ),
  templateOptions: operation(
    'POST',
    '/notifications/wording/options',
    templateScope,
    templateOptions,
  ),
  requestTemplate: operation(
    'POST',
    '/notifications/wording/request',
    templateProposal,
    approvalTicket,
  ),
  previewTemplate: operation(
    'POST',
    '/notifications/wording/preview',
    templateTicket,
    templatePreview,
  ),
  approveTemplate: operation('POST', '/notifications/wording/approve', templateReceipt, empty),
  activateTemplate: operation('POST', '/notifications/wording/activate', templateTicket, empty),
  firstDeliveryChoices: operation(
    'POST',
    '/notifications/first/options',
    empty,
    firstDeliveryChoices,
  ),
  requestFirstDelivery: operation(
    'POST',
    '/notifications/first/request',
    firstDeliveryRequest,
    approvalTicket,
  ),
  activateFirstDelivery: operation(
    'POST',
    '/notifications/first/activate',
    firstDeliveryActivation,
    empty,
  ),
  notificationTemplates: operation(
    'POST',
    '/notifications/templates',
    templateLookup,
    templateRegister,
  ),
  deliveryRules: operation('POST', '/notifications/rules', ruleLookup, ruleRegister),
  inbox: operation(
    'POST',
    '/inbox',
    z.strictObject({ before: notifRef.optional(), limit: z.int().min(1).max(100).optional() }),
    inboxWire,
  ),
  markRead: operation('POST', '/inbox/read', z.strictObject({ notification: notifRef }), empty),
  pieces: operation('POST', '/pieces/list', piecesOfArtisan, z.array(pieceWire)),
  piece: operation('POST', '/pieces/view', pieceLookup, pieceWire),
  // Tags (1.37): a sticker carrying the piece's reference, and its reprint.
  printTag: operation('POST', '/pieces/tags/print', tagPrint, pieceWire),
  reprintTag: operation('POST', '/pieces/tags/reprint', tagReprint, pieceWire),
  tagCodes: operation('POST', '/pieces/tags/codes', empty, tagCodesWire),
  // Ready reports and condition notes (1.38; decision 0058).
  reportReady: operation('POST', '/pieces/ready/report', readyReportEntry, readyReportWire),
  readyReports: operation('POST', '/pieces/ready/list', pieceLookup, z.array(readyReportWire)),
  recordConditionNote: operation(
    'POST',
    '/pieces/condition/record',
    conditionNoteEntry,
    conditionNoteWire,
  ),
  conditionNotes: operation(
    'POST',
    '/pieces/condition/list',
    pieceLookup,
    z.array(conditionNoteWire),
  ),
  evidenceCodes: operation('POST', '/pieces/evidence/codes', empty, evidenceCodesWire),
  // The piece's own transitions (1.39): documentation complete, and withdrawal.
  completeDocumentation: operation('POST', '/pieces/documented', pieceLookup, pieceWire),
  retirePiece: operation('POST', '/pieces/retire', pieceRetirement, pieceWire),
  setPrice: operation('POST', '/pieces/price', piecePrice, pieceWire),
  // Catalogue (1.45–1.49): crafts, categories, words, listings and collections (decision 0067).
  catalogueDirectory: operation('POST', '/catalogue/directory', empty, z.array(catalogueEntryWire)),
  crafts: operation('POST', '/catalogue/crafts', empty, z.array(craftViewWire)),
  createCraft: operation('POST', '/catalogue/crafts/create', newCraftWire, craftViewWire),
  categories: operation('POST', '/catalogue/categories', empty, z.array(categoryViewWire)),
  createCategory: operation(
    'POST',
    '/catalogue/categories/create',
    newCategoryWire,
    categoryViewWire,
  ),
  retireCategory: operation(
    'POST',
    '/catalogue/categories/retire',
    categoryRetirementWire,
    categoryViewWire,
  ),
  changeSlug: operation('POST', '/catalogue/slugs/change', slugChangeWire, empty),
  texts: operation('POST', '/catalogue/texts', textLookupWire, z.array(textViewWire)),
  saveText: operation('POST', '/catalogue/texts/save', textDraftWire, textViewWire),
  publishText: operation('POST', '/catalogue/texts/publish', textPublicationWire, textViewWire),
  listings: operation('POST', '/catalogue/listings', empty, z.array(listingViewWire)),
  createListing: operation('POST', '/catalogue/listings/create', newListingWire, listingViewWire),
  publishListing: operation(
    'POST',
    '/catalogue/listings/publish',
    listingPublicationWire,
    listingViewWire,
  ),
  unpublishListing: operation(
    'POST',
    '/catalogue/listings/unpublish',
    listingUnpublicationWire,
    listingViewWire,
  ),
  collections: operation('POST', '/catalogue/collections', empty, z.array(collectionViewWire)),
  createCollection: operation(
    'POST',
    '/catalogue/collections/create',
    newCollectionWire,
    collectionViewWire,
  ),
  setCollectionListings: operation(
    'POST',
    '/catalogue/collections/listings',
    collectionListingsWire,
    collectionViewWire,
  ),
  publishCollection: operation(
    'POST',
    '/catalogue/collections/publish',
    collectionPublicationWire,
    collectionViewWire,
  ),
  unpublishCollection: operation(
    'POST',
    '/catalogue/collections/unpublish',
    collectionUnpublicationWire,
    collectionViewWire,
  ),
  catalogueCodes: operation('POST', '/catalogue/codes', empty, catalogueCodesWire),
  // Provenance (1.40–1.44): a piece's chain, the GI registry and claims (decision 0061).
  provenance: operation(
    'POST',
    '/provenance/view',
    z.union([
      pieceLookup,
      z.strictObject({
        verificationRef: z
          .string()
          .trim()
          .min(1)
          .max(40)
          .regex(/^[0-9A-Za-z -]+$/),
      }),
    ]),
    provenanceWire,
  ),
  giClaims: operation('POST', '/provenance/gi/claims', empty, z.array(giClaimWire)),
  giRegistrations: operation(
    'POST',
    '/provenance/gi/registrations',
    empty,
    z.array(giRegistrationWire),
  ),
  recordGiRegistration: operation(
    'POST',
    '/provenance/gi/registrations/record',
    newGiRegistrationWire,
    giRegistrationWire,
  ),
  changeGiRegistration: operation(
    'POST',
    '/provenance/gi/registrations/change',
    giRegistrationChangeWire,
    giRegistrationWire,
  ),
  giCodes: operation('POST', '/provenance/gi/codes', empty, giCodesWire),
  claimGi: operation('POST', '/provenance/gi/claims/claim', giClaimEntry, giClaimWire),
  decideGiClaim: operation('POST', '/provenance/gi/claims/decide', giClaimDecision, giClaimWire),
  withdrawGiClaim: operation(
    'POST',
    '/provenance/gi/claims/withdraw',
    giClaimWithdrawal,
    giClaimWire,
  ),
  giClaimsAwaiting: operation(
    'POST',
    '/provenance/gi/claims/awaiting',
    empty,
    z.array(giClaimWire),
  ),
  // A signed agreement and its scan, in Artisan's own bucket (decision 0044).
  prepareAgreementScan: operation(
    'POST',
    '/artisans/agreements/scan-upload',
    agreementScanRequest,
    agreementScanTicket,
  ),
  recordAgreement: operation('POST', '/artisans/agreements/record', agreementEntry, agreementWire),
  openAgreementScan: operation(
    'POST',
    '/artisans/agreements/scan-open',
    agreementScanLookup,
    agreementScanLink,
  ),
  artisanConsents: operation(
    'POST',
    '/artisans/consents',
    artisanLookup,
    z.array(artisanConsentWire),
  ),
  recordArtisanConsent: operation(
    'POST',
    '/artisans/consents/record',
    artisanConsentEntry,
    consentStateWire,
  ),
  setArtisanStatus: operation('POST', '/artisans/status', artisanStatusChange, empty),
  setArtisanProfile: operation('POST', '/artisans/profile', artisanProfileChange, empty),
  payoutRates: operation('POST', '/artisans/rates', payoutRateLookup, z.array(payoutRateWire)),
  recordPayoutRate: operation('POST', '/artisans/rates/record', payoutRateEntry, payoutRateWire),
  requestPayoutDecrease: operation(
    'POST',
    '/artisans/rates/request-decrease',
    payoutDecreaseRequest,
    approvalTicket,
  ),
  staff: operation(
    'GET',
    '/staff',
    empty,
    z.array(
      z.strictObject({
        userRef,
        status: staffStatus,
        roles: z.array(roleName),
      }),
    ),
  ),
  roles: operation(
    'GET',
    '/roles',
    empty,
    z.array(
      z.object({
        name: roleName,
        description: z.string(),
        permissions: z.array(permission),
        sensitivity: z
          .record(permission, z.enum(['standard', 'step_up', 'dual_control']))
          .optional(),
        invitable: z.boolean(),
        assignable: z.boolean(),
      }),
    ),
  ),
  pendingInvitations: operation(
    'GET',
    '/invitations',
    empty,
    z.array(
      z.object({
        invitationId: uuid,
        roleName,
        expiresAt: instant,
      }),
    ),
  ),
  staffName: operation(
    'POST',
    '/staff/name',
    z.strictObject({ userRef }),
    z.object({ fullName: z.string().nullable() }),
  ),
  invitationEmail: operation(
    'POST',
    '/invitations/email',
    z.strictObject({ invitationId: uuid }),
    z.object({ email: z.string().nullable() }),
  ),
  invite: operation(
    'POST',
    '/invitations/create',
    z.strictObject({ email, roleName }),
    z.object({ invitationId: uuid, expiresAt: instant, token: secret }),
  ),
  revokeInvitation: operation(
    'POST',
    '/invitations/revoke',
    z.strictObject({ invitationId: uuid }),
    empty,
  ),
  suspend: operation('POST', '/staff/suspend', z.strictObject({ userRef, reasonCode }), empty),
  reinstate: operation('POST', '/staff/reinstate', z.strictObject({ userRef }), empty),
  grantRole: operation(
    'POST',
    '/roles/grant',
    z.strictObject({ userRef, roleName, approvalId: uuid.optional() }),
    empty,
  ),
  revokeRole: operation(
    'POST',
    '/roles/revoke',
    z.strictObject({ userRef, roleName, reasonCode }),
    empty,
  ),
} as const;

export type AdminOperation = keyof typeof adminOperations;
export type AdminInput<K extends AdminOperation> = z.infer<(typeof adminOperations)[K]['input']>;
export type AdminOutput<K extends AdminOperation> = z.infer<(typeof adminOperations)[K]['output']>;
export const adminOperationIds = Object.keys(adminOperations) as AdminOperation[];

export const adminProblem = z.object({
  status: z.number().int(),
  title: z.string(),
  code: z.string().optional(),
  factor: z.enum(['totp', 'webauthn']).optional(),
});

export type AdminProblem = z.infer<typeof adminProblem>;
