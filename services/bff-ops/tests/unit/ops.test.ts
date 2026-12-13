import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from '@jest/globals';
import {
  CLUSTER_RHYTHM,
  ContractRegistry,
  HUB_DESK,
  LOGISTICS_DESK,
  PIECE_TRAVEL,
  PROVENANCE_PAGE,
  STAFF,
  type BatchDetail,
  type BatchView,
  type BffRequest,
  type BrowserRequest,
  type HubContract,
  type HubExceptionView,
  type HubPieceView,
  type LogisticsContract,
  type ProvenancePageContract,
  type StaffContract,
  type TravelPiece,
} from '@kalakar/contracts';
import { opsOperations } from '@kalakar/contracts/ops';
import { newUuidV7 } from '@kalakar/ids';
import { REPO_ROOT, mint } from '@kalakar/testing';
import { PROBLEMS, opsProblem } from '../../src/problems.js';
import { opsBff } from '../../src/routes.js';

// The hub console's backend (task 2.17). The services are played by what they would answer; every
// piece, batch, cluster and person is invented.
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
const asked = (
  path: string,
  body: unknown,
  over: Partial<BffRequest> = {},
  method = 'POST',
): BffRequest => ({
  method,
  path,
  query: {},
  body,
  correlationId: 'req_synthetic',
  caller: { accountKind: 'staff', actor: person.displayId, onBehalfOf: null, sessionId: person.id },
  browser,
  ...over,
});

const HUB = newUuidV7();
const cluster = newUuidV7();
const piece = (over: Partial<TravelPiece> = {}): TravelPiece => ({
  piece: mint('piece').displayId,
  artisan: mint('artisan').displayId,
  craft: mint('craft').displayId,
  clusterId: cluster,
  state: 'documented',
  location: 'in_transit_inbound',
  stockPosture: 'hub_held',
  weightG: 900,
  verificationRef: null,
  isSynthetic: true,
  ...over,
});
const at = new Date('2026-12-01T04:30:00.000Z');
const later = (hours: number) => new Date(at.getTime() + hours * 3_600_000);
const held = (of: TravelPiece, next: HubPieceView['next']): HubPieceView => ({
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
  next,
});
const batchOf = (state: BatchView['state'], lineCount: number): BatchView => ({
  batch: mint('batch').displayId,
  clusterId: cluster,
  departure: newUuidV7(),
  departureDate: '2027-01-05',
  state,
  reasonCode: null,
  transportMode: 'bus_parcel',
  carrierNote: 'Sample bus',
  lineCount,
  openDiscrepancies: 0,
  freightMinor: '0',
  sealedAt: null,
  dispatchedAt: null,
  arrivedAt: null,
  reconciledAt: null,
  closedAt: null,
});
const exceptionDue = (dueAt: Date): HubExceptionView => ({
  exception: newUuidV7(),
  hub: HUB,
  kind: 'unscannable_tag',
  subject: 'x',
  reasonCode: 'HUB.UNSCANNABLE_TAG',
  detail: 'sample',
  owner: person.displayId,
  dueAt,
  status: 'open',
  resolutionReason: null,
  resolvedBy: null,
  resolvedAt: null,
  raisedAt: later(-30),
});

