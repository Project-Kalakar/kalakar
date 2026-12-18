import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type { TravelPiece } from '@kalakar/contracts';
import { createPool, transaction, type Pool } from '@kalakar/db';
import { PieceRetired, PieceStateChanged, rfc3339 } from '@kalakar/events';
import { fromDisplayId, newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import {
  NotPermitted,
  type AccessContract,
  type AccessRequest,
  type Caller,
  type Permission,
} from '@kalakar/permissions';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { batches } from '../../src/application/batches.js';
import { consignments } from '../../src/application/consignments.js';
import { manifest } from '../../src/application/manifest.js';
import { calendar } from '../../src/application/calendar.js';
import { reconciliation } from '../../src/application/reconciliation.js';
import { addDays, indiaDay } from '../../src/domain/days.js';
import { stoppedPieces } from '../../src/events/pieces.js';

// Batches, their manifests and their reconciliation (task 2.02, DM-08 §04–§07). Every cluster, piece,
// receipt, carrier, cost and person is invented, and the codes are labelled synthetic ones (0073).
const DATABASE = 'kalakar_logistics';
const DISC = 'DISC.SYNTHETIC_REASON';
const BATCH = 'BATCH.SYNTHETIC_REASON';
const HOUR = 3_600_000;
const person = (): Caller => ({
  actor: toDisplayId('user', newId('user')),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
});
const coordinator = person();
const assistant = person();
const lead = person();
/** Not a test account. */
const real = person();
const staff = [coordinator, assistant, lead, real].map(({ actor }) => actor);
let asked: AccessRequest[] = [];
let denied: Permission | undefined;
let database: TestPostgres | undefined;
let pool: Pool;

// One instant for the whole file, so no test races the clock or India's midnight.
const START = new Date();
let clock = START;
const later = (ms: number) => new Date(START.getTime() + ms);
/** What SVC-03 would answer, by piece; `onAsk` runs while it is being asked. */
const world = new Map<string, TravelPiece>();
let onAsk: (() => Promise<unknown>) | undefined;
/** The clusters Artisan would name, by ID. */
const named = new Map<string, string>();

const access: AccessContract = {
  evaluate: (request) => {
    asked.push(request);
    const { caller, permission } = request;
    if (permission === denied || !staff.includes(caller.actor)) {
      return Promise.resolve({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
    }
    const second = permission.startsWith('batch.discrepancy.');
    if (second && request.dualControl !== 'own_row') {
      return Promise.resolve({ kind: 'approval_required', permission });
    }
    return Promise.resolve({
      kind: 'permit',
      authority: {
        context: {
          actor: caller.actor,
          correlationId: caller.correlationId,
          isSynthetic: caller.actor !== real.actor,
        },
        permissionUsed: permission,
        granted: { via: 'direct_grant' },
        elevation: second ? { kind: 'step_up', elevationId: newUuidV7() } : { kind: 'none' },
      },
    });
  },
};
const depsFor = (production: boolean) => ({
  pool,
  access: () => access,
  clusters: () => ({
    clusters: () =>
      Promise.resolve(
        [...named].map(([id, name]) => ({ id, name, batchWeekday: 2, active: true })),
      ),
  }),
  pieces: () => ({
    pieces: async (refs: readonly string[]) => {
      await onAsk?.();
      return refs.flatMap((ref) => world.get(ref) ?? []);
    },
    inVillage: (clusterId: string, { synthetic }: { readonly synthetic: boolean }) =>
      Promise.resolve(
        [...world.values()].filter(
          (one) =>
            one.clusterId === clusterId &&
            one.isSynthetic === synthetic &&
            one.location === 'with_artisan',
        ),
      ),
  }),
  production,
  now: () => clock,
});
const desk = (production = false) => ({
  ...calendar(depsFor(production)),
  ...batches(depsFor(production)),
  ...reconciliation(depsFor(production)),
  ...consignments(depsFor(production)),
});
const sql = async (text: string, params: readonly unknown[] = []) =>
  (await database?.asSuperuser(DATABASE, text, params)) ?? [];

/** A cluster with one planned departure, `days` from today. */
async function slot(days = 1): Promise<{ cluster: string; departure: string; day: string }> {
  const cluster = newUuidV7();
  return { cluster, ...(await slotIn(cluster, days)) };
}
async function slotIn(cluster: string, days: number): Promise<{ departure: string; day: string }> {
  const departure = newUuidV7();
  const day = addDays(indiaDay(START), days);
  await sql(
    `INSERT INTO app.batch_departure (batch_departure_id, cluster_id, departure_date,
       generated_from_weekday, status)
     VALUES ($1, $2, $3::date, extract(isodow FROM $3::date), 'planned')`,
    [departure, cluster, day],
  );
  return { departure, day };
}
function piece(cluster: string, over: Partial<TravelPiece> = {}): TravelPiece {
  const made: TravelPiece = {
    piece: toDisplayId('piece', newId('piece')),
    artisan: toDisplayId('artisan', newId('artisan')),
    craft: toDisplayId('craft', newId('craft')),
    clusterId: cluster,
    state: 'documented',
    location: 'with_artisan',
    stockPosture: 'hub_held',
    weightG: 900,
    verificationRef: null,
    isSynthetic: true,
    ...over,
  };
  world.set(made.piece, made);
  return made;
}
const created = async (where: { departure: string }) =>
  (
    await desk().createBatch(coordinator, {
      batchId: newUuidV7(),
      departure: where.departure,
      transportMode: 'bus_parcel',
      carrierNote: 'Sample bus parcel (placeholder)',
    })
  ).batch;
async function opened(where: { departure: string }): Promise<string> {
  const batch = await created(where);
  await desk().openBatch(coordinator, batch);
  return batch;
}
const entry = (batch: string, one: TravelPiece, weightG = 1000) => ({
  batch,
  line: newUuidV7(),
  piece: one.piece,
  weightG,
  receiptRef: 'SAMPLE-RECEIPT-1',
});
/** An open batch with one line for each weight. */
async function loaded(...weights: readonly number[]) {
  const where = await slot();
  const batch = await opened(where);
  const lines = [];
  for (const weightG of weights) {
    const line = entry(batch, piece(where.cluster), weightG);
    await desk().addLine(coordinator, line);
    lines.push(line);
  }
  return { ...where, batch, lines };
}
const phone = (agoMs = 0, offsetMs = 0) => ({
  occurredAt: new Date(clock.getTime() - agoMs + offsetMs),
  clockAt: new Date(clock.getTime() + offsetMs),
});
/** A batch at the hub's door, one line for each weight. */
async function arrived(...weights: readonly number[]) {
  const made = await loaded(...weights);
  await desk().sealBatch(coordinator, made.batch);
  await desk().dispatchBatch(coordinator, { batch: made.batch, device: phone() });
  await desk().recordArrival(assistant, made.batch);
  return made;
}
const problem = (batch: string, line: string, outcome: 'missing' | 'damaged' = 'damaged') => ({
  batch,
  line,
  outcome,
  note: 'A sample note (placeholder)',
  discrepancy: newUuidV7(),
  reasonCode: DISC,
  dueAt: later(48 * HOUR),
});
interface Wire {
  readonly event_type: string;
  readonly actor: string;
  readonly occurred_at: string;
  readonly client_occurred_at: string | null;
  readonly observation_confidence: string;
  readonly is_synthetic: boolean;
  readonly payload: Record<string, unknown>;
}
/** What the batch published, in order, without its audit records. */
const published = async (batch: string) =>
  (
    await sql(
      `SELECT envelope FROM app.outbox WHERE topic = 'kalakar.supply.batch.v1'
         AND aggregate_id = $1 ORDER BY outbox_id`,
      [batch],
    )
  ).map(({ envelope }) => envelope as Wire);
const audits = async (batch: string) =>
  (
    await sql(
      `SELECT envelope -> 'payload' AS p FROM app.outbox WHERE event_type = 'AuditRecorded'
         AND envelope -> 'payload' ->> 'entity_id' = $1 ORDER BY outbox_id`,
      [batch],
    )
  ).map(({ p }) => (p as { action: string }).action);
const ist = (iso: Date) => iso.toISOString().replace('Z', '000Z');

beforeAll(async () => {
  database = await startPostgres(['DM-08']);
  pool = createPool(database.connection(DATABASE, `${DATABASE}_app`));
}, 120_000);
afterAll(async () => {
  await pool.end();
  await database?.stop();
});
beforeEach(() => {
  clock = START;
  asked = [];
  denied = undefined;
  onAsk = undefined;
});

describe('a batch and its departure (2.02, DM-08 §04)', () => {
  it('takes a planned departure, once, and says who did', async () => {
    const { cluster, departure, day } = await slot();
    const input = {
      batchId: newUuidV7(),
      departure,
      transportMode: 'rail_parcel' as const,
      carrierNote: '  Sample parcel van (placeholder) ',
    };
    const batch = await desk().createBatch(coordinator, input);
    expect(asked.at(-1)).toMatchObject({ permission: 'batch.create', scope: { cluster } });
    expect(batch).toMatchObject({
      clusterId: cluster,
      departure,
      departureDate: day,
      state: 'draft',
      transportMode: 'rail_parcel',
      carrierNote: 'Sample parcel van (placeholder)',
      lineCount: 0,
      sealedAt: null,
    });
    expect((await desk().calendar(coordinator, cluster)).departures).toMatchObject([
      { departure, status: 'used' },
    ]);
    // Sent again it is the same batch; another note under its ID is not.
    expect(await desk().createBatch(coordinator, input)).toEqual(batch);
    await expect(
      desk().createBatch(coordinator, { ...input, carrierNote: 'Another' }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.CONFLICT' });
    await expect(created({ departure })).rejects.toMatchObject({
      code: 'LOGISTICS.DEPARTURE_TAKEN',
    });
    expect(await audits(batch.batch)).toEqual(['created']);
    expect(await desk().batches(coordinator, cluster)).toEqual([batch]);
  });

  it('refuses a departure the cluster is closed for, one long gone and one nobody planned', async () => {
    const closed = await slot();
    await sql(
      `WITH c AS (INSERT INTO app.cluster_closure (cluster_closure_id, cluster_id, closed_from,
           closed_to, reason_code, note, recorded_by)
         VALUES ($1, $2, $3::date, $3::date + 1, 'CAL.SYNTHETIC_CLOSURE', 'sample', 'user_sample')
         RETURNING cluster_closure_id)
       SELECT 1 FROM c`,
      [newUuidV7(), closed.cluster, closed.day],
    );
    await sql(
      `UPDATE app.batch_departure SET status = 'suppressed', suppression_reason = 'CAL.SYNTHETIC_CLOSURE',
         suppressed_by_closure_id = (SELECT cluster_closure_id FROM app.cluster_closure
                                      WHERE cluster_id = $1) WHERE batch_departure_id = $2`,
      [closed.cluster, closed.departure],
    );
    await expect(created(closed)).rejects.toMatchObject({ code: 'LOGISTICS.CLUSTER_CLOSED' });
    await expect(created(await slot(-4))).rejects.toMatchObject({
      code: 'LOGISTICS.DEPARTURE_PAST',
    });
    // A batch that left three days ago can still be recorded: a phone's time that old is accepted.
    expect(await created(await slot(-3))).toMatch(/^batch_/);
    await expect(created({ departure: newUuidV7() })).rejects.toMatchObject({
      code: 'LOGISTICS.UNKNOWN_DEPARTURE',
    });
  });

  it('is abandoned for a reason before it is sealed, and its departure stays spent', async () => {
    const where = await slot();
    const batch = await opened(where);
    const one = piece(where.cluster);
    await desk().addLine(coordinator, entry(batch, one));
    await expect(
      desk().abandonBatch(coordinator, { batch, reasonCode: 'BATCH.INVENTED' }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.CODE_UNKNOWN' });
    expect(await desk().abandonBatch(coordinator, { batch, reasonCode: BATCH })).toMatchObject({
      state: 'cancelled',
      reasonCode: BATCH,
    });
    await expect(created(where)).rejects.toMatchObject({ code: 'LOGISTICS.DEPARTURE_TAKEN' });
    // Its piece may go on the next one.
    const next = await opened(await slotIn(where.cluster, 8));
    expect(await desk().addLine(coordinator, entry(next, one))).toMatchObject({ lineCount: 1 });
    await desk().sealBatch(coordinator, next);
    await expect(
      desk().abandonBatch(coordinator, { batch: next, reasonCode: BATCH }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.WRONG_STATE' });
  });
});

describe('the manifest (2.02, DM-08 §05)', () => {
  it('takes a piece against its signed receipt while the batch is open', async () => {
    const where = await slot();
    const batch = await created(where);
    const one = piece(where.cluster);
    const line = entry(batch, one, 1240);
    await expect(desk().addLine(coordinator, line)).rejects.toMatchObject({
      code: 'LOGISTICS.NOT_OPEN',
    });
    await desk().openBatch(coordinator, batch);
    const held = await desk().addLine(coordinator, line);
    expect(held).toMatchObject({
      state: 'open',
      lineCount: 1,
      lines: [
        {
          line: line.line,
          piece: one.piece,
          artisan: one.artisan,
          kind: 'new_stock',
          weightG: 1240,
          receiptRef: 'SAMPLE-RECEIPT-1',
          outcome: null,
          freightMinor: null,
          stopped: null,
        },
      ],
    });
    expect(await desk().addLine(coordinator, line)).toEqual(held);
    await expect(desk().addLine(coordinator, { ...line, line: newUuidV7() })).rejects.toMatchObject(
      { code: 'LOGISTICS.ALREADY_ON_BATCH' },
    );
    const gone = await desk().removeLine(coordinator, { batch, line: line.line });
    expect(gone.lines).toEqual([]);
    expect(await audits(batch)).toEqual(['created', 'opened', 'line_added', 'line_removed']);
  });

  it('pins a paid village piece to the same order through sealing (0108)', async () => {
    const where = await slot();
    const batch = await opened(where);
    const sold = piece(where.cluster, { state: 'sold', stockPosture: 'village_held' });
    const reserved = piece(where.cluster, { state: 'reserved', stockPosture: 'village_held' });
    const order = toDisplayId('order', newId('order'));
    let answer: string | null = order;
    const service = batches({
      ...depsFor(false),
      paidOrder: (ref, synthetic) => {
        expect([ref, synthetic]).toEqual([sold.piece, true]);
        return Promise.resolve(answer);
      },
    });
    expect(await service.travelCandidates(coordinator, batch)).toEqual([sold]);
    await expect(service.addLine(coordinator, entry(batch, reserved))).rejects.toMatchObject({
      code: 'LOGISTICS.SOLD_NEEDS_ORDER',
    });
    const line = entry(batch, sold);
    await service.addLine(coordinator, line);
    expect(
      await sql('SELECT order_id,line_kind FROM app.manifest_line WHERE manifest_line_id=$1', [
        line.line,
      ]),
    ).toEqual([{ order_id: fromDisplayId('order', order), line_kind: 'sold_piece' }]);
    for (answer of [null, toDisplayId('order', newId('order'))]) {
      expect((await service.viewBatch(coordinator, batch)).lines[0]?.stopped).toBe(
        'LOGISTICS.SOLD_NEEDS_ORDER',
      );
      await expect(service.sealBatch(coordinator, batch)).rejects.toMatchObject({
        code: 'LOGISTICS.PIECE_STOPPED',
      });
    }
    answer = order;
    expect((await service.sealBatch(coordinator, batch)).state).toBe('sealed');
  });

  it('refuses a piece that may not travel, and says why', async () => {
    const where = await slot();
    const batch = await opened(where);
    const refusals: [Partial<TravelPiece>, string][] = [
      [{ isSynthetic: false }, 'LOGISTICS.UNKNOWN_PIECE'],
      [{ clusterId: newUuidV7() }, 'LOGISTICS.OTHER_CLUSTER'],
      [{ location: 'at_hub' }, 'LOGISTICS.NOT_IN_VILLAGE'],
      [{ state: 'retired' }, 'LOGISTICS.NOT_FOR_TRAVEL'],
      [{ state: 'rejected' }, 'LOGISTICS.NOT_FOR_TRAVEL'],
      [{ stockPosture: 'village_held' }, 'LOGISTICS.STAYS_IN_VILLAGE'],
      [{ state: 'sold', stockPosture: 'village_held' }, 'LOGISTICS.SOLD_NEEDS_ORDER'],
      [{ stockPosture: 'made_to_order' }, 'LOGISTICS.SOLD_NEEDS_ORDER'],
    ];
    for (const [over, code] of refusals) {
      await expect(
        desk().addLine(coordinator, entry(batch, piece(where.cluster, over))),
      ).rejects.toMatchObject({ code });
    }
    const stranger = { ...piece(where.cluster), piece: toDisplayId('piece', newId('piece')) };
    await expect(desk().addLine(coordinator, entry(batch, stranger))).rejects.toMatchObject({
      code: 'LOGISTICS.UNKNOWN_PIECE',
    });
    for (const wrong of [{ weightG: 0 }, { weightG: 1.5 }, { receiptRef: ' ' }, { line: 'x' }]) {
      await expect(
        desk().addLine(coordinator, { ...entry(batch, piece(where.cluster)), ...wrong }),
      ).rejects.toMatchObject({ code: 'LOGISTICS.BAD_ENTRY' });
    }
    // Every unsold state may.
    for (const over of [
      { state: 'draft' },
      { state: 'documented' },
      { state: 'listed' },
    ] as const) {
      await desk().addLine(coordinator, entry(batch, piece(where.cluster, over)));
    }
    expect((await desk().viewBatch(coordinator, batch)).lineCount).toBe(3);
  });

  it('keeps one object on one batch when two people add it at once', async () => {
    const where = await slot();
    const other = await slotIn(where.cluster, 8);
    const [first, second] = [await opened(where), await opened(other)];
    const one = piece(where.cluster);
    const outcomes = await whileHeld(one.piece, 2, () =>
      Promise.allSettled([
        desk().addLine(coordinator, entry(first, one)),
        desk().addLine(assistant, entry(second, one)),
      ]),
    );
    expect(outcomes.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(
      outcomes.flatMap((o): unknown[] => (o.status === 'rejected' ? [o.reason as unknown] : [])),
    ).toMatchObject([{ code: 'LOGISTICS.ON_ANOTHER_BATCH' }]);
  });

  it('offers the pieces that could go now, and none that is on a batch', async () => {
    const where = await slot();
    const batch = await opened(where);
    const [here, waiting] = [piece(where.cluster), piece(where.cluster)];
    piece(where.cluster, { stockPosture: 'village_held' });
    piece(where.cluster, { state: 'retired' });
    piece(newUuidV7());
    await desk().addLine(coordinator, entry(batch, here));
    expect(await desk().travelCandidates(coordinator, batch)).toEqual([waiting]);
  });
});

describe('one line, as the hub asks for it (2.10, DM-09 §03)', () => {
  it('says whose it is and where its batch stands, and nothing of a line of another batch', async () => {
    const { batch, lines } = await arrived(1000);
    const other = await loaded(1000);
    const [line] = lines;
    const asks = manifest(pool);
    expect(await asks.line(batch, line?.line ?? '')).toEqual({
      piece: line?.piece,
      batchState: 'arrived',
      outcome: null,
    });
    await desk().checkLine(assistant, { batch, line: line?.line ?? '', outcome: 'matched' });
    expect(await asks.line(batch, line?.line ?? '')).toMatchObject({ outcome: 'matched' });
    expect(await asks.line(other.batch, line?.line ?? '')).toBeNull();
    expect(await asks.line('batch_x', line?.line ?? '')).toBeNull();
    expect(await asks.line(batch, 'x')).toBeNull();
  });
});

describe('sealing (2.02, DM-08 §05, §12)', () => {
  it('freezes the list, and publishes exactly what it holds', async () => {
    const empty = await opened(await slot());
    await expect(desk().sealBatch(coordinator, empty)).rejects.toMatchObject({
      code: 'LOGISTICS.EMPTY',
    });
    const { batch, cluster, day, lines } = await loaded(1240, 860);
    const sealed = await desk().sealBatch(coordinator, batch);
    expect(asked.at(-1)).toMatchObject({ permission: 'batch.seal', scope: { cluster } });
    expect(sealed).toMatchObject({ state: 'sealed', sealedAt: START, lineCount: 2 });
    expect(await desk().sealBatch(coordinator, batch)).toEqual(sealed);
    expect(await published(batch)).toMatchObject([
      {
        event_type: 'BatchSealed',
        actor: coordinator.actor,
        is_synthetic: true,
        payload: {
          batch_ref: batch,
          cluster_ref: cluster,
          departure_date: day,
          line_count: 2,
          lines: lines.map(({ line, piece: ref }) => ({
            line_ref: line,
            piece_ref: ref,
            line_kind: 'new_stock',
          })),
        },
      },
    ]);
    await expect(desk().addLine(coordinator, entry(batch, piece(cluster)))).rejects.toMatchObject({
      code: 'LOGISTICS.NOT_OPEN',
    });
    await expect(
      desk().removeLine(coordinator, { batch, line: lines[0]?.line ?? '' }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.SEALED' });
  });

  it('does not seal over a piece that may no longer travel, and shows which', async () => {
    const { batch, lines } = await loaded(1000, 1000);
    const [, stopped] = lines;
    const held = world.get(stopped?.piece ?? '');
    if (held === undefined) throw new Error('Expected the piece');
    world.set(held.piece, { ...held, state: 'retired' });
    expect(
      (await desk().viewBatch(coordinator, batch)).lines.map(({ stopped: why }) => why),
    ).toEqual([null, 'LOGISTICS.NOT_FOR_TRAVEL']);
    await expect(desk().sealBatch(coordinator, batch)).rejects.toMatchObject({
      code: 'LOGISTICS.PIECE_STOPPED',
    });
    await desk().removeLine(coordinator, { batch, line: stopped?.line ?? '' });
    expect(await desk().sealBatch(coordinator, batch)).toMatchObject({ state: 'sealed' });
    // A sealed manifest is evidence: what becomes of a piece later does not mark it.
    const [first] = lines;
    const gone = world.get(first?.piece ?? '');
    if (gone !== undefined) world.set(gone.piece, { ...gone, state: 'retired' });
    expect((await desk().viewBatch(coordinator, batch)).lines[0]?.stopped).toBeNull();
  });

  it('does not seal a line nobody asked about', async () => {
    const { batch, cluster } = await loaded(1000);
    const late = entry(batch, piece(cluster));
    onAsk = async () => {
      onAsk = undefined;
      await desk().addLine(coordinator, late);
    };
    await expect(desk().sealBatch(coordinator, batch)).rejects.toMatchObject({
      code: 'LOGISTICS.CHANGED_MEANWHILE',
    });
    expect(await desk().sealBatch(coordinator, batch)).toMatchObject({ lineCount: 2 });
  });
});

describe('a piece stopped before the seal (2.02, DM-08 §12)', () => {
  const told = (ref: string, to: 'retired' | 'rejected' | 'written_off' | 'listed') => {
    const context = {
      actor: coordinator.actor,
      correlationId: coordinator.correlationId,
      isSynthetic: true,
    };
    const made =
      to === 'retired'
        ? PieceRetired.create({
            aggregateId: ref,
            context,
            payload: { piece_ref: ref, from_state: 'documented', reason_code: 'PIECE.SYNTHETIC' },
          })
        : PieceStateChanged.create({
            aggregateId: ref,
            context,
            payload: {
              piece_ref: ref,
              from_state: 'documented',
              to_state: to,
              reason_code: to === 'listed' ? null : 'PIECE.SYNTHETIC',
            },
          });
    return { ...made, recorded_at: rfc3339(new Date()) };
  };

  it('leaves the batch, recorded as the machine’s doing, and only for what stops it', async () => {
    const { batch, lines } = await loaded(1000, 1000, 1000, 1000);
    const projection = stoppedPieces(pool);
    const outcomes = ['listed', 'retired', 'rejected', 'written_off'] as const;
    for (const [index, to] of outcomes.entries()) {
      expect(await projection.handle(told(lines[index]?.piece ?? '', to))).toBe('handled');
    }
    const left = await desk().viewBatch(coordinator, batch);
    expect(left.lines.map(({ line }) => line)).toEqual([lines[0]?.line]);
    expect(left.lineCount).toBe(1);
    const [last] = await sql(
      `SELECT envelope ->> 'actor' AS actor, envelope -> 'payload' ->> 'action' AS action,
              envelope -> 'payload' ->> 'permission_used' AS permission
         FROM app.outbox WHERE event_type = 'AuditRecorded'
          AND envelope -> 'payload' ->> 'entity_id' = $1 ORDER BY outbox_id DESC LIMIT 1`,
      [batch],
    );
    expect(last).toEqual({
      actor: 'system:logistics.recorder',
      action: 'line_removed',
      permission: 'batch.record',
    });
  });

  it('stays on a sealed manifest, which is evidence', async () => {
    const { batch, lines } = await loaded(1000);
    await desk().sealBatch(coordinator, batch);
    const [line] = lines;
    expect(await stoppedPieces(pool).handle(told(line?.piece ?? '', 'retired'))).toBe('handled');
    expect((await desk().viewBatch(coordinator, batch)).lineCount).toBe(1);
  });
});

describe('the road (2.02, DM-08 §04, DM-00 §07)', () => {
  it('times the departure by the phone that saw it, however long ago the batch was made', async () => {
    const { batch, cluster, lines } = await loaded(1000);
    await expect(
      desk().dispatchBatch(coordinator, { batch, device: phone() }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.WRONG_STATE' });
    await desk().sealBatch(coordinator, batch);
    // The batch was opened five days before the bus.
    await sql(
      `UPDATE app.batch SET recorded_at = recorded_at - interval '5 days' WHERE batch_ref = $1`,
      [batch],
    );
    // It left two hours ago; the phone's clock is forty minutes slow.
    const device = phone(2 * HOUR, -40 * 60_000);
    const left = later(-2 * HOUR);
    const sent = await desk().dispatchBatch(coordinator, { batch, device });
    expect(asked.at(-1)).toMatchObject({ permission: 'batch.dispatch', scope: { cluster } });
    expect(sent).toMatchObject({ state: 'dispatched', dispatchedAt: left });
    expect((await published(batch)).at(-1)).toMatchObject({
      event_type: 'BatchDispatched',
      occurred_at: ist(left),
      client_occurred_at: ist(device.occurredAt),
      observation_confidence: 'reported',
      payload: {
        transport_mode: 'bus_parcel',
        dispatched_at: ist(left),
        clock_offset_ms: -40 * 60_000,
        lines: [{ line_ref: lines[0]?.line, piece_ref: lines[0]?.piece }],
      },
    });
    const [row] = await sql(
      `SELECT dispatch_client_occurred_at AS at, dispatch_clock_offset_ms::text AS offset,
              observation_confidence AS confidence FROM app.batch WHERE batch_ref = $1`,
      [batch],
    );
    expect(row).toEqual({
      at: device.occurredAt,
      offset: String(-40 * 60_000),
      confidence: 'reported',
    });
    // Sent again by a phone that lost its signal, it is the same departure.
    expect(await desk().dispatchBatch(coordinator, { batch, device: phone() })).toEqual(sent);
  });

  it('refuses a phone more than three days out, its claim or its clock', async () => {
    const { batch } = await loaded(1000);
    await desk().sealBatch(coordinator, batch);
    for (const device of [phone(73 * HOUR), phone(0, 80 * HOUR), phone(0, -80 * HOUR)]) {
      await expect(desk().dispatchBatch(coordinator, { batch, device })).rejects.toMatchObject({
        code: 'LOGISTICS.SKEW_EXCEEDED',
      });
    }
    expect((await desk().viewBatch(coordinator, batch)).state).toBe('sealed');
  });

  it('arrives from the road, confirmed or not, once', async () => {
    const { batch, cluster, lines } = await loaded(1000);
    named.set(cluster, 'Sample valley');
    await desk().sealBatch(coordinator, batch);
    await expect(desk().recordArrival(assistant, batch)).rejects.toMatchObject({
      code: 'LOGISTICS.WRONG_STATE',
    });
    await desk().dispatchBatch(coordinator, { batch, device: phone() });
    expect(await desk().confirmTransit(coordinator, batch)).toMatchObject({ state: 'in_transit' });
    clock = later(27 * HOUR);
    const here = await desk().recordArrival(assistant, batch);
    expect(asked.at(-1)).toMatchObject({ permission: 'batch.reconcile' });
    expect(here).toMatchObject({ state: 'arrived', arrivedAt: later(27 * HOUR) });
    expect(await desk().recordArrival(assistant, batch)).toEqual(here);
    expect((await published(batch)).map(({ event_type: type }) => type)).toEqual([
      'BatchSealed',
      'BatchDispatched',
      'BatchArrived',
    ]);
    expect((await published(batch)).at(-1)).toMatchObject({
      occurred_at: ist(later(27 * HOUR)),
      payload: {
        arrived_at: ist(later(27 * HOUR)),
        lines: [{ line_ref: lines[0]?.line, piece_ref: lines[0]?.piece, line_kind: 'new_stock' }],
      },
    });
    // All that can honestly be said of the road: it left its cluster, and it is here (F-02).
    expect(await desk().batchTimeline(assistant, batch)).toMatchObject([
      {
        status: 'arrived_at_hub',
        place: null,
        occurredAt: later(27 * HOUR),
        source: 'platform_batch',
      },
      { status: 'left_cluster', place: 'Sample valley', occurredAt: START, outOfOrder: false },
    ]);
    // One nobody confirmed on the way passes through the road all the same.
    expect((await desk().viewBatch(assistant, (await arrived(500)).batch)).state).toBe('arrived');
  });
});

describe('the reconciliation (2.02, DM-08 §05, §06)', () => {
  it('checks each line once, and raises what does not match, with its owner and its day', async () => {
    const { batch, lines } = await arrived(1240, 860);
    const [sound, chipped] = lines;
    const first = await desk().checkLine(assistant, {
      batch,
      line: sound?.line ?? '',
      outcome: 'matched',
    });
    expect(first).toMatchObject({ state: 'reconciling', openDiscrepancies: 0 });
    expect(first.lines[0]).toMatchObject({ outcome: 'matched', checkedAt: START, note: null });
    // Again is the same check; another answer is refused.
    expect(
      await desk().checkLine(assistant, { batch, line: sound?.line ?? '', outcome: 'matched' }),
    ).toEqual(first);
    await expect(
      desk().checkLine(assistant, problem(batch, sound?.line ?? '')),
    ).rejects.toMatchObject({ code: 'LOGISTICS.CHECKED_ALREADY' });

    const raised = problem(batch, chipped?.line ?? '');
    for (const wrong of [{ note: ' ' }, { dueAt: START }, { discrepancy: 'x' }]) {
      await expect(desk().checkLine(assistant, { ...raised, ...wrong })).rejects.toMatchObject({
        code: 'LOGISTICS.BAD_ENTRY',
      });
    }
    await expect(
      desk().checkLine(assistant, { ...raised, reasonCode: 'DISC.INVENTED' }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.CODE_UNKNOWN' });
    const second = await desk().checkLine(assistant, raised);
    expect(second).toMatchObject({
      state: 'disputed',
      openDiscrepancies: 1,
      discrepancies: [
        {
          discrepancy: raised.discrepancy,
          line: chipped?.line,
          kind: 'damaged',
          found: chipped?.piece,
          reasonCode: DISC,
          owner: assistant.actor,
          dueAt: raised.dueAt,
          status: 'open',
          raisedAt: START,
        },
      ],
    });
    expect(second.lines[1]).toMatchObject({
      outcome: 'damaged',
      note: 'A sample note (placeholder)',
    });
    expect((await published(batch)).at(-1)).toMatchObject({
      event_type: 'DiscrepancyRaised',
      payload: {
        batch_ref: batch,
        discrepancy_ref: raised.discrepancy,
        kind: 'damaged',
        line_ref: chipped?.line,
        piece_ref: chipped?.piece,
        reason_code: DISC,
        owner: assistant.actor,
        sla_due_at: ist(raised.dueAt),
      },
    });
    expect(await audits(batch)).toEqual([
      'created',
      'opened',
      'line_added',
      'line_added',
      'sealed',
      'dispatched',
      'arrived',
      'line_checked',
      'line_checked',
      'discrepancy_raised',
    ]);
  });

  it('records what no line names, and goes on checking while something is open', async () => {
    const { batch, lines } = await arrived(1000, 1000);
    const extra = {
      batch,
      found: 'A small blue bowl, no tag (placeholder)',
      discrepancy: newUuidV7(),
      reasonCode: DISC,
      dueAt: later(24 * HOUR),
    };
    await expect(
      desk().recordUnexpected(assistant, { ...extra, found: lines[0]?.piece ?? '' }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.ON_THE_MANIFEST' });
    const raised = await desk().recordUnexpected(assistant, extra);
    expect(raised).toMatchObject({
      state: 'disputed',
      openDiscrepancies: 1,
      discrepancies: [{ line: null, kind: 'unexpected', found: extra.found }],
    });
    expect(await desk().recordUnexpected(assistant, extra)).toEqual(raised);
    expect((await published(batch)).at(-1)).toMatchObject({
      payload: { kind: 'unexpected', line_ref: null, piece_ref: null },
    });
    expect(
      await desk().checkLine(assistant, { batch, line: lines[0]?.line ?? '', outcome: 'matched' }),
    ).toMatchObject({ state: 'disputed', openDiscrepancies: 1 });
    // Nothing arrives before the batch does.
    const { batch: early } = await loaded(1000);
    await expect(
      desk().recordUnexpected(assistant, { ...extra, batch: early, discrepancy: newUuidV7() }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.WRONG_STATE' });
  });

  it('is settled by a second person only, and the batch waits for the last one', async () => {
    const { batch, cluster, lines } = await arrived(1000, 1000);
    const [lost, hurt] = lines.map(({ line }, index) =>
      problem(batch, line, index === 0 ? 'missing' : 'damaged'),
    );
    if (lost === undefined || hurt === undefined) throw new Error('Expected two lines');
    await desk().checkLine(assistant, lost);
    await desk().checkLine(assistant, hurt);
    const found = { discrepancy: lost.discrepancy, reasonCode: DISC, lossMinor: null };
    await expect(desk().settleDiscrepancy(assistant, found)).rejects.toMatchObject({
      code: 'LOGISTICS.OWN_DISCREPANCY',
    });
    await expect(
      desk().settleDiscrepancy(lead, { ...found, reasonCode: 'DISC.INVENTED' }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.CODE_UNKNOWN' });
    const one = await desk().settleDiscrepancy(lead, found);
    expect(asked.at(-1)).toMatchObject({
      permission: 'batch.discrepancy.resolve',
      dualControl: 'own_row',
      scope: { cluster },
    });
    expect(one).toMatchObject({ state: 'disputed', openDiscrepancies: 1 });
    const told = (from: typeof one, id: string) =>
      from.discrepancies.find(({ discrepancy }) => discrepancy === id);
    expect(told(one, lost.discrepancy)).toMatchObject({
      status: 'resolved',
      resolutionReason: DISC,
      resolvedBy: lead.actor,
      resolvedAt: START,
      lossMinor: null,
    });
    expect(await desk().settleDiscrepancy(lead, found)).toEqual(one);
    await expect(
      desk().settleDiscrepancy(lead, { ...found, lossMinor: '100' }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.SETTLED_ALREADY' });
    await expect(desk().completeReconciliation(assistant, batch)).rejects.toMatchObject({
      code: 'LOGISTICS.DISCREPANCY_OPEN',
    });

    const loss = { discrepancy: hurt.discrepancy, reasonCode: DISC, lossMinor: '186000' };
    for (const lossMinor of ['0', '-5', '1860.00']) {
      await expect(desk().settleDiscrepancy(lead, { ...loss, lossMinor })).rejects.toMatchObject({
        code: 'LOGISTICS.BAD_ENTRY',
      });
    }
    const both = await desk().settleDiscrepancy(lead, loss);
    expect(asked.at(-1)).toMatchObject({
      permission: 'batch.discrepancy.write_off',
      dualControl: 'own_row',
    });
    expect(both).toMatchObject({ state: 'reconciling', openDiscrepancies: 0 });
    expect(told(both, hurt.discrepancy)).toMatchObject({
      status: 'written_off',
      lossMinor: '186000',
    });

    expect(await desk().completeReconciliation(assistant, batch)).toMatchObject({
      state: 'reconciled',
      reconciledAt: START,
    });
    expect((await published(batch)).at(-1)).toMatchObject({
      event_type: 'BatchReconciled',
      occurred_at: ist(START),
      payload: {
        batch_ref: batch,
        cluster_ref: cluster,
        reconciled_at: ist(START),
        unexpected_count: 0,
        lines: [
          { line_ref: lost.line, outcome: 'missing', settled: 'resolved' },
          { line_ref: hurt.line, outcome: 'damaged', settled: 'written_off' },
        ],
      },
    });
  });

  it('lists what is open, the soonest due first, and is complete only when every line is checked', async () => {
    const { batch, lines } = await arrived(1000, 1000);
    const [first, second] = lines.map(({ line }, index) => ({
      ...problem(batch, line),
      dueAt: later((index === 0 ? 72 : 24) * HOUR),
    }));
    if (first === undefined || second === undefined) throw new Error('Expected two lines');
    await desk().checkLine(assistant, first);
    const settle = (discrepancy: string) =>
      desk().settleDiscrepancy(lead, { discrepancy, reasonCode: DISC, lossMinor: null });
    await settle(first.discrepancy);
    await expect(desk().completeReconciliation(assistant, batch)).rejects.toMatchObject({
      code: 'LOGISTICS.LINES_UNCHECKED',
    });
    await desk().checkLine(assistant, second);
    const extra = {
      batch,
      found: 'A sample find',
      discrepancy: newUuidV7(),
      reasonCode: DISC,
      dueAt: later(HOUR),
    };
    await desk().recordUnexpected(assistant, extra);
    const mine = (await desk().openDiscrepancies(lead)).filter((one) => one.batch === batch);
    expect(mine.map(({ discrepancy }) => discrepancy)).toEqual([
      extra.discrepancy,
      second.discrepancy,
    ]);
    await settle(extra.discrepancy);
    await settle(second.discrepancy);
    const done = await desk().completeReconciliation(assistant, batch);
    expect(await desk().completeReconciliation(assistant, batch)).toEqual(done);
    expect((await published(batch)).at(-1)?.payload).toMatchObject({
      unexpected_count: 1,
      lines: [{ settled: 'resolved' }, { settled: 'resolved' }],
    });
    await expect(
      desk().checkLine(assistant, { batch, line: first.line, outcome: 'matched' }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.CHECKED_ALREADY' });
  });
});

describe('what it cost (2.02, DM-08 §07)', () => {
  async function reconciled(...weights: readonly number[]) {
    const made = await arrived(...weights);
    for (const { line } of made.lines) {
      await desk().checkLine(assistant, { batch: made.batch, line, outcome: 'matched' });
    }
    await desk().completeReconciliation(assistant, made.batch);
    return made;
  }
  const cost = (batch: string, amountMinor: string, documentRef = 'SAMPLE-TICKET-1') => ({
    batch,
    freight: newUuidV7(),
    kind: 'line_haul' as const,
    amountMinor,
    vendorNote: 'Sample bus company (placeholder)',
    documentRef,
  });

  it('spreads the freight over the lines by weight, to the last paisa', async () => {
    const { batch, lines } = await reconciled(1000, 1000, 1000);
    const fare = cost(batch, '70000');
    await desk().recordFreight(assistant, fare);
    expect(await desk().recordFreight(assistant, fare)).toMatchObject({ freightMinor: '70000' });
    await expect(
      desk().recordFreight(assistant, { ...fare, amountMinor: '70001' }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.CONFLICT' });
    // The same receipt, claimed by two people catching up on the same Thursday.
    await expect(desk().recordFreight(lead, cost(batch, '70000'))).rejects.toMatchObject({
      code: 'LOGISTICS.RECEIPT_TWICE',
    });
    const porter = { ...cost(batch, '30000', 'SAMPLE-TICKET-2'), kind: 'porterage' as const };
    await desk().recordFreight(assistant, porter);
    const mistake = cost(batch, '999', 'SAMPLE-TICKET-3');
    await desk().recordFreight(assistant, mistake);
    const kept = await desk().removeFreight(assistant, { batch, freight: mistake.freight });
    expect(kept.freight.map(({ freight }) => freight)).toEqual([fare.freight, porter.freight]);
    const closed = await desk().closeBatch(assistant, {
      batch,
      reasonCode: BATCH,
      costNothing: false,
    });
    expect(closed).toMatchObject({
      state: 'closed',
      reasonCode: BATCH,
      closedAt: START,
      freightMinor: '100000',
    });
    // ₹1,000 three ways: 33334 + 33333 + 33333, the first by line ID keeping the odd paisa.
    const shares = new Map(closed.lines.map(({ line, freightMinor }) => [line, freightMinor]));
    expect([...lines.map(({ line }) => line)].sort().map((line) => shares.get(line))).toEqual([
      '33334',
      '33333',
      '33333',
    ]);
    await expect(desk().recordFreight(assistant, cost(batch, '5', 'X'))).rejects.toMatchObject({
      code: 'LOGISTICS.WRONG_STATE',
    });
  });

  it('weighs each line', async () => {
    const { batch, lines } = await reconciled(3000, 1000);
    await desk().recordFreight(assistant, cost(batch, '10000'));
    const closed = await desk().closeBatch(assistant, {
      batch,
      reasonCode: BATCH,
      costNothing: false,
    });
    const shares = new Map(closed.lines.map(({ line, freightMinor }) => [line, freightMinor]));
    expect(lines.map(({ line }) => shares.get(line))).toEqual(['7500', '2500']);
  });

  it('does not take silence for “it cost nothing”', async () => {
    const { batch } = await reconciled(1000);
    const close = (costNothing: boolean) =>
      desk().closeBatch(assistant, { batch, reasonCode: BATCH, costNothing });
    await expect(close(false)).rejects.toMatchObject({ code: 'LOGISTICS.FREIGHT_MISSING' });
    const ride = cost(batch, '100');
    await desk().recordFreight(assistant, ride);
    await expect(close(true)).rejects.toMatchObject({ code: 'LOGISTICS.FREIGHT_RECORDED' });
    await desk().removeFreight(assistant, { batch, freight: ride.freight });
    expect(await close(true)).toMatchObject({ state: 'closed', freightMinor: '0' });
    const { batch: early } = await arrived(1000);
    await expect(
      desk().closeBatch(assistant, { batch: early, reasonCode: BATCH, costNothing: true }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.WRONG_STATE' });
  });
});

describe('who may (2.02; decisions 0072, 0073)', () => {
  it('asks for each step’s own permission, and does nothing without it', async () => {
    const { batch, lines, cluster } = await loaded(1000);
    const line = lines[0]?.line ?? '';
    const steps: [Permission, () => Promise<unknown>][] = [
      ['batch.view', () => desk().viewBatch(coordinator, batch)],
      ['batch.view', () => desk().batches(coordinator, cluster)],
      ['batch.view', () => desk().openDiscrepancies(coordinator)],
      ['batch.view', () => desk().travelCandidates(coordinator, batch)],
      ['batch.create', () => desk().removeLine(coordinator, { batch, line })],
      ['batch.create', () => desk().abandonBatch(coordinator, { batch, reasonCode: BATCH })],
      ['batch.seal', () => desk().sealBatch(coordinator, batch)],
      ['batch.dispatch', () => desk().dispatchBatch(coordinator, { batch, device: phone() })],
      ['batch.dispatch', () => desk().confirmTransit(coordinator, batch)],
      ['batch.reconcile', () => desk().recordArrival(coordinator, batch)],
      ['batch.reconcile', () => desk().checkLine(coordinator, { batch, line, outcome: 'matched' })],
    ];
    const before = await desk().viewBatch(coordinator, batch);
    for (const [permission, attempt] of steps) {
      denied = permission;
      await expect(attempt()).rejects.toBeInstanceOf(NotPermitted);
    }
    denied = undefined;
    expect(await desk().viewBatch(coordinator, batch)).toEqual(before);
    await expect(
      desk().viewBatch(coordinator, toDisplayId('batch', newId('batch'))),
    ).rejects.toMatchObject({ code: 'LOGISTICS.UNKNOWN_BATCH' });
  });

  it('gives a real account no synthetic code, and a test account no hand where real ones are', async () => {
    expect(await desk().batchCodes(real)).toEqual({
      batch: [],
      discrepancy: [],
      shipment: [],
      synthetic: false,
    });
    expect(await desk().batchCodes(coordinator)).toEqual({
      batch: [BATCH],
      discrepancy: [DISC],
      shipment: ['SHIP.SYNTHETIC_REASON'],
      synthetic: true,
    });
    const { batch } = await loaded(1000);
    await expect(desk().abandonBatch(real, { batch, reasonCode: BATCH })).rejects.toMatchObject({
      code: 'LOGISTICS.CODE_UNKNOWN',
    });
    await expect(desk(true).sealBatch(coordinator, batch)).rejects.toMatchObject({
      code: 'LOGISTICS.TEST_ACCOUNT',
    });
    const where = await slot();
    await expect(
      desk(true).createBatch(coordinator, {
        batchId: newUuidV7(),
        departure: where.departure,
        transportMode: 'bus_parcel',
        carrierNote: 'sample',
      }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.TEST_ACCOUNT' });
    // It may look.
    expect((await desk(true).viewBatch(coordinator, batch)).batch).toBe(batch);
  });
});

/** Runs `work` while the piece's turn is held, until `waiting` of its transactions wait for it. */
async function whileHeld<T>(ref: string, waiting: number, work: () => Promise<T>): Promise<T> {
  if (database === undefined) throw new Error('Expected the database');
  const other = createPool(database.connection(DATABASE, `${DATABASE}_app`));
  // Started from out here: a transaction may not begin inside another.
  const held = Promise.withResolvers<undefined>();
  const started = held.promise.then(work);
  try {
    await transaction(other, { isolation: 'READ COMMITTED' }, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [
        fromDisplayId('piece', ref),
      ]);
      held.resolve(undefined);
      for (let blocked = 0; blocked < waiting;) {
        const [row] = await sql(
          `SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        blocked = Number(row?.['n']);
      }
    });
    return await started;
  } finally {
    await other.end();
  }
}
