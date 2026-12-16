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
