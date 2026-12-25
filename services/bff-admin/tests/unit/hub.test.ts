import { describe, expect, it } from '@jest/globals';
import { ContractRegistry, HUB_DESK, type BffRequest, type HubContract } from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import { domainProblem } from '../../src/problems.js';
import { adminBff } from '../../src/routes.js';

// The hub's standards in the admin console (decision 0081): each route asks SVC-12 exactly what was
// sent and answers in the wire form. Every craft, code and person is invented.
const person = mint('user');
const other = mint('user');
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
const [withList, without, alsoList] = [
  mint('craft').displayId,
  mint('craft').displayId,
  mint('craft').displayId,
];
const draft = mint('artisan').id;
const subjectRef = `qc.checklist.${without.toLowerCase()}@3:${'b'.repeat(64)}`;
const requestId = mint('artisan').id;
const since = new Date('2026-12-10T10:00:00Z');
const later = new Date('2026-12-11T10:00:00Z');
const checklist = {
  items: [{ item: 'sample_rim', label: 'Sample: the rim' }],
  findings: [
    {
      code: 'QC.SAMPLE_CRACK',
      severity: 'major' as const,
      label: 'Sample crack',
      everyCraft: true,
    },
  ],
};
const layer = { layers: 2, cornerBlocks: true, voidFill: false };
const spec = { robust: layer, moderate: layer, fragile: layer, very_fragile: layer };

const calls: { method: string; args: unknown[] }[] = [];
const answers: Partial<Record<keyof HubContract, (...args: unknown[]) => unknown>> = {
  checklist: (craft) =>
    craft === withList
      ? { version: 'qc.checklist.x@2', versionNo: 2, since, body: checklist }
      : craft === alsoList
        ? { version: 'qc.checklist.y@1', versionNo: 1, since: later, body: checklist }
        : null,
  packingSpec: () => ({ version: 'packing.spec@1', versionNo: 1, since, body: spec }),
  standardDrafts: () => [
    {
      draft,
      subjectRef,
      kind: 'checklist',
      craft: without,
      versionNo: 3,
      body: checklist,
      writtenBy: other.displayId,
      writtenAt: later,
    },
  ],
  writeStandard: () => ({ requestId, expiresAt: later }),
  activateStandard: () => undefined,
};
const contracts = new ContractRegistry();
contracts.bind(
  HUB_DESK,
  new Proxy(
    {},
    {
      get:
        (_target, method: string) =>
        (_caller: unknown, ...args: unknown[]) => {
          calls.push({ method, args });
          const answer = answers[method as keyof HubContract];
          return answer === undefined
            ? Promise.reject(new Error(`${method} was not expected`))
            : Promise.resolve(answer(...args));
        },
    },
  ) as HubContract,
);
const bff = adminBff(contracts);
const ask = async (path: string, body: unknown) => {
  calls.length = 0;
  return bff.handle(signedIn(path, body));
};

describe('the hub’s standards in the console (decision 0081)', () => {
  it('reads every craft’s checklist in force, the packing specification and the drafts', async () => {
    expect(await ask('/hub/standards', { crafts: [withList, without] })).toEqual({
      status: 200,
      body: {
        checklists: [
          {
            craft: withList,
            version: 'qc.checklist.x@2',
            versionNo: 2,
            since: since.toISOString(),
            body: checklist,
          },
        ],
        packingSpec: {
          version: 'packing.spec@1',
          versionNo: 1,
          since: since.toISOString(),
          body: spec,
        },
        drafts: [
          {
            draft,
            subjectRef,
            kind: 'checklist',
            craft: without,
            versionNo: 3,
            body: checklist,
            writtenBy: other.displayId,
            writtenAt: later.toISOString(),
          },
        ],
      },
    });
    expect(calls.filter(({ method }) => method === 'checklist').map(({ args }) => args)).toEqual([
      [withList],
      [without],
    ]);
  });

  it('tells each checklist under its own craft, however many there are', async () => {
    const answer = await ask('/hub/standards', { crafts: [without, alsoList, withList] });
    const told = (answer as { body: { checklists: { craft: string; version: string }[] } }).body;
    expect(told.checklists.map(({ craft, version }) => [craft, version])).toEqual([
      [alsoList, 'qc.checklist.y@1'],
      [withList, 'qc.checklist.x@2'],
    ]);
  });

  it('asks about crafts only, and nothing else', async () => {
    for (const body of [
      { crafts: ['piece_wrong'] },
      { crafts: [mint('piece').displayId] },
      { crafts: [withList], more: true },
    ]) {
      expect(await ask('/hub/standards', body)).toMatchObject({ status: 400 });
      expect(calls).toEqual([]);
    }
  });

  it('sends exactly what a founder wrote, and puts the approved draft in force', async () => {
    const writing = {
      kind: 'checklist',
      draft,
      craft: withList,
      body: checklist,
      justification: 'A labelled sample for tests',
    };
    expect(await ask('/hub/standards/write', writing)).toEqual({
      status: 200,
      body: { requestId, expiresAt: later.toISOString() },
    });
    expect(calls).toEqual([{ method: 'writeStandard', args: [writing] }]);
    const packing = { kind: 'packing_spec', draft, body: spec, justification: 'A labelled sample' };
    await ask('/hub/standards/write', packing);
    expect(calls).toEqual([{ method: 'writeStandard', args: [packing] }]);
    expect(await ask('/hub/standards/activate', { draft, approvalId: requestId })).toEqual({
      status: 204,
    });
    expect(calls).toEqual([
      { method: 'activateStandard', args: [{ draft, approvalId: requestId }] },
    ]);
  });

  it('refuses a text the hub would refuse before asking it', async () => {
    for (const body of [
      { ...checklist, findings: [{ ...checklist.findings[0], code: 'CRACK' }] },
      { ...checklist, items: [] },
      { items: checklist.items },
    ]) {
      expect(
        await ask('/hub/standards/write', {
          kind: 'checklist',
          draft,
          craft: withList,
          body,
          justification: 'A labelled sample',
        }),
      ).toMatchObject({ status: 400 });
      expect(calls).toEqual([]);
    }
    expect(
      await ask('/hub/standards/write', {
        kind: 'packing_spec',
        draft,
        body: { ...spec, robust: { ...layer, layers: 0 } },
        justification: 'A labelled sample',
      }),
    ).toMatchObject({ status: 400 });
  });

  it('puts the hub’s refusals into words', () => {
    for (const [code, status] of [
      ['HUB.BAD_STANDARD', 422],
      ['HUB.WRITTEN_MEANWHILE', 409],
      ['HUB.UNKNOWN_DRAFT', 404],
      ['HUB.APPROVAL_REQUIRED', 403],
      ['HUB.CODE_MEANS_OTHERWISE', 409],
      ['HUB.TEST_ACCOUNT', 403],
    ] as const) {
      expect(domainProblem(Object.assign(new Error(code), { code }))).toMatchObject({
        status,
        body: { code },
      });
    }
  });
});
