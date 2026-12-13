import { beforeEach, describe, expect, it } from '@jest/globals';
import {
  CATALOGUE_PAGE,
  CLUSTER_RHYTHM,
  ContractRegistry,
  HUB_DESK,
  LOGISTICS_DESK,
  MEDIA_DESK,
  PIECE_TRAVEL,
  PROVENANCE_PAGE,
  STAFF,
  type BatchDetail,
  type BinView,
  type BrowserRequest,
  type ClosureView,
  type ConsignmentView,
  type DiscrepancyView,
  type HubExceptionView,
  type HubPieceView,
  type TrackingLine,
  type TravelPiece,
} from '@kalakar/contracts';
import { newUuidV7 } from '@kalakar/ids';
import { mint } from '@kalakar/testing';
import { opsBff } from '../../src/routes.js';

// What each operation asks of the services, and what it tells the screen (tasks 2.17 to 2.21). Every
// service answers what a test sets and keeps what it was asked. All of it is invented.
const person = mint('user');
const browser: BrowserRequest = {
  adminRequest: false,
  opsRequest: true,
  fetchSite: 'same-origin',
  host: 'localhost:4321',
  origin: 'http://localhost:4321',
  cookie: undefined,
  ip: null,
  userAgent: null,
};
const at = new Date('2026-12-01T04:30:00.000Z');
const later = (hours: number) => new Date(at.getTime() + hours * 3_600_000);

let asked: (readonly [string, ...unknown[]])[] = [];
let answers: Record<string, unknown> = {};
/** A service that answers what the test set for each call, and keeps what it was asked. */
const played = (): never =>
  new Proxy(
    {},
    {
      get:
        (_target, name) =>
        (...given: unknown[]): Promise<unknown> => {
          if (typeof name !== 'string') throw new Error('no such call');
          asked.push([name, ...given]);
          const answer = answers[name];
          if (answer === undefined) throw new Error(`${name} was not expected`);
          return Promise.resolve(
            typeof answer === 'function'
              ? (answer as (...args: unknown[]) => unknown)(...given)
              : answer,
          );
        },
    },
  ) as never;
const contracts = new ContractRegistry();
contracts.bind(HUB_DESK, played());
contracts.bind(LOGISTICS_DESK, played());
contracts.bind(PIECE_TRAVEL, played());
contracts.bind(PROVENANCE_PAGE, played());
contracts.bind(CLUSTER_RHYTHM, played());
contracts.bind(MEDIA_DESK, played());
contracts.bind(CATALOGUE_PAGE, played());
contracts.bind(STAFF, played());
const bff = opsBff(contracts);
const ask = (path: string, body: unknown = null, method = 'POST') =>
  bff.handle({
    method,
    path,
    query: {},
    body,
    correlationId: 'req_synthetic',
    caller: {
      accountKind: 'staff',
      actor: person.displayId,
      onBehalfOf: null,
      sessionId: person.id,
    },
    browser,
  });
const callsTo = (name: string) =>
  asked.filter(([called]) => called === name).map(([, ...given]) => given);
const caller = expect.objectContaining({ actor: person.displayId }) as unknown;
const refuse = (code: string) => () => Promise.reject(Object.assign(new Error(code), { code }));

