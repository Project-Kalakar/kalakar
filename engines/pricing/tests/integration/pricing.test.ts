import { afterAll, afterEach, beforeAll, describe, expect, it } from '@jest/globals';
import { createPool, type Pool } from '@kalakar/db';
import { newId, newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import {
  NotPermitted,
  type AccessContract,
  type AccessRequest,
  type Caller,
} from '@kalakar/permissions';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { pricingDesk, type PricingDeps } from '../../src/application/desk.js';

// ENG-03 (task 2.42; DM-18 §08): the seeded pricing.bands@1 and the crafts' classes by two founders.
// Every craft and payout is invented (§B14); the bands and the floor are DM-18's seed.
const DATABASE = 'kalakar_eng_pricing';
let server: TestPostgres;
let pool: Pool;
let owner: Pool;
let clock = new Date('2026-12-16T06:00:00.000Z');

const person = (): Caller => ({
  actor: toDisplayId('user', newId('user')),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
});
const founder = person();
const other = person();
/** Not a test account. */
const real = person();
const craft = () => toDisplayId('craft', newId('craft'));

/** requestId → who asked, for what, and who approved it. */
const approvals = new Map<string, { by: string; subjectRef: string; approvedBy: string | null }>();
const asked: AccessRequest[] = [];
let denied: string | undefined;
/** Identity as if it let anyone spend an approval, to test the engine's own check behind it. */
let anyoneSpends = false;

const access: AccessContract = {
  evaluate: (request) => {
    asked.push(request);
    const { caller, permission, dualControl } = request;
    if (permission === denied) return Promise.resolve({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
    const base = {
      context: {
        actor: caller.actor,
        correlationId: caller.correlationId,
        isSynthetic: caller.actor !== real.actor,
      },
      permissionUsed: permission,
      granted: { via: 'direct_grant' as const },
    };
    if (permission === 'engine.rule_version.approve') {
      const given =
        typeof dualControl === 'object' ? approvals.get(dualControl.requestId) : undefined;
      if (
        typeof dualControl !== 'object' ||
        given === undefined ||
        (given.by !== caller.actor && !anyoneSpends) ||
        given.subjectRef !== dualControl.subjectRef ||
        given.approvedBy === null
      ) {
        return Promise.resolve({ kind: 'deny', reason: 'ACCESS.NO_APPROVAL' });
      }
      approvals.delete(dualControl.requestId);
      return Promise.resolve({
        kind: 'permit',
        authority: {
          ...base,
          elevation: {
            kind: 'dual_control',
            elevationId: dualControl.requestId,
            approvedBy: given.approvedBy,
          },
        },
      });
    }
    return Promise.resolve({ kind: 'permit', authority: { ...base, elevation: { kind: 'none' } } });
  },
};

const deps = (over: Partial<PricingDeps> = {}): PricingDeps => ({
  pool,
  owner,
  access: () => access,
  staff: () => ({
    requestApproval: (caller, { subjectRef }) => {
      const requestId = newUuidV7();
      approvals.set(requestId, { by: caller.actor, subjectRef, approvedBy: null });
      return Promise.resolve({ requestId, expiresAt: new Date(clock.getTime() + 86_400_000) });
    },
  }),
  production: false,
  now: () => clock,
  ...over,
});
const desk = (over: Partial<PricingDeps> = {}) => pricingDesk(deps(over));
const approve = (requestId: string, by: Caller) => {
  const found = approvals.get(requestId);
  if (found !== undefined) approvals.set(requestId, { ...found, approvedBy: by.actor });
};
const codeOf = async (work: Promise<unknown>): Promise<unknown> => {
  try {
    await work;
  } catch (error) {
    if (error instanceof NotPermitted && error.decision.kind === 'deny')
      return error.decision.reason;
    return error instanceof Error && 'code' in error ? error.code : error;
  }
  return 'no refusal';
};

/** One founder writes a map, the other approves it, the first puts it in force. */
async function inForce(map: Readonly<Record<string, string>>): Promise<string> {
  const draft = newUuidV7();
  const { requestId } = await desk().writeBands(founder, {
    draft,
    craftBand: map,
    justification: 'Synthetic map for a test',
  });
  approve(requestId, other);
  await desk().activateBands(founder, { draft, approvalId: requestId });
  return draft;
}

beforeAll(async () => {
  server = await startPostgres(['DM-18']);
  pool = createPool(server.connection(DATABASE, 'kalakar_eng_pricing_app'));
  owner = createPool({ ...server.connection(DATABASE, 'kalakar_eng_pricing_migrator'), max: 1 });
}, 180_000);

afterEach(() => {
  denied = undefined;
  anyoneSpends = false;
});

afterAll(async () => {
  await Promise.all([pool.end(), owner.end()]);
  await server.stop();
});

describe('version 1, as DM-18 seeds it', () => {
  it("shows the blueprint's six bands and floor, and no craft classed", async () => {
    const { inForce: view, drafts } = await desk().bands(founder);
    expect(view).toMatchObject({
      ruleVersionId: '019fb970-b840-7000-8000-000000000001',
      versionNo: 1,
      floorMinor: 80000n,
      craftBand: {},
    });
    expect(view?.bands.map((band) => band.class)).toEqual([
      'embroidery_painting',
      'jewellery',
      'heritage_textiles',
      'metal_wood_pottery',
      'gourmet',
      'gift_hampers',
    ]);
    expect(drafts).toEqual([]);
  });

  it('prices no craft: none has a class', async () => {
    expect(await codeOf(desk().quote(founder, { craft: craft(), payoutMinor: 100000n }))).toBe(
      'PRICING.NO_BAND',
    );
  });

  it.each([
    ['a craft that is not one', { craft: 'piece_x', payoutMinor: 100000n }],
    ['no payout', { craft: 'craft_01KCX0000000000000000000A1', payoutMinor: 0n }],
  ])('refuses %s', async (_what, input) => {
    expect(await codeOf(desk().quote(founder, input))).toBe('PRICING.BAD_ENTRY');
  });

  it('is read only by those who may see pieces', async () => {
    denied = 'piece.view';
    expect(await codeOf(desk().bands(founder))).toBe('ACCESS.NOT_HELD');
    expect(await codeOf(desk().quote(founder, { craft: craft(), payoutMinor: 1n }))).toBe(
      'ACCESS.NOT_HELD',
    );
  });
});

describe("the crafts' classes, by two founders", () => {
  it('keeps a written map as a draft until it is approved and put in force', async () => {
    const painted = craft();
    const draft = newUuidV7();
    const { requestId } = await desk().writeBands(founder, {
      draft,
      craftBand: { [painted]: 'embroidery_painting' },
      justification: 'Synthetic map for a test',
    });
    const { inForce: before, drafts } = await desk().bands(founder);
    expect(before?.versionNo).toBe(1);
    expect(drafts).toEqual([
      {
        draft,
        versionNo: 2,
        craftBand: { [painted]: 'embroidery_painting' },
        writtenBy: founder.actor,
        writtenAt: expect.any(Date),
      },
    ]);
    expect(await codeOf(desk().activateBands(founder, { draft, approvalId: requestId }))).toBe(
      'ACCESS.NO_APPROVAL',
    );
    approve(requestId, other);
    clock = new Date('2026-12-16T07:00:00.000Z');
    await desk().activateBands(founder, { draft, approvalId: requestId });
    const { inForce: after, drafts: left } = await desk().bands(founder);
    expect(after).toMatchObject({
      ruleVersionId: draft,
      versionNo: 2,
      since: clock,
      floorMinor: 80000n,
      craftBand: { [painted]: 'embroidery_painting' },
    });
    expect(after?.bands).toHaveLength(6);
    expect(left).toEqual([]);
    const rows = await server.asSuperuser(
      DATABASE,
      `SELECT version_no, status, effective_to, approved_by, created_by FROM app.rule_version
        ORDER BY version_no`,
    );
    expect(rows).toEqual([
      expect.objectContaining({ version_no: 1, status: 'superseded', effective_to: clock }),
      {
        version_no: 2,
        status: 'active',
        effective_to: null,
        approved_by: other.actor,
        created_by: founder.actor,
      },
    ]);
    // DM-17's own vocabulary for ENG-03: the version ended and the version approved, by display ID.
    const audits = await server.asSuperuser(
      DATABASE,
      `SELECT envelope FROM app.outbox WHERE event_type = 'AuditRecorded' ORDER BY outbox_id`,
    );
    expect(audits.map((one) => one['envelope'])).toEqual([
      expect.objectContaining({
        payload: expect.objectContaining({
          service_id: 'ENG-03',
          entity_type: 'pricing_bands',
          entity_id: toDisplayId('rule', '019fb970-b840-7000-8000-000000000001' as Id<'rule'>),
          action: 'version_superseded',
        }),
      }),
      expect.objectContaining({
        payload: expect.objectContaining({
          service_id: 'ENG-03',
          entity_type: 'pricing_bands',
          entity_id: toDisplayId('rule', draft as Id<'rule'>),
          action: 'version_approved',
        }),
      }),
    ]);
  });

  it('prices a classed craft inside its band, and flags what the floor keeps from listing alone', async () => {
    const painted = craft();
    const potted = craft();
    const honey = craft();
    clock = new Date('2026-12-16T08:00:00.000Z');
    await inForce({
      [painted]: 'embroidery_painting',
      [potted]: 'metal_wood_pottery',
      [honey]: 'gourmet',
    });
    expect(await desk().quote(founder, { craft: painted, payoutMinor: 100000n })).toMatchObject({
      versionNo: 3,
      class: 'embroidery_painting',
      minMinor: 200000n,
      maxMinor: 250000n,
      floorMinor: 80000n,
      belowFloor: false,
    });
    // ₹400 × 1.6 to 1.8: ₹640 to ₹720, all under ₹800.
    expect(await desk().quote(founder, { craft: potted, payoutMinor: 40000n })).toMatchObject({
      minMinor: 64000n,
      maxMinor: 72000n,
      belowFloor: true,
    });
    // ₹450 × 1.6 to 1.8: ₹720 to ₹810, whose top reaches the floor.
    expect((await desk().quote(founder, { craft: potted, payoutMinor: 45000n })).belowFloor).toBe(
      false,
    );
    expect(await codeOf(desk().quote(founder, { craft: honey, payoutMinor: 40000n }))).toBe(
      'PRICING.OTHER_BASIS',
    );
  });

  it('refuses a map naming a class the version does not have, or a craft that is not one', async () => {
    for (const map of [{ [craft()]: 'pottery' }, { piece_x: 'gourmet' }]) {
      expect(
        await codeOf(
          desk().writeBands(founder, { draft: newUuidV7(), craftBand: map, justification: 'x' }),
        ),
      ).toBe('PRICING.BAD_MAP');
    }
  });

  it('puts in force only what the other founder approved, and only for its writer', async () => {
    const draft = newUuidV7();
    const { requestId } = await desk().writeBands(founder, {
      draft,
      craftBand: { [craft()]: 'jewellery' },
      justification: 'Synthetic map for a test',
    });
    approve(requestId, other);
    expect(await codeOf(desk().activateBands(other, { draft, approvalId: requestId }))).toBe(
      'ACCESS.NO_APPROVAL',
    );
    // The founder approving their own request is refused here too, whatever Identity said.
    const own = newUuidV7();
    const mine = await desk().writeBands(founder, {
      draft: own,
      craftBand: { [craft()]: 'jewellery' },
      justification: 'Synthetic map for a test',
    });
    approve(mine.requestId, founder);
    expect(
      await codeOf(desk().activateBands(founder, { draft: own, approvalId: mine.requestId })),
    ).toBe('PRICING.APPROVAL_REQUIRED');
    expect(
      await codeOf(desk().activateBands(founder, { draft: newUuidV7(), approvalId: requestId })),
    ).toBe('PRICING.UNKNOWN_DRAFT');
    expect(await codeOf(desk().activateBands(founder, { draft: 'x', approvalId: requestId }))).toBe(
      'PRICING.APPROVAL_REQUIRED',
    );
  });

  it('refuses the other founder putting it in force, even if Identity let them (fault batch X)', async () => {
    const draft = newUuidV7();
    const { requestId } = await desk().writeBands(founder, {
      draft,
      craftBand: {},
      justification: 'Synthetic map for a test',
    });
    // A third person approved it, so only the engine's own check (its writer puts it in force) is left.
    approve(requestId, person());
    anyoneSpends = true;
    expect(await codeOf(desk().activateBands(other, { draft, approvalId: requestId }))).toBe(
      'PRICING.APPROVAL_REQUIRED',
    );
    expect((await desk().bands(founder)).drafts.map((one) => one.draft)).toContain(draft);
  });

  it('refuses to put a version in force at the instant the one before began', async () => {
    clock = new Date('2026-12-16T09:00:00.000Z');
    await inForce({});
    const draft = newUuidV7();
    const { requestId } = await desk().writeBands(founder, {
      draft,
      craftBand: {},
      justification: 'Synthetic map for a test',
    });
    approve(requestId, other);
    expect(await codeOf(desk().activateBands(founder, { draft, approvalId: requestId }))).toBe(
      'PRICING.WRITTEN_MEANWHILE',
    );
    clock = new Date('2026-12-16T09:01:00.000Z');
  });

  it('refuses a version already in force before an approval is spent on it (fault batch X)', async () => {
    clock = new Date('2026-12-16T09:02:00.000Z');
    const draft = await inForce({});
    const { requestId } = await desk().writeBands(founder, {
      draft: newUuidV7(),
      craftBand: {},
      justification: 'Synthetic map for a test',
    });
    approve(requestId, other);
    expect(await codeOf(desk().activateBands(founder, { draft, approvalId: requestId }))).toBe(
      'PRICING.UNKNOWN_DRAFT',
    );
    expect(approvals.has(requestId)).toBe(true);
  });

  it('refuses a second writer of the same version number', async () => {
    const first = newUuidV7();
    await desk().writeBands(founder, { draft: first, craftBand: {}, justification: 'x' });
    expect(
      await codeOf(desk().writeBands(founder, { draft: first, craftBand: {}, justification: 'x' })),
    ).toBe('PRICING.WRITTEN_MEANWHILE');
  });

  it('in production, never lets a test account put a version in force', async () => {
    const draft = newUuidV7();
    const { requestId } = await desk().writeBands(founder, {
      draft,
      craftBand: {},
      justification: 'Synthetic map for a test',
    });
    approve(requestId, other);
    expect(
      await codeOf(
        desk({ production: true }).activateBands(founder, { draft, approvalId: requestId }),
      ),
    ).toBe('PRICING.TEST_ACCOUNT');
    expect(approvals.has(requestId)).toBe(true);
    expect((await desk().bands(founder)).drafts.map((one) => one.draft)).toContain(draft);
  });

  it('in production, lets a test account read but never write', async () => {
    expect((await desk({ production: true }).bands(founder)).inForce).not.toBeNull();
    expect(
      await codeOf(
        desk({ production: true }).writeBands(founder, {
          draft: newUuidV7(),
          craftBand: {},
          justification: 'x',
        }),
      ),
    ).toBe('PRICING.TEST_ACCOUNT');
    expect(
      await codeOf(
        desk({ production: true }).writeBands(real, {
          draft: newUuidV7(),
          craftBand: {},
          justification: 'x',
        }),
      ),
    ).toBe('no refusal');
  });
});

describe('pricing history and approval freshness, synthetic maps', () => {
  it('identifies exactly the stored request, keeps the draft separate from prices and refuses a stale screen', async () => {
    const source = (await desk().bands(founder)).inForce;
    if (!source) throw Error('Missing seeded pricing rule');
    const map = { [craft()]: 'jewellery' };
    const input = {
      draft: newUuidV7(),
      basedOn: source.ruleVersionId,
      craftBand: map,
      justification: 'Synthetic craft map',
    };
    const size = approvals.size;
    expect(await codeOf(desk().writeBands(founder, { ...input, basedOn: newUuidV7() }))).toBe(
      'PRICING.WRITTEN_MEANWHILE',
    );
    expect(approvals.size).toBe(size);
    const { requestId } = await desk().writeBands(founder, input);
    const history = await desk().versions(other, {});
    const row = history.items[0];
    if (!row) throw Error('Missing draft');
    expect(row).toMatchObject({
      ruleVersionId: input.draft,
      status: 'draft',
      craftBand: map,
      currentBase: true,
      subjectRef: approvals.get(requestId)?.subjectRef,
      since: null,
      until: null,
      writtenBy: founder.actor,
      floorMinor: source.floorMinor,
      bands: source.bands,
    });
    const exact = await desk().versions(other, { version: row.versionNo });
    expect(exact).toEqual({ items: [row], next: null, sampleReadOnly: false });
    expect((await desk({ production: true }).versions(other, {})).sampleReadOnly).toBe(true);
    expect((await desk({ production: true }).versions(real, {})).sampleReadOnly).toBe(false);
    expect((await desk().versions(other, { version: source.versionNo })).items[0]).toMatchObject({
      subjectRef: null,
      currentBase: false,
      status: 'active',
      since: source.since,
      ruleVersionId: source.ruleVersionId,
    });
    for (const query of [{ before: 0 }, { version: 1.5 }, { version: 1, before: 2 }]) {
      expect(await codeOf(desk().versions(other, query))).toBe('PRICING.BAD_ENTRY');
    }
    denied = 'piece.view';
    expect(await codeOf(desk().versions(other, {}))).toBe('ACCESS.NOT_HELD');
  });
  it('checks permission before disclosing a draft and rejects a higher draft based on an earlier map', async () => {
    const first = newUuidV7();
    const later = newUuidV7();
    const source = { craftBand: {}, justification: 'Synthetic pending changes' };
    const a = await desk().writeBands(founder, { draft: first, ...source });
    const b = await desk().writeBands(founder, { draft: later, ...source });
    approve(a.requestId, other);
    approve(b.requestId, other);
    denied = 'piece.view';
    expect(
      await codeOf(desk().activateBands(founder, { draft: newUuidV7(), approvalId: b.requestId })),
    ).toBe('ACCESS.NOT_HELD');
    denied = undefined;
    clock = new Date(clock.getTime() + 60000);
    await desk().activateBands(founder, { draft: first, approvalId: a.requestId });
    clock = new Date(clock.getTime() + 60000);
    expect(
      await codeOf(desk().activateBands(founder, { draft: later, approvalId: b.requestId })),
    ).toBe('PRICING.WRITTEN_MEANWHILE');
    expect(approvals.has(b.requestId)).toBe(true);
    expect((await desk().versions(founder, {})).items[0]?.currentBase).toBe(false);
  });

  it('will not spend a stale ticket or overwrite a newer map', async () => {
    const draft = newUuidV7();
    const { requestId } = await desk().writeBands(founder, {
      draft,
      craftBand: {},
      justification: 'Synthetic map before the change',
    });
    approve(requestId, other);
    clock = new Date(clock.getTime() + 60000);
    const newer = await inForce({ [craft()]: 'jewellery' });
    clock = new Date(clock.getTime() + 60000);
    expect(await codeOf(desk().activateBands(founder, { draft, approvalId: requestId }))).toBe(
      'PRICING.WRITTEN_MEANWHILE',
    );
    expect(approvals.has(requestId)).toBe(true);
    expect((await desk().bands(founder)).inForce?.ruleVersionId).toBe(newer);
    expect(
      (await desk().versions(founder, {})).items.find((v) => v.ruleVersionId === draft)
        ?.currentBase,
    ).toBe(false);
  });
  it('checks the base under the pricing lock even after Identity hands back a permit', async () => {
    const draft = newUuidV7();
    const { requestId } = await desk().writeBands(founder, {
      draft,
      craftBand: {},
      justification: 'Synthetic race for the map',
    });
    approve(requestId, other);
    let won: string | undefined;
    const rival: AccessContract = {
      evaluate: async (request) => {
        const permit = await access.evaluate(request);
        if (request.permission === 'engine.rule_version.approve') {
          clock = new Date(clock.getTime() + 60000);
          won = await inForce({ [craft()]: 'jewellery' });
          clock = new Date(clock.getTime() + 60000);
        }
        return permit;
      },
    };
    expect(
      await codeOf(
        desk({ access: () => rival }).activateBands(founder, { draft, approvalId: requestId }),
      ),
    ).toBe('PRICING.WRITTEN_MEANWHILE');
    expect(won).toBeDefined();
    expect((await desk().bands(founder)).inForce?.ruleVersionId).toEqual(won);
  });
  it('refuses a substituted actor or ticket even with a genuine approval', async () => {
    clock = new Date(clock.getTime() + 60000);
    for (const mismatch of ['actor', 'ticket']) {
      const draft = newUuidV7();
      const { requestId } = await desk().writeBands(founder, {
        draft,
        craftBand: {},
        justification: 'Synthetic approval substitution',
      });
      approve(requestId, other);
      const mixed: AccessContract = {
        evaluate: async (request) => {
          const result = await access.evaluate(request);
          if (result.kind !== 'permit' || result.authority.elevation.kind !== 'dual_control')
            return result;
          const { authority } = result;
          return {
            kind: 'permit',
            authority: {
              ...authority,
              context: {
                ...authority.context,
                actor: mismatch === 'actor' ? other.actor : founder.actor,
              },
              elevation: {
                ...result.authority.elevation,
                elevationId: mismatch === 'ticket' ? newUuidV7() : requestId,
              },
            },
          };
        },
      };
      expect(
        await codeOf(
          desk({ access: () => mixed }).activateBands(founder, { draft, approvalId: requestId }),
        ),
      ).toBe('PRICING.APPROVAL_REQUIRED');
      expect((await desk().versions(founder, {})).items[0]?.status).toBe('draft');
    }
  });
  it('rejects a change of source between application and draft insert', async () => {
    const draft = newUuidV7();
    const original = (await desk().bands(founder)).inForce;
    if (!original) throw Error('Missing active map');
    const interrupted = desk({
      staff: () => ({
        requestApproval: async (caller, input) => {
          clock = new Date(clock.getTime() + 60000);
          // Activate the already pending map so that no new version number
          // is consumed between calculation and insert.
          await desk().activateBands(caller, { draft: pending, approvalId: waiting.requestId });
          return deps().staff().requestApproval(caller, input);
        },
      }),
    });
    const pending = newUuidV7();
    const waiting = await desk().writeBands(founder, {
      draft: pending,
      craftBand: {},
      justification: 'Synthetic rival map',
    });
    approve(waiting.requestId, other);
    expect(
      await codeOf(
        interrupted.writeBands(founder, {
          draft,
          basedOn: original.ruleVersionId,
          craftBand: {},
          justification: 'Synthetic outdated request',
        }),
      ),
    ).toBe('PRICING.WRITTEN_MEANWHILE');
    expect((await desk().bands(founder)).drafts.map((v) => v.draft)).not.toContain(draft);
  });
  it('pages past twenty drafts to the first seed without losing the superseded versions', async () => {
    for (let i = 0; i < 21; i++)
      await desk().writeBands(founder, {
        draft: newUuidV7(),
        craftBand: {},
        justification: 'Synthetic map for pagination',
      });
    let page = await desk().versions(founder, {});
    expect(page.items).toHaveLength(20);
    expect(page.next).toBe(page.items[19]?.versionNo);
    const actual = [...page.items];
    for (let i = 0; page.next !== null && i < 10; i++) {
      page = await desk().versions(founder, { before: page.next });
      actual.push(...page.items);
    }
    expect(page.next).toBeNull();
    expect(actual.map((row) => row.versionNo)).toEqual(
      Array.from({ length: actual.length }, (_, i) => actual.length - i),
    );
    expect(actual.at(-1)).toMatchObject({
      versionNo: 1,
      status: 'superseded',
      subjectRef: null,
      until: expect.any(Date),
    });
  });
});