/** A hub with these pieces in it, these on the road, and these batches. */
function world(input: {
  readonly here: readonly [TravelPiece, HubPieceView['next']][];
  readonly away?: readonly TravelPiece[];
  readonly batches?: readonly (BatchView & { readonly pieces?: readonly string[] })[];
  readonly tags?: Readonly<Record<string, string>>;
  readonly queue?: readonly HubExceptionView[];
}) {
  const pieces = [...input.here.map(([one]) => one), ...(input.away ?? [])];
  const views = new Map(input.here.map(([one, next]) => [one.piece, held(one, next)]));
  const contracts = new ContractRegistry();
  const unknown = (code: string) => Promise.reject(Object.assign(new Error(code), { code }));
  const hub: Partial<HubContract> = {
    viewPiece: (_caller, ref) => {
      const view = views.get(ref);
      if (view !== undefined) return Promise.resolve(view);
      return unknown(
        pieces.some(({ piece: one }) => one === ref) ? 'HUB.NOT_RECEIVED' : 'HUB.UNKNOWN_PIECE',
      );
    },
    floor: () => Promise.resolve([...views.values()]),
    exceptions: () => Promise.resolve(input.queue ?? []),
    bookedFrom: () => Promise.resolve([]),
    storyCard: () =>
      Promise.resolve({
        pdf: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
        reference: 'K7M2P9QX4R01',
        missing: ['maker', 'certificate_address'],
      }),
  };
  const batches = input.batches ?? [];
  const lineIds = Array.from({ length: 10 }, () => newUuidV7());
  const logistics: Partial<LogisticsContract> = {
    batches: () => Promise.resolve(batches),
    viewBatch: (_caller, ref) => {
      const found = batches.find(({ batch }) => batch === ref);
      if (found === undefined) return unknown('LOGISTICS.UNKNOWN_BATCH');
      return Promise.resolve({
        ...found,
        lines: (found.pieces ?? []).map((one, index) => ({
          line: lineIds[index] ?? newUuidV7(),
          piece: one,
        })),
        discrepancies: [],
        freight: [],
      } as unknown as BatchDetail);
    },
  };
  const provenance: Partial<ProvenancePageContract> = {
    verify: (typed) => {
      const ref = input.tags?.[typed.replace(/[^0-9A-Z]/gi, '').toUpperCase()];
      return Promise.resolve(ref === undefined ? null : ({ piece: ref } as never));
    },
  };
  contracts.bind(HUB_DESK, hub as HubContract);
  contracts.bind(LOGISTICS_DESK, logistics as LogisticsContract);
  contracts.bind(PROVENANCE_PAGE, provenance as ProvenancePageContract);
  contracts.bind(PIECE_TRAVEL, {
    pieces: (refs) => Promise.resolve(pieces.filter(({ piece: one }) => refs.includes(one))),
    inVillage: () => Promise.resolve([]),
  });
  contracts.bind(CLUSTER_RHYTHM, {
    clusters: () =>
      Promise.resolve([{ id: cluster, name: 'Sample valley', batchWeekday: 2, active: true }]),
  });
  contracts.bind(STAFF, {
    consoleSession: () => Promise.resolve({ isSynthetic: true }),
  } as unknown as StaffContract);
  // Catalogue is left out: the console then names crafts and pieces by their IDs.
  return opsBff(contracts);
}

describe('the hub console’s door (2.17)', () => {
  const bff = world({ here: [] });

  it('has a route for every operation of its contract, each for staff but signing in', async () => {
    for (const [id, operation] of Object.entries(opsOperations)) {
      const response = await bff.handle(
        asked(operation.path, null, { caller: null }, operation.method),
      );
      expect([id, response.status]).not.toEqual([id, 404]);
      if (!['signIn', 'refresh'].includes(id)) {
        expect([id, response.body]).toMatchObject([id, { code: 'OPS.STAFF_REQUIRED' }]);
      }
    }
    expect(await bff.handle(asked('/nothing', null))).toMatchObject({ status: 404 });
  });

  it('takes a change only with the hub console’s own mark, never the admin console’s', async () => {
    const admins = { ...browser, adminRequest: true, opsRequest: false };
    expect(await bff.handle(asked('/scan', { code: 'X' }, { browser: admins }))).toMatchObject({
      status: 403,
      body: { code: 'OPS.ORIGIN_REFUSED' },
    });
    expect(await bff.handle(asked('/scan', { code: '' }))).toMatchObject({
      status: 400,
      body: { code: 'OPS.BAD_INPUT' },
    });
  });

  it('keeps its session under its own names, apart from the admin console’s', () => {
    expect(bff.accessCookie).toBe('__Secure-kalakar-ops-access');
    expect(bff.isPublic('POST', '/auth/sign-in')).toBe(true);
    expect(bff.isPublic('POST', '/scan')).toBe(false);
  });
});