const HUB = newUuidV7();
const valley = { id: newUuidV7(), name: 'Sample valley', batchWeekday: 2, active: true };
const plain = { id: newUuidV7(), name: 'Sample plain', batchWeekday: 5, active: true };
const piece = (over: Partial<TravelPiece> = {}): TravelPiece => ({
  piece: mint('piece').displayId,
  artisan: mint('artisan').displayId,
  craft: mint('craft').displayId,
  clusterId: valley.id,
  state: 'documented',
  location: 'at_hub',
  stockPosture: 'hub_held',
  weightG: 900,
  verificationRef: null,
  isSynthetic: true,
  ...over,
});
const one = piece();
const two = piece({ clusterId: plain.id, weightG: 1200 });
const held = (of: TravelPiece, over: Partial<HubPieceView> = {}): HubPieceView => ({
  piece: of.piece,
  hub: HUB,
  bin: { bin: newUuidV7(), code: 'A-01-01', zone: 'intake' },
  arrivalKind: 'direct_drop',
  batch: null,
  condition: 'sound',
  conditionNote: null,
  receivedBy: person.displayId,
  receivedAt: at,
  attempts: [],
  packed: null,
  dispatched: null,
  next: 'inspect',
  ...over,
});
const batchRef = mint('batch').displayId;
const lineOf = (of: TravelPiece, over: Partial<BatchDetail['lines'][number]> = {}) => ({
  line: newUuidV7(),
  piece: of.piece,
  artisan: of.artisan,
  kind: 'new_stock' as const,
  weightG: 950,
  receiptRef: 'SAMPLE-R-1',
  addedAt: at,
  outcome: null,
  checkedAt: null,
  note: null,
  freightMinor: null,
  stopped: null,
  ...over,
});
const lines = [
  lineOf(one, { receiptRef: 'SAMPLE-R-1' }),
  lineOf(two, { receiptRef: 'SAMPLE-R-2', outcome: 'matched', checkedAt: later(5) }),
];
const trouble: DiscrepancyView = {
  discrepancy: newUuidV7(),
  batch: batchRef,
  line: null,
  kind: 'unexpected',
  found: 'A sample box',
  reasonCode: 'DISC.SYNTHETIC_REASON',
  owner: person.displayId,
  dueAt: later(48),
  status: 'open',
  resolutionReason: null,
  resolvedBy: null,
  resolvedAt: null,
  lossMinor: null,
  raisedAt: later(1),
};
const leg: TrackingLine = {
  occurredAt: later(2),
  recordedAt: later(3),
  source: 'platform_batch',
  status: 'dispatched',
  place: 'Sample valley',
  carrierStatus: null,
  outOfOrder: false,
};
const batch: BatchDetail = {
  batch: batchRef,
  clusterId: valley.id,
  departure: newUuidV7(),
  departureDate: '2027-01-05',
  state: 'arrived',
  reasonCode: null,
  transportMode: 'bus_parcel',
  carrierNote: 'Sample bus',
  lineCount: 2,
  openDiscrepancies: 1,
  freightMinor: '45000',
  sealedAt: later(1),
  dispatchedAt: later(2),
  arrivedAt: later(4),
  reconciledAt: null,
  closedAt: null,
  lines,
  discrepancies: [trouble],
  freight: [
    {
      freight: newUuidV7(),
      kind: 'line_haul',
      amountMinor: '45000',
      vendorNote: 'Sample bus',
      documentRef: 'SAMPLE-F-1',
      recordedBy: person.displayId,
      recordedAt: later(6),
    },
  ],
};

beforeEach(() => {
  asked = [];
  answers = {
    consoleSession: { isSynthetic: true },
    clusters: [valley, plain],
    crafts: [],
    listings: [],
    batches: [],
    bookedFrom: [],
    batchTimeline: [],
    viewBatch: batch,
    // The other way round from how they are asked for: an answer is matched by its ID.
    pieces: (refs: readonly string[]) => [two, one].filter(({ piece: ref }) => refs.includes(ref)),
    viewPiece: (_caller: unknown, ref: string) => held(ref === one.piece ? one : two),
  };
});

