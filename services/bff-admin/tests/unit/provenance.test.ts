import { describe, expect, it } from '@jest/globals';
import {
  ContractRegistry,
  PROVENANCE_DESK,
  type BffRequest,
  type ProvenanceContract,
} from '@kalakar/contracts';
import { newUuidV7 } from '@kalakar/ids';
import { mint } from '@kalakar/testing';
import { adminBff } from '../../src/routes.js';

// Provenance in the console (checklist 1.40–1.44): each route asks SVC-04 exactly what was sent,
// and answers in the wire form. Every object and code here is invented.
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

const piece = mint('piece').displayId;
const craft = mint('craft').displayId;
const asset = mint('asset').displayId;
const registrationId = newUuidV7();
const claimId = newUuidV7();
const minted = new Date('2026-12-11T10:00:00Z');
const occurred = new Date('2026-12-11T10:00:01Z');
const recorded = new Date('2026-12-11T10:00:02Z');
const decided = new Date('2026-12-11T11:00:00Z');
const claim = {
  claim: claimId,
  piece,
  registration: registrationId,
  giName: 'Synthetic GI',
  seq: 2,
  decision: 'verified',
  basis: 'GI.SYNTHETIC_BASIS',
  claimedBy: person.displayId,
  verifiedBy: mint('user').displayId,
  reasonCode: null,
  supersedes: null,
  decidedAt: decided,
  occurredAt: decided,
};
const view = {
  artisan: mint('artisan').displayId,
  craft,
  piece,
  chain: mint('prov').displayId,
  verificationRef: 'CQ31REXGRJ15',
  mintedAt: minted,
  links: [
    {
      seq: 1,
      type: 'MakingRecorded',
      previousPrefix: null,
      entryPrefix: '0123456789',
      occurredAt: occurred,
      recordedAt: recorded,
      reasonCode: null,
      actor: person.displayId,
      onBehalfOf: null,
      confidence: 'confirmed',
      asset,
    },
  ],
  brokenAt: null,
  giClaims: [claim],
};
const registration = {
  registration: registrationId,
  registrationNumber: 'SYNTH-1',
  applicationNumber: 'SYNTH-A',
  giName: 'Synthetic GI',
  giClass: 24,
  goodsDescription: 'Synthetic goods',
  protectedScope: 'Synthetic scope',
  registeredProprietor: 'Synthetic proprietor',
  territory: 'Synthetic territory',
  journalNumber: 'SYNTH-J',
  craft,
  status: 'registered',
  registeredOn: '2020-01-01',
  validUntil: '2099-12-31',
};
const codes = { bases: ['GI.SYNTHETIC_BASIS'], refusals: [], withdrawals: [], synthetic: true };
const newRegistration = Object.fromEntries(
  Object.entries(registration).filter(([key]) => key !== 'status'),
);
const change = {
  registration: registrationId,
  status: 'lapsed',
  journalNumber: 'SYNTH-J',
  validUntil: '2099-12-31',
};
const claimEntry = {
  claim: claimId,
  piece,
  registration: registrationId,
  basis: 'GI.SYNTHETIC_BASIS',
};
const decision = {
  decisionId: newUuidV7(),
  claim: claimId,
  decision: 'verified',
  reasonCode: null,
};
const withdrawal = {
  withdrawalId: newUuidV7(),
  claim: claimId,
  reasonCode: 'GI.SYNTHETIC_WITHDRAWAL',
};

const calls: { method: string; args: unknown[] }[] = [];
const answers: Readonly<Record<string, unknown>> = {
  viewProvenance: view,
  listGiRegistrations: [registration],
  recordGiRegistration: registration,
  changeGiRegistration: registration,
  giCodes: codes,
  claimGi: claim,
  decideGiClaim: claim,
  withdrawGiClaim: claim,
  listGiClaimsAwaiting: [claim],
  listGiClaims: [claim],
};
const contracts = new ContractRegistry();
contracts.bind(
  PROVENANCE_DESK,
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
  ) as ProvenanceContract,
);
const bff = adminBff(contracts);
const ask = async (path: string, body: unknown) => {
  calls.length = 0;
  return bff.handle(signedIn(path, body));
};
const wireClaim = { ...claim, decidedAt: decided.toISOString(), occurredAt: decided.toISOString() };

