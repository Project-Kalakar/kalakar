import { describe, expect, it } from '@jest/globals';
import {
  ContractRegistry,
  PIECE_DESK,
  type BffRequest,
  type PieceContract,
} from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import { adminBff } from '../../src/routes.js';

// Pieces in the console (checklist 1.36): each route asks SVC-03 exactly what was sent, and answers
// in the wire form. The objects here are invented.
const person = mint('user');
const signedIn = (path: string, body: unknown): BffRequest => ({
  method: 'POST',
  path,
  query: {},
  body,
  correlationId: 'synthetic-correlation',
  caller: { accountKind: 'staff', actor: person.displayId, onBehalfOf: null, sessionId: person.id },
  browser: {
    adminRequest: true,
    fetchSite: 'same-origin',
    host: 'localhost:4318',
    origin: 'http://localhost:4318',
    cookie: undefined,
    ip: null,
    userAgent: null,
  },
});

const artisan = mint('artisan').displayId;
const craft = mint('craft').displayId;
const piece = mint('piece').displayId;
const pieceId = mint('piece').id;
const uuid = mint('artisan').id;
const created = new Date('2026-12-10T10:00:00Z');
const moved = new Date('2026-12-10T11:00:00Z');
const changed = new Date('2026-12-10T12:00:00Z');
const view = {
  piece,
  artisan,
  craft,
  clusterId: uuid,
  state: 'draft',
  stateChangedAt: changed,
  location: 'with_artisan',
  locationChangedAt: moved,
  stockPosture: 'hub_held',
  holdRule: 'fragile',
  holdRulesVersion: 1,
  dimensionsMm: { length: 3, width: 2, height: 1 },
  weightG: 40,
  verificationRef: 'CQ31REXGRJ15',
  primaryAsset: null,
  shopPriceMinor: '250000',
  pricingVersion: 'pricing.bands@1',
  agreedPayoutMinor: '120000',
  tag: { tagId: uuid, seq: 1, printedAt: moved, printedBy: person.displayId },
  createdAt: created,
};
const rules = { inForce: { version: 1, since: created }, proposable: null };
const report = {
  reportId: uuid,
  seq: 1,
  ready: true,
  reasonCode: null,
  actor: person.displayId,
  onBehalfOf: artisan,
  confidence: 'reported',
  occurredAt: moved,
  deviceOccurredAt: changed,
  clockOffsetMs: 3_600_000,
};
const note = {
  noteId: uuid,
  seq: 1,
  type: 'natural_variation',
  severity: 'none',
  reasonCode: 'COND.SYNTHETIC_CODE',
  asset: null,
  supersedes: null,
  superseded: false,
  recordedBy: person.displayId,
  occurredAt: changed,
};
const noteInput = {
  piece,
  noteId: uuid,
  type: 'damage',
  severity: 'minor',
  reasonCode: 'COND.SYNTHETIC_CODE',
  asset: mint('asset').displayId,
  supersedes: null,
};

const calls: { method: string; args: unknown[] }[] = [];
const answers: Readonly<Record<string, unknown>> = {
  holdRules: rules,
  requestHoldRules: { requestId: uuid, expiresAt: created },
  activateHoldRules: rules,
  createPiece: view,
  listPieces: [view],
  viewPiece: view,
  printTag: view,
  reprintTag: view,
  tagCodes: { reasons: ['TAG.SYNTHETIC_REASON'], synthetic: true },
  reportReady: report,
  listReadyReports: [report],
  recordConditionNote: note,
  listConditionNotes: [note],
  evidenceCodes: {
    condition: ['COND.SYNTHETIC_CODE'],
    notReady: [],
    retirement: ['PIECE.SYNTHETIC_WITHDRAWAL'],
    synthetic: true,
  },
  completeDocumentation: view,
  setPrice: view,
  retirePiece: view,
};
const contracts = new ContractRegistry();
contracts.bind(
  PIECE_DESK,
  new Proxy(
    {},
    {
      get:
        (_target, method: string) =>
        (_caller: unknown, ...args: unknown[]) => {
          calls.push({ method, args });
          return Promise.resolve(answers[method]);
        },
    },
  ) as PieceContract,
);
const bff = adminBff(contracts);
const ask = async (path: string, body: unknown) => {
  calls.length = 0;
  return bff.handle(signedIn(path, body));
};
const wireView = {
  ...view,
  stateChangedAt: changed.toISOString(),
  locationChangedAt: moved.toISOString(),
  tag: { ...view.tag, printedAt: moved.toISOString() },
  createdAt: created.toISOString(),
};
const input = {
  pieceId,
  artisan,
  craft,
  stockPosture: 'hub_held',
  holdRules: ['proven_seller', 'fragile'],
  dimensionsMm: { length: 3, width: 2, height: 1 },
  weightG: 40,
};