describe('one piece, wherever it is read (2.19)', () => {
  const scan = async (code: string) => (await ask('/scan', { code })).body;

  it('is expected on its own line of a batch at the door, a disputed one too', async () => {
    answers['viewPiece'] = refuse('HUB.NOT_RECEIVED');
    for (const state of ['arrived', 'reconciling', 'disputed'] as const) {
      answers['batches'] = [{ ...batch, state }];
      expect(await scan(two.piece)).toMatchObject({
        held: null,
        expected: { batch: batchRef, line: lines[1]?.line },
      });
    }
    for (const state of ['in_transit', 'reconciled', 'closed'] as const) {
      answers['batches'] = [{ ...batch, state }];
      expect(await scan(two.piece)).toMatchObject({ expected: null });
    }
  });

  it('is expected nowhere once it is booked in', async () => {
    answers['batches'] = [batch];
    expect(await scan(two.piece)).toMatchObject({ held: { next: 'inspect' }, expected: null });
  });

  it('does not take another refusal for a piece not received', async () => {
    answers['viewPiece'] = refuse('HUB.TEST_ACCOUNT');
    expect(await ask('/scan', { code: one.piece })).toMatchObject({
      status: 403,
      body: { code: 'HUB.TEST_ACCOUNT' },
    });
  });

  it('is found by its ID with a space around it, and never looked up as a tag', async () => {
    expect(await scan(` ${one.piece} `)).toMatchObject({ piece: one.piece });
    expect(callsTo('verify')).toEqual([]);
    answers['verify'] = { piece: two.piece };
    expect(await scan(' K7M2-P9QX-4R01 ')).toMatchObject({ piece: two.piece });
    expect(callsTo('verify')).toEqual([['K7M2-P9QX-4R01']]);
  });

  it('carries the shop’s words, and what the hub found, packed and sent', async () => {
    const attempt = {
      attempt: newUuidV7(),
      ref: mint('qc').displayId,
      attemptNo: 1,
      verdict: 'passed' as const,
      reasonCode: 'QC.PASSED',
      itemsChecked: 3,
      checklistVersion: 'qc.checklist.sample@1',
      inspector: person.displayId,
      photo: null,
      inspectedAt: later(7),
      findings: [],
    };
    answers['viewPiece'] = held(one, {
      next: 'settled',
      attempts: [attempt],
      packed: {
        fragility: 'fragile',
        specVersion: 'packing.spec@1',
        grossWeightG: 1400,
        dimensionsMm: { length: 350, width: 250, height: 200 },
        packedBy: person.displayId,
        packedAt: later(8),
      },
      dispatched: {
        courier: 'SAMPLE',
        awb: 'SAMPLE-0001',
        handedOverTo: 'Sample courier',
        dispatchedBy: person.displayId,
        dispatchedAt: later(9),
      },
    });
    answers['crafts'] = [{ craft: one.craft, slug: 'sample-craft', name: 'Sample craft' }];
    answers['listings'] = [
      { piece: null, title: 'A set' },
      { piece: one.piece, title: 'Sample bowl' },
    ];
    expect((await ask('/piece', { piece: one.piece })).body).toMatchObject({
      title: 'Sample bowl',
      craftName: 'Sample craft',
      clusterName: 'Sample valley',
      weightG: 900,
      held: {
        next: 'settled',
        receivedAt: at.toISOString(),
        attempts: [{ ...attempt, inspectedAt: later(7).toISOString() }],
        packed: { grossWeightG: 1400, packedAt: later(8).toISOString() },
        dispatched: { awb: 'SAMPLE-0001', dispatchedAt: later(9).toISOString() },
      },
    });
    expect(callsTo('crafts')).toEqual([[{ includeSynthetic: true }]]);
    expect(callsTo('listings')).toEqual([[{ limit: 1000 }, { includeSynthetic: true }]]);
  });

  it('shows a real piece none of the test shop’s words', async () => {
    const sold = piece({ isSynthetic: false });
    answers['pieces'] = [sold];
    answers['viewPiece'] = held(sold);
    await ask('/piece', { piece: sold.piece });
    expect(callsTo('crafts')).toEqual([[{ includeSynthetic: false }]]);
    expect(callsTo('listings')).toEqual([[{ limit: 1000 }, { includeSynthetic: false }]]);
  });
});

describe('the floor, and today (2.17, 2.19)', () => {
  it('lists each piece with its own facts and where it waits', async () => {
    answers['floor'] = [held(one, { next: 'pack' }), held(two, { next: 'rework' })];
    const { body } = await ask('/floor', { hub: HUB });
    expect(body).toMatchObject([
      { piece: one.piece, weightG: 900, clusterName: 'Sample valley', held: { next: 'pack' } },
      { piece: two.piece, weightG: 1200, clusterName: 'Sample plain', held: { next: 'rework' } },
    ]);
    expect(callsTo('floor')).toEqual([[caller, HUB]]);
    expect(callsTo('crafts')).toEqual([[{ includeSynthetic: true }]]);
    answers['consoleSession'] = { isSynthetic: false };
    asked = [];
    await ask('/floor', { hub: HUB });
    expect(callsTo('crafts')).toEqual([[{ includeSynthetic: false }]]);
  });

  it('waits only for what is not booked in, and names the oldest exception', async () => {
    const other = { ...batch, batch: mint('batch').displayId, state: 'in_transit' as const };
    answers['floor'] = [];
    answers['batches'] = [batch, other];
    answers['bookedFrom'] = [
      { batch: batchRef, piece: one.piece },
      { batch: other.batch, piece: two.piece },
      { batch: other.batch, piece: one.piece },
    ];
    const due = (raisedAt: Date): HubExceptionView => ({
      exception: newUuidV7(),
      hub: HUB,
      kind: 'unscannable_tag',
      subject: 'x',
      reasonCode: 'HUB.UNSCANNABLE_TAG',
      detail: 'sample',
      owner: person.displayId,
      dueAt: later(48),
      status: 'open',
      resolutionReason: null,
      resolvedBy: null,
      resolvedAt: null,
      raisedAt,
    });
    answers['exceptions'] = [due(later(-3)), due(later(-40)), due(later(-1))];
    expect((await ask('/today', { hub: HUB })).body).toMatchObject({
      waiting: { intake: 1 },
      exceptions: { open: 3, oldest: later(-40).toISOString() },
      batches: [
        { batch: batchRef, clusterName: 'Sample valley', lineCount: 2, booked: 1 },
        { batch: other.batch, state: 'in_transit', booked: 2 },
      ],
    });
  });
});

