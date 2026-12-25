import { describe, expect, it } from '@jest/globals';
import {
  ARTISAN_DESK,
  STAFF,
  type StaffContract,
  ContractRegistry,
  PRIVACY_DESK,
  type ArtisanContract,
  type BffRequest,
} from '@kalakar/contracts';
import { INR, fromMinor } from '@kalakar/money';
import { Personal, type PrivacyDesk } from '@kalakar/privacy';
import { mint } from '@kalakar/testing';
import { adminBff } from '../../src/routes.js';

// Artisans in the console (checklist 1.74): each route asks SVC-02 exactly what was sent, and
// answers in the wire form. The people and values here are invented.
const person = mint('user');
const signedIn = (path: string, body: unknown, method = 'POST'): BffRequest => ({
  method,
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
const clusterId = mint('artisan').id;
const applicantId = mint('artisan').id;
const uuid = mint('artisan').id;
const instant = new Date('2026-12-06T10:00:00Z');
/** The visit is a different moment from the registration, so the two cannot be swapped unseen. */
const visited = new Date('2026-12-02T08:15:00Z');
const reasonCode = 'ARTISAN.SYNTHETIC';
const wireTerms = {
  artisan,
  craft,
  rateId: uuid,
  rate: { minor: '80000', currency: 'INR' },
  traderBenchmark: { minor: '60000', currency: 'INR' },
  agreementId: null,
  effectiveFrom: '2026-12-01',
  effectiveTo: null,
  reasonCode: null,
};
const terms = {
  ...wireTerms,
  rate: fromMinor(80000n, INR),
  traderBenchmark: fromMinor(60000n, INR),
};
const rate = {
  ...terms,
  sequence: 2,
  changeKind: 'decrease',
  approvedBy: mint('user').displayId,
};

/** What SVC-02 was asked, after the caller, and what it answers. */
const calls: { method: string; args: unknown[] }[] = [];
const answers: Readonly<Record<string, unknown>> = {
  listClusters: [
    {
      id: clusterId,
      code: 'TEST',
      name: 'Synthetic cluster',
      stateCode: 'HP',
      district: 'Synthetic district',
      batchWeekday: 3,
      status: 'active',
      statusReasonCode: null,
      openedAt: '2026-12-01',
    },
  ],
  listApplicants: [
    {
      visitedByCaller: true,
      applicantId,
      clusterId,
      craft,
      state: 'visited',
      registeredAt: instant,
      visitedAt: visited,
    },
    {
      visitedByCaller: false,
      applicantId: uuid,
      clusterId,
      craft,
      state: 'visited',
      registeredAt: instant,
      visitedAt: visited,
    },
  ],
  approveApplicant: artisan,
  captureFieldApplicant: {
    applicantId,
    clusterId,
    craft,
    state: 'visited',
    registeredAt: instant,
    visitedAt: visited,
  },
  listArtisans: [
    { artisan, status: 'active', statusReasonCode: null, primaryCraft: craft, verifiedAt: instant },
  ],
  viewArtisan: {
    artisan,
    status: 'paused',
    statusReasonCode: reasonCode,
    primaryCraft: null,
    verifiedAt: instant,
    clusterId,
    publicProfile: { displayName: 'Synthetic Workshop', village: null, story: null },
  },
  listCrafts: [{ craft, isPrimary: true, yearsInCraft: 4, retiredAt: instant }],
  setCraft: { craft, isPrimary: false, yearsInCraft: null, retiredAt: null },
  listAgreements: [
    {
      artisan,
      agreementId: uuid,
      version: 1,
      templateVersion: 'synthetic.v1',
      locale: 'hi-IN',
      documentHash: 'ab'.repeat(32),
      // A scan's place is SVC-02's alone: even if it came, it would not be passed on.
      documentRef: 's3://synthetic-bucket/agreements/one.pdf',
      signedForm: 'paper',
      explainedVerbally: true,
      copiesLeftWithArtisan: 1,
      status: 'active',
      signedAt: instant,
    },
  ],
  listConsentReferences: [
    {
      purpose: 'platform_display',
      decision: 'granted',
      noticeVersion: 1,
      consentSeq: 3,
      decidedAt: instant,
    },
  ],
  recordConsent: { decision: 'withdrawn', noticeVersion: 1, consentSeq: 4 },
  listPayoutRates: [rate],
  recordPayoutRate: rate,
  requestPayoutDecrease: { requestId: uuid, expiresAt: instant },
  applicantContact: {
    fullName: Personal.of('Synthetic Applicant'),
    phone: Personal.of('+910000000001'),
  },
  prepareAgreementScan: {
    uploadUrl: 'http://127.0.0.1:9000/synthetic-bucket/agreements/one?signed',
    expiresAt: instant,
  },
  recordAgreement: {
    artisan,
    agreementId: uuid,
    version: 2,
    templateVersion: 'synthetic.v1',
    locale: 'hi-IN',
    documentHash: 'cd'.repeat(32),
    documentRef: 's3://synthetic-bucket/agreements/one',
    signedForm: 'paper',
    explainedVerbally: true,
    copiesLeftWithArtisan: 2,
    status: 'active',
    signedAt: visited,
  },
  fieldKit: {
    clusterId,
    clusterName: 'Synthetic cluster',
    visitor: person.displayId,
    publicKey: { kty: 'EC', crv: 'P-256', x: 'x'.repeat(43), y: 'y'.repeat(43) },
    keyId: 'k'.repeat(16),
    issuedAt: instant,
    expiresAt: visited,
  },
  captureSealedApplicant: {
    applicantId,
    clusterId,
    craft,
    state: 'visited',
    registeredAt: instant,
    visitedAt: visited,
  },
  openAgreementScan: {
    url: 'http://127.0.0.1:9000/synthetic-bucket/agreements/one?opened',
    expiresAt: instant,
  },
  // The name the vault has erased is shown as nothing.
  artisanContact: { fullName: null, phone: Personal.of('+910000000002') },
};
const contracts = new ContractRegistry();
contracts.bind(
  ARTISAN_DESK,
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
  ) as ArtisanContract,
);
const bff = adminBff(contracts);
const ask = async (path: string, body: unknown, method = 'POST') => {
  calls.length = 0;
  return bff.handle(signedIn(path, body, method));
};

it('checks a fresh code before changing a switch and keeps it out of Artisan', async () => {
  const registry = new ContractRegistry();
  const path = '/switches/artisan-self-registration';
  const callsMade: unknown[] = [];
  const expectedAt = '2026-12-25T10:00:00.123456Z';
  const initial = { engaged: false, changedAt: expectedAt, changedBy: 'seed:DM-05', reason: null };
  const change = { engaged: true, expectedAt, reason: 'Synthetic test' };
  const result = {
    engaged: true,
    reason: change.reason,
    changedAt: '2026-12-25T10:00:01.123456Z',
    changedBy: person.displayId,
  };
  const until = new Date('2026-12-25T10:10:00Z');
  const desk: Pick<ArtisanContract, 'registrationSwitch' | 'setRegistrationSwitch'> = {
    registrationSwitch: () => Promise.resolve(initial),
    setRegistrationSwitch: (who, input) => {
      callsMade.push(['change', who.actor, input]);
      return Promise.resolve(result);
    },
  };
  const staff: Pick<StaffContract, 'stepUp'> = {
    stepUp: (who, input) => {
      callsMade.push(['verify', who.actor, input]);
      if (input.code !== '123456')
        return Promise.reject(
          Object.assign(new Error('AUTH.WRONG_CODE'), { code: 'AUTH.WRONG_CODE' }),
        );
      return Promise.resolve({ elevatedUntil: until });
    },
  };
  registry.bind(ARTISAN_DESK, desk as ArtisanContract);
  registry.bind(STAFF, staff as StaffContract);
  const bff = adminBff(registry);
  expect((await bff.handle(signedIn(path, null))).body).toEqual(initial);
  const submit = (body: unknown) => bff.handle(signedIn(path + '/change', body));
  for (const body of [
    change,
    { ...change, code: '123456', reason: '    ' },
    { ...change, code: '123456', expectedAt: null },
  ]) {
    expect((await submit(body)).status).toBe(400);
  }
  expect(callsMade).toEqual([]);
  expect((await submit({ ...change, code: '000000' })).status).not.toBe(200);
  expect((await submit({ ...change, code: '123456' })).body).toEqual({
    result,
    elevatedUntil: until.toISOString(),
  });
  expect(callsMade).toEqual([
    ['verify', person.displayId, { code: '000000', permission: 'system.flags.edit' }],
    ['verify', person.displayId, { code: '123456', permission: 'system.flags.edit' }],
    ['change', person.displayId, change],
  ]);
});

describe('each artisan route', () => {
  it.each<[string, object | null, string, unknown[]]>([
    ['/artisans/applicants', { clusterId }, 'listApplicants', [clusterId]],
    [
      '/artisans/applicants/approve',
      { applicantId, village: '  Synthetic village ' },
      'approveApplicant',
      [{ applicantId, village: 'Synthetic village' }],
    ],
    [
      '/artisans/applicants/reject',
      { applicantId, reasonCode },
      'rejectApplicant',
      [{ applicantId, reasonCode }],
    ],
    ['/artisans/applicants/contact', { applicantId }, 'applicantContact', [applicantId]],
    ['/artisans/contact', { artisan }, 'artisanContact', [artisan]],
    ['/artisans/list', { clusterId }, 'listArtisans', [clusterId]],
    ['/artisans/view', { artisan }, 'viewArtisan', [artisan]],
    ['/artisans/crafts', { artisan }, 'listCrafts', [artisan]],
    [
      '/artisans/crafts/set',
      { artisan, craft, yearsInCraft: null, makePrimary: false },
      'setCraft',
      [{ artisan, craft, yearsInCraft: null, makePrimary: false }],
    ],
    ['/artisans/agreements', { artisan }, 'listAgreements', [artisan]],
    [
      '/artisans/agreements/scan-upload',
      { artisan, agreementId: uuid, contentType: 'application/pdf', bytes: 2048 },
      'prepareAgreementScan',
      [{ artisan, agreementId: uuid, contentType: 'application/pdf', bytes: 2048 }],
    ],
    [
      '/artisans/agreements/scan-open',
      { artisan, agreementId: uuid },
      'openAgreementScan',
      [{ artisan, agreementId: uuid }],
    ],
    ['/artisans/consents', { artisan }, 'listConsentReferences', [artisan]],
    [
      '/artisans/consents/record',
      {
        artisan,
        purpose: 'platform_display',
        decision: 'withdrawn',
        locale: 'hi-IN',
        channel: 'field_paper',
        evidenceRef: ' Scan 12 ',
        reasonCode,
        occurredAt: '2026-12-05T09:30:00Z',
      },
      'recordConsent',
      [
        {
          artisan,
          purpose: 'platform_display',
          decision: 'withdrawn',
          locale: 'hi-IN',
          channel: 'field_paper',
          evidenceRef: 'Scan 12',
          reasonCode,
          occurredAt: new Date('2026-12-05T09:30:00Z'),
        },
      ],
    ],
    [
      '/artisans/consents/record',
      {
        artisan,
        purpose: 'likeness',
        decision: 'granted',
        locale: 'en-IN',
        channel: 'admin_console',
      },
      'recordConsent',
      [
        {
          artisan,
          purpose: 'likeness',
          decision: 'granted',
          locale: 'en-IN',
          channel: 'admin_console',
        },
      ],
    ],
    [
      '/artisans/status',
      { artisan, status: 'paused', reasonCode },
      'setStatus',
      [{ artisan, status: 'paused', reasonCode }],
    ],
    [
      '/artisans/status',
      { artisan, status: 'active', reasonCode: null },
      'setStatus',
      [{ artisan, status: 'active', reasonCode: null }],
    ],
    [
      '/artisans/profile',
      { artisan, displayName: 'Synthetic Workshop', village: null, story: 'A story' },
      'setPublicProfile',
      [artisan, { displayName: 'Synthetic Workshop', village: null, story: 'A story' }],
    ],
    ['/artisans/rates', { artisan, craft }, 'listPayoutRates', [{ artisan, craft }]],
    ['/artisans/rates/record', { terms: wireTerms }, 'recordPayoutRate', [terms, undefined]],
    [
      '/artisans/rates/record',
      { terms: wireTerms, approvalId: uuid },
      'recordPayoutRate',
      [terms, uuid],
    ],
    [
      '/artisans/rates/request-decrease',
      { terms: wireTerms, justification: 'A synthetic reason to lower it' },
      'requestPayoutDecrease',
      [terms, 'A synthetic reason to lower it'],
    ],
  ])('%s %j asks for exactly that', async (path, body, method, args) => {
    const response = await ask(path, body);
    expect([200, 204]).toContain(response.status);
    expect(calls).toEqual([{ method, args }]);
  });

  it('lists clusters with a GET, as the console reads them', async () => {
    const response = await ask('/artisans/clusters', null, 'GET');
    expect(response).toMatchObject({ status: 200, body: answers['listClusters'] });
    expect(calls).toEqual([{ method: 'listClusters', args: [] }]);
  });

  it('hands money to SVC-02 as money, in paise, never as a number', async () => {
    await ask('/artisans/rates/record', { terms: wireTerms });
    const [sent] = calls[0]?.args ?? [];
    const { rate: amount, traderBenchmark } = sent as typeof terms;
    expect([amount.minor, amount.currency, traderBenchmark.minor]).toEqual([80000n, 'INR', 60000n]);
  });

  it('answers in the wire form: instants as text, amounts as strings of paise', async () => {
    const at = instant.toISOString();
    expect((await ask('/artisans/applicants', { clusterId })).body).toEqual([
      {
        visitedByCaller: true,
        applicantId,
        clusterId,
        craft,
        state: 'visited',
        registeredAt: at,
        visitedAt: visited.toISOString(),
      },
      {
        visitedByCaller: false,
        applicantId: uuid,
        clusterId,
        craft,
        state: 'visited',
        registeredAt: at,
        visitedAt: visited.toISOString(),
      },
    ]);
    expect((await ask('/artisans/list', { clusterId })).body).toEqual([
      { artisan, status: 'active', statusReasonCode: null, primaryCraft: craft, verifiedAt: at },
    ]);
    expect((await ask('/artisans/view', { artisan })).body).toEqual({
      artisan,
      status: 'paused',
      statusReasonCode: reasonCode,
      primaryCraft: null,
      verifiedAt: at,
      clusterId,
      publicProfile: { displayName: 'Synthetic Workshop', village: null, story: null },
    });
    expect((await ask('/artisans/crafts', { artisan })).body).toEqual([
      { craft, isPrimary: true, yearsInCraft: 4, retiredAt: at },
    ]);
    expect((await ask('/artisans/consents', { artisan })).body).toEqual([
      {
        purpose: 'platform_display',
        decision: 'granted',
        noticeVersion: 1,
        consentSeq: 3,
        decidedAt: at,
      },
    ]);
    const wireRate = {
      ...wireTerms,
      sequence: 2,
      changeKind: 'decrease',
      approvedBy: rate.approvedBy,
    };
    expect((await ask('/artisans/rates', { artisan, craft })).body).toEqual([wireRate]);
    expect((await ask('/artisans/rates/record', { terms: wireTerms })).body).toEqual(wireRate);
    expect(
      (
        await ask('/artisans/rates/request-decrease', {
          terms: wireTerms,
          justification: 'A synthetic reason to lower it',
        })
      ).body,
    ).toEqual({ requestId: uuid, expiresAt: at });
    expect((await ask('/artisans/applicants/approve', { applicantId, village: 'V' })).body).toEqual(
      { artisan },
    );
  });

  it('hands a field applicant to SVC-02 as personal values, at the visit’s time (0043)', async () => {
    const response = await ask('/artisans/applicants/capture', {
      applicantId,
      clusterId,
      craft,
      fullName: ' Synthetic Applicant ',
      phone: ' 98765 00099 ',
      visitedAt: visited.toISOString(),
      workObserved: true,
    });
    expect(response.body).toEqual({
      applicantId,
      clusterId,
      craft,
      state: 'visited',
      registeredAt: instant.toISOString(),
      visitedAt: visited.toISOString(),
    });
    expect(calls).toHaveLength(1);
    const [input] = calls[0]?.args ?? [];
    const sent = input as Record<string, unknown>;
    expect(Personal.is(sent['fullName']) && Personal.is(sent['phone'])).toBe(true);
    expect({
      ...sent,
      fullName: (sent['fullName'] as Personal).reveal(),
      phone: (sent['phone'] as Personal).reveal(),
    }).toEqual({
      applicantId,
      clusterId,
      craft,
      fullName: 'Synthetic Applicant',
      phone: '98765 00099',
      visitedAt: visited,
      workObserved: true,
    });
    expect(calls[0]?.method).toBe('captureFieldApplicant');
    // Work not seen is sent as such, and Artisan refuses it (BAD_VISIT).
    await ask('/artisans/applicants/capture', {
      applicantId,
      clusterId,
      craft,
      fullName: 'Synthetic Applicant',
      phone: '9876500099',
      visitedAt: visited.toISOString(),
      workObserved: false,
    });
    expect(calls[0]?.args[0]).toMatchObject({ workObserved: false });
  });

  it('gives a phone its kit, and passes a sealed entry on unopened (1.76)', async () => {
    expect((await ask('/artisans/field-kit', { clusterId })).body).toEqual({
      clusterId,
      clusterName: 'Synthetic cluster',
      visitor: person.displayId,
      publicKey: { kty: 'EC', crv: 'P-256', x: 'x'.repeat(43), y: 'y'.repeat(43) },
      keyId: 'k'.repeat(16),
      issuedAt: instant.toISOString(),
      expiresAt: visited.toISOString(),
    });
    expect(calls).toEqual([{ method: 'fieldKit', args: [clusterId] }]);
    const sealed = {
      v: 1,
      keyId: 'k'.repeat(16),
      applicantId,
      epk: { kty: 'EC', crv: 'P-256', x: 'a'.repeat(43), y: 'b'.repeat(43) },
      iv: 'c'.repeat(16),
      data: 'd'.repeat(64),
    };
    expect((await ask('/artisans/applicants/capture-sealed', sealed)).body).toEqual({
      applicantId,
      clusterId,
      craft,
      state: 'visited',
      registeredAt: instant.toISOString(),
      visitedAt: visited.toISOString(),
    });
    expect(calls).toEqual([{ method: 'captureSealedApplicant', args: [sealed] }]);
    // Anything but a sealed entry is refused before Artisan is asked.
    for (const wrong of [
      { ...sealed, v: 2 },
      { ...sealed, fullName: 'Synthetic Applicant' },
      { ...sealed, epk: { ...sealed.epk, d: 'e'.repeat(43) } },
    ]) {
      expect((await ask('/artisans/applicants/capture-sealed', wrong)).status).toBe(400);
      expect(calls).toEqual([]);
    }
  });

  it('opens a name and phone only for the one request that asked (decision 0042)', async () => {
    expect((await ask('/artisans/applicants/contact', { applicantId })).body).toEqual({
      fullName: 'Synthetic Applicant',
      phone: '+910000000001',
    });
    expect((await ask('/artisans/contact', { artisan })).body).toEqual({
      fullName: null,
      phone: '+910000000002',
    });
  });

  it('records a signed agreement at its signing time, and says nothing of where it is (0044)', async () => {
    const entry = {
      artisan,
      agreementId: uuid,
      templateVersion: 'synthetic.v1',
      locale: 'hi-IN',
      documentHash: 'cd'.repeat(32),
      signedForm: 'paper',
      explainedVerbally: true,
      copiesLeftWithArtisan: 2,
      signedAt: visited.toISOString(),
      scanBytes: 2048,
      scanType: 'image/jpeg',
    };
    const response = await ask('/artisans/agreements/record', entry);
    expect(calls).toEqual([{ method: 'recordAgreement', args: [{ ...entry, signedAt: visited }] }]);
    expect(response.body).toEqual({
      agreementId: uuid,
      version: 2,
      templateVersion: 'synthetic.v1',
      locale: 'hi-IN',
      documentHash: 'cd'.repeat(32),
      signedForm: 'paper',
      explainedVerbally: true,
      copiesLeftWithArtisan: 2,
      status: 'active',
      signedAt: visited.toISOString(),
    });
    // The rendered PDF is never sent, only its hash; a scan larger than allowed is refused here.
    expect((await ask('/artisans/agreements/record', { ...entry, scanBytes: 0 })).status).toBe(400);
    expect(
      (await ask('/artisans/agreements/record', { ...entry, scanType: 'image/gif' })).status,
    ).toBe(400);
    expect(
      (
        await ask('/artisans/agreements/scan-upload', {
          artisan,
          agreementId: uuid,
          contentType: 'application/pdf',
          bytes: 20 * 1024 * 1024 + 1,
        })
      ).status,
    ).toBe(400);
    expect(calls).toEqual([]);
    expect(
      (
        await ask('/artisans/agreements/scan-upload', {
          artisan,
          agreementId: uuid,
          contentType: 'application/pdf',
          bytes: 10,
        })
      ).body,
    ).toEqual({
      uploadUrl: 'http://127.0.0.1:9000/synthetic-bucket/agreements/one?signed',
      expiresAt: instant.toISOString(),
    });
    expect(
      (await ask('/artisans/agreements/scan-open', { artisan, agreementId: uuid })).body,
    ).toEqual({
      url: 'http://127.0.0.1:9000/synthetic-bucket/agreements/one?opened',
      expiresAt: instant.toISOString(),
    });
  });

  it('never passes on where a signed agreement is kept', async () => {
    const { body } = await ask('/artisans/agreements', { artisan });
    expect(body).toEqual([
      {
        agreementId: uuid,
        version: 1,
        templateVersion: 'synthetic.v1',
        locale: 'hi-IN',
        documentHash: 'ab'.repeat(32),
        signedForm: 'paper',
        explainedVerbally: true,
        copiesLeftWithArtisan: 1,
        status: 'active',
        signedAt: instant.toISOString(),
      },
    ]);
    expect(JSON.stringify(body)).not.toContain('s3://');
  });

  it('refuses a body that is not what it takes, before anything is asked', async () => {
    const refused = [
      ['/artisans/list', { clusterId: 'not-a-uuid' }],
      ['/artisans/view', { artisan: craft }],
      ['/artisans/view', { artisan, also: 'this' }],
      ['/artisans/applicants/approve', { applicantId, village: '   ' }],
      ['/artisans/applicants/approve', { applicantId, village: 'v'.repeat(151) }],
      ['/artisans/applicants/reject', { applicantId, reasonCode: 'not a code' }],
      ['/artisans/crafts/set', { artisan, craft, yearsInCraft: 91, makePrimary: false }],
      ['/artisans/crafts/set', { artisan, craft, yearsInCraft: 1.5, makePrimary: false }],
      ['/artisans/status', { artisan, status: 'deleted', reasonCode }],
      [
        '/artisans/consents/record',
        { artisan, purpose: 'marketing', decision: 'granted', locale: 'en-IN', channel: 'web' },
      ],
      [
        // A person's own channel is not one staff may claim for them.
        '/artisans/consents/record',
        {
          artisan,
          purpose: 'platform_display',
          decision: 'granted',
          locale: 'en-IN',
          channel: 'web',
        },
      ],
      [
        '/artisans/consents/record',
        {
          artisan,
          purpose: 'platform_display',
          decision: 'granted',
          locale: 'bn-IN',
          channel: 'admin_console',
        },
      ],
      [
        '/artisans/consents/record',
        {
          artisan,
          purpose: 'platform_display',
          decision: 'granted',
          locale: 'en-IN',
          channel: 'field_paper',
          evidenceRef: '   ',
        },
      ],
      [
        '/artisans/rates/record',
        { terms: { ...wireTerms, rate: { minor: 80000, currency: 'INR' } } },
      ],
      [
        '/artisans/rates/record',
        { terms: { ...wireTerms, rate: { minor: '0', currency: 'INR' } } },
      ],
      [
        '/artisans/rates/record',
        { terms: { ...wireTerms, rate: { minor: '-5', currency: 'INR' } } },
      ],
      [
        '/artisans/rates/record',
        { terms: { ...wireTerms, rate: { minor: '1.5', currency: 'INR' } } },
      ],
      [
        '/artisans/rates/record',
        { terms: { ...wireTerms, rate: { minor: '800', currency: 'USD' } } },
      ],
      ['/artisans/rates/record', { terms: { ...wireTerms, effectiveFrom: '1 Dec 2026' } }],
      ['/artisans/rates/record', { terms: wireTerms, approvalId: 'nope' }],
      ['/artisans/rates/request-decrease', { terms: wireTerms, justification: 'Too short' }],
    ] as const;
    for (const [path, body] of refused) {
      await expect(ask(path, body)).resolves.toMatchObject({
        status: 400,
        body: { code: 'ADMIN.BAD_INPUT' },
      });
      expect([path, calls]).toEqual([path, []]);
    }
  });
});

describe('what SVC-02 refuses', () => {
  const refusing = (code: string) => {
    const registry = new ContractRegistry();
    const desk: Pick<ArtisanContract, 'setStatus'> = {
      setStatus: () => Promise.reject(Object.assign(new Error(code), { code })),
    };
    registry.bind(ARTISAN_DESK, desk as ArtisanContract);
    registry.bind(PRIVACY_DESK, {} as PrivacyDesk);
    return adminBff(registry).handle(
      signedIn('/artisans/status', { artisan, status: 'paused', reasonCode }),
    );
  };

  // A person can bring each of these about from the console: it is told to them in words.
  it.each([
    ['PRIVACY.NOTICE_NOT_PUBLISHED', 409],
    ['PRIVACY.ALREADY_GRANTED', 409],
    ['PRIVACY.NOTHING_TO_WITHDRAW', 409],
    ['PRIVACY.EVIDENCE_REQUIRED', 422],
    ['ARTISAN.SWITCH_CHANGED', 409],
    ['ARTISAN.SWITCH_INVALID', 422],
    ['ARTISAN.SWITCH_ENVIRONMENT', 403],
    ['ARTISAN.UNKNOWN', 404],
    ['ARTISAN.UNKNOWN_APPLICATION', 404],
    ['ARTISAN.UNKNOWN_AGREEMENT', 404],
    ['ARTISAN.SCANS_OFF', 503],
    ['ARTISAN.FIELD_INTAKE_OFF', 503],
    ['ARTISAN.SEALED_UNREADABLE', 422],
    ['ARTISAN.SEALED_OTHER_KEY', 409],
    ['ARTISAN.NOT_THE_VISITOR', 403],
    ['ARTISAN.BAD_SCAN', 422],
    ['ARTISAN.SCAN_MISSING', 409],
    ['ARTISAN.SCAN_DIFFERS', 409],
    ['ARTISAN.SCAN_ELSEWHERE', 409],
    ['ARTISAN.BAD_AGREEMENT', 422],
    ['ARTISAN.EXPLANATION_REQUIRED', 422],
    ['ARTISAN.STALE_AGREEMENT', 409],
    ['ARTISAN.AGREEMENT_CONFLICT', 409],
    ['ARTISAN.SAME_PERSON', 403],
    ['ARTISAN.VISIT_REQUIRED', 409],
    ['ARTISAN.WRONG_STATE', 409],
    ['ARTISAN.CLUSTER_NOT_ACTIVE', 409],
    ['ARTISAN.BAD_APPLICATION', 422],
    ['ARTISAN.BAD_VISIT', 422],
    ['ARTISAN.APPLICATION_CONFLICT', 409],
    ['ARTISAN.BAD_CLUSTER', 422],
    ['ARTISAN.BAD_VILLAGE', 422],
    ['ARTISAN.BAD_REASON', 422],
    ['ARTISAN.BAD_CRAFT', 422],
    ['ARTISAN.BAD_CRAFT_YEARS', 422],
    ['ARTISAN.BAD_CONSENT_PURPOSE', 422],
    ['ARTISAN.BAD_STATUS_REASON', 422],
    ['ARTISAN.PRIMARY_REQUIRED', 422],
    ['ARTISAN.CRAFT_RETIRED', 409],
    ['ARTISAN.CRAFT_NOT_HELD', 409],
    ['ARTISAN.DISPLAY_NAME_REQUIRED', 422],
    ['ARTISAN.PRIVATE_PROFILE_VALUE', 422],
    ['ARTISAN.DISPLAY_CONSENT_REQUIRED', 409],
    ['ARTISAN.DISPLAY_CONSENT_NOT_PROJECTED', 409],
    ['ARTISAN.WITHDRAW_DISPLAY_CONSENT', 409],
    ['ARTISAN.BAD_RATE', 422],
    ['ARTISAN.BACKDATED_RATE', 422],
    ['ARTISAN.RATE_REASON_REQUIRED', 422],
    ['ARTISAN.RATE_APPROVAL_REQUIRED', 403],
    ['ARTISAN.RATE_APPROVAL_UNEXPECTED', 409],
    ['ARTISAN.DECREASE_REQUIRED', 409],
    ['ARTISAN.STALE_RATE', 409],
    ['ARTISAN.RATE_CONFLICT', 409],
  ])('is told in words: %s', async (code, status) => {
    const response = await refusing(code);
    expect(response).toMatchObject({ status, body: { status, code } });
    expect(JSON.stringify(response.body)).not.toMatch(/internal|undefined/);
  });

  // These mean that something of ours is wrong, not the person: they go to the log as faults.
  it.each([
    'ARTISAN.RATE_NOT_SAVED',
    'ARTISAN.CRAFT_NOT_SAVED',
    'ARTISAN.PHONE_INDEX_CHANGED',
    'ARTISAN.RATE_CURRENCY_DIFFERS',
    'ARTISAN.WITNESS_REQUIRED',
    'ARTISAN.AGREEMENT_NOT_SAVED',
  ])('is not told when it is a fault of ours: %s', async (code) => {
    await expect(refusing(code)).rejects.toThrow(code);
  });
});
