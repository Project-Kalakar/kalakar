import { firstInspections } from '../../src/application/reliability.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  ContractRegistry,
  HUB_DESK,
  type BatchState,
  type CataloguePageContract,
  type ChecklistBody,
  type ConsignmentView,
  type MediaContract,
  type PackingSpecBody,
  type ProvenancePage,
  type PublicCraft,
  type PublicListing,
  type PublicMaker,
  type TravelPiece,
} from '@kalakar/contracts';
import { createPool, transaction, type Pool } from '@kalakar/db';
import { BatchReconciled, rfc3339 } from '@kalakar/events';
import { fromDisplayId, newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import {
  NotPermitted,
  type AccessContract,
  type AccessRequest,
  type Caller,
  type Permission,
} from '@kalakar/permissions';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { exceptions } from '../../src/application/exceptions.js';
import { floor } from '../../src/application/floor.js';
import { quality } from '../../src/application/quality.js';
import { standards } from '../../src/application/standards.js';
import { storyCards } from '../../src/application/story-cards.js';
import { bookedIn } from '../../src/events/consumers.js';
import { HUB_OPS } from '../../src/index.js';
import { seedHubs } from '../../src/infrastructure/seed.js';
import {
  plainParagraphs,
  scriptRuns,
  storyCardPdf,
  type StoryCard,
} from '../../src/infrastructure/story-card.js';

// The hub (tasks 2.09 to 2.12, 2.14, 2.15; DM-09). Every hub, bin, piece, checklist, code and person
// is invented (§B14). The other services are played by what they would answer.
const DATABASE = 'kalakar_hub';
const HOUR = 3_600_000;
const DONE = 'HUB.SYNTHETIC_REASON';
const person = (): Caller => ({
  actor: toDisplayId('user', newId('user')),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
});
const assistant = person();
const lead = person();
const founder = person();
const otherFounder = person();
/** Not a test account. */
const real = person();
let asked: AccessRequest[] = [];
let denied: Permission | undefined;
/** Identity lets anyone spend an approval, to show what the hub itself refuses. */
let anyoneSpends = false;
let database: TestPostgres | undefined;
let pool: Pool;
let owner: Pool;
let hub = '';

const START = new Date();
let clock = START;
const later = (ms: number) => new Date(START.getTime() + ms);
const pieces = new Map<string, TravelPiece>();
const lines = new Map<string, { batch: string; piece: string; batchState: BatchState }>();
const pictures = new Map<string, { usage: string; subjectId: string; state: string }>();
const parcels: { courier: string; awb: string; status: string }[] = [];
/** What the maker agreed to show, what the shop publishes, and the shop's address. */
let maker: PublicMaker = { kind: 'none' };
let shop: Pick<CataloguePageContract, 'crafts' | 'listings'> | null = null;
let site: string | null = null;
let drawn: StoryCard | undefined;
const approvals = new Map<string, { subjectRef: string; by: string; approvedBy: string | null }>();

const access: AccessContract = {
  evaluate: (request) => {
    asked.push(request);
    const { caller, permission, dualControl } = request;
    if (permission === denied) {
      return Promise.resolve({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
    }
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
      const given = typeof dualControl === 'object' ? approvals.get(dualControl.requestId) : null;
      if (
        typeof dualControl !== 'object' ||
        given === undefined ||
        given === null ||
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
    const second = permission === 'hub.exception.resolve';
    if (second && dualControl !== 'own_row') {
      return Promise.resolve({ kind: 'approval_required', permission });
    }
    return Promise.resolve({
      kind: 'permit',
      authority: {
        ...base,
        elevation: second ? { kind: 'step_up', elevationId: newUuidV7() } : { kind: 'none' },
      },
    });
  },
};
const media = {
  viewAsset: (_caller: Caller, ref: string) => {
    const found = pictures.get(ref);
    return found === undefined
      ? Promise.reject(new Error('MEDIA.UNKNOWN'))
      : Promise.resolve(found as Awaited<ReturnType<MediaContract['viewAsset']>>);
  },
};
const depsFor = (production: boolean) => ({
  pool,
  owner,
  access: () => access,
  staff: () => ({
    requestApproval: ({ actor }: Caller, { subjectRef }: { readonly subjectRef: string }) => {
      const requestId = newUuidV7();
      approvals.set(requestId, { subjectRef, by: actor, approvedBy: null });
      return Promise.resolve({ requestId, expiresAt: later(HOUR) });
    },
  }),
  pieces: () => ({
    pieces: (refs: readonly string[]) =>
      Promise.resolve(refs.flatMap((ref) => pieces.get(ref) ?? [])),
    inVillage: () => Promise.resolve([]),
  }),
  manifest: () => ({
    line: (batch: string, line: string) => {
      const found = lines.get(line);
      return Promise.resolve(found?.batch === batch ? { ...found, outcome: null } : null);
    },
  }),
  parcels: () => ({
    findParcel: (_caller: Caller, awb: string) =>
      Promise.resolve(
        parcels.filter((one) => one.awb === awb) as unknown as readonly ConsignmentView[],
      ),
  }),
  media: () => media,
  provenance: () => ({
    verify: (reference: string) => {
      const [made] = [...pieces.values()].filter((one) => one.verificationRef === reference);
      return Promise.resolve(
        made === undefined
          ? null
          : ({ piece: made.piece, verificationRef: reference, maker } as unknown as ProvenancePage),
      );
    },
  }),
  catalogue: () => {
    if (shop === null) throw new Error('Catalogue is off');
    return shop;
  },
  siteUrl: site,
  draw: (card: StoryCard) => {
    drawn = card;
    return storyCardPdf(card, { compress: false });
  },
  production,
  now: () => clock,
});
const desk = (production = false) => ({
  ...floor(depsFor(production)),
  ...standards(depsFor(production)),
  ...quality(depsFor(production)),
  ...exceptions(depsFor(production)),
  ...storyCards(depsFor(production)),
});
const sql = async (text: string, params: readonly unknown[] = []) =>
  (await database?.asSuperuser(DATABASE, text, params)) ?? [];

const craft = toDisplayId('craft', newId('craft'));
function piece(over: Partial<TravelPiece> = {}): string {
  const made: TravelPiece = {
    piece: toDisplayId('piece', newId('piece')),
    artisan: toDisplayId('artisan', newId('artisan')),
    craft,
    clusterId: newUuidV7(),
    state: 'documented',
    location: 'in_transit_inbound',
    stockPosture: 'hub_held',
    weightG: 900,
    verificationRef: null,
    isSynthetic: true,
    ...over,
  };
  pieces.set(made.piece, made);
  return made.piece;
}
let binNo = 0;
async function bin(zone: 'intake' | 'qc' | 'ready' | 'packing' | 'quarantine', capacity = 50) {
  binNo += 1;
  const code = `T-${String(Math.floor(binNo / 100)).padStart(2, '0')}-${String(binNo % 100).padStart(2, '0')}`;
  return desk().addBin(lead, { bin: newUuidV7(), hub, code, zone, kind: 'shelf', capacity });
}
/** Holds a bin's row while `work` starts, until so many transactions wait for it, then lets go. */
async function whileHeld<T>(bin: string, waiting: number, work: () => Promise<T>): Promise<T> {
  const held = Promise.withResolvers<undefined>();
  // Started from out here: a transaction may not begin inside another.
  const started = held.promise.then(work);
  await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    await tx.query('SELECT 1 FROM app.bin WHERE bin_id = $1 FOR UPDATE', [bin]);
    held.resolve(undefined);
    for (let blocked = 0; blocked < waiting;) {
      const [row] = await sql(
        `SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      blocked = Number(row?.['n']);
    }
  });
  return started;
}
const tablet = (offsetMs = 0, agoMs = 0) => ({
  occurredAt: new Date(clock.getTime() - agoMs + offsetMs),
  clockAt: new Date(clock.getTime() + offsetMs),
});
const intake = (ref: string, where: string) => ({
  intake: newUuidV7(),
  hub,
  piece: ref,
  bin: where,
  arrival: { kind: 'direct_drop' as const },
  condition: 'sound' as const,
  conditionNote: null,
  tagged: true,
  device: tablet(),
});
/** A sound piece on an intake shelf. */
async function received(over: Partial<TravelPiece> = {}): Promise<string> {
  const ref = piece(over);
  await desk().receive(assistant, intake(ref, (await bin('intake')).bin));
  return ref;
}
function picture(of: string, usage = 'qc_finding', state = 'approved'): string {
  const ref = toDisplayId('asset', newId('asset'));
  pictures.set(ref, { usage, subjectId: fromDisplayId('piece', of), state });
  return ref;
}
const CHECKLIST: ChecklistBody = {
  items: [
    { item: 'sample_rim', label: 'Sample: the rim' },
    { item: 'sample_glaze', label: 'Sample: the glaze' },
    { item: 'sample_base', label: 'Sample: the base' },
  ],
  findings: [
    { code: 'QC.SAMPLE_SCUFF', severity: 'minor', label: 'Sample scuff', everyCraft: true },
    { code: 'QC.SAMPLE_BLEED', severity: 'minor', label: 'Sample bleed', everyCraft: false },
    { code: 'QC.SAMPLE_CRACK', severity: 'major', label: 'Sample crack', everyCraft: true },
  ],
};
const ITEMS = CHECKLIST.items.map(({ item }) => item);
const class_ = { layers: 1, cornerBlocks: false, voidFill: true };
const SPEC: PackingSpecBody = {
  robust: class_,
  moderate: { ...class_, layers: 2 },
  fragile: { ...class_, layers: 3, cornerBlocks: true },
  very_fragile: { ...class_, layers: 4, cornerBlocks: true },
};
/** Written by one founder, approved by the other, and put in force by the first. */
async function inForce(
  input:
    | { readonly kind: 'checklist'; readonly craft: string; readonly body: ChecklistBody }
    | { readonly kind: 'packing_spec'; readonly body: PackingSpecBody },
): Promise<void> {
  const draft = newUuidV7();
  const justification = 'A labelled sample for tests';
  const { requestId } = await desk().writeStandard(founder, { ...input, draft, justification });
  const request = approvals.get(requestId);
  if (request !== undefined) request.approvedBy = otherFounder.actor;
  await desk().activateStandard(founder, { draft, approvalId: requestId });
}
const inspection = (ref: string) => ({
  attempt: newUuidV7(),
  piece: ref,
  itemsChecked: ITEMS,
  findings: [] as { item: string; code: string; note: string | null }[],
  photo: null as string | null,
});
const found = (code: string, item = 'sample_rim', note: string | null = null) => ({
  item,
  code,
  note,
});
const box = (ref: string) => ({
  packing: newUuidV7(),
  piece: ref,
  fragility: 'fragile' as const,
  grossWeightG: 1400,
  dimensionsMm: { length: 350, width: 250, height: 200 },
});
interface Wire {
  readonly event_type: string;
  readonly occurred_at: string;
  readonly client_occurred_at: string | null;
  readonly observation_confidence: string;
  readonly actor: string;
  readonly payload: Record<string, unknown>;
}
const published = async (ref: string) =>
  (
    await sql(
      `SELECT envelope FROM app.outbox WHERE topic = 'kalakar.supply.hub.v1'
         AND aggregate_id = $1 ORDER BY outbox_id`,
      [ref],
    )
  ).map(({ envelope }) => envelope as Wire);
const audits = async (id: string) =>
  (
    await sql(
      `SELECT envelope -> 'payload' AS p FROM app.outbox WHERE event_type = 'AuditRecorded'
         AND envelope -> 'payload' ->> 'entity_id' = $1 ORDER BY outbox_id`,
      [id],
    )
  ).map(({ p }) => (p as { action: string }).action);
const queueOf = async (ref: string) =>
  (await desk().exceptions(lead, hub)).filter(({ subject }) => subject === ref);
const micro = (at: Date) => at.toISOString().replace('Z', '000Z');

beforeAll(async () => {
  database = await startPostgres(['DM-09']);
  const env = (role: 'app' | 'migrator') => {
    if (database === undefined) throw new Error('Expected the database');
    return database.connection(DATABASE, `${DATABASE}_${role}`);
  };
  pool = createPool(env('app'));
  owner = createPool({ ...env('migrator'), max: 1 });
  const connection = env('app');
  const seed = {
    KLK_PG_HOST: connection.host,
    KLK_PG_PORT: String(connection.port),
    KLK_PG_TRUST: 'true',
    HUB_SEED: JSON.stringify([
      { code: 'SAMPLE_HUB', name: 'Sample hub', city: 'Sample city', pincode: '560001' },
    ]),
  };
  await seedHubs(seed);
  await seedHubs(seed);
  hub = (await desk().hubs(lead))[0]?.hub ?? '';
}, 120_000);
afterAll(async () => {
  await Promise.all([pool.end(), owner.end()]);
  await database?.stop();
}, 60_000);
beforeEach(() => {
  clock = START;
  asked = [];
  denied = undefined;
  anyoneSpends = false;
  maker = { kind: 'none' };
  shop = null;
  site = null;
  drawn = undefined;
});

describe('hubs and their bins (2.09, DM-09 §03)', () => {
  it('has the hubs a deployment seeds, once, and refuses a bad list', async () => {
    expect(await desk().hubs(lead)).toEqual([
      {
        hub,
        code: 'SAMPLE_HUB',
        name: 'Sample hub',
        city: 'Sample city',
        pincode: '560001',
        active: true,
      },
    ]);
    await expect(seedHubs({ HUB_SEED: '[{"code":"x"}]' })).rejects.toThrow('HUB_SEED');
    await seedHubs({});
  });

  it('adds a bin with a code that can be said across a room, and retires an empty one', async () => {
    const input = {
      bin: newUuidV7(),
      hub,
      code: ' in-01-01 ',
      zone: 'intake' as const,
      kind: 'shelf' as const,
      capacity: 2,
    };
    const made = await desk().addBin(lead, input);
    expect(asked.at(-1)).toMatchObject({ permission: 'hub.bin.manage' });
    expect(made).toEqual({
      bin: input.bin,
      hub,
      code: 'IN-01-01',
      zone: 'intake',
      kind: 'shelf',
      capacity: 2,
      active: true,
      holds: 0,
    });
    expect(await desk().addBin(lead, input)).toEqual(made);
    for (const [over, code] of [
      [{ capacity: 3 }, 'HUB.CONFLICT'],
      [{ bin: newUuidV7() }, 'HUB.BIN_CODE_TAKEN'],
      [{ bin: newUuidV7(), code: 'IN-01-02', hub: newUuidV7() }, 'HUB.UNKNOWN_HUB'],
      [{ bin: newUuidV7(), code: 'shelf three' }, 'HUB.BAD_ENTRY'],
      [{ bin: newUuidV7(), code: 'IN-01-03', kind: 'cabinet' }, 'HUB.CABINET_ZONE'],
    ] as const) {
      await expect(desk().addBin(lead, { ...input, ...over })).rejects.toMatchObject({ code });
    }
    const ref = piece();
    await desk().receive(assistant, intake(ref, input.bin));
    expect((await desk().bins(lead, hub)).find((one) => one.bin === input.bin)?.holds).toBe(1);
    await expect(desk().retireBin(lead, input.bin)).rejects.toMatchObject({
      code: 'HUB.BIN_NOT_EMPTY',
    });
    await desk().moveToBin(assistant, { piece: ref, bin: (await bin('qc')).bin });
    expect(await desk().retireBin(lead, input.bin)).toMatchObject({ active: false, holds: 0 });
    expect(await audits(input.bin)).toEqual(['added', 'retired']);
    await expect(desk().receive(assistant, intake(piece(), input.bin))).rejects.toMatchObject({
      code: 'HUB.BIN_RETIRED',
    });
  });
});

describe('the goods-in bench (2.10, DM-09 §03, D-25)', () => {
  it('books a piece in against its line, once in its life, with the tablet’s own time', async () => {
    const ref = piece();
    const shelf = await bin('intake');
    const batch = toDisplayId('batch', newId('batch'));
    const line = newUuidV7();
    lines.set(line, { batch, piece: ref, batchState: 'arrived' });
    // Twenty minutes ago; the tablet is five minutes fast.
    const input = {
      ...intake(ref, shelf.bin),
      arrival: { kind: 'cluster_batch' as const, batch, line },
      device: tablet(300_000, 1_200_000),
    };
    const held = await desk().receive(assistant, input);
    expect(asked.at(-1)).toMatchObject({
      permission: 'hub.intake',
      scope: { cluster: pieces.get(ref)?.clusterId, craft: fromDisplayId('craft', craft) },
    });
    expect(held).toEqual({
      piece: ref,
      hub,
      bin: { bin: shelf.bin, code: shelf.code, zone: 'intake' },
      arrivalKind: 'cluster_batch',
      batch,
      condition: 'sound',
      conditionNote: null,
      receivedBy: assistant.actor,
      receivedAt: later(-1_200_000),
      attempts: [],
      packed: null,
      dispatched: null,
      next: 'inspect',
    });
    expect(await desk().receive(assistant, input)).toEqual(held);
    await expect(
      desk().receive(assistant, { ...input, intake: newUuidV7() }),
    ).rejects.toMatchObject({ code: 'HUB.RECEIVED_ALREADY' });
    expect(await published(ref)).toMatchObject([
      {
        event_type: 'ItemReceived',
        occurred_at: micro(later(-1_200_000)),
        client_occurred_at: micro(later(-900_000)),
        observation_confidence: 'reported',
        payload: {
          piece_ref: ref,
          hub_ref: hub,
          hub_code: 'SAMPLE_HUB',
          bin_code: shelf.code,
          arrival_kind: 'cluster_batch',
          condition: 'sound',
          batch_ref: batch,
          line_ref: line,
          clock_offset_ms: 300_000,
        },
      },
    ]);
    expect(await audits(ref)).toEqual(['received']);
    expect((await desk().floor(lead, hub)).some(({ piece: one }) => one === ref)).toBe(true);
    expect(await queueOf(ref)).toEqual([]);
    expect(await desk().bookedFrom(lead, [batch, 'not-a-batch'])).toEqual([{ batch, piece: ref }]);
    expect(await desk().bookedFrom(lead, [])).toEqual([]);
  });

  it('refuses a line that is not this piece’s, and a batch still on the road', async () => {
    const ref = piece();
    const where = (await bin('intake')).bin;
    const batch = toDisplayId('batch', newId('batch'));
    const line = (of: string, batchState: BatchState) => {
      const id = newUuidV7();
      lines.set(id, { batch, piece: of, batchState });
      return {
        ...intake(ref, where),
        arrival: { kind: 'cluster_batch' as const, batch, line: id },
      };
    };
    for (const [input, code] of [
      [line(piece(), 'arrived'), 'HUB.NOT_THAT_PIECE'],
      [line(ref, 'in_transit'), 'HUB.BATCH_NOT_HERE'],
      [
        { ...line(ref, 'arrived'), arrival: { kind: 'cluster_batch', batch, line: newUuidV7() } },
        'HUB.UNKNOWN_LINE',
      ],
      [{ ...intake(ref, where), conditionNote: null, condition: 'damaged' }, 'HUB.BAD_ENTRY'],
      [intake(piece({ isSynthetic: false }), where), 'HUB.UNKNOWN_PIECE'],
      [intake(toDisplayId('piece', newId('piece')), where), 'HUB.UNKNOWN_PIECE'],
    ] as const) {
      await expect(desk().receive(assistant, input)).rejects.toMatchObject({ code });
    }
    await expect(desk().viewPiece(lead, ref)).rejects.toMatchObject({ code: 'HUB.NOT_RECEIVED' });
  });

  it('keeps a damaged or wrong piece apart, and puts it on the queue for its receiver', async () => {
    const apart = await bin('quarantine');
    const hurt = piece();
    const damaged = {
      ...intake(hurt, apart.bin),
      condition: 'damaged' as const,
      conditionNote: 'A sample chip on the rim (placeholder)',
    };
    await expect(
      desk().receive(assistant, { ...damaged, bin: (await bin('intake')).bin }),
    ).rejects.toMatchObject({ code: 'HUB.WRONG_ZONE' });
    await desk().receive(assistant, damaged);
    expect((await published(hurt)).map(({ event_type: type }) => type)).toEqual([
      'ItemReceived',
      'DamageRecorded',
    ]);
    expect(await queueOf(hurt)).toMatchObject([
      {
        kind: 'damage_on_arrival',
        reasonCode: 'HUB.DAMAGE_ON_ARRIVAL',
        detail: 'A sample chip on the rim (placeholder)',
        owner: assistant.actor,
        dueAt: later(48 * HOUR),
        status: 'open',
        raisedAt: START,
      },
    ]);
    const wrong = piece();
    await desk().receive(assistant, {
      ...intake(wrong, apart.bin),
      condition: 'wrong_item',
      conditionNote: 'Not the sample described',
    });
    expect((await published(wrong)).map(({ event_type: type }) => type)).toEqual(['ItemReceived']);
    expect(await queueOf(wrong)).toMatchObject([{ kind: 'intake_mismatch' }]);
    // And a sound piece is never put among them.
    await expect(desk().receive(assistant, intake(piece(), apart.bin))).rejects.toMatchObject({
      code: 'HUB.WRONG_ZONE',
    });
    await expect(
      desk().moveToBin(assistant, { piece: hurt, bin: (await bin('qc')).bin }),
    ).rejects.toMatchObject({ code: 'HUB.WRONG_ZONE' });
  });

  it('refuses a tablet more than three days out, and asks somebody to look at it', async () => {
    const ref = piece();
    const where = (await bin('intake')).bin;
    for (const device of [tablet(0, 73 * HOUR), tablet(80 * HOUR)]) {
      await expect(
        desk().receive(assistant, { ...intake(ref, where), device }),
      ).rejects.toMatchObject({ code: 'HUB.SKEW_EXCEEDED' });
    }
    expect((await queueOf(ref)).map(({ kind }) => kind)).toEqual(['clock_skew', 'clock_skew']);
    expect(await published(ref)).toEqual([]);
  });

  it('gives a bin’s last place to one of two people', async () => {
    const small = await bin('intake', 1);
    // Both are at the bin before either has it: what one read before waiting is not believed.
    const both = await whileHeld(small.bin, 2, () =>
      Promise.allSettled([
        desk().receive(assistant, intake(piece(), small.bin)),
        desk().receive(lead, intake(piece(), small.bin)),
      ]),
    );
    expect(both.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(
      both.flatMap((o): unknown[] => (o.status === 'rejected' ? [o.reason as unknown] : [])),
    ).toMatchObject([{ code: 'HUB.BIN_FULL' }]);
  });
});

describe('the standards two founders write (2.11, 2.12, DM-09 §04; decision 0075)', () => {
  const other = toDisplayId('craft', newId('craft'));

  it('is in force only once the other founder approved exactly that text', async () => {
    expect(await desk().checklist(lead, other)).toBeNull();
    expect(await desk().packingSpec(lead)).toBeNull();
    const draft = newUuidV7();
    const { requestId } = await desk().writeStandard(founder, {
      kind: 'checklist',
      craft: other,
      draft,
      body: CHECKLIST,
      justification: 'A labelled sample for tests',
    });
    expect(await desk().standardDrafts(lead)).toMatchObject([
      {
        draft,
        kind: 'checklist',
        craft: other,
        versionNo: 1,
        body: CHECKLIST,
        subjectRef: approvals.get(requestId)?.subjectRef,
      },
    ]);
    const activate = (by: Caller) => desk().activateStandard(by, { draft, approvalId: requestId });
    await expect(activate(founder)).rejects.toBeInstanceOf(NotPermitted);
    const request = approvals.get(requestId);
    if (request === undefined) throw new Error('Expected the request');
    request.approvedBy = otherFounder.actor;
    await expect(
      desk(true).activateStandard(founder, { draft, approvalId: requestId }),
    ).rejects.toMatchObject({ code: 'HUB.TEST_ACCOUNT' });
    expect(approvals.get(requestId)).toBe(request);
    await expect(activate(otherFounder)).rejects.toBeInstanceOf(NotPermitted);
    // Were Identity to let a third person spend it, the hub would still refuse: its writer does.
    anyoneSpends = true;
    await expect(activate(lead)).rejects.toMatchObject({ code: 'HUB.APPROVAL_REQUIRED' });
    anyoneSpends = false;
    approvals.set(requestId, request);
    // The text changed under the approval: it was for another.
    await sql(
      `UPDATE app.rule_version SET body = jsonb_set(body, '{items,0,label}', '"Other words"')
        WHERE rule_version_id = $1`,
      [draft],
    );
    expect((await desk().standardDrafts(lead))[0]?.subjectRef).not.toBe(request.subjectRef);
    await expect(activate(founder)).rejects.toBeInstanceOf(NotPermitted);
    await sql(
      `UPDATE app.rule_version SET body = jsonb_set(body, '{items,0,label}', to_jsonb($2::text))
        WHERE rule_version_id = $1`,
      [draft, CHECKLIST.items[0]?.label],
    );
    await activate(founder);
    expect(await desk().checklist(lead, other)).toMatchObject({
      version: `qc.checklist.${other.toLowerCase()}@1`,
      versionNo: 1,
      body: CHECKLIST,
      since: START,
    });
    expect(await desk().standardDrafts(lead)).toEqual([]);
    expect(await audits(draft)).toEqual(['activated']);
    await expect(activate(founder)).rejects.toMatchObject({ code: 'HUB.UNKNOWN_DRAFT' });
  });

  it('supersedes the version before, and a code never changes what it means', async () => {
    clock = later(HOUR);
    const body = { ...CHECKLIST, items: CHECKLIST.items.slice(0, 2) };
    await inForce({ kind: 'checklist', craft: other, body });
    expect(await desk().checklist(lead, other)).toMatchObject({ versionNo: 2, body });
    expect(
      await sql(
        `SELECT version_no AS v, status, effective_to AS ended FROM app.rule_version
          WHERE rule_set = $1 ORDER BY version_no`,
        [`qc.checklist.${other.toLowerCase()}`],
      ),
    ).toEqual([
      { v: 1, status: 'superseded', ended: later(HOUR) },
      { v: 2, status: 'active', ended: null },
    ]);
    const [scuff, bleed] = CHECKLIST.findings;
    if (scuff === undefined || bleed === undefined) throw new Error('Expected the codes');
    clock = later(2 * HOUR);
    await expect(
      inForce({
        kind: 'checklist',
        craft: other,
        body: { ...CHECKLIST, findings: [{ ...scuff, severity: 'major' }] },
      }),
    ).rejects.toMatchObject({ code: 'HUB.CODE_MEANS_OTHERWISE' });
    // One craft's own code is not another's to use.
    await expect(
      inForce({ kind: 'checklist', craft, body: { ...CHECKLIST, findings: [bleed] } }),
    ).rejects.toMatchObject({ code: 'HUB.CODE_MEANS_OTHERWISE' });
    expect(await desk().checklist(lead, other)).toMatchObject({ versionNo: 2 });
  });

  it('does not let an older approved checklist replace a newer one', async () => {
    const id = toDisplayId('craft', newId('craft'));
    const draft = newUuidV7();
    const body = {
      items: CHECKLIST.items,
      findings: CHECKLIST.findings.filter(({ everyCraft }) => everyCraft),
    };
    const { requestId } = await desk().writeStandard(founder, {
      kind: 'checklist',
      craft: id,
      draft,
      body,
      justification: 'Synthetic earlier version',
    });
    const request = approvals.get(requestId);
    if (request === undefined) throw new Error('Expected the earlier request');
    request.approvedBy = otherFounder.actor;
    const changed = { ...body, items: body.items.slice(0, 2) };
    await inForce({ kind: 'checklist', craft: id, body: changed });
    await expect(
      desk().activateStandard(founder, { draft, approvalId: requestId }),
    ).rejects.toMatchObject({ code: 'HUB.WRITTEN_MEANWHILE' });
    expect(await desk().checklist(lead, id)).toMatchObject({ versionNo: 2, body: changed });
    expect(await audits(draft)).toEqual([]);
  });

  it('refuses a synthetic production writer before asking Identity or keeping a draft', async () => {
    const before = await desk().standardDrafts(lead);
    const count = approvals.size;
    const draft = {
      draft: newUuidV7(),
      kind: 'packing_spec' as const,
      body: SPEC,
      justification: 'Synthetic specification for tests',
    };
    await expect(desk(true).writeStandard(founder, draft)).rejects.toMatchObject({
      code: 'HUB.TEST_ACCOUNT',
    });
    denied = 'hub.view';
    try {
      await expect(desk().writeStandard(founder, draft)).rejects.toBeInstanceOf(NotPermitted);
    } finally {
      denied = undefined;
    }
    expect(approvals.size).toBe(count);
    expect(await desk().standardDrafts(lead)).toEqual(before);
  });

  it('refuses what is not a standard', async () => {
    const [item] = CHECKLIST.items;
    const [code] = CHECKLIST.findings;
    if (item === undefined || code === undefined) throw new Error('Expected the samples');
    for (const body of [
      { ...CHECKLIST, items: [] },
      { ...CHECKLIST, items: [item, item] },
      { ...CHECKLIST, findings: [{ ...code, code: 'HUB.NOT_QC' }] },
      { ...CHECKLIST, items: [{ item: 'Not An Item', label: 'x' }] },
    ]) {
      await expect(
        desk().writeStandard(founder, {
          kind: 'checklist',
          craft,
          draft: newUuidV7(),
          body,
          justification: 'A labelled sample for tests',
        }),
      ).rejects.toMatchObject({ code: 'HUB.BAD_STANDARD' });
    }
  });
});

describe('inspection (2.11, DM-09 §05, §06)', () => {
  const body: ChecklistBody = {
    items: CHECKLIST.items,
    findings: CHECKLIST.findings.filter(({ everyCraft }) => everyCraft),
  };

  it('waits for the craft’s checklist, and for the piece to have been received', async () => {
    const ref = await received();
    await expect(desk().inspect(assistant, inspection(ref))).rejects.toMatchObject({
      code: 'HUB.NO_CHECKLIST',
    });
    await inForce({ kind: 'checklist', craft, body });
    await expect(desk().inspect(assistant, inspection(piece()))).rejects.toMatchObject({
      code: 'HUB.NOT_RECEIVED',
    });
  });

  it('passes a piece with nothing found, once every item was walked, and that is settled', async () => {
    const version = (await desk().checklist(lead, craft))?.version;
    expect(version).toMatch(/^qc\.checklist\.craft_[0-9a-z]{26}@[1-9]$/);
    const ref = await received();
    const input = inspection(ref);
    await expect(
      desk().inspect(assistant, { ...input, itemsChecked: ITEMS.slice(0, 2) }),
    ).rejects.toMatchObject({ code: 'HUB.CHECKLIST_NOT_WALKED' });
    const passed = await desk().inspect(assistant, input);
    expect(asked.at(-1)).toMatchObject({ permission: 'hub.qc.verdict.record' });
    expect(passed.next).toBe('pack');
    expect(passed.attempts).toEqual([
      {
        attempt: input.attempt,
        ref: expect.stringMatching(/^qc_/) as unknown,
        attemptNo: 1,
        verdict: 'passed',
        reasonCode: 'QC.PASSED',
        itemsChecked: 3,
        checklistVersion: version,
        inspector: assistant.actor,
        photo: null,
        inspectedAt: START,
        findings: [],
      },
    ]);
    expect(await desk().inspect(assistant, input)).toEqual(passed);
    await expect(desk().inspect(lead, inspection(ref))).rejects.toMatchObject({
      code: 'HUB.QC_SETTLED',
    });
    expect((await published(ref)).at(-1)).toMatchObject({
      event_type: 'QCPassed',
      payload: {
        piece_ref: ref,
        qc_ref: passed.attempts[0]?.ref,
        attempt_no: 1,
        craft_ref: craft,
        checklist_version: version,
        items_checked: 3,
        inspector: assistant.actor,
        reason_code: 'QC.PASSED',
      },
    });
  });

  it('sends a minor failure to rework, and looks again under the next number', async () => {
    const ref = await received();
    const first = await desk().inspect(assistant, {
      ...inspection(ref),
      itemsChecked: ['sample_rim'],
      findings: [found('QC.SAMPLE_SCUFF', 'sample_rim', ' A sample note ')],
    });
    expect(first.next).toBe('rework');
    expect(first.attempts[0]).toMatchObject({
      verdict: 'failed_minor',
      reasonCode: 'QC.SAMPLE_SCUFF',
      itemsChecked: 1,
      findings: [
        {
          item: 'sample_rim',
          code: 'QC.SAMPLE_SCUFF',
          severity: 'minor',
          label: 'Sample scuff',
          note: 'A sample note',
        },
      ],
    });
    expect((await published(ref)).at(-1)).toMatchObject({
      event_type: 'QCFailed',
      payload: {
        verdict: 'failed_minor',
        findings: [{ code: 'QC.SAMPLE_SCUFF', severity: 'minor', item: 'sample_rim' }],
        photo_ref: null,
      },
    });
    expect(await queueOf(ref)).toEqual([]);
    const second = await desk().inspect(lead, inspection(ref));
    const inspections = firstInspections(pool);
    expect((await inspections.read(START, later(1))).filter((r) => r.piece === ref)).toEqual([
      { piece: ref, receivedAt: START, passed: false },
    ]);
    expect(await inspections.read(later(-1), START)).toEqual([]);
    expect(await inspections.read(later(1), later(2))).toEqual([]);
    expect(second.attempts.map(({ attemptNo, verdict }) => [attemptNo, verdict])).toEqual([
      [1, 'failed_minor'],
      [2, 'passed'],
    ]);
  });

  it('fails a piece for anything major, with its photograph, for good', async () => {
    const ref = await received();
    const cracked = {
      ...inspection(ref),
      findings: [found('QC.SAMPLE_SCUFF'), found('QC.SAMPLE_CRACK', 'sample_base')],
    };
    await expect(desk().inspect(assistant, cracked)).rejects.toMatchObject({
      code: 'HUB.MAJOR_NEEDS_PHOTO',
    });
    for (const photo of [
      picture(piece()),
      picture(ref, 'condition_note'),
      picture(ref, 'qc_finding', 'withdrawn'),
    ]) {
      await expect(desk().inspect(assistant, { ...cracked, photo })).rejects.toMatchObject({
        code: 'HUB.PHOTO_NOT_OF_PIECE',
      });
    }
    const photo = picture(ref);
    const failed = await desk().inspect(assistant, { ...cracked, photo });
    expect(failed).toMatchObject({
      next: 'settled',
      attempts: [{ verdict: 'failed_major', reasonCode: 'QC.SAMPLE_CRACK', photo }],
    });
    expect((await published(ref)).at(-1)).toMatchObject({
      payload: { verdict: 'failed_major', reason_code: 'QC.SAMPLE_CRACK', photo_ref: photo },
    });
    expect(await queueOf(ref)).toMatchObject([
      { kind: 'qc_major_failure', detail: 'Sample crack', owner: assistant.actor },
    ]);
    await expect(desk().inspect(lead, inspection(ref))).rejects.toMatchObject({
      code: 'HUB.QC_SETTLED',
    });
    // It goes apart now, and nowhere else.
    await expect(
      desk().moveToBin(assistant, { piece: ref, bin: (await bin('packing')).bin }),
    ).rejects.toMatchObject({ code: 'HUB.WRONG_ZONE' });
    const apart = await bin('quarantine');
    expect(await desk().moveToBin(assistant, { piece: ref, bin: apart.bin })).toMatchObject({
      bin: { code: apart.code, zone: 'quarantine' },
    });
  });

  it('refuses a finding outside the checklist, or the same one twice', async () => {
    const ref = await received();
    for (const over of [
      { itemsChecked: [] },
      { itemsChecked: ['sample_rim', 'sample_rim'] },
      { itemsChecked: ['something_else'] },
      { itemsChecked: ['sample_rim'], findings: [found('QC.SAMPLE_SCUFF', 'sample_base')] },
      { findings: [found('QC.SAMPLE_BLEED')] },
      { findings: [found('QC.SAMPLE_SCUFF'), found('QC.SAMPLE_SCUFF')] },
    ]) {
      await expect(
        desk().inspect(assistant, { ...inspection(ref), ...over }),
      ).rejects.toMatchObject({ code: 'HUB.BAD_INSPECTION' });
    }
    expect((await desk().viewPiece(lead, ref)).attempts).toEqual([]);
  });
});

describe('the box and the door (2.12, 2.14, DM-09 §07, §11)', () => {
  it('packs a passed piece to the specification in force, once', async () => {
    const ref = await received();
    const input = box(ref);
    await expect(desk().pack(assistant, input)).rejects.toMatchObject({
      code: 'HUB.NO_PACKING_SPEC',
    });
    await inForce({ kind: 'packing_spec', body: SPEC });
    expect((await desk().packingSpec(lead))?.body).toEqual(SPEC);
    await expect(desk().pack(assistant, input)).rejects.toMatchObject({ code: 'HUB.NOT_PASSED' });
    await desk().inspect(assistant, inspection(ref));
    const packed = await desk().pack(assistant, input);
    expect(asked.at(-1)).toMatchObject({ permission: 'hub.pack' });
    expect(packed).toMatchObject({
      next: 'dispatch',
      packed: {
        fragility: 'fragile',
        specVersion: 'packing.spec@1',
        grossWeightG: 1400,
        dimensionsMm: { length: 350, width: 250, height: 200 },
        packedBy: assistant.actor,
        packedAt: START,
      },
    });
    expect(await desk().pack(assistant, input)).toEqual(packed);
    await expect(desk().pack(assistant, box(ref))).rejects.toMatchObject({
      code: 'HUB.PACKED_ALREADY',
    });
    expect((await published(ref)).at(-1)).toMatchObject({
      event_type: 'ItemPacked',
      payload: {
        order_ref: null,
        fragility_class: 'fragile',
        spec_version: 'packing.spec@1',
        gross_weight_g: 1400,
        length_mm: 350,
        width_mm: 250,
        height_mm: 200,
      },
    });
    await expect(desk().pack(assistant, { ...box(ref), grossWeightG: 0 })).rejects.toMatchObject({
      code: 'HUB.BAD_ENTRY',
    });
  });

  it('never packs a piece still kept apart', async () => {
    const ref = piece();
    const apart = await bin('quarantine');
    await desk().receive(assistant, {
      ...intake(ref, apart.bin),
      condition: 'damaged',
      conditionNote: 'A sample mark that came off (placeholder)',
    });
    await desk().inspect(assistant, inspection(ref));
    await expect(desk().pack(assistant, box(ref))).rejects.toMatchObject({
      code: 'HUB.IN_QUARANTINE',
    });
    // Found good, it may join the others, and then be packed.
    await desk().moveToBin(assistant, { piece: ref, bin: (await bin('ready')).bin });
    expect((await desk().pack(assistant, box(ref))).next).toBe('dispatch');
  });

  it('hands a packed piece to the courier whose parcel it is, or to who collects it', async () => {
    const ready = async () => {
      const ref = await received();
      await desk().inspect(assistant, inspection(ref));
      return ref;
    };
    const ref = await ready();
    parcels.push(
      { courier: 'SAMPLE_A', awb: 'SAMPLE-000001', status: 'label_generated' },
      { courier: 'SAMPLE_B', awb: 'SAMPLE-000002', status: 'delivered' },
    );
    const input = {
      dispatch: newUuidV7(),
      piece: ref,
      parcel: { courier: 'SAMPLE_A', awb: 'SAMPLE-000001' },
      handedOverTo: 'Sample courier van (placeholder)',
    };
    await expect(desk().dispatch(assistant, input)).rejects.toMatchObject({
      code: 'HUB.NOT_PACKED',
    });
    await desk().pack(assistant, box(ref));
    for (const parcel of [
      { courier: 'SAMPLE_B', awb: 'SAMPLE-000001' },
      { courier: 'SAMPLE_B', awb: 'SAMPLE-000002' },
    ]) {
      await expect(desk().dispatch(assistant, { ...input, parcel })).rejects.toMatchObject({
        code: 'HUB.UNKNOWN_PARCEL',
      });
    }
    const sent = await desk().dispatch(assistant, input);
    expect(asked.some(({ permission }) => permission === 'hub.dispatch')).toBe(true);
    expect(sent).toMatchObject({
      next: 'settled',
      dispatched: {
        courier: 'SAMPLE_A',
        awb: 'SAMPLE-000001',
        handedOverTo: 'Sample courier van (placeholder)',
        dispatchedBy: assistant.actor,
        dispatchedAt: START,
      },
    });
    expect(await desk().dispatch(assistant, input)).toEqual(sent);
    await expect(
      desk().dispatch(assistant, { ...input, dispatch: newUuidV7() }),
    ).rejects.toMatchObject({ code: 'HUB.GONE' });
    expect((await published(ref)).at(-1)).toMatchObject({
      event_type: 'ItemDispatched',
      payload: { courier_code: 'SAMPLE_A', awb: 'SAMPLE-000001', dispatched_at: micro(START) },
    });
    expect((await desk().floor(lead, hub)).some(({ piece: one }) => one === ref)).toBe(false);
    await expect(
      desk().moveToBin(assistant, { piece: ref, bin: (await bin('ready')).bin }),
    ).rejects.toMatchObject({ code: 'HUB.GONE' });
    expect(await audits(ref)).toEqual(['received', 'inspected', 'packed', 'dispatched']);

    const collected = await ready();
    await desk().pack(assistant, box(collected));
    await desk().dispatch(assistant, {
      ...input,
      dispatch: newUuidV7(),
      piece: collected,
      parcel: null,
      handedOverTo: 'A sample gallery, collected',
    });
    expect((await published(collected)).at(-1)).toMatchObject({
      payload: { courier_code: null, awb: null },
    });
  });
});

describe('the story card (2.13, plan stage 2)', () => {
  let made = 0;
  let reference = '';
  /** A reference is one piece's own. */
  beforeEach(() => {
    made += 1;
    reference = `K7M2P9QX4R${String(made).padStart(2, '0')}`;
  });
  const passed = async (verificationRef: string | null = reference) => {
    const ref = await received({ verificationRef });
    await desk().inspect(assistant, inspection(ref));
    return ref;
  };
  const inShop = (of: string) => {
    const words: Partial<PublicCraft> = {
      craft,
      name: 'Sample craft',
      summary: 'A sample summary.',
      careMd: '- Keep it dry.',
    };
    const listing: Partial<PublicListing> = { piece: of, title: 'Sample bowl' };
    shop = {
      crafts: () => Promise.resolve([{ craft: 'craft_other' }, words] as PublicCraft[]),
      listings: ({ piece: one }) =>
        Promise.resolve((one === of ? [listing] : []) as PublicListing[]),
    };
  };

  it('says what the maker agreed to, what the craft is and how to care for it', async () => {
    const ref = await passed();
    inShop(ref);
    site = 'https://kalakar.example';
    maker = { kind: 'shown', displayName: 'Sample Maker', village: 'Sample village', story: null };
    const card = await desk().storyCard(assistant, ref);
    expect(asked.at(-1)).toMatchObject({ permission: 'hub.pack' });
    expect(card).toMatchObject({ reference, missing: [] });
    expect(drawn).toEqual({
      title: 'Sample bowl',
      craft: { name: 'Sample craft', about: 'A sample summary.' },
      maker: { name: 'Sample Maker', village: 'Sample village', story: null },
      care: '- Keep it dry.',
      reference,
      certificate: `https://kalakar.example/verify/${reference}`,
      sample: true,
    });
  });

  it('says nothing of a maker who took their words back, and what else it left out', async () => {
    const ref = await passed();
    maker = { kind: 'withheld', reason: 'PRIVACY.CONSENT_WITHDRAWN' };
    const { missing } = await desk().storyCard(assistant, ref);
    expect(drawn).toMatchObject({ maker: null, title: null, craft: null, certificate: null });
    expect(missing).toEqual(['title', 'maker', 'craft', 'care', 'certificate_address']);
  });

  it('is for a piece that passed, and has its reference', async () => {
    const waiting = await received({ verificationRef: reference });
    await expect(desk().storyCard(assistant, waiting)).rejects.toMatchObject({
      code: 'HUB.NOT_PASSED',
    });
    await expect(desk().storyCard(assistant, await passed(null))).rejects.toMatchObject({
      code: 'HUB.NO_REFERENCE_YET',
    });
    expect(drawn).toBeUndefined();
  });

  it('is two A6 sides with every word on them, whatever the script', async () => {
    const full: StoryCard = {
      title: 'A sample title long enough to need a second line on a small card',
      craft: { name: 'Sample craft', about: 'One paragraph.\n\nAnother one.' },
      maker: {
        name: 'नमूना कारीगर',
        village: 'Sample village',
        story: 'I began at ten. मैं यह काम करती हूँ। My brother Śrīdhara helps.',
      },
      care: '- Keep it dry.\n- Keep it out of the sun.',
      reference,
      certificate: `https://kalakar.example/verify/${reference}`,
      sample: false,
    };
    const read = async (card: StoryCard) =>
      Buffer.from(await storyCardPdf(card, { compress: false })).toString('latin1');
    const pdf = await read(full);
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf.match(/\/Type \/Page\b/g)).toHaveLength(2);
    expect(pdf).toContain('/MediaBox [0 0 297.64 419.53]');
    // Each part of each line is set at a place: all of them lie between the card's margins.
    const heights = [...pdf.matchAll(/1 0 0 1 ([\d.-]+) ([\d.-]+) Tm/g)].map((at) => Number(at[2]));
    expect(heights.length).toBeGreaterThan(12);
    expect(Math.min(...heights)).toBeGreaterThan(20);
    expect(Math.max(...heights)).toBeLessThan(400);
    // The Hindi and the accented letters are drawn in faces that have them.
    for (const face of ['NotoSansDevanagari', 'Jost', 'BodoniModa', 'DMMono']) {
      expect(pdf).toMatch(new RegExp(`/BaseFont /[A-Z]+\\+${face}`));
    }
    const sample = await read({ ...full, sample: true });
    expect(sample.length).toBeGreaterThan(pdf.length);
  });

  it('cuts a line where its script changes, and takes Markdown’s marks off', () => {
    expect(scriptRuns('मैं Śrī ok', 'body')).toEqual([
      { font: 'hindi', text: 'मैं ' },
      { font: 'bodyExt', text: 'Ś' },
      { font: 'body', text: 'r' },
      { font: 'bodyExt', text: 'ī ' },
      { font: 'body', text: 'ok' },
    ]);
    expect(
      plainParagraphs(
        '# Care\n\nWash **gently**, see [the page](https://x.example).\n- Dry\n- Keep',
      ),
    ).toEqual(['Care', 'Wash gently, see the page.', '• Dry', '• Keep']);
  });
});