describe('the bench: what was entered is what is asked for (2.19 to 2.21)', () => {
  const bin: BinView = {
    bin: newUuidV7(),
    hub: HUB,
    code: 'A-01-01',
    zone: 'intake',
    kind: 'shelf',
    capacity: 20,
    active: true,
    holds: 0,
  };

  it('receives a piece at the tablet’s own times, and answers with it as it stands', async () => {
    answers['receive'] = held(one);
    const input = {
      intake: newUuidV7(),
      hub: HUB,
      piece: one.piece,
      bin: bin.bin,
      arrival: { kind: 'cluster_batch', batch: batchRef, line: lines[0]?.line },
      condition: 'sound',
      conditionNote: null,
      tagged: true,
    };
    const device = { occurredAt: at.toISOString(), clockAt: later(1).toISOString() };
    expect((await ask('/receive', { ...input, device })).body).toMatchObject({ piece: one.piece });
    expect(callsTo('receive')).toEqual([
      [caller, { ...input, device: { occurredAt: at, clockAt: later(1) } }],
    ]);
  });

  it('moves, inspects, packs and hands over exactly what was entered', async () => {
    const steps = [
      ['moveToBin', '/pieces/move', { piece: one.piece, bin: bin.bin }],
      [
        'inspect',
        '/pieces/inspect',
        {
          attempt: newUuidV7(),
          piece: one.piece,
          itemsChecked: ['sample_rim'],
          findings: [{ item: 'sample_rim', code: 'QC.SAMPLE_SCUFF', note: null }],
          photo: null,
        },
      ],
      [
        'pack',
        '/pieces/pack',
        {
          packing: newUuidV7(),
          piece: one.piece,
          fragility: 'fragile',
          grossWeightG: 1400,
          dimensionsMm: { length: 350, width: 250, height: 200 },
        },
      ],
      [
        'dispatch',
        '/pieces/dispatch',
        {
          dispatch: newUuidV7(),
          piece: one.piece,
          parcel: { courier: 'SAMPLE', awb: 'SAMPLE-0001' },
          handedOverTo: 'Sample courier',
        },
      ],
    ] as const;
    for (const [call, path, input] of steps) {
      answers[call] = held(one);
      expect(await ask(path, input)).toMatchObject({ status: 200, body: { piece: one.piece } });
      expect(callsTo(call)).toEqual([[caller, input]]);
    }
  });

  it('reads the standards in force, and says when there is none', async () => {
    const body = {
      items: [{ item: 'sample_rim', label: 'Sample: the rim' }],
      findings: [
        { code: 'QC.SAMPLE_SCUFF', severity: 'minor', label: 'Sample scuff', everyCraft: true },
      ],
    };
    const inForce = { version: 'qc.checklist.sample@3', versionNo: 3, since: at, body };
    answers['checklist'] = inForce;
    expect((await ask('/checklist', { craft: one.craft })).body).toEqual({
      ...inForce,
      since: at.toISOString(),
    });
    expect(callsTo('checklist')).toEqual([[caller, one.craft]]);
    answers['checklist'] = null;
    expect((await ask('/checklist', { craft: one.craft })).status).toBe(204);
    answers['packingSpec'] = null;
    expect((await ask('/packing-spec', null, 'GET')).status).toBe(204);
  });

  it('keeps the bins, and retires the one asked for', async () => {
    const { holds, active, ...entered } = bin;
    answers['bins'] = [bin];
    answers['addBin'] = bin;
    answers['retireBin'] = { ...bin, active: false };
    expect((await ask('/bins', { hub: HUB })).body).toEqual([bin]);
    expect((await ask('/bins/add', entered)).body).toEqual({ ...entered, holds, active });
    expect(callsTo('addBin')).toEqual([[caller, entered]]);
    expect((await ask('/bins/retire', { bin: bin.bin })).body).toEqual({ ...bin, active: false });
    expect(callsTo('retireBin')).toEqual([[caller, bin.bin]]);
  });

  it('puts an exception on the queue by the day given, and settles it for its reason', async () => {
    const exception = newUuidV7();
    const view: HubExceptionView = {
      exception,
      hub: HUB,
      kind: 'unscannable_tag',
      subject: 'A sample box',
      reasonCode: 'HUB.UNSCANNABLE_TAG',
      detail: 'sample',
      owner: person.displayId,
      dueAt: later(24),
      status: 'resolved',
      resolutionReason: 'HUB.SYNTHETIC_REASON',
      resolvedBy: person.displayId,
      resolvedAt: later(3),
      raisedAt: at,
    };
    const raised = {
      exception,
      hub: HUB,
      kind: 'unscannable_tag',
      subject: 'A sample box',
      detail: 'sample',
    };
    answers['raiseException'] = view;
    answers['progressException'] = view;
    answers['resolveException'] = view;
    const told = {
      ...view,
      dueAt: later(24).toISOString(),
      resolvedAt: later(3).toISOString(),
      raisedAt: at.toISOString(),
    };
    expect(
      (await ask('/exceptions/raise', { ...raised, dueAt: later(24).toISOString() })).body,
    ).toEqual(told);
    expect(callsTo('raiseException')).toEqual([[caller, { ...raised, dueAt: later(24) }]]);
    await ask('/exceptions/progress', { exception, to: 'escalated' });
    expect(callsTo('progressException')).toEqual([[caller, { exception, to: 'escalated' }]]);
    await ask('/exceptions/resolve', { exception, reasonCode: 'HUB.SYNTHETIC_REASON' });
    expect(callsTo('resolveException')).toEqual([
      [caller, { exception, reasonCode: 'HUB.SYNTHETIC_REASON' }],
    ]);
  });
});