describe('words for every refusal', () => {
  it('has words for each code the hub and Logistics can refuse with', () => {
    const codes = new Set<string>();
    const walk = (folder: string) => {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        const file = path.join(folder, entry.name);
        if (entry.isDirectory()) walk(file);
        else if (file.endsWith('.ts')) {
          for (const [, code] of readFileSync(file, 'utf8').matchAll(
            /'((?:HUB|LOGISTICS)\.[A-Z_]+)'/g,
          )) {
            if (code !== undefined) codes.add(code);
          }
        }
      }
    };
    walk(path.join(REPO_ROOT, 'services/hub-ops/src'));
    walk(path.join(REPO_ROOT, 'services/logistics/src'));
    expect(codes.size).toBeGreaterThan(60);
    expect([...codes].filter((code) => PROBLEMS[code] === undefined)).toEqual([]);
  });

  it('tells every refusal as the person’s to act on, never as a fault of ours', () => {
    const statuses = Object.entries(PROBLEMS).map(([code, [status]]) => [code, status] as const);
    expect(
      statuses.filter(([, status]) => !(status >= 400 && status < 500) && status !== 503),
    ).toEqual([]);
    expect(PROBLEMS['HUB.OWN_EXCEPTION']?.[0]).toBe(403);
    expect(PROBLEMS['LOGISTICS.OWN_DISCREPANCY']?.[0]).toBe(403);
  });

  it('turns a refusal into words, and leaves a fault of ours for the log', () => {
    const refused = Object.assign(new Error('x'), { code: 'HUB.BIN_FULL' });
    expect(opsProblem(refused)).toEqual({
      status: 409,
      body: { status: 409, title: 'That bin is full', code: 'HUB.BIN_FULL' },
    });
    expect(
      opsProblem(Object.assign(new Error('x'), { code: 'HUB.SOMETHING_NEW' })),
    ).toBeUndefined();
    expect(opsProblem(new Error('x'))).toBeUndefined();
  });
});

describe('a scan (2.19)', () => {
  const onRoad = piece();
  const inHub = piece({ location: 'at_hub' });
  const arrived = { ...batchOf('arrived', 1), pieces: [onRoad.piece] };
  const bff = world({
    here: [[inHub, 'inspect']],
    away: [onRoad],
    batches: [batchOf('in_transit', 3), arrived],
    tags: { K7M2P9QX4R01: inHub.piece },
  });
  const scan = async (code: string) => (await bff.handle(asked('/scan', { code }))).body;

  it('opens a piece by its tag however it was typed, or by its ID', async () => {
    expect(await scan('k7m2-p9qx-4r01')).toMatchObject({
      piece: inHub.piece,
      craft: inHub.craft,
      craftName: null,
      clusterName: 'Sample valley',
      state: 'documented',
      location: 'at_hub',
      held: { next: 'inspect', receivedAt: at.toISOString() },
      expected: null,
    });
    expect(await scan(inHub.piece)).toMatchObject({ piece: inHub.piece });
  });

  it('says which arrived batch expects a piece not yet booked in', async () => {
    expect(await scan(onRoad.piece)).toMatchObject({
      piece: onRoad.piece,
      held: null,
      expected: { batch: arrived.batch, line: expect.any(String) as unknown },
    });
  });

  it('answers no piece for a tag or an ID nobody has', async () => {
    expect((await bff.handle(asked('/scan', { code: 'K000-0000-0000' }))).status).toBe(204);
    expect((await bff.handle(asked('/scan', { code: mint('piece').displayId }))).status).toBe(204);
    expect(await bff.handle(asked('/piece', { piece: mint('piece').displayId }))).toMatchObject({
      status: 404,
      body: { code: 'HUB.UNKNOWN_PIECE' },
    });
  });
});

describe('today, and the card (2.17, 2.13)', () => {
  it('counts what waits, and what is overdue', async () => {
    const bff = world({
      here: [
        [piece(), 'inspect'],
        [piece(), 'inspect'],
        [piece(), 'pack'],
        [piece(), 'dispatch'],
        [piece(), 'rework'],
      ],
      batches: [batchOf('arrived', 4), batchOf('in_transit', 2), batchOf('closed', 9)],
      queue: [exceptionDue(later(-2)), exceptionDue(new Date(Date.now() + 3_600_000))],
    });
    const { status, body } = await bff.handle(asked('/today', { hub: newUuidV7() }));
    expect(status).toBe(200);
    expect(body).toMatchObject({
      waiting: { intake: 4, inspect: 2, rework: 1, pack: 1, dispatch: 1 },
      oldestInspect: at.toISOString(),
      exceptions: { open: 2, overdue: 1, oldest: later(-30).toISOString() },
    });
    expect((body as { batches: unknown[] }).batches).toHaveLength(2);
  });

  it('sends the story card as a PDF, saying what it had to leave out', async () => {
    const bff = world({ here: [] });
    const response = await bff.handle(
      asked('/pieces/story-card', { piece: mint('piece').displayId }),
    );
    expect(response).toMatchObject({
      status: 200,
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': 'inline; filename="kalakar-K7M2P9QX4R01.pdf"',
        'x-kalakar-missing': 'maker,certificate_address',
      },
    });
    expect(response.body).toBeInstanceOf(Uint8Array);
  });
});
