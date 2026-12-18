import { z } from 'zod';
import { staffSessionOperations } from './admin.js';
import {
  ARRIVAL_CONDITIONS,
  BIN_KINDS,
  BIN_ZONES,
  FRAGILITIES,
  HUB_EXCEPTION_KINDS,
} from './hub.js';
import {
  BATCH_STATES,
  CONSIGNMENT_ENDINGS,
  CONSIGNMENT_STATUSES,
  FREIGHT_KINDS,
  LINE_PROBLEMS,
  TRANSPORT_MODES,
} from './logistics.js';
import {
  mediaAssetLookup,
  mediaAssetView,
  mediaUploadLookup,
  mediaUploadRequest,
  mediaUploadState,
  mediaUploadTicket,
} from './media.js';

// The hub console's contract (tasks 2.17 to 2.21): what `web-ops` may ask of `bff-ops`, and exactly
// what it is told. Nothing in it names a person: pieces, batches and makers are IDs and codes.
export const OPS_PREFIX = '/api/ops';
export const OPS_ACCESS_COOKIE = '__Secure-kalakar-ops-access';
export const OPS_REFRESH_COOKIE = '__Secure-kalakar-ops-refresh';
export const OPS_REQUEST_HEADER = 'x-kalakar-ops';

const empty = z.null();
const uuid = z.uuidv7();
const instant = z.iso.datetime();
const day = z.iso.date();
const ref = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-7][0-9A-HJKMNP-TV-Z]{25}$`));
const pieceRef = ref('piece');
const batchRef = ref('batch');
const userRef = ref('user');
const text = (most: number) => z.string().trim().min(1).max(most);
const reason = z.string().regex(/^[A-Z]+\.[A-Z_]+$/);
const grams = z.int().min(1).max(2_147_483_647);
const size = z.strictObject({ length: grams, width: grams, height: grams });
const paise = z.string().regex(/^[1-9][0-9]{0,14}$/);
const anyPaise = z.string().regex(/^[0-9]{1,15}$/);
/** The device's own time for what it saw, and what its clock read when it sent it (DM-00 §07). */
const device = z.strictObject({ occurredAt: instant, clockAt: instant });

const hub = z.object({
  hub: uuid,
  code: z.string(),
  name: z.string(),
  city: z.string(),
  pincode: z.string(),
  active: z.boolean(),
});
const cluster = z.object({
  id: uuid,
  name: z.string(),
  batchWeekday: z.int(),
  active: z.boolean(),
});
const bin = z.object({
  bin: uuid,
  hub: uuid,
  code: z.string(),
  zone: z.enum(BIN_ZONES),
  kind: z.enum(BIN_KINDS),
  capacity: z.int(),
  active: z.boolean(),
  holds: z.int(),
});

const attempt = z.object({
  attempt: uuid,
  ref: ref('qc'),
  attemptNo: z.int(),
  verdict: z.enum(['passed', 'failed_minor', 'failed_major']),
  reasonCode: z.string(),
  itemsChecked: z.int(),
  checklistVersion: z.string(),
  inspector: userRef,
  photo: z.string().nullable(),
  inspectedAt: instant,
  findings: z.array(
    z.object({
      item: z.string(),
      code: z.string(),
      severity: z.enum(['minor', 'major']),
      label: z.string(),
      note: z.string().nullable(),
    }),
  ),
});
/** What the hub did with a piece, or null for one it has not received. */
const held = z
  .object({
    hub: uuid,
    bin: z.object({ bin: uuid, code: z.string(), zone: z.enum(BIN_ZONES) }),
    arrivalKind: z.enum(['cluster_batch', 'direct_drop', 'courier_return', 'corporate_component']),
    batch: batchRef.nullable(),
    condition: z.enum(ARRIVAL_CONDITIONS),
    conditionNote: z.string().nullable(),
    receivedBy: userRef,
    receivedAt: instant,
    attempts: z.array(attempt),
    packed: z
      .object({
        fragility: z.enum(FRAGILITIES),
        specVersion: z.string(),
        grossWeightG: z.int(),
        dimensionsMm: z.object({ length: z.int(), width: z.int(), height: z.int() }),
        packedBy: userRef,
        packedAt: instant,
      })
      .nullable(),
    dispatched: z
      .object({
        courier: z.string().nullable(),
        awb: z.string().nullable(),
        handedOverTo: z.string(),
        dispatchedBy: userRef,
        dispatchedAt: instant,
      })
      .nullable(),
    next: z.enum(['inspect', 'rework', 'pack', 'dispatch', 'settled']),
  })
  .nullable();

/** A piece on the floor: what it is, its state and its place, which are two facts (DM-06). */
const floorPiece = z.object({
  piece: pieceRef,
  /** The tag's twelve characters, or null before they are minted. */
  reference: z.string().nullable(),
  /** The shop's title, where it has a page. */
  title: z.string().nullable(),
  craft: ref('craft'),
  craftName: z.string().nullable(),
  artisan: ref('artisan'),
  clusterName: z.string().nullable(),
  state: z.string(),
  location: z.string(),
  weightG: z.int().nullable(),
  held,
  /** The manifest line it is expected on, when a batch at the hub names it and it is not booked in. */
  expected: z.object({ batch: batchRef, line: uuid }).nullable(),
});

const exception = z.object({
  exception: uuid,
  hub: uuid,
  kind: z.enum(HUB_EXCEPTION_KINDS),
  subject: z.string(),
  reasonCode: z.string(),
  detail: z.string(),
  owner: userRef,
  dueAt: instant,
  status: z.enum(['open', 'in_progress', 'resolved', 'escalated']),
  resolutionReason: z.string().nullable(),
  resolvedBy: userRef.nullable(),
  resolvedAt: instant.nullable(),
  raisedAt: instant,
});

const batch = z.object({
  batch: batchRef,
  clusterId: uuid,
  clusterName: z.string(),
  departure: uuid,
  departureDate: day,
  state: z.enum(BATCH_STATES),
  reasonCode: z.string().nullable(),
  transportMode: z.enum(TRANSPORT_MODES),
  carrierNote: z.string(),
  lineCount: z.int(),
  /** How many of its pieces the hub has booked in. */
  booked: z.int(),
  openDiscrepancies: z.int(),
  freightMinor: anyPaise,
  sealedAt: instant.nullable(),
  dispatchedAt: instant.nullable(),
  arrivedAt: instant.nullable(),
  reconciledAt: instant.nullable(),
  closedAt: instant.nullable(),
});
const discrepancy = z.object({
  discrepancy: uuid,
  batch: batchRef,
  line: uuid.nullable(),
  kind: z.enum([...LINE_PROBLEMS, 'unexpected']),
  found: z.string(),
  reasonCode: z.string(),
  owner: userRef,
  dueAt: instant,
  status: z.enum(['open', 'resolved', 'written_off']),
  resolutionReason: z.string().nullable(),
  resolvedBy: userRef.nullable(),
  resolvedAt: instant.nullable(),
  lossMinor: anyPaise.nullable(),
  raisedAt: instant,
});
const tracking = z.object({
  occurredAt: instant,
  recordedAt: instant,
  source: z.enum(['carrier_feed', 'platform_batch', 'ops_manual']),
  status: z.string(),
  place: z.string().nullable(),
  carrierStatus: z.string().nullable(),
  outOfOrder: z.boolean(),
});
const batchDetail = batch.extend({
  lines: z.array(
    z.object({
      line: uuid,
      piece: pieceRef,
      artisan: ref('artisan'),
      kind: z.enum(['sold_piece', 'new_stock', 'return_to_maker']),
      weightG: z.int(),
      receiptRef: z.string(),
      outcome: z.enum(['matched', ...LINE_PROBLEMS]).nullable(),
      checkedAt: instant.nullable(),
      note: z.string().nullable(),
      freightMinor: anyPaise.nullable(),
      stopped: z.string().nullable(),
      booked: z.boolean(),
    }),
  ),
  discrepancies: z.array(discrepancy),
  freight: z.array(
    z.object({
      freight: uuid,
      kind: z.enum(FREIGHT_KINDS),
      amountMinor: anyPaise,
      vendorNote: z.string(),
      documentRef: z.string(),
      recordedBy: userRef,
      recordedAt: instant,
    }),
  ),
  timeline: z.array(tracking),
});
const closure = z.object({
  closure: uuid,
  clusterId: uuid,
  closedFrom: day,
  closedTo: day,
  reasonCode: z.string(),
  note: z.string(),
  recordedBy: userRef,
  recordedAt: instant,
});

const shipment = z.object({
  consignment: uuid,
  /** `shipment_…`, or the corporate order's `corpord_…`. */
  owner: z.string(),
  courier: z.string(),
  awb: z.string(),
  destinationPincode: z.string(),
  status: z.enum(CONSIGNMENT_STATUSES),
  reasonCode: z.string().nullable(),
  chargeableWeightG: z.int(),
  freightMinor: anyPaise,
  labelledAt: instant,
  handedOverAt: instant.nullable(),
  timeline: z.array(tracking),
});

const label = z.string();
const checklist = z
  .object({
    version: z.string(),
    versionNo: z.int(),
    since: instant,
    body: z.object({
      items: z.array(z.object({ item: z.string(), label })),
      findings: z.array(
        z.object({
          code: z.string(),
          severity: z.enum(['minor', 'major']),
          label,
          everyCraft: z.boolean(),
        }),
      ),
    }),
  })
  .nullable();
const layers = z.object({ layers: z.int(), cornerBlocks: z.boolean(), voidFill: z.boolean() });
const packingSpec = z
  .object({
    version: z.string(),
    versionNo: z.int(),
    since: instant,
    body: z.object({ robust: layers, moderate: layers, fragile: layers, very_fragile: layers }),
  })
  .nullable();

const raised = { discrepancy: uuid, reasonCode: reason, dueAt: instant };

/** An approved return on its way back to the hub (decision 0103): nothing of the buyer but the order. */
const returnBack = z.object({
  request: uuid,
  order: ref('order'),
  piece: pieceRef,
  claim: z.enum(['RET.DAMAGED_IN_TRANSIT', 'RET.MISDESCRIBED']),
  requestedAt: instant,
  decidedAt: instant.nullable(),
  deliveredAt: instant,
  isSynthetic: z.boolean(),
});

function operation<I extends z.ZodType, O extends z.ZodType>(
  method: 'GET' | 'POST',
  path: string,
  input: I,
  output: O,
) {
  return { method, path, input, output };
}
const read = <O extends z.ZodType>(path: string, output: O) =>
  operation('GET', path, empty, output);
const ask = <I extends z.ZodType, O extends z.ZodType>(path: string, input: I, output: O) =>
  operation('POST', path, input, output);
const byHub = z.strictObject({ hub: uuid });
const byBatch = z.strictObject({ batch: batchRef });
const byPiece = z.strictObject({ piece: pieceRef });

export const opsOperations = {
  ...staffSessionOperations,

  hubs: read('/hubs', z.array(hub)),
  clusters: read('/clusters', z.array(cluster)),
  today: ask(
    '/today',
    byHub,
    z.object({
      waiting: z.object({
        intake: z.int(),
        inspect: z.int(),
        rework: z.int(),
        pack: z.int(),
        dispatch: z.int(),
      }),
      oldestInspect: instant.nullable(),
      exceptions: z.object({ open: z.int(), overdue: z.int(), oldest: instant.nullable() }),
      /** At the hub's door or on the road to it, and not yet reconciled. */
      batches: z.array(batch),
    }),
  ),

  /** A tag, as scanned or typed, or a piece's ID. Null when no piece has it. */
  scan: ask('/scan', z.strictObject({ code: text(80) }), floorPiece.nullable()),
  floor: ask('/floor', byHub, z.array(floorPiece)),
  piece: ask('/piece', byPiece, floorPiece),
  receive: ask(
    '/receive',
    z.strictObject({
      intake: uuid,
      hub: uuid,
      piece: pieceRef,
      bin: uuid,
      arrival: z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('cluster_batch'), batch: batchRef, line: uuid }),
        z.strictObject({ kind: z.enum(['direct_drop', 'courier_return']) }),
      ]),
      condition: z.enum(ARRIVAL_CONDITIONS),
      conditionNote: text(1000).nullable(),
      tagged: z.boolean(),
      device,
    }),
    floorPiece,
  ),
  moveToBin: ask('/pieces/move', z.strictObject({ piece: pieceRef, bin: uuid }), floorPiece),
  inspect: ask(
    '/pieces/inspect',
    z.strictObject({
      attempt: uuid,
      piece: pieceRef,
      itemsChecked: z.array(z.string().max(64)).min(1).max(60),
      findings: z
        .array(
          z.strictObject({
            item: z.string().max(64),
            code: reason,
            note: text(500).nullable(),
          }),
        )
        .max(60),
      photo: ref('asset').nullable(),
    }),
    floorPiece,
  ),
  pack: ask(
    '/pieces/pack',
    z.strictObject({
      packing: uuid,
      piece: pieceRef,
      fragility: z.enum(FRAGILITIES),
      grossWeightG: grams,
      dimensionsMm: size,
    }),
    floorPiece,
  ),
  dispatch: ask(
    '/pieces/dispatch',
    z.strictObject({
      dispatch: uuid,
      piece: pieceRef,
      parcel: z
        .strictObject({
          courier: z.string().regex(/^[A-Z][A-Z0-9_]{1,15}$/),
          awb: z.string().regex(/^[A-Z0-9-]{6,24}$/),
        })
        .nullable(),
      handedOverTo: text(200),
    }),
    floorPiece,
  ),
  /** Answers with the PDF's bytes; what it left out is in `x-kalakar-missing`. */
  storyCard: ask('/pieces/story-card', byPiece, empty),
  checklist: ask('/checklist', z.strictObject({ craft: ref('craft') }), checklist),
  packingSpec: read('/packing-spec', packingSpec),

  bins: ask('/bins', byHub, z.array(bin)),
  addBin: ask(
    '/bins/add',
    z.strictObject({
      bin: uuid,
      hub: uuid,
      code: text(12),
      zone: z.enum(BIN_ZONES),
      kind: z.enum(BIN_KINDS),
      capacity: grams,
    }),
    bin,
  ),
  retireBin: ask('/bins/retire', z.strictObject({ bin: uuid }), bin),

  exceptions: ask('/exceptions', byHub, z.array(exception)),
  raiseException: ask(
    '/exceptions/raise',
    z.strictObject({
      exception: uuid,
      hub: uuid,
      kind: z.enum(['unscannable_tag', 'intake_mismatch']),
      subject: text(100),
      detail: text(1000),
      dueAt: instant,
    }),
    exception,
  ),
  progressException: ask(
    '/exceptions/progress',
    z.strictObject({ exception: uuid, to: z.enum(['in_progress', 'escalated']) }),
    exception,
  ),
  resolveException: ask(
    '/exceptions/resolve',
    z.strictObject({ exception: uuid, reasonCode: reason }),
    exception,
  ),

  /** Every reason code this account may use, by what it is for; empty until operations writes them. */
  codes: read(
    '/codes',
    z.object({
      batch: z.array(z.string()),
      discrepancy: z.array(z.string()),
      shipment: z.array(z.string()),
      closure: z.array(z.string()),
      hub: z.array(z.string()),
      synthetic: z.boolean(),
    }),
  ),

  batches: ask('/batches', z.strictObject({ clusterId: uuid.nullable() }), z.array(batch)),
  batch: ask('/batch', byBatch, batchDetail),
  calendar: read(
    '/calendar',
    z.array(
      z.object({
        cluster,
        closures: z.array(closure),
        departures: z.array(
          z.object({
            departure: uuid,
            date: day,
            status: z.enum(['planned', 'suppressed', 'used']),
            reasonCode: z.string().nullable(),
          }),
        ),
      }),
    ),
  ),
  recordClosure: ask(
    '/calendar/close',
    z.strictObject({
      closure: uuid,
      clusterId: uuid,
      closedFrom: day,
      closedTo: day,
      reasonCode: reason,
      note: text(500),
    }),
    empty,
  ),
  changeClosure: ask(
    '/calendar/change',
    z.strictObject({ closure: uuid, closedFrom: day, closedTo: day }),
    empty,
  ),
  removeClosure: ask('/calendar/open', z.strictObject({ closure: uuid }), empty),
  travelCandidates: ask(
    '/batches/candidates',
    byBatch,
    z.array(
      z.object({
        piece: pieceRef,
        artisan: ref('artisan'),
        craftName: z.string().nullable(),
        title: z.string().nullable(),
        weightG: z.int().nullable(),
      }),
    ),
  ),
  createBatch: ask(
    '/batches/create',
    z.strictObject({
      batchId: uuid,
      departure: uuid,
      transportMode: z.enum(TRANSPORT_MODES),
      carrierNote: text(500),
    }),
    batchDetail,
  ),
  openBatch: ask('/batches/open', byBatch, batchDetail),
  abandonBatch: ask('/batches/abandon', byBatch.extend({ reasonCode: reason }), batchDetail),
  addLine: ask(
    '/batches/lines/add',
    byBatch.extend({ line: uuid, piece: pieceRef, weightG: grams, receiptRef: text(100) }),
    batchDetail,
  ),
  removeLine: ask('/batches/lines/remove', byBatch.extend({ line: uuid }), batchDetail),
  sealBatch: ask('/batches/seal', byBatch, batchDetail),
  dispatchBatch: ask('/batches/dispatch', byBatch.extend({ device }), batchDetail),
  confirmTransit: ask('/batches/transit', byBatch, batchDetail),
  recordArrival: ask('/batches/arrive', byBatch, batchDetail),
  checkLine: ask(
    '/batches/lines/check',
    z.discriminatedUnion('outcome', [
      byBatch.extend({ line: uuid, outcome: z.literal('matched') }),
      byBatch.extend({
        line: uuid,
        outcome: z.enum(LINE_PROBLEMS),
        note: text(1000),
        ...raised,
      }),
    ]),
    batchDetail,
  ),
  recordUnexpected: ask(
    '/batches/unexpected',
    byBatch.extend({ found: text(200), ...raised }),
    batchDetail,
  ),
  settleDiscrepancy: ask(
    '/batches/settle',
    z.strictObject({ discrepancy: uuid, reasonCode: reason, lossMinor: paise.nullable() }),
    batchDetail,
  ),
  completeReconciliation: ask('/batches/reconcile', byBatch, batchDetail),
  recordFreight: ask(
    '/batches/freight/add',
    byBatch.extend({
      freight: uuid,
      kind: z.enum(FREIGHT_KINDS),
      amountMinor: paise,
      vendorNote: text(300),
      documentRef: text(100),
    }),
    batchDetail,
  ),
  removeFreight: ask('/batches/freight/remove', byBatch.extend({ freight: uuid }), batchDetail),
  closeBatch: ask(
    '/batches/close',
    byBatch.extend({ reasonCode: reason, costNothing: z.boolean() }),
    batchDetail,
  ),

  shipments: read('/shipments', z.array(shipment)),
  returns: read('/returns', z.array(returnBack)),
  receiveReturn: ask(
    '/returns/receive',
    z.strictObject({ request: uuid, confirmed: z.boolean() }),
    empty,
  ),
  endShipment: ask(
    '/shipments/end',
    z.strictObject({
      consignment: uuid,
      ending: z.enum(CONSIGNMENT_ENDINGS),
      reasonCode: reason,
    }),
    shipment,
  ),

  openUpload: ask('/uploads/open', mediaUploadRequest, mediaUploadTicket),
  confirmUpload: ask('/uploads/confirm', mediaUploadLookup, mediaUploadState),
  picture: ask('/pictures/view', mediaAssetLookup, mediaAssetView),
} as const;

export type OpsOperation = keyof typeof opsOperations;
export type OpsInput<K extends OpsOperation> = z.infer<(typeof opsOperations)[K]['input']>;
export type OpsOutput<K extends OpsOperation> = z.infer<(typeof opsOperations)[K]['output']>;
export const opsOperationIds = Object.keys(opsOperations) as OpsOperation[];