describe('a batch, told whole after every step (2.18)', () => {
  const told = {
    batch: batchRef,
    clusterName: 'Sample valley',
    booked: 1,
    freightMinor: '45000',
    dispatchedAt: later(2).toISOString(),
    arrivedAt: later(4).toISOString(),
    lines: [
      { piece: one.piece, receiptRef: 'SAMPLE-R-1', outcome: null, checkedAt: null, booked: true },
      {
        piece: two.piece,
        receiptRef: 'SAMPLE-R-2',
        outcome: 'matched',
        checkedAt: later(5).toISOString(),
        booked: false,
      },
    ],
    discrepancies: [
      {
        found: 'A sample box',
        dueAt: later(48).toISOString(),
        raisedAt: later(1).toISOString(),
        resolvedAt: null,
      },
    ],
    freight: [{ documentRef: 'SAMPLE-F-1', recordedAt: later(6).toISOString() }],
    timeline: [
      {
        place: 'Sample valley',
        occurredAt: later(2).toISOString(),
        recordedAt: later(3).toISOString(),
      },
    ],
  };
  beforeEach(() => {
    answers['bookedFrom'] = [{ batch: batchRef, piece: one.piece }];
    answers['batchTimeline'] = [leg];
  });

  it('says what it holds, what is booked in, and what is in dispute', async () => {
    expect((await ask('/batch', { batch: batchRef })).body).toMatchObject(told);
    expect(callsTo('viewBatch')).toEqual([[caller, batchRef]]);
    expect(callsTo('batchTimeline')).toEqual([[caller, batchRef]]);
  });

  it('does each step with the one batch asked for, and no other step', async () => {
    const by = { batch: batchRef };
    const device = { occurredAt: at.toISOString(), clockAt: later(1).toISOString() };
    const created = {
      batchId: newUuidV7(),
      departure: batch.departure,
      transportMode: 'bus_parcel',
      carrierNote: 'Sample bus',
    };
    const added = {
      ...by,
      line: newUuidV7(),
      piece: one.piece,
      weightG: 950,
      receiptRef: 'SAMPLE-R-3',
    };
    const cost = {
      ...by,
      freight: newUuidV7(),
      kind: 'porterage',
      amountMinor: '5000',
      vendorNote: 'Sample porter',
      documentRef: 'SAMPLE-F-2',
    };
    const given = { ...by, reasonCode: 'BATCH.SYNTHETIC_REASON' };
    const line = { ...by, line: added.line };
    const raised = { discrepancy: newUuidV7(), reasonCode: 'DISC.SYNTHETIC_REASON' };
    const missing = { ...line, outcome: 'missing', note: 'Not in the sample box', ...raised };
    const extra = { ...by, found: 'A sample box', ...raised };
    const settled = { ...raised, lossMinor: '90000' };
    /** The call, its path, what the screen sends, and what the service is asked. */
    const steps: readonly (readonly [string, string, unknown, unknown])[] = [
      ['createBatch', '/batches/create', created, created],
      ['openBatch', '/batches/open', by, batchRef],
      ['abandonBatch', '/batches/abandon', given, given],
      ['addLine', '/batches/lines/add', added, added],
      ['removeLine', '/batches/lines/remove', line, line],
      ['sealBatch', '/batches/seal', by, batchRef],
      [
        'dispatchBatch',
        '/batches/dispatch',
        { ...by, device },
        { ...by, device: { occurredAt: at, clockAt: later(1) } },
      ],
      ['confirmTransit', '/batches/transit', by, batchRef],
      ['recordArrival', '/batches/arrive', by, batchRef],
      [
        'checkLine',
        '/batches/lines/check',
        { ...line, outcome: 'matched' },
        { ...line, outcome: 'matched' },
      ],
      [
        'checkLine',
        '/batches/lines/check',
        { ...missing, dueAt: later(48).toISOString() },
        { ...missing, dueAt: later(48) },
      ],
      [
        'recordUnexpected',
        '/batches/unexpected',
        { ...extra, dueAt: later(24).toISOString() },
        { ...extra, dueAt: later(24) },
      ],
      ['settleDiscrepancy', '/batches/settle', settled, settled],
      ['completeReconciliation', '/batches/reconcile', by, batchRef],
      ['recordFreight', '/batches/freight/add', cost, cost],
      [
        'removeFreight',
        '/batches/freight/remove',
        { ...by, freight: cost.freight },
        { ...by, freight: cost.freight },
      ],
      [
        'closeBatch',
        '/batches/close',
        { ...given, costNothing: false },
        { ...given, costNothing: false },
      ],
    ];
    const reading = ['clusters', 'bookedFrom', 'batchTimeline', 'viewBatch'];
    for (const [name] of steps) answers[name] = batch;
    for (const [call, path, sent, wanted] of steps) {
      asked = [];
      expect([call, (await ask(path, sent)).body]).toMatchObject([call, told]);
      expect(asked.filter(([name]) => !reading.includes(name))).toEqual([[call, caller, wanted]]);
    }
  });

  it('offers the pieces that could travel, in words of their own kind', async () => {
    answers['travelCandidates'] = [one];
    answers['crafts'] = [{ craft: one.craft, slug: 'sample-craft', name: 'Sample craft' }];
    answers['listings'] = [{ piece: one.piece, title: 'Sample bowl' }];
    expect((await ask('/batches/candidates', { batch: batchRef })).body).toEqual([
      {
        piece: one.piece,
        artisan: one.artisan,
        craftName: 'Sample craft',
        title: 'Sample bowl',
        weightG: 900,
      },
    ]);
    expect(callsTo('crafts')).toEqual([[{ includeSynthetic: true }]]);
  });

  it('lists batches with their cluster and their own count', async () => {
    const other = {
      ...batch,
      batch: mint('batch').displayId,
      clusterId: plain.id,
      state: 'closed' as const,
    };
    answers['batches'] = [batch, other];
    expect((await ask('/batches', { clusterId: valley.id })).body).toMatchObject([
      { clusterName: 'Sample valley', booked: 1 },
      { clusterName: 'Sample plain', booked: 0, state: 'closed' },
    ]);
    expect(callsTo('batches')).toEqual([[caller, valley.id]]);
    expect(callsTo('bookedFrom')).toEqual([[caller, [batchRef, other.batch]]]);
  });
});