describe('the queue (2.15, DM-09 §11)', () => {
  const raised = () => ({
    exception: newUuidV7(),
    hub,
    kind: 'unscannable_tag' as const,
    subject: piece(),
    detail: 'The sample tag does not read (placeholder)',
    dueAt: later(5 * HOUR),
  });

  it('is one list by what is due, an escalated one still on it, until a second person settles it', async () => {
    const [late, soon] = [
      { ...raised(), dueAt: later(30 * HOUR) },
      { ...raised(), dueAt: later(HOUR) },
    ];
    // The one due first is raised first, so that the newest is not also the one due soonest.
    const first = await desk().raiseException(assistant, soon);
    expect(await desk().raiseException(assistant, soon)).toEqual(first);
    clock = later(60_000);
    expect(await desk().raiseException(assistant, late)).toMatchObject({
      status: 'open',
      reasonCode: 'HUB.UNSCANNABLE_TAG',
      owner: assistant.actor,
    });
    clock = START;
    const mine = async () =>
      (await desk().exceptions(lead, hub)).flatMap(({ exception, status }) =>
        [late, soon].some((one) => one.exception === exception) ? [[exception, status]] : [],
      );
    const move = (exception: string, to: 'in_progress' | 'escalated') =>
      desk().progressException(lead, { exception, to });
    await move(soon.exception, 'in_progress');
    await move(soon.exception, 'escalated');
    await expect(move(soon.exception, 'in_progress')).rejects.toMatchObject({
      code: 'HUB.WRONG_STATE',
    });
    expect(await mine()).toEqual([
      [soon.exception, 'escalated'],
      [late.exception, 'open'],
    ]);
    const settle = (by: Caller, reasonCode = DONE) =>
      desk().resolveException(by, { exception: soon.exception, reasonCode });
    await expect(settle(assistant)).rejects.toMatchObject({ code: 'HUB.OWN_EXCEPTION' });
    await expect(settle(lead, 'HUB.INVENTED')).rejects.toMatchObject({ code: 'HUB.CODE_UNKNOWN' });
    const settled = await settle(lead);
    expect(asked.at(-1)).toMatchObject({
      permission: 'hub.exception.resolve',
      dualControl: 'own_row',
    });
    expect(settled).toMatchObject({
      status: 'resolved',
      resolutionReason: DONE,
      resolvedBy: lead.actor,
      resolvedAt: START,
    });
    expect(await settle(lead)).toEqual(settled);
    await expect(settle(founder)).rejects.toMatchObject({ code: 'HUB.SETTLED_ALREADY' });
    await expect(move(soon.exception, 'escalated')).rejects.toMatchObject({
      code: 'HUB.WRONG_STATE',
    });
    expect(await mine()).toEqual([[late.exception, 'open']]);
    expect(await audits(soon.exception)).toEqual(['raised', 'claimed', 'escalated', 'resolved']);
    for (const over of [{ dueAt: START }, { detail: ' ' }, { hub: newUuidV7() }]) {
      await expect(
        desk().raiseException(assistant, { ...raised(), ...over }),
      ).rejects.toMatchObject({ code: expect.stringMatching(/BAD_ENTRY|UNKNOWN_HUB/) as unknown });
    }
  });

  it('holds what a reconciled batch says arrived and nobody booked in', async () => {
    const [booked, absent, lost, foundLate] = [await received(), piece(), piece(), piece()];
    const batch = toDisplayId('batch', newId('batch'));
    const line = (
      ref: string,
      outcome: 'matched' | 'missing',
      settled: 'resolved' | 'written_off' | null,
    ) => ({
      line_ref: newUuidV7(),
      piece_ref: ref,
      line_kind: 'new_stock' as const,
      outcome,
      settled,
    });
    const event = {
      ...BatchReconciled.create({
        aggregateId: batch,
        context: {
          actor: lead.actor,
          correlationId: lead.correlationId,
          isSynthetic: true,
        },
        occurredAt: START,
        payload: {
          batch_ref: batch,
          cluster_ref: newUuidV7(),
          reconciled_at: rfc3339(START),
          lines: [
            line(booked, 'matched', null),
            line(absent, 'matched', null),
            line(lost, 'missing', 'written_off'),
            line(foundLate, 'missing', 'resolved'),
          ],
          unexpected_count: 0,
        },
      }),
      recorded_at: rfc3339(new Date()),
    };
    const projection = bookedIn(pool);
    expect(await projection.handle(event)).toBe('handled');
    expect(await projection.handle(event)).toBe('duplicate');
    expect(await queueOf(booked)).toEqual([]);
    expect(await queueOf(lost)).toEqual([]);
    for (const ref of [absent, foundLate]) {
      expect(await queueOf(ref)).toMatchObject([
        { kind: 'intake_mismatch', owner: lead.actor, dueAt: later(48 * HOUR) },
      ]);
    }
  });
});