describe('each provenance route', () => {
  it.each<[string, unknown, string, unknown[]]>([
    ['/provenance/view', { piece }, 'viewProvenance', [piece]],
    [
      '/provenance/view',
      { verificationRef: 'cq31-rexg-rj15' },
      'viewProvenance',
      ['cq31-rexg-rj15'],
    ],
    ['/provenance/gi/claims', null, 'listGiClaims', []],
    ['/provenance/gi/registrations', null, 'listGiRegistrations', []],
    [
      '/provenance/gi/registrations/record',
      newRegistration,
      'recordGiRegistration',
      [newRegistration],
    ],
    ['/provenance/gi/registrations/change', change, 'changeGiRegistration', [change]],
    ['/provenance/gi/codes', null, 'giCodes', []],
    ['/provenance/gi/claims/claim', claimEntry, 'claimGi', [claimEntry]],
    ['/provenance/gi/claims/decide', decision, 'decideGiClaim', [decision]],
    ['/provenance/gi/claims/withdraw', withdrawal, 'withdrawGiClaim', [withdrawal]],
    ['/provenance/gi/claims/awaiting', null, 'listGiClaimsAwaiting', []],
  ])('%s asks for exactly that', async (path, body, method, args) => {
    const response = await ask(path, body);
    expect(response.status).toBe(200);
    expect(calls).toEqual([{ method, args }]);
  });

  it('answers in the wire form', async () => {
    expect((await ask('/provenance/view', { piece })).body).toEqual({
      ...view,
      checkedAt: expect.stringMatching(/^\d{4}-.*Z$/) as unknown,
      mintedAt: minted.toISOString(),
      links: [
        {
          ...view.links[0],
          occurredAt: occurred.toISOString(),
          recordedAt: recorded.toISOString(),
        },
      ],
      giClaims: [wireClaim],
    });
    expect((await ask('/provenance/gi/claims', null)).body).toEqual([wireClaim]);
    expect((await ask('/provenance/gi/claims/awaiting', null)).body).toEqual([wireClaim]);
    expect((await ask('/provenance/gi/claims/claim', claimEntry)).body).toEqual(wireClaim);
    expect((await ask('/provenance/gi/codes', null)).body).toEqual(codes);
    expect((await ask('/provenance/gi/registrations', null)).body).toEqual([registration]);
  });

  it('refuses a body that is not what it takes, before anything is asked', async () => {
    for (const [path, body] of [
      ['/provenance/view', { piece: 'piece_x' }],
      ['/provenance/view', { piece, verificationRef: 'CQ31REXGRJ15' }],
      ['/provenance/view', { verificationRef: 'piece_invalid' }],
      ['/provenance/view', { verificationRef: 'A'.repeat(41) }],
      ['/provenance/gi/registrations/record', { ...newRegistration, giClass: 46 }],
      ['/provenance/gi/registrations/record', { ...newRegistration, protectedScope: '  ' }],
      ['/provenance/gi/registrations/record', { ...newRegistration, registeredOn: '1 Jan 2020' }],
      ['/provenance/gi/registrations/change', { ...change, status: 'expired' }],
      ['/provenance/gi/claims/claim', { ...claimEntry, basis: 'free text' }],
      ['/provenance/gi/claims/decide', { ...decision, decision: 'claimed' }],
      ['/provenance/gi/claims/withdraw', { ...withdrawal, reasonCode: null }],
    ] as const) {
      expect([path, (await ask(path, body)).status]).toEqual([path, 400]);
      expect(calls).toEqual([]);
    }
  });
});

describe('what SVC-04 refuses', () => {
  const refusing = async (code: string) => {
    const registry = new ContractRegistry();
    registry.bind(PROVENANCE_DESK, {
      viewProvenance: () => Promise.reject(Object.assign(new Error(code), { code })),
    } as unknown as ProvenanceContract);
    return adminBff(registry).handle(signedIn('/provenance/view', { piece }));
  };

  it.each([
    ['PROVENANCE.UNKNOWN_PIECE', 404],
    ['PROVENANCE.NOT_YET', 409],
    ['PROVENANCE.BAD_REGISTRATION', 422],
    ['PROVENANCE.CHAIN_BROKEN', 409],
    ['PROVENANCE.CONFLICT', 409],
    ['PROVENANCE.GI_NUMBER_TAKEN', 409],
    ['PROVENANCE.UNKNOWN_REGISTRATION', 404],
    ['PROVENANCE.GI_REMOVED', 409],
    ['PROVENANCE.BAD_CLAIM', 422],
    ['PROVENANCE.BAD_DECISION', 422],
    ['PROVENANCE.GI_CODE_UNKNOWN', 422],
    ['PROVENANCE.GI_NOT_IN_FORCE', 409],
    ['PROVENANCE.GI_OTHER_CRAFT', 409],
    ['PROVENANCE.GI_CLAIMED', 409],
    ['PROVENANCE.GI_VERIFIED', 409],
    ['PROVENANCE.GI_VERIFIED_ONCE', 409],
    ['PROVENANCE.UNKNOWN_CLAIM', 404],
    ['PROVENANCE.SAME_PERSON', 403],
    ['PROVENANCE.GI_DECIDED', 409],
    ['PROVENANCE.GI_NOT_VERIFIED', 409],
  ])('is told in words: %s', async (code, status) => {
    const response = await refusing(code);
    expect(response).toMatchObject({ status, body: { status, code } });
    expect(JSON.stringify(response.body)).not.toMatch(/internal|undefined/);
  });

  // A fault of ours, not the person's: it goes to the log.
  it.each(['PROVENANCE.NOT_SAVED', 'PROVENANCE.UNKNOWN_TYPE', 'PROVENANCE.DEVICE_TIME'])(
    'is not told when it is a fault of ours: %s',
    async (code) => {
      await expect(refusing(code)).rejects.toThrow(code);
    },
  );
});