describe('the calendar, the codes and the parcels (2.18, 2.20)', () => {
  it('shows each cluster its own days', async () => {
    const window = { closedFrom: '2027-01-04', closedTo: '2027-01-08' };
    const entered = {
      closure: newUuidV7(),
      clusterId: valley.id,
      ...window,
      reasonCode: 'CAL.SYNTHETIC_REASON',
      note: 'sample',
    };
    const closure: ClosureView = { ...entered, recordedBy: person.displayId, recordedAt: at };
    const departure = {
      departure: newUuidV7(),
      date: '2027-01-05',
      status: 'suppressed' as const,
      reasonCode: 'CAL.SYNTHETIC_REASON',
    };
    answers['calendar'] = (_caller: unknown, cluster: string) =>
      cluster === valley.id
        ? { closures: [closure], departures: [departure] }
        : { closures: [], departures: [] };
    expect((await ask('/calendar', null, 'GET')).body).toEqual([
      {
        cluster: valley,
        closures: [{ ...closure, recordedAt: at.toISOString() }],
        departures: [departure],
      },
      { cluster: plain, closures: [], departures: [] },
    ]);
    const changed = { closure: closure.closure, closedFrom: '2027-01-05', closedTo: '2027-01-06' };
    answers['recordClosure'] = closure;
    answers['changeClosure'] = closure;
    answers['removeClosure'] = null;
    expect((await ask('/calendar/close', entered)).status).toBe(204);
    expect((await ask('/calendar/change', changed)).status).toBe(204);
    expect((await ask('/calendar/open', { closure: closure.closure })).status).toBe(204);
    expect(callsTo('recordClosure')).toEqual([[caller, entered]]);
    expect(callsTo('changeClosure')).toEqual([[caller, changed]]);
    expect(callsTo('removeClosure')).toEqual([[caller, closure.closure]]);
  });

  it('gives each list its own codes, and says when they are a test account’s', async () => {
    answers['batchCodes'] = {
      batch: ['BATCH.A'],
      discrepancy: ['DISC.A'],
      shipment: ['SHIP.A'],
      synthetic: true,
    };
    answers['closureCodes'] = { reasons: ['CAL.A'], synthetic: true };
    answers['hubCodes'] = { resolutions: ['HUB.A'], synthetic: true };
    expect((await ask('/codes', null, 'GET')).body).toEqual({
      batch: ['BATCH.A'],
      discrepancy: ['DISC.A'],
      shipment: ['SHIP.A'],
      closure: ['CAL.A'],
      hub: ['HUB.A'],
      synthetic: true,
    });
  });

  it('shows a parcel whose it is and where it was seen, and ends the one asked for', async () => {
    const shipment = mint('shipment').displayId;
    const order = mint('corpord').displayId;
    const parcel: ConsignmentView = {
      consignment: newUuidV7(),
      owner: { kind: 'shipment', shipment },
      courier: 'SAMPLE',
      awb: 'SAMPLE-0001',
      destinationPincode: '560001',
      status: 'label_generated',
      reasonCode: null,
      dimensionsMm: { length: 350, width: 250, height: 200 },
      actualWeightG: 1400,
      volumetricWeightG: 3500,
      chargeableWeightG: 3500,
      freightMinor: '9900',
      labelledAt: at,
      handedOverAt: null,
      timeline: [leg],
    };
    const sent = {
      ...parcel,
      consignment: newUuidV7(),
      owner: { kind: 'corporate' as const, delivery: newUuidV7(), order },
      handedOverAt: later(2),
    };
    answers['recentParcels'] = [parcel, sent];
    expect((await ask('/shipments', null, 'GET')).body).toMatchObject([
      {
        owner: shipment,
        chargeableWeightG: 3500,
        labelledAt: at.toISOString(),
        handedOverAt: null,
        timeline: [{ status: 'dispatched', occurredAt: later(2).toISOString() }],
      },
      { owner: order, handedOverAt: later(2).toISOString() },
    ]);
    const ending = {
      consignment: parcel.consignment,
      ending: 'lost',
      reasonCode: 'SHIP.SYNTHETIC_REASON',
    };
    answers['endConsignment'] = { ...parcel, status: 'lost' };
    expect((await ask('/shipments/end', ending)).body).toMatchObject({ status: 'lost' });
    expect(callsTo('endConsignment')).toEqual([[caller, ending]]);
  });
});