describe('who may (2.09 to 2.15; decision 0075)', () => {
  it('asks for each step’s own permission, and does nothing without it', async () => {
    const ref = await received();
    const steps: [Permission, () => Promise<unknown>][] = [
      ['hub.view', () => desk().hubs(lead)],
      ['hub.view', () => desk().bins(lead, hub)],
      ['hub.view', () => desk().floor(lead, hub)],
      ['hub.view', () => desk().bookedFrom(lead, [])],
      ['hub.view', () => desk().viewPiece(lead, ref)],
      ['hub.view', () => desk().exceptions(lead, hub)],
      ['hub.view', () => desk().checklist(lead, craft)],
      ['hub.view', () => desk().standardDrafts(lead)],
      ['hub.bin.manage', () => bin('intake')],
      ['hub.intake', async () => desk().receive(assistant, intake(piece(), newUuidV7()))],
      ['hub.intake', () => desk().moveToBin(assistant, { piece: ref, bin: newUuidV7() })],
      ['hub.qc.verdict.record', () => desk().inspect(assistant, inspection(ref))],
      ['hub.pack', () => desk().pack(assistant, box(ref))],
      ['hub.pack', () => desk().storyCard(assistant, ref)],
      [
        'hub.dispatch',
        () =>
          desk().dispatch(assistant, {
            dispatch: newUuidV7(),
            piece: ref,
            parcel: null,
            handedOverTo: 'x',
          }),
      ],
    ];
    const before = await desk().viewPiece(lead, ref);
    for (const [permission, attempt] of steps) {
      denied = permission;
      await expect(attempt()).rejects.toBeInstanceOf(NotPermitted);
    }
    denied = undefined;
    expect(await desk().viewPiece(lead, ref)).toEqual(before);
  });

  it('gives a real account no synthetic code, and a test account no hand where real ones are', async () => {
    expect(await desk().hubCodes(real)).toEqual({ resolutions: [], synthetic: false });
    expect(await desk().hubCodes(lead)).toEqual({ resolutions: [DONE], synthetic: true });
    const ref = await received();
    await expect(desk(true).inspect(assistant, inspection(ref))).rejects.toMatchObject({
      code: 'HUB.TEST_ACCOUNT',
    });
    await expect(
      desk(true).addBin(lead, {
        bin: newUuidV7(),
        hub,
        code: 'Z-99-99',
        zone: 'qc',
        kind: 'shelf',
        capacity: 1,
      }),
    ).rejects.toMatchObject({ code: 'HUB.TEST_ACCOUNT' });
    // It may look at all of it.
    expect((await desk(true).viewPiece(lead, ref)).piece).toBe(ref);
    expect((await desk(true).floor(lead, hub)).length).toBeGreaterThan(0);
  });

  it('brings the host its desk and its consumer', async () => {
    if (database === undefined) throw new Error('Expected the database');
    const connection = database.connection(DATABASE, `${DATABASE}_app`);
    const contracts = new ContractRegistry();
    const running = await HUB_OPS.start({
      env: {
        KALAKAR_ENV: 'test',
        KLK_PG_HOST: connection.host,
        KLK_PG_PORT: String(connection.port),
        KLK_PG_TRUST: 'true',
      },
      contracts,
      provide: (token, implementation) => {
        contracts.bind(token, implementation);
      },
    });
    try {
      expect(running.consumers?.map(({ group }) => group)).toEqual(['hub.batch_projection']);
      await running.health?.[0]?.check();
      expect(Object.keys(contracts.resolve(HUB_DESK)).sort()).toEqual(Object.keys(desk()).sort());
    } finally {
      await running.stop?.();
    }
  });
});