describe('each piece route', () => {
  it.each<[string, unknown, string, unknown[]]>([
    ['/pieces/hold-rules', null, 'holdRules', []],
    [
      '/pieces/hold-rules/request',
      { justification: '  A synthetic reason  ' },
      'requestHoldRules',
      ['A synthetic reason'],
    ],
    ['/pieces/hold-rules/activate', { approvalId: uuid }, 'activateHoldRules', [uuid]],
    ['/pieces/create', input, 'createPiece', [input]],
    ['/pieces/list', { artisan }, 'listPieces', [artisan]],
    ['/pieces/view', { piece }, 'viewPiece', [piece]],
    ['/pieces/tags/print', { piece, tagId: uuid }, 'printTag', [{ piece, tagId: uuid }]],
    [
      '/pieces/tags/reprint',
      { piece, tagId: uuid, ending: 'damaged', reasonCode: 'TAG.SYNTHETIC_REASON' },
      'reprintTag',
      [{ piece, tagId: uuid, ending: 'damaged', reasonCode: 'TAG.SYNTHETIC_REASON' }],
    ],
    ['/pieces/tags/codes', null, 'tagCodes', []],
    [
      '/pieces/ready/report',
      {
        piece,
        reportId: uuid,
        ready: true,
        reasonCode: null,
        device: { occurredAt: changed.toISOString(), clockAt: moved.toISOString() },
      },
      'reportReady',
      [
        {
          piece,
          reportId: uuid,
          ready: true,
          reasonCode: null,
          device: { occurredAt: changed, clockAt: moved },
        },
      ],
    ],
    ['/pieces/ready/list', { piece }, 'listReadyReports', [piece]],
    ['/pieces/condition/record', noteInput, 'recordConditionNote', [noteInput]],
    ['/pieces/condition/list', { piece }, 'listConditionNotes', [piece]],
    ['/pieces/evidence/codes', null, 'evidenceCodes', []],
    ['/pieces/documented', { piece }, 'completeDocumentation', [piece]],
    [
      '/pieces/price',
      { piece, priceMinor: '250000' },
      'setPrice',
      [{ piece, priceMinor: '250000' }],
    ],
    [
      '/pieces/retire',
      { piece, reasonCode: 'PIECE.SYNTHETIC_WITHDRAWAL' },
      'retirePiece',
      [{ piece, reasonCode: 'PIECE.SYNTHETIC_WITHDRAWAL' }],
    ],
  ])('%s asks for exactly that', async (path, body, method, args) => {
    const response = await ask(path, body);
    expect(response.status).toBe(200);
    expect(calls).toEqual([{ method, args }]);
  });

  it('answers in the wire form, the two axes apart', async () => {
    expect((await ask('/pieces/create', input)).body).toEqual(wireView);
    expect((await ask('/pieces/list', { artisan })).body).toEqual([wireView]);
    expect((await ask('/pieces/view', { piece })).body).toEqual(wireView);
    expect((await ask('/pieces/tags/print', { piece, tagId: uuid })).body).toEqual(wireView);
    expect((await ask('/pieces/ready/list', { piece })).body).toEqual([
      {
        ...report,
        occurredAt: moved.toISOString(),
        deviceOccurredAt: changed.toISOString(),
      },
    ]);
    expect((await ask('/pieces/condition/record', noteInput)).body).toEqual({
      ...note,
      occurredAt: changed.toISOString(),
    });
    expect((await ask('/pieces/tags/codes', null)).body).toEqual({
      reasons: ['TAG.SYNTHETIC_REASON'],
      synthetic: true,
    });
    expect((await ask('/pieces/hold-rules', null)).body).toEqual({
      inForce: { version: 1, since: created.toISOString() },
      proposable: null,
    });
    expect(
      (await ask('/pieces/hold-rules/request', { justification: 'A synthetic reason' })).body,
    ).toEqual({
      requestId: uuid,
      expiresAt: created.toISOString(),
    });
  });

  it('refuses a body that is not what it takes, before anything is asked', async () => {
    for (const [path, body] of [
      ['/pieces/create', { ...input, stockPosture: 'made_to_order' }],
      ['/pieces/create', { ...input, holdRules: ['anything'] }],
      ['/pieces/create', { ...input, weightG: 0 }],
      ['/pieces/create', { ...input, dimensionsMm: { length: 1, width: 1 } }],
      ['/pieces/create', { ...input, pieceId: 'x' }],
      ['/pieces/hold-rules/request', { justification: 'short' }],
      ['/pieces/hold-rules/activate', { approvalId: 'x' }],
      ['/pieces/view', { piece: 'piece_x' }],
      ['/pieces/tags/print', { piece, tagId: 'x' }],
      ['/pieces/tags/reprint', { piece, tagId: uuid, ending: 'lost', reasonCode: 'TAG.X' }],
      ['/pieces/tags/reprint', { piece, tagId: uuid, ending: 'damaged', reasonCode: 'free text' }],
      [
        '/pieces/ready/report',
        { piece, reportId: uuid, ready: 'yes', reasonCode: null, device: null },
      ],
      ['/pieces/condition/record', { ...noteInput, type: 'scratch' }],
      ['/pieces/retire', { piece, reasonCode: 'withdrawn' }],
      ['/pieces/price', { piece, priceMinor: '2500.50' }],
      ['/pieces/price', { piece, priceMinor: '12345' }],
      ['/pieces/condition/record', { ...noteInput, asset: 'tok_x' }],
    ] as const) {
      expect((await ask(path, body)).status).toBe(400);
      expect(calls).toEqual([]);
    }
  });
});

describe('what SVC-03 refuses', () => {
  const refusing = async (code: string) => {
    const registry = new ContractRegistry();
    registry.bind(PIECE_DESK, {
      viewPiece: () => Promise.reject(Object.assign(new Error(code), { code })),
    } as unknown as PieceContract);
    return adminBff(registry).handle(signedIn('/pieces/view', { piece }));
  };

  it.each([
    ['PIECE.UNKNOWN', 404],
    ['PIECE.BAD_PIECE', 422],
    ['PIECE.CONFLICT', 409],
    ['PIECE.ARTISAN_NOT_ACTIVE', 409],
    ['PIECE.CRAFT_NOT_PRACTISED', 409],
    ['PIECE.HOLD_RULES_NOT_IN_FORCE', 409],
    ['PIECE.HOLD_RULE_REQUIRED', 422],
    ['PIECE.HOLD_RULE_WITHOUT_HOLD', 422],
    ['PIECE.HOLD_RULES_EXIST', 409],
    ['PIECE.HOLD_RULES_APPROVAL_REQUIRED', 403],
    ['PIECE.BAD_TAG', 422],
    ['PIECE.NO_REFERENCE_YET', 409],
    ['PIECE.TAG_LIVE', 409],
    ['PIECE.NO_TAG', 409],
    ['PIECE.TAG_CODE_UNKNOWN', 422],
    ['PIECE.TAG_CODE_OTHER_ENDING', 422],
    ['PIECE.BAD_REPORT', 422],
    ['PIECE.BAD_NOTE', 422],
    ['PIECE.NOT_VILLAGE_STOCK', 409],
    ['PIECE.NOT_WITH_ARTISAN', 409],
    ['PIECE.SKEW_EXCEEDED', 422],
    ['PIECE.VARIATION_IS_NOT_A_DEFECT', 422],
    ['PIECE.DAMAGE_NEEDS_PHOTO', 422],
    ['PIECE.PHOTO_NOT_OF_PIECE', 422],
    ['PIECE.PICTURES_OFF', 503],
    ['PIECE.UNKNOWN_NOTE', 404],
    ['PIECE.NOTE_SUPERSEDED', 409],
    ['PIECE.EVIDENCE_CODE_UNKNOWN', 422],
    ['PIECE.NO_PRIMARY_PHOTO', 409],
    ['PIECE.WRONG_STATE', 409],
    ['PIECE.BAD_RETIREMENT', 422],
  ])('is told in words: %s', async (code, status) => {
    const response = await refusing(code);
    expect(response).toMatchObject({ status, body: { status, code } });
    expect(JSON.stringify(response.body)).not.toMatch(/internal|undefined/);
  });

  // A fault of ours, not the person's: it goes to the log.
  it.each(['PIECE.NOT_SAVED', 'PIECE.HOLD_RULES_UNREADABLE', 'PIECE.REFERENCE_DIFFERS'])(
    'is not told when it is a fault of ours: %s',
    async (code) => {
      await expect(refusing(code)).rejects.toThrow(code);
    },
  );
});
