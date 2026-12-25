import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  ACCESS,
  FIRST_INSPECTIONS,
  MAKER_CONFIRMATION,
  ORIGINAL_DISPATCH,
  ARTISAN_DESK,
  CLUSTER_RHYTHM,
  MAKER_RATE,
  ARTISAN_PAGE,
  STAFF,
  VAULT,
  ContractRegistry,
  type PersonContact,
  type RunningModule,
  type StaffContract,
} from '@kalakar/contracts';
import { createPool, transaction } from '@kalakar/db';
import {
  ConsentRecorded,
  ConsentWithdrawn,
  ErasureCompleted,
  chainHash,
  rfc3339,
} from '@kalakar/events';
import { fromDisplayId, isUuidV7, newId, newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { INR, fromMinor } from '@kalakar/money';
import {
  NotPermitted,
  needsElevation,
  type AccessRequest,
  type Caller,
  type Decision,
  type Elevation,
  type Permission,
} from '@kalakar/permissions';
import { Personal, type ConsentState, type Subject } from '@kalakar/privacy';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { recomputeReliability } from '../../src/application/reliability.js';
import { ARTISAN } from '../../src/index.js';

const DATABASE = 'kalakar_artisan';
const caller: Caller = {
  actor: toDisplayId('user', newId('user')),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
};
const reviewer: Caller = { ...caller, actor: toDisplayId('user', newId('user')) };
/** Holds everything the two above do, and is not a test account. */
const real: Caller = { ...caller, actor: toDisplayId('user', newId('user')) };
/** What the access stand-in refuses everybody, and what it was last asked. */
let denied: Permission | undefined;
/** A cluster the access stand-in says is outside everybody's scope. */
let outOfScope: string | undefined;
let lastAsked: AccessRequest | undefined;
let vaultConsent: ConsentState | null = null;
const fixture = {
  code: 'TEST',
  name: 'Synthetic cluster',
  stateCode: 'HP',
  district: 'Synthetic district',
  batchWeekday: 3,
  openedAt: '2026-12-01',
};

let database: TestPostgres | undefined;
let running: RunningModule | undefined;
let env: Readonly<Record<string, string>>;
const contracts = new ContractRegistry();
const issuedTo: Subject[] = [];
/** What another process does while this one is talking to the vault. */
let meanwhile: (() => Promise<void>) | undefined;
const phoneIndex = (value: Personal) => createHash('sha256').update(value.reveal()).digest();
/** When set, the vault stand-in gives each value its own token and can read it back. */
let ownTokens = false;
const tokenValues = new Map<string, string>();
/** What the vault stand-in was asked to read, and what it answers (decision 0042). */
const readings: { token: string; purpose: string; actor: string }[] = [];
let vaultReads: 'value' | 'withheld_erased' | 'PRIVACY.NO_STEP_UP' = 'value';
const approvals = new Map<
  string,
  { subjectRef: string; requestedBy: string; approvedBy: string | null }
>();

beforeAll(async () => {
  database = await startPostgres(['DM-05']);
  const connection = database.connection(DATABASE, `${DATABASE}_app`);
  env = {
    KLK_PG_HOST: connection.host,
    KLK_PG_PORT: String(connection.port),
    KLK_PG_TRUST: 'true',
  };
  contracts.bind(ACCESS, {
    evaluate: (request) => {
      const { caller: actor, permission, dualControl } = request;
      lastAsked = request;
      if (outOfScope !== undefined && request.scope?.cluster === outOfScope) {
        return Promise.resolve<Decision>({ kind: 'out_of_scope', scope: 'cluster' });
      }
      const known = [caller.actor, reviewer.actor, real.actor].includes(actor.actor);
      if (
        !known ||
        permission === denied ||
        (!permission.startsWith('artisan.') &&
          ![
            'payout.view',
            'privacy.token.detokenize',
            'system.flags.edit',
            'system.audit.view',
          ].includes(permission))
      ) {
        return Promise.resolve<Decision>({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
      }
      let elevation: Elevation = needsElevation(request)
        ? { kind: 'step_up', elevationId: actor.sessionId }
        : { kind: 'none' };
      if (permission === 'artisan.payout_rate.decrease') {
        if (dualControl === undefined || dualControl === 'own_row') {
          return Promise.resolve<Decision>({ kind: 'approval_required', permission });
        }
        const approval = approvals.get(dualControl.requestId);
        if (
          approval?.requestedBy !== actor.actor ||
          approval.subjectRef !== dualControl.subjectRef ||
          approval.approvedBy === null ||
          approval.approvedBy === actor.actor
        ) {
          return Promise.resolve<Decision>({ kind: 'deny', reason: 'ACCESS.NO_APPROVAL' });
        }
        elevation = {
          kind: 'dual_control',
          elevationId: dualControl.requestId,
          approvedBy: approval.approvedBy,
        };
        approvals.delete(dualControl.requestId);
      }
      return Promise.resolve<Decision>({
        kind: 'permit',
        authority: {
          context: {
            actor: actor.actor,
            correlationId: actor.correlationId,
            isSynthetic: actor.actor !== real.actor,
          },
          permissionUsed: permission,
          granted: { via: 'direct_grant' },
          elevation,
        },
      });
    },
  });
  const staff: Pick<StaffContract, 'requestApproval'> = {
    requestApproval: ({ actor }, { permission, subjectRef }) => {
      if (permission !== 'artisan.payout_rate.decrease')
        throw new Error('Unexpected fixture permission');
      const requestId = newUuidV7();
      approvals.set(requestId, { subjectRef, requestedBy: actor, approvedBy: null });
      return Promise.resolve({ requestId, expiresAt: new Date() });
    },
  };
  contracts.bind(STAFF, staff as StaffContract);
  contracts.bind(VAULT, {
    tokenise: async (_service, { subject, tokenClass, value }) => {
      issuedTo.push(subject);
      const phone = tokenClass === 'phone';
      await meanwhile?.();
      const token = ownTokens
        ? toDisplayId('tok', newId('tok'))
        : 'tok_' + (phone ? 'A' : 'B').repeat(26);
      if (ownTokens) tokenValues.set(token, value.reveal());
      return { token, bidx: phone ? phoneIndex(value) : null };
    },
    detokenise: (_service, { token, purpose, caller: asker }) => {
      readings.push({ token, purpose, actor: asker.actor });
      const value = tokenValues.get(token);
      if (value === undefined) return Promise.reject(new Error('No fixture detokenisation'));
      if (vaultReads === 'PRIVACY.NO_STEP_UP')
        return Promise.resolve({ kind: 'not_permitted' as const, reason: vaultReads });
      if (vaultReads === 'withheld_erased') return Promise.resolve({ kind: vaultReads });
      return Promise.resolve({ kind: 'value' as const, value: Personal.of(value) });
    },
    readOwn: () => Promise.reject(new Error('An artisan is not a buyer')),
    blindIndex: (_service, _class, value) => Promise.resolve(phoneIndex(value)),
    consentState: () => Promise.resolve(vaultConsent),
    principalOf: () => Promise.reject(new Error('not called')),
  });
  running = await ARTISAN.start({
    env,
    contracts,
    provide: (token, implementation) => {
      contracts.bind(token, implementation);
    },
  });
}, 120_000);

afterAll(async () => {
  await running?.stop?.();
  await database?.stop();
});

const rowsOf = async (table: string, column: string, value: string) =>
  (await database?.asSuperuser(DATABASE, `SELECT * FROM ${table} WHERE ${column} = $1`, [value])) ??
  [];
const onlyRow = async (table: string, column: string, value: string) => {
  const rows = await rowsOf(table, column, value);
  expect(rows).toHaveLength(1);
  return rows[0];
};

/**
 * Holds a maker's row while `work` starts, until so many transactions wait for it, then lets go.
 * What they read before they waited is what they act on.
 */
async function whileHeld<T>(
  artisanId: string,
  waiting: number,
  work: () => Promise<T>,
): Promise<T> {
  if (database === undefined) throw new Error('Expected the database');
  const pool = createPool(database.connection(DATABASE, `${DATABASE}_app`));
  // Started from out here: a transaction may not begin inside another.
  const held = Promise.withResolvers<undefined>();
  const started = held.promise.then(work);
  try {
    await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      await tx.query('SELECT 1 FROM app.artisan WHERE artisan_id = $1 FOR UPDATE', [artisanId]);
      held.resolve(undefined);
      for (let blocked = 0; blocked < waiting;) {
        const [row] =
          (await database?.asSuperuser(
            DATABASE,
            `SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'`,
          )) ?? [];
        blocked = Number(row?.['n']);
      }
    });
    return await started;
  } finally {
    await pool.end();
  }
}

/** The audit records of one thing, oldest first, with what the trail needs to say about each. */
const auditsOf = async (entityType: string, entityId: string) =>
  (
    (await database?.asSuperuser(
      DATABASE,
      `SELECT envelope -> 'payload' AS p, envelope ->> 'actor' AS actor FROM app.outbox
        WHERE event_type = 'AuditRecorded' AND envelope -> 'payload' ->> 'entity_type' = $1
          AND envelope -> 'payload' ->> 'entity_id' = $2 ORDER BY outbox_id`,
      [entityType, entityId],
    )) ?? []
  ).map(({ p, actor }) => {
    const payload = p as Record<string, unknown>;
    return {
      action: payload['action'],
      actor,
      permission: payload['permission_used'],
      elevation: payload['elevation'],
      before: payload['before'],
      after: payload['after'],
    };
  });

/** The domain events of one maker, oldest first. */
const eventsOf = async (artisan: string, eventType: string) =>
  (
    (await database?.asSuperuser(
      DATABASE,
      `SELECT envelope -> 'payload' AS p FROM app.outbox
        WHERE aggregate_id = $1 AND event_type = $2 ORDER BY outbox_id`,
      [artisan, eventType],
    )) ?? []
  ).map(({ p }) => p);

describe('field onboarding', () => {
  const application = async (phone: string) => {
    await seed([fixture]);
    const [cluster] = await contracts.resolve(ARTISAN_DESK).listClusters(caller);
    if (cluster === undefined) throw new Error('Expected the synthetic cluster');
    return {
      applicantId: newUuidV7(),
      clusterId: cluster.id,
      craft: toDisplayId('craft', newId('craft')),
      phone: Personal.of(phone),
      fullName: Personal.of('Synthetic Applicant'),
      visitedAt: new Date(),
      workObserved: true,
    };
  };

  const reveal = async (contact: Promise<PersonContact>) => {
    const { fullName, phone } = await contact;
    return { fullName: fullName?.reveal() ?? null, phone: phone?.reveal() ?? null };
  };

  const verified = async (phone: string) => {
    const desk = contracts.resolve(ARTISAN_DESK);
    const input = await application(phone);
    await desk.captureFieldApplicant(caller, input);
    const artisan = await desk.approveApplicant(reviewer, {
      applicantId: input.applicantId,
      village: 'Synthetic village',
    });
    return { desk, input, artisan };
  };

  it('joins the existing application, records one visit, and lets only the other reviewer approve it', async () => {
    const desk = contracts.resolve(ARTISAN_DESK);
    const input = await application('+919876500001');
    const review = { applicantId: input.applicantId, village: 'Synthetic village' };
    const countBefore = issuedTo.length;
    expect(await desk.captureFieldApplicant(caller, input)).toMatchObject({ state: 'visited' });
    expect(
      await desk.captureFieldApplicant(caller, { ...input, applicantId: newUuidV7() }),
    ).toMatchObject({
      applicantId: input.applicantId,
    });
    expect(issuedTo.slice(countBefore)).toEqual([
      { type: 'artisan', ref: input.applicantId },
      { type: 'artisan', ref: input.applicantId },
    ]);
    for (const who of [caller, reviewer]) {
      const own = (await desk.listApplicants(who, input.clusterId)).find(
        (entry) => entry.applicantId === input.applicantId,
      );
      expect(own?.visitedByCaller).toBe(who === caller);
      expect(JSON.stringify(own)).not.toContain(caller.actor);
    }
    await expect(desk.approveApplicant(caller, review)).rejects.toThrow('ARTISAN.SAME_PERSON');
    const artisan = await desk.approveApplicant(reviewer, review);
    expect(await desk.approveApplicant(reviewer, review)).toBe(artisan);
    expect(
      (await desk.listApplicants(caller, input.clusterId)).some(
        ({ applicantId }) => applicantId === input.applicantId,
      ),
    ).toBe(false);
    expect(
      await database?.asSuperuser(
        DATABASE,
        `SELECT a.display_id, a.user_ref, a.full_name_token, c.is_primary, a.intake_by, a.verified_by
         FROM app.artisan a JOIN app.artisan_craft c USING (artisan_id)
        WHERE a.artisan_id = $1`,
        [input.applicantId],
      ),
    ).toEqual([
      {
        display_id: artisan,
        user_ref: null,
        full_name_token: 'tok_' + 'B'.repeat(26),
        is_primary: true,
        intake_by: fromDisplayId('user', caller.actor),
        verified_by: fromDisplayId('user', reviewer.actor),
      },
    ]);
    expect(
      await database?.asSuperuser(
        DATABASE,
        `SELECT envelope -> 'payload' AS payload FROM app.outbox WHERE event_type = 'ArtisanVerified'`,
      ),
    ).toEqual([
      {
        payload: {
          artisan_ref: artisan,
          user_ref: null,
          cluster_ref: input.clusterId,
          primary_craft: input.craft,
        },
      },
    ]);
  });

  it('stores monthly evidence, distinguishes no evidence and publishes each change once (0107)', async () => {
    if (database === undefined) throw new Error('database');
    const { artisan } = await verified('+919876509901');
    const other = (await verified('+919876509902')).artisan;
    const pool = createPool(database.connection(DATABASE, 'kalakar_artisan_app'));
    const sources = new ContractRegistry();
    const year = new Date().getUTCFullYear() + 1;
    const start = new Date(Date.UTC(year, 0, 31, 18, 30));
    const end = new Date(Date.UTC(year, 2, 0, 18, 30));
    const paidAt = new Date(start.getTime() + 3600000);
    const receivedAt = new Date(paidAt.getTime() + 24 * 3600000);
    let replies = true;
    sources.bind(FIRST_INSPECTIONS, {
      read: (from, until) => {
        expect([from, until]).toEqual([start, end]);
        return Promise.resolve(
          ['pass', 'fail', 'late', 'unpaid', 'other'].map((piece) => ({
            piece,
            receivedAt,
            passed: piece === 'pass',
          })),
        );
      },
    });
    sources.bind(ORIGINAL_DISPATCH, {
      read: (piece, at) => {
        expect(at).toEqual(receivedAt);
        return Promise.resolve(
          piece === 'unpaid'
            ? null
            : { paidAt, dispatchBy: String(year) + (piece === 'late' ? '-02-01' : '-02-02') },
        );
      },
    });
    sources.bind(MAKER_CONFIRMATION, {
      read: (piece, paid, at) => {
        expect([paid, at]).toEqual([paidAt, receivedAt]);
        return Promise.resolve(
          piece === 'other'
            ? null
            : {
                artisan,
                confirmedAt:
                  replies && piece === 'pass' ? new Date(paidAt.getTime() + 12 * 3600000) : null,
              },
        );
      },
    });
    const run = (at = end) => recomputeReliability(pool, sources, false, at);
    try {
      await expect(recomputeReliability(pool, sources, true, end)).rejects.toThrow(
        'SYNTHETIC_RELIABILITY',
      );
      await run();
      await run(new Date(end.getTime() + 1));
      expect(
        await onlyRow('app.reliability_metric', 'artisan_id', fromDisplayId('artisan', artisan)),
      ).toMatchObject({
        on_time_rate_bp: 6667,
        qc_pass_rate_bp: 3333,
        response_latency_hours: '12.00',
        pieces_in_window: 3,
        reliability_score_bp: 5556,
      });
      expect(await eventsOf(other, 'ReliabilityRecomputed')).toEqual([
        { score_bp: 0, pieces_in_window: 0 },
      ]);
      expect(await eventsOf(artisan, 'ReliabilityRecomputed')).toEqual([
        { score_bp: 5556, pieces_in_window: 3 },
      ]);
      replies = false;
      await run(new Date(end.getTime() + 2));
      expect(
        (
          await onlyRow('app.reliability_metric', 'artisan_id', fromDisplayId('artisan', artisan))
        )?.['response_latency_hours'],
      ).toBeNull();
      expect(await eventsOf(artisan, 'ReliabilityRecomputed')).toEqual([
        { score_bp: 5556, pieces_in_window: 3 },
        { score_bp: 5000, pieces_in_window: 3 },
      ]);
    } finally {
      await pool.end();
    }
  });

  // Blueprint F-04: nobody verifies their own intake, so whoever captures the record is its visitor.
  it('makes the person who captures the applicant the visitor, whoever else has been there', async () => {
    const desk = contracts.resolve(ARTISAN_DESK);
    const input = await application('+919876500011');
    await desk.captureFieldApplicant(caller, input);
    expect(await onlyRow('app.applicant', 'applicant_id', input.applicantId)).toMatchObject({
      state: 'visited',
      visited_by: fromDisplayId('user', caller.actor),
      visited_at: input.visitedAt,
    });
    // The same form sent again, and one whose visit has since changed.
    expect(await desk.captureFieldApplicant(caller, input)).toMatchObject({ state: 'visited' });
    await expect(
      desk.captureFieldApplicant(caller, {
        ...input,
        visitedAt: new Date(input.visitedAt.getTime() - 60_000),
      }),
    ).rejects.toThrow('ARTISAN.APPLICATION_CONFLICT');
    expect(desk).not.toHaveProperty('recordVisit');
    const review = { applicantId: input.applicantId, village: 'Synthetic village' };
    await expect(desk.approveApplicant(caller, review)).rejects.toThrow('ARTISAN.SAME_PERSON');
    await expect(
      desk.rejectApplicant(caller, {
        applicantId: input.applicantId,
        reasonCode: 'ARTISAN.WORK_UNVERIFIED',
      }),
    ).rejects.toThrow('ARTISAN.SAME_PERSON');
    await expect(desk.approveApplicant(reviewer, review)).resolves.toMatch(/^artisan_/);
  });

  it('tells the applicant’s whole story in the audit trail, to the decision', async () => {
    const desk = contracts.resolve(ARTISAN_DESK);
    const kept = await application('+919876500015');
    await desk.captureFieldApplicant(caller, kept);
    const artisan = await desk.approveApplicant(reviewer, {
      applicantId: kept.applicantId,
      village: 'Synthetic village',
    });
    expect(await auditsOf('applicant', kept.applicantId)).toEqual([
      {
        action: 'captured',
        actor: caller.actor,
        permission: 'artisan.create',
        elevation: 'none',
        before: null,
        after: {
          state: 'visited',
          source: 'field_intake',
          visited_at: kept.visitedAt.toISOString(),
        },
      },
      {
        action: 'approved',
        actor: reviewer.actor,
        permission: 'artisan.verify',
        elevation: 'none',
        before: { state: 'visited', artisan_id: null },
        after: { state: 'approved', artisan_id: artisan },
      },
    ]);
    expect(await auditsOf('artisan', artisan)).toEqual([
      {
        action: 'verified',
        actor: reviewer.actor,
        permission: 'artisan.verify',
        elevation: 'none',
        before: null,
        after: { status: 'active', intake_user_id: caller.actor },
      },
    ]);
    const refused = await application('+919876500016');
    await desk.captureFieldApplicant(caller, refused);
    await desk.rejectApplicant(reviewer, {
      applicantId: refused.applicantId,
      reasonCode: 'ARTISAN.WORK_UNVERIFIED',
    });
    expect((await auditsOf('applicant', refused.applicantId))[1]).toEqual({
      action: 'rejected',
      actor: reviewer.actor,
      permission: 'artisan.reject',
      elevation: 'none',
      before: { state: 'visited', reason_code: null },
      after: { state: 'rejected', reason_code: 'ARTISAN.WORK_UNVERIFIED' },
    });
  });

  it('keeps one vault subject when two people capture the same phone at once', async () => {
    const desk = contracts.resolve(ARTISAN_DESK);
    const first = await application('+919876500017');
    const second = { ...first, applicantId: newUuidV7() };
    const before = issuedTo.length;
    const kept = await Promise.all([
      desk.captureFieldApplicant(caller, first),
      desk.captureFieldApplicant(reviewer, second),
    ]);
    expect(new Set(kept.map(({ applicantId }) => applicantId)).size).toBe(1);
    expect(new Set(issuedTo.slice(before).map(({ ref }) => ref)).size).toBe(1);
  });

  it('puts on record the vault subject of an application another process beat it to', async () => {
    const desk = contracts.resolve(ARTISAN_DESK);
    const mine = await application('+919876500018');
    const theirs = newUuidV7();
    meanwhile = async () => {
      meanwhile = undefined;
      await database?.asSuperuser(
        DATABASE,
        `INSERT INTO app.applicant (applicant_id, phone_token, phone_bidx_v1, full_name_token,
           claimed_craft_ref, claimed_cluster_id, source, state, visited_at, visited_by,
           registered_at, is_synthetic)
         VALUES ($1, $2, $3, $4, $5, $6, 'field_intake', 'visited', $7, $8, $7, true)`,
        [
          theirs,
          'tok_' + 'C'.repeat(26),
          phoneIndex(mine.phone),
          'tok_' + 'D'.repeat(26),
          fromDisplayId('craft', mine.craft),
          mine.clusterId,
          new Date(),
          fromDisplayId('user', reviewer.actor),
        ],
      );
    };
    expect(await desk.captureFieldApplicant(caller, mine)).toMatchObject({ applicantId: theirs });
    // Nothing points at it, so this record is how a rights request can find it (R-0016).
    expect(await auditsOf('applicant', mine.applicantId)).toMatchObject([
      { action: 'not_kept', actor: caller.actor, permission: 'artisan.create' },
    ]);

    const closing = await application('+919876500019');
    meanwhile = async () => {
      meanwhile = undefined;
      await database?.asSuperuser(
        DATABASE,
        `UPDATE app.cluster SET status = 'paused', status_reason_code = 'CLUSTER.SYNTHETIC'
          WHERE cluster_id = $1`,
        [closing.clusterId],
      );
    };
    await expect(desk.captureFieldApplicant(caller, closing)).rejects.toThrow(
      'ARTISAN.APPLICATION_CONFLICT',
    );
    expect(await auditsOf('applicant', closing.applicantId)).toMatchObject([
      { action: 'not_kept' },
    ]);
    await database?.asSuperuser(
      DATABASE,
      `UPDATE app.cluster SET status = 'active', status_reason_code = NULL WHERE cluster_id = $1`,
      [closing.clusterId],
    );
  });

  it('answers a late copy of a form it already holds', async () => {
    const desk = contracts.resolve(ARTISAN_DESK);
    const input = await application('+919876500020');
    await desk.captureFieldApplicant(caller, input);
    const old = new Date(Date.now() - 40 * 86_400_000);
    await database?.asSuperuser(
      DATABASE,
      `UPDATE app.applicant SET visited_at = $2 WHERE applicant_id = $1`,
      [input.applicantId, old],
    );
    await expect(
      desk.captureFieldApplicant(caller, { ...input, visitedAt: old }),
    ).resolves.toMatchObject({ applicantId: input.applicantId, visitedAt: old });
  });

  it('refuses an applicant whose work was not seen', async () => {
    const desk = contracts.resolve(ARTISAN_DESK);
    const input = { ...(await application('+919876500012')), workObserved: false };
    await expect(desk.captureFieldApplicant(caller, input)).rejects.toThrow('ARTISAN.BAD_VISIT');
    expect(await rowsOf('app.applicant', 'applicant_id', input.applicantId)).toEqual([]);
  });

  it('accepts a visit of the last thirty days, and no other (decision 0033)', async () => {
    const desk = contracts.resolve(ARTISAN_DESK);
    const DAY = 86_400_000;
    const visited = async (phone: string, ago: number) => ({
      ...(await application(phone)),
      visitedAt: new Date(Date.now() - ago),
    });
    for (const ago of [30 * DAY + 60_000, Date.now(), -60_000, Number.NaN]) {
      const input = await visited('+919876500013', ago);
      await expect(desk.captureFieldApplicant(caller, input)).rejects.toThrow('ARTISAN.BAD_VISIT');
      expect(await rowsOf('app.applicant', 'applicant_id', input.applicantId)).toEqual([]);
    }
    const late = await visited('+919876500014', 30 * DAY - 60_000);
    await expect(desk.captureFieldApplicant(caller, late)).resolves.toMatchObject({
      visitedAt: late.visitedAt,
    });
  });

  it('keeps a rejected visit unverified and permits a subsequent submission', async () => {
    const desk = contracts.resolve(ARTISAN_DESK);
    const input = await application('+919876500002');
    const rejection = { applicantId: input.applicantId, reasonCode: 'ARTISAN.WORK_UNVERIFIED' };
    await desk.captureFieldApplicant(caller, input);
    await expect(desk.rejectApplicant(caller, rejection)).rejects.toThrow('ARTISAN.SAME_PERSON');
    await desk.rejectApplicant(reviewer, rejection);
    const laterId = newUuidV7();
    expect(
      await desk.captureFieldApplicant(caller, { ...input, applicantId: laterId }),
    ).toMatchObject({
      applicantId: laterId,
      state: 'visited',
    });
  });

  it('adds a secondary craft and switches the primary without removing the earlier craft', async () => {
    const desk = contracts.resolve(ARTISAN_DESK);
    const input = await application('+919876500003');
    await desk.captureFieldApplicant(caller, input);
    const artisan = await desk.approveApplicant(reviewer, {
      applicantId: input.applicantId,
      village: 'Synthetic village',
    });
    const craft = toDisplayId('craft', newId('craft'));
    expect(await desk.setCraft(caller, { artisan, craft, yearsInCraft: 5 })).toMatchObject({
      craft,
      isPrimary: false,
      yearsInCraft: 5,
    });
    await desk.setCraft(caller, { artisan, craft, yearsInCraft: 5, makePrimary: true });
    expect(await desk.listCrafts(caller, artisan)).toEqual([
      { craft, isPrimary: true, yearsInCraft: 5, retiredAt: null },
      { craft: input.craft, isPrimary: false, yearsInCraft: null, retiredAt: null },
    ]);
    expect(await desk.setCraft(caller, { artisan, craft, yearsInCraft: 5 })).toMatchObject({
      isPrimary: true,
    });
  });

  it('records a witnessed agreement and supersedes its version atomically', async () => {
    const { desk, artisan } = await verified('+919876500004');
    const input = {
      artisan,
      agreementId: newUuidV7(),
      locale: 'hi-IN',
      templateVersion: 'synthetic.v1',
      documentHash: 'ab'.repeat(32),
      documentRef: 's3://synthetic-bucket/agreements/example.pdf',
      signedForm: 'paper',
      explainedVerbally: true,
      copiesLeftWithArtisan: 1,
      signedAt: new Date(),
    } as const;
    await expect(
      desk.signAgreement(caller, { ...input, explainedVerbally: false }),
    ).rejects.toThrow('ARTISAN.EXPLANATION_REQUIRED');
    expect(await desk.signAgreement(caller, input)).toMatchObject({ version: 1, status: 'active' });
    expect(await desk.signAgreement(caller, input)).toMatchObject({ version: 1 });
    await desk.signAgreement(reviewer, {
      ...input,
      agreementId: newUuidV7(),
      documentHash: 'cd'.repeat(32),
    });
    expect(await desk.listAgreements(caller, artisan)).toMatchObject([
      { version: 2, status: 'active' },
      { version: 1, status: 'superseded' },
    ]);
    expect(
      await database?.asSuperuser(
        DATABASE,
        `SELECT envelope -> 'payload' AS payload FROM app.outbox
        WHERE aggregate_id = $1 AND event_type = 'AgreementSigned' ORDER BY outbox_id`,
        [artisan],
      ),
    ).toEqual([
      { payload: { agreement_version: 1, document_hash: 'ab'.repeat(32) } },
      { payload: { agreement_version: 2, document_hash: 'cd'.repeat(32) } },
    ]);
  });

  it('uses the vault sequence and clears all public fields on withdrawal', async () => {
    const { desk, input, artisan } = await verified('+919876500005');
    const projector = running?.consumers?.find(
      ({ group }) => group === 'artisan.consent_projection',
    );
    if (projector === undefined) throw new Error('Expected the consent consumer');
    const principal = newId('principal');
    const delivered = (event: typeof ConsentRecorded, seq: number) => ({
      ...event.create({
        aggregateId: toDisplayId('principal', principal),
        payload: {
          principal_id: principal,
          subject_type: 'artisan',
          subject_ref: input.applicantId,
          purpose_code: 'platform_display',
          notice_version: 1,
          channel: 'field_paper',
          consent_seq: seq,
        },
        context: { actor: caller.actor, correlationId: caller.correlationId, isSynthetic: true },
      }),
      recorded_at: rfc3339(new Date()),
    });
    const grant = delivered(ConsentRecorded, 1);
    await expect(projector.handle(grant)).resolves.toBe('handled');
    await database?.asSuperuser(
      DATABASE,
      `UPDATE app.artisan SET public_display_name = 'Synthetic Maker',
         public_village = 'Synthetic village', public_story = 'Synthetic story' WHERE artisan_id = $1`,
      [input.applicantId],
    );
    const withdrawal = delivered(ConsentWithdrawn, 2);
    expect(await projector.handle(withdrawal)).toBe('handled');
    expect(await projector.handle(withdrawal)).toBe('duplicate');
    expect(await projector.handle(delivered(ConsentRecorded, 1))).toBe('handled');
    expect(await desk.listConsentReferences(caller, artisan)).toMatchObject([
      { purpose: 'platform_display', noticeVersion: 1, consentSeq: 2, decision: 'withdrawn' },
    ]);
    expect(
      await database?.asSuperuser(
        DATABASE,
        `SELECT public_display_name, public_village, public_story FROM app.artisan WHERE display_id = $1`,
        [artisan],
      ),
    ).toEqual([{ public_display_name: null, public_village: null, public_story: null }]);
    // Version 2 says under which consent and why, so DM-07's mirror only moves forward (0060).
    expect(await eventsOf(artisan, 'PublicProfileChanged')).toEqual([
      {
        public_display_name: null,
        public_village: null,
        public_story: null,
        consent_seq: 2,
        withheld_reason: 'PRIVACY.CONSENT_WITHDRAWN',
      },
    ]);
  });

  it('pins a decrease to its approval and keeps the benchmark and rate chain', async () => {
    const { desk, input, artisan } = await verified('+919876500006');
    const first = {
      artisan,
      craft: input.craft,
      rateId: newUuidV7(),
      rate: fromMinor(80000n, INR),
      traderBenchmark: fromMinor(60000n, INR),
      agreementId: null,
      effectiveFrom: '2026-12-01',
      effectiveTo: null,
      reasonCode: null,
    };
    expect(await desk.recordPayoutRate(caller, first)).toMatchObject({
      sequence: 1,
      changeKind: 'initial',
    });
    const increase = { ...first, rateId: newUuidV7(), rate: fromMinor(90000n, INR) };
    expect(await desk.recordPayoutRate(caller, increase)).toMatchObject({
      sequence: 2,
      changeKind: 'increase',
    });
    const decreased = {
      ...first,
      rateId: newUuidV7(),
      rate: fromMinor(85000n, INR),
      reasonCode: 'RATE.SYNTHETIC',
    };
    await expect(desk.recordPayoutRate(caller, decreased)).rejects.toThrow(
      'ARTISAN.RATE_APPROVAL_REQUIRED',
    );
    const { requestId } = await desk.requestPayoutDecrease(
      caller,
      decreased,
      'Synthetic rate proposal',
    );
    const approval = approvals.get(requestId);
    if (approval === undefined) throw new Error('Expected the approval request');
    await expect(desk.recordPayoutRate(caller, decreased, requestId)).rejects.toMatchObject({
      decision: { kind: 'deny', reason: 'ACCESS.NO_APPROVAL' },
    });
    approval.approvedBy = reviewer.actor;
    await expect(
      desk.recordPayoutRate(
        caller,
        { ...decreased, traderBenchmark: fromMinor(61000n, INR) },
        requestId,
      ),
    ).rejects.toMatchObject({ decision: { kind: 'deny', reason: 'ACCESS.NO_APPROVAL' } });
    const saved = await desk.recordPayoutRate(caller, decreased, requestId);
    expect(saved).toMatchObject({
      sequence: 3,
      changeKind: 'decrease',
      approvedBy: reviewer.actor,
    });
    expect(await desk.recordPayoutRate(caller, decreased, requestId)).toEqual(saved);
    expect(await desk.listPayoutRates(reviewer, { artisan, craft: input.craft })).toMatchObject([
      { rate: decreased.rate, traderBenchmark: first.traderBenchmark },
      { rate: increase.rate },
      { rate: first.rate },
    ]);
    const rows = await database?.asSuperuser(
      DATABASE,
      `SELECT prev_row_hash, row_hash FROM app.payout_rate WHERE artisan_id = $1 ORDER BY rate_seq`,
      [input.applicantId],
    );
    expect(rows?.[0]?.['prev_row_hash']).toBeNull();
    expect(rows?.[1]?.['prev_row_hash']).toEqual(rows?.[0]?.['row_hash']);
    expect(rows?.[2]?.['prev_row_hash']).toEqual(rows?.[1]?.['row_hash']);
  });

  it('needs the second person to end a rate earlier than agreed (decision 0036)', async () => {
    const { desk, input, artisan } = await verified('+919876500021');
    const rate = (minor: bigint, effectiveTo: string | null, reasonCode: string | null) => ({
      artisan,
      craft: input.craft,
      rateId: newUuidV7(),
      rate: fromMinor(minor, INR),
      traderBenchmark: null,
      agreementId: null,
      effectiveFrom: '2026-12-01',
      effectiveTo,
      reasonCode,
    });
    await desk.recordPayoutRate(caller, rate(80000n, null, null));
    // The same amount, and a higher one, that stop on a day the agreed rate does not.
    for (const early of [
      rate(80000n, '2026-12-31', 'RATE.SYNTHETIC'),
      rate(90000n, '2026-12-31', 'RATE.SYNTHETIC'),
    ]) {
      await expect(desk.recordPayoutRate(caller, early)).rejects.toThrow(
        'ARTISAN.RATE_APPROVAL_REQUIRED',
      );
    }
    await expect(
      desk.requestPayoutDecrease(
        caller,
        rate(80000n, '2026-12-31', null),
        'Synthetic early end, unexplained',
      ),
    ).rejects.toThrow('ARTISAN.RATE_REASON_REQUIRED');
    const ending = rate(80000n, '2026-12-31', 'RATE.SYNTHETIC');
    const { requestId } = await desk.requestPayoutDecrease(caller, ending, 'Synthetic early end');
    const approval = approvals.get(requestId);
    if (approval === undefined) throw new Error('Expected the approval request');
    expect(approval.subjectRef).toContain('2026-12-01 to 2026-12-31');
    approval.approvedBy = reviewer.actor;
    expect(await desk.recordPayoutRate(caller, ending, requestId)).toMatchObject({
      changeKind: 'correction',
      effectiveTo: '2026-12-31',
      approvedBy: reviewer.actor,
    });
    // A later end, and no end at all, take nothing from the maker.
    expect(await desk.recordPayoutRate(caller, rate(80000n, '2027-01-31', null))).toMatchObject({
      approvedBy: null,
    });
    expect(await desk.recordPayoutRate(caller, rate(90000n, null, null))).toMatchObject({
      changeKind: 'increase',
      approvedBy: null,
    });
    await expect(
      desk.requestPayoutDecrease(caller, rate(95000n, null, null), 'Synthetic increase'),
    ).rejects.toThrow('ARTISAN.DECREASE_REQUIRED');
    // What Piece is told when a payout is agreed: the latest rate whose window holds the day.
    const makers = contracts.resolve(MAKER_RATE);
    const latest = (await desk.listPayoutRates(caller, { artisan, craft: input.craft }))[0];
    expect(await makers.rateOn(artisan, input.craft, '2026-12-15')).toEqual({
      rateVersion: latest?.rateId,
      rateMinor: 90000n,
    });
    expect(await makers.rateOn(artisan, input.craft, '2026-11-30')).toBeNull();
    expect(
      await makers.rateOn(artisan, toDisplayId('craft', newId('craft')), '2026-12-15'),
    ).toBeNull();
    expect(await makers.rateOn(artisan, input.craft, '15-12-2026')).toBeNull();
    expect(await makers.rateOn('artisan_x', input.craft, '2026-12-15')).toBeNull();
    // A rate that has ended is told for its days only.
    const ends = rate(90000n, '2027-03-31', 'RATE.SYNTHETIC');
    const ask = await desk.requestPayoutDecrease(caller, ends, 'Synthetic end of the last rate');
    const asked = approvals.get(ask.requestId);
    if (asked === undefined) throw new Error('Expected the approval request');
    asked.approvedBy = reviewer.actor;
    await desk.recordPayoutRate(caller, ends, ask.requestId);
    expect(await makers.rateOn(artisan, input.craft, '2027-03-30')).toEqual({
      rateVersion: ends.rateId,
      rateMinor: 90000n,
    });
    expect(await makers.rateOn(artisan, input.craft, '2027-03-31')).toBeNull();
  });

  it('needs the permission of each command, inside the maker’s own cluster and craft', async () => {
    const { desk, input, artisan } = await verified('+919876500022');
    const waiting = await application('+919876500023');
    await desk.captureFieldApplicant(caller, waiting);
    const fresh = await application('+919876500024');
    const cluster = input.clusterId;
    const craft = fromDisplayId('craft', input.craft);
    const rate = {
      artisan,
      craft: input.craft,
      rateId: newUuidV7(),
      rate: fromMinor(80000n, INR),
      traderBenchmark: null,
      agreementId: null,
      effectiveFrom: '2026-12-01',
      effectiveTo: null,
      reasonCode: null,
    };
    const agreement = {
      artisan,
      agreementId: newUuidV7(),
      locale: 'hi-IN',
      templateVersion: 'synthetic.v1',
      documentHash: 'ab'.repeat(32),
      documentRef: 's3://synthetic-bucket/agreements/example.pdf',
      signedForm: 'paper',
      explainedVerbally: true,
      copiesLeftWithArtisan: 1,
      signedAt: new Date(),
    } as const;
    const applicantId = waiting.applicantId;
    const commands: [Permission, object, () => Promise<unknown>][] = [
      [
        'artisan.create',
        { cluster, craft: fromDisplayId('craft', fresh.craft) },
        () => desk.captureFieldApplicant(caller, fresh),
      ],
      ['artisan.view', { cluster }, () => desk.listApplicants(caller, cluster)],
      ['artisan.view', { cluster }, () => desk.listArtisans(caller, cluster)],
      ['artisan.view', { cluster }, () => desk.viewArtisan(caller, artisan)],
      [
        'artisan.verify',
        { cluster, craft: fromDisplayId('craft', waiting.craft) },
        () => desk.approveApplicant(reviewer, { applicantId, village: 'V' }),
      ],
      [
        'artisan.reject',
        { cluster, craft: fromDisplayId('craft', waiting.craft) },
        () => desk.rejectApplicant(reviewer, { applicantId, reasonCode: 'A.B' }),
      ],
      ['artisan.view', { cluster }, () => desk.listCrafts(caller, artisan)],
      [
        'artisan.create',
        { cluster, craft },
        () => desk.setCraft(caller, { artisan, craft: input.craft, yearsInCraft: 4 }),
      ],
      ['artisan.agreement.manage', { cluster }, () => desk.signAgreement(caller, agreement)],
      ['artisan.agreement.manage', { cluster }, () => desk.listAgreements(caller, artisan)],
      ['artisan.consent.manage', { cluster }, () => desk.listConsentReferences(caller, artisan)],
      [
        'artisan.consent.manage',
        { cluster },
        () =>
          desk.recordConsent(caller, {
            artisan,
            purpose: 'platform_display',
            decision: 'granted',
            locale: 'en-IN',
            channel: 'admin_console',
          }),
      ],
      [
        'artisan.consent.manage',
        { cluster },
        () =>
          desk.setPublicProfile(caller, artisan, { displayName: null, village: null, story: null }),
      ],
      [
        'payout.view',
        { cluster, craft },
        () => desk.listPayoutRates(caller, { artisan, craft: input.craft }),
      ],
      [
        'artisan.payout_rate.edit',
        { cluster, craft, valueMinor: 80000n },
        () => desk.recordPayoutRate(caller, rate),
      ],
      [
        'artisan.payout_rate.edit',
        { cluster, craft, valueMinor: 80000n },
        () => desk.requestPayoutDecrease(caller, rate, 'Synthetic proposal'),
      ],
      [
        'artisan.status.edit',
        { cluster },
        () => desk.setStatus(caller, { artisan, status: 'paused', reasonCode: 'A.B' }),
      ],
    ];
    try {
      for (const [permission, scope, command] of commands) {
        denied = permission;
        await expect(command()).rejects.toThrow(NotPermitted);
        expect([permission, lastAsked?.permission, lastAsked?.scope]).toEqual([
          permission,
          permission,
          scope,
        ]);
      }
      denied = 'artisan.view';
      await expect(desk.listClusters(caller)).rejects.toThrow(NotPermitted);
    } finally {
      denied = undefined;
    }
    expect(await rowsOf('app.applicant', 'applicant_id', fresh.applicantId)).toEqual([]);
    expect(await rowsOf('app.agreement', 'artisan_id', input.applicantId)).toEqual([]);
    expect(await rowsOf('app.payout_rate', 'artisan_id', input.applicantId)).toEqual([]);
  });

  it('keeps test accounts and real people apart', async () => {
    const { desk, input, artisan } = await verified('+919876500025');
    const waiting = await application('+919876500026');
    await desk.captureFieldApplicant(caller, waiting);
    const applicantId = waiting.applicantId;
    for (const attempt of [
      () => desk.setStatus(real, { artisan, status: 'paused', reasonCode: 'A.B' }),
      () => desk.listCrafts(real, artisan),
      () => desk.listPayoutRates(real, { artisan, craft: input.craft }),
      () => desk.setPublicProfile(real, artisan, { displayName: null, village: null, story: null }),
      () => desk.viewArtisan(real, artisan),
    ]) {
      // The code is what the console tells a person, so it travels as a code, not only as words.
      await expect(attempt()).rejects.toMatchObject({ code: 'ARTISAN.UNKNOWN' });
    }
    for (const attempt of [
      () => desk.approveApplicant(real, { applicantId, village: 'V' }),
      () => desk.rejectApplicant(real, { applicantId, reasonCode: 'A.B' }),
    ]) {
      await expect(attempt()).rejects.toMatchObject({ code: 'ARTISAN.UNKNOWN_APPLICATION' });
    }
    // Nor is either listed to the other (1.74): a list says who exists.
    const waitingTo = async (who: Caller) =>
      (await desk.listApplicants(who, waiting.clusterId)).map((one) => one.applicantId);
    const makersTo = async (who: Caller) =>
      (await desk.listArtisans(who, input.clusterId)).map((one) => one.artisan);
    expect(await waitingTo(caller)).toContain(applicantId);
    expect(await waitingTo(real)).not.toContain(applicantId);
    expect(await makersTo(caller)).toContain(artisan);
    expect(await makersTo(real)).not.toContain(artisan);
    await expect(desk.captureFieldApplicant(real, waiting)).rejects.toThrow(
      'ARTISAN.APPLICATION_CONFLICT',
    );
    expect(await onlyRow('app.applicant', 'applicant_id', applicantId)).toMatchObject({
      state: 'visited',
    });
  });

  it('lists a cluster’s makers newest first, and shows one, for the console (1.74)', async () => {
    const first = await verified('+919876500040');
    const second = await verified('+919876500041');
    const { desk } = first;
    const cluster = first.input.clusterId;
    const other = toDisplayId('craft', newId('craft'));
    await desk.setCraft(caller, {
      artisan: second.artisan,
      craft: other,
      yearsInCraft: 3,
      makePrimary: true,
    });
    await desk.setStatus(caller, {
      artisan: second.artisan,
      status: 'paused',
      reasonCode: 'ARTISAN.SYNTHETIC',
    });
    const listed = await desk.listArtisans(caller, cluster);
    expect(lastAsked).toMatchObject({ permission: 'artisan.view', scope: { cluster } });
    const ours = listed.filter(({ artisan }) => [first.artisan, second.artisan].includes(artisan));
    expect(ours).toEqual([
      {
        artisan: second.artisan,
        status: 'paused',
        statusReasonCode: 'ARTISAN.SYNTHETIC',
        primaryCraft: other,
        verifiedAt: expect.any(Date),
      },
      {
        artisan: first.artisan,
        status: 'active',
        statusReasonCode: null,
        primaryCraft: first.input.craft,
        verifiedAt: expect.any(Date),
      },
    ]);
    const times = listed.map(({ verifiedAt }) => verifiedAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    // Nothing that names, reaches or places the maker.
    expect(JSON.stringify(listed)).not.toMatch(/tok_|Synthetic village|\+91/);

    expect(await desk.viewArtisan(caller, first.artisan)).toEqual({
      artisan: first.artisan,
      clusterId: cluster,
      status: 'active',
      statusReasonCode: null,
      primaryCraft: first.input.craft,
      verifiedAt: expect.any(Date),
      publicProfile: { displayName: null, village: null, story: null },
    });
    expect(lastAsked).toMatchObject({ permission: 'artisan.view', scope: { cluster } });
    await expect(
      desk.viewArtisan(caller, toDisplayId('artisan', newId('artisan'))),
    ).rejects.toMatchObject({ code: 'ARTISAN.UNKNOWN' });
    await expect(desk.viewArtisan(caller, 'artisan_x')).rejects.toMatchObject({
      code: 'ARTISAN.UNKNOWN',
    });
    await expect(desk.listArtisans(caller, 'not-a-cluster')).rejects.toMatchObject({
      code: 'ARTISAN.BAD_CLUSTER',
    });
    // Another cluster's list holds none of this one's makers.
    expect(await desk.listArtisans(caller, newUuidV7())).toEqual([]);
  });

  it('shows one applicant’s or maker’s name and phone when asked, and keeps a record (0042)', async () => {
    ownTokens = true;
    readings.length = 0;
    try {
      const desk = contracts.resolve(ARTISAN_DESK);
      const waiting = await application('+919876500050');
      await desk.captureFieldApplicant(caller, waiting);
      const { artisan, input: made } = await verified('+919876500051');

      expect(await reveal(desk.applicantContact(reviewer, waiting.applicantId))).toEqual({
        fullName: 'Synthetic Applicant',
        phone: '+919876500050',
      });
      expect(lastAsked).toMatchObject({ permission: 'privacy.token.detokenize' });
      expect(await reveal(desk.artisanContact(reviewer, artisan))).toEqual({
        fullName: 'Synthetic Applicant',
        phone: '+919876500051',
      });
      // Two readings each, with a stated reason, by the person who asked.
      expect(readings.map(({ purpose, actor }) => [purpose, actor])).toEqual([
        ['Reach an applicant', reviewer.actor],
        ['Reach an applicant', reviewer.actor],
        ['Reach an artisan', reviewer.actor],
        ['Reach an artisan', reviewer.actor],
      ]);
      const shown = [
        ...(await auditsOf('applicant', waiting.applicantId)),
        ...(await auditsOf('artisan', artisan)),
      ].filter(({ action }) => action === 'contact_shown');
      expect(shown).toEqual([
        {
          action: 'contact_shown',
          actor: reviewer.actor,
          permission: 'privacy.token.detokenize',
          elevation: 'step_up',
          before: null,
          after: null,
        },
        {
          action: 'contact_shown',
          actor: reviewer.actor,
          permission: 'privacy.token.detokenize',
          elevation: 'step_up',
          before: null,
          after: null,
        },
      ]);
      // Nothing personal is in the record of it.
      expect(JSON.stringify(shown)).not.toMatch(/Synthetic Applicant|\+91/);

      // The vault has the last word on the step-up, and an erased value is shown as nothing.
      vaultReads = 'PRIVACY.NO_STEP_UP';
      await expect(desk.artisanContact(reviewer, artisan)).rejects.toMatchObject({
        decision: { kind: 'step_up_required' },
      });
      await expect(desk.applicantContact(reviewer, waiting.applicantId)).rejects.toMatchObject({
        decision: { kind: 'step_up_required' },
      });
      // Nothing was shown, so nothing is recorded as shown.
      const recorded = async () =>
        [
          ...(await auditsOf('applicant', waiting.applicantId)),
          ...(await auditsOf('artisan', artisan)),
        ].filter(({ action }) => action === 'contact_shown');
      expect(await recorded()).toHaveLength(2);
      vaultReads = 'withheld_erased';
      expect(await desk.artisanContact(reviewer, artisan)).toEqual({ fullName: null, phone: null });
      vaultReads = 'value';
      const before = readings.length;

      // Without either permission, or as the other kind of account, or for nobody: no reading.
      denied = 'privacy.token.detokenize';
      await expect(desk.artisanContact(reviewer, artisan)).rejects.toBeInstanceOf(NotPermitted);
      await expect(desk.applicantContact(reviewer, waiting.applicantId)).rejects.toBeInstanceOf(
        NotPermitted,
      );
      denied = 'artisan.view';
      await expect(desk.artisanContact(reviewer, artisan)).rejects.toBeInstanceOf(NotPermitted);
      await expect(desk.applicantContact(reviewer, waiting.applicantId)).rejects.toBeInstanceOf(
        NotPermitted,
      );
      denied = undefined;
      // Only in the person's own cluster.
      outOfScope = waiting.clusterId;
      await expect(desk.applicantContact(reviewer, waiting.applicantId)).rejects.toMatchObject({
        decision: { kind: 'out_of_scope' },
      });
      await expect(desk.artisanContact(reviewer, artisan)).rejects.toMatchObject({
        decision: { kind: 'out_of_scope' },
      });
      outOfScope = undefined;
      await expect(desk.artisanContact(real, artisan)).rejects.toMatchObject({
        code: 'ARTISAN.UNKNOWN',
      });
      await expect(desk.applicantContact(real, waiting.applicantId)).rejects.toMatchObject({
        code: 'ARTISAN.UNKNOWN_APPLICATION',
      });
      // An approved applicant is read as the artisan it became.
      await expect(desk.applicantContact(reviewer, made.applicantId)).rejects.toMatchObject({
        code: 'ARTISAN.UNKNOWN_APPLICATION',
      });
      await expect(desk.applicantContact(reviewer, newUuidV7())).rejects.toMatchObject({
        code: 'ARTISAN.UNKNOWN_APPLICATION',
      });
      await expect(desk.applicantContact(reviewer, 'nobody')).rejects.toMatchObject({
        code: 'ARTISAN.UNKNOWN_APPLICATION',
      });
      expect(readings).toHaveLength(before);
    } finally {
      ownTokens = false;
      vaultReads = 'value';
      denied = undefined;
      outOfScope = undefined;
    }
  });

  it('sends a verified maker’s second application nowhere, the vault included', async () => {
    const { desk, input } = await verified('+919876500027');
    const before = issuedTo.length;
    await expect(
      desk.captureFieldApplicant(caller, { ...input, applicantId: newUuidV7() }),
    ).rejects.toThrow('ARTISAN.APPLICATION_CONFLICT');
    expect(issuedTo).toHaveLength(before);
  });

  it('tells of a status change once, with who and why', async () => {
    const { desk, artisan } = await verified('+919876500028');
    const pause = { artisan, status: 'paused', reasonCode: 'ARTISAN.SYNTHETIC' } as const;
    await expect(desk.setStatus(caller, { ...pause, reasonCode: null })).rejects.toThrow(
      'ARTISAN.BAD_STATUS_REASON',
    );
    await desk.setStatus(caller, pause);
    await desk.setStatus(caller, pause);
    await desk.setStatus(caller, { artisan, status: 'active', reasonCode: null });
    expect(await eventsOf(artisan, 'ArtisanStatusChanged')).toEqual([
      { status: 'paused', reason_code: 'ARTISAN.SYNTHETIC' },
      { status: 'active', reason_code: null },
    ]);
    expect((await auditsOf('artisan', artisan)).slice(1)).toEqual([
      {
        action: 'status_changed',
        actor: caller.actor,
        permission: 'artisan.status.edit',
        elevation: 'step_up',
        before: { status: 'active', reason_code: null },
        after: { status: 'paused', reason_code: 'ARTISAN.SYNTHETIC' },
      },
      {
        action: 'status_changed',
        actor: caller.actor,
        permission: 'artisan.status.edit',
        elevation: 'step_up',
        before: { status: 'paused', reason_code: 'ARTISAN.SYNTHETIC' },
        after: { status: 'active', reason_code: null },
      },
    ]);
  });

  it('shows buyers only the consented public fields and current crafts (1.54)', async () => {
    const { desk, input, artisan } = await verified('+919876500060');
    const shop = contracts.resolve(ARTISAN_PAGE);
    const view = { includeSynthetic: true };
    expect(await shop.makers([artisan, 'not-a-maker'], view)).toEqual([
      { artisan, maker: { kind: 'not_shown' }, crafts: [input.craft], isSynthetic: true },
    ]);
    await database?.asSuperuser(
      DATABASE,
      `UPDATE app.artisan SET public_display_name = 'Synthetic Maker', public_village = 'Sample place',
         public_story = 'A sample story.' WHERE display_id = $1`,
      [artisan],
    );
    const [shown] = await shop.makers([artisan], view);
    expect(shown?.maker).toEqual({
      kind: 'shown',
      displayName: 'Synthetic Maker',
      village: 'Sample place',
      story: 'A sample story.',
    });
    // The village as recorded at the visit is not public: only what the maker agreed to show.
    expect(JSON.stringify(shown)).not.toContain('Synthetic village');
    expect(await shop.makers([artisan], { includeSynthetic: false })).toEqual([]);
    await desk.setStatus(caller, { artisan, status: 'paused', reasonCode: 'ARTISAN.SYNTHETIC' });
    expect(await shop.makers([artisan], view)).toHaveLength(1);
    await desk.setStatus(caller, { artisan, status: 'suspended', reasonCode: 'ARTISAN.SYNTHETIC' });
    expect(await shop.makers([artisan], view)).toEqual([]);
  });

  it('publishes a profile only under the consent the vault and the mirror agree on', async () => {
    const { desk, input, artisan } = await verified('+919876500029');
    const projector = running?.consumers?.find(
      ({ group }) => group === 'artisan.consent_projection',
    );
    if (projector === undefined) throw new Error('Expected the consent consumer');
    const principal = newId('principal');
    const recorded = (seq: number) => ({
      ...ConsentRecorded.create({
        aggregateId: toDisplayId('principal', principal),
        payload: {
          principal_id: principal,
          subject_type: 'artisan',
          subject_ref: input.applicantId,
          purpose_code: 'platform_display',
          notice_version: 1,
          channel: 'field_paper',
          consent_seq: seq,
        },
        context: { actor: caller.actor, correlationId: caller.correlationId, isSynthetic: true },
      }),
      recorded_at: rfc3339(new Date()),
    });
    const profile = { displayName: 'Synthetic Maker', village: null, story: null };
    try {
      await projector.handle(recorded(1));
      vaultConsent = null;
      await expect(desk.setPublicProfile(caller, artisan, profile)).rejects.toThrow(
        'ARTISAN.DISPLAY_CONSENT_REQUIRED',
      );
      vaultConsent = { decision: 'withdrawn', noticeVersion: 1, consentSeq: 1 };
      await expect(desk.setPublicProfile(caller, artisan, profile)).rejects.toThrow(
        'ARTISAN.DISPLAY_CONSENT_REQUIRED',
      );
      for (const ahead of [
        { decision: 'granted', noticeVersion: 1, consentSeq: 2 },
        { decision: 'granted', noticeVersion: 2, consentSeq: 1 },
      ] as const) {
        vaultConsent = ahead;
        await expect(desk.setPublicProfile(caller, artisan, profile)).rejects.toThrow(
          'ARTISAN.DISPLAY_CONSENT_NOT_PROJECTED',
        );
      }
      expect(await eventsOf(artisan, 'PublicProfileChanged')).toEqual([]);
      vaultConsent = { decision: 'granted', noticeVersion: 1, consentSeq: 1 };
      await desk.setPublicProfile(caller, artisan, profile);
      await desk.setPublicProfile(caller, artisan, profile);
    } finally {
      vaultConsent = null;
    }
    expect(await eventsOf(artisan, 'PublicProfileChanged')).toEqual([
      {
        public_display_name: 'Synthetic Maker',
        public_village: null,
        public_story: null,
        consent_seq: 1,
        withheld_reason: null,
      },
    ]);
    // Emptying a shown profile while the consent stands is a withdrawal, recorded as one (0060).
    await expect(
      desk.setPublicProfile(caller, artisan, { displayName: null, village: null, story: null }),
    ).rejects.toMatchObject({ code: 'ARTISAN.WITHDRAW_DISPLAY_CONSENT' });
    expect(await eventsOf(artisan, 'PublicProfileChanged')).toHaveLength(1);
    // The console shows what the shop will show (1.74).
    expect((await desk.viewArtisan(caller, artisan)).publicProfile).toEqual(profile);
    // What was shown is in the event and nowhere in the audit record.
    expect((await auditsOf('artisan', artisan)).slice(1)).toEqual([
      {
        action: 'consent_projected',
        actor: 'system:artisan.privacy_projection',
        permission: 'privacy.artisan.apply',
        elevation: 'none',
        before: { purpose_code: 'platform_display', decision: null, vault_consent_seq: null },
        after: { purpose_code: 'platform_display', decision: 'granted', vault_consent_seq: '1' },
      },
      {
        action: 'public_profile_set',
        actor: caller.actor,
        permission: 'artisan.consent.manage',
        elevation: 'none',
        before: null,
        after: null,
      },
    ]);
  });

  it('tells of a rate, chains its terms, and keeps one when two are agreed at once', async () => {
    const { desk, input, artisan } = await verified('+919876500030');
    const rate = (minor: bigint) => ({
      artisan,
      craft: input.craft,
      rateId: newUuidV7(),
      rate: fromMinor(minor, INR),
      traderBenchmark: fromMinor(60000n, INR),
      agreementId: null,
      effectiveFrom: '2026-12-01',
      effectiveTo: null,
      reasonCode: null,
    });
    // Both have read that there is no rate yet, and wait for the row neither has: a race every time.
    const outcomes = await whileHeld(input.applicantId, 2, () =>
      Promise.allSettled([
        desk.recordPayoutRate(caller, rate(80000n)),
        desk.recordPayoutRate(reviewer, rate(70000n)),
      ]),
    );
    const kept = outcomes.flatMap((o) => (o.status === 'fulfilled' ? [o.value] : []));
    expect(kept).toHaveLength(1);
    expect(
      outcomes.flatMap((o): unknown[] => (o.status === 'rejected' ? [o.reason as unknown] : [])),
    ).toMatchObject([{ code: 'ARTISAN.STALE_RATE' }]);
    const [first] = kept;
    if (first === undefined) throw new Error('Expected a rate');
    const row = await onlyRow('app.payout_rate', 'artisan_id', input.applicantId);
    expect(row?.['row_hash']).toEqual(
      chainHash(null, [
        artisan,
        input.craft,
        first.rateId,
        'INR',
        first.rate.minor,
        60000n,
        null,
        '2026-12-01',
        null,
        null,
        1,
        'initial',
        String(row?.['agreed_by']),
        null,
        true,
        row?.['recorded_at'] as Date,
      ]),
    );
    expect(await eventsOf(artisan, 'PayoutRateChanged')).toEqual([
      {
        craft_ref: input.craft,
        rate_version_ref: first.rateId,
        rate_minor: first.rate.minor.toString(),
        currency_code: 'INR',
        change_kind: 'initial',
        approved_by: null,
      },
    ]);
    expect(await auditsOf('artisan_payout_rate', first.rateId)).toEqual([
      {
        action: 'agreed',
        actor: toDisplayId('user', String(row?.['agreed_by']) as Id<'user'>),
        permission: 'artisan.payout_rate.edit',
        elevation: 'step_up',
        before: null,
        after: {
          artisan_id: artisan,
          craft_id: input.craft,
          rate_minor: first.rate.minor.toString(),
          trader_benchmark_minor: '60000',
          rate_seq: '1',
          change_kind: 'initial',
          reason_code: null,
        },
      },
    ]);
  });

  it('tells of a craft and of an agreement, with who', async () => {
    const { desk, input, artisan } = await verified('+919876500031');
    await desk.setCraft(caller, { artisan, craft: input.craft, yearsInCraft: 9 });
    await desk.signAgreement(reviewer, {
      artisan,
      agreementId: newUuidV7(),
      locale: 'hi-IN',
      templateVersion: 'synthetic.v1',
      documentHash: 'ab'.repeat(32),
      documentRef: 's3://synthetic-bucket/agreements/example.pdf',
      signedForm: 'paper',
      explainedVerbally: true,
      copiesLeftWithArtisan: 1,
      signedAt: new Date(),
    });
    expect((await auditsOf('artisan', artisan)).slice(1)).toEqual([
      {
        action: 'craft_set',
        actor: caller.actor,
        permission: 'artisan.create',
        elevation: 'none',
        before: { craft_id: input.craft, is_primary: 'true', years_in_craft: null },
        after: { craft_id: input.craft, is_primary: 'true', years_in_craft: '9' },
      },
      {
        action: 'agreement_signed',
        actor: reviewer.actor,
        permission: 'artisan.agreement.manage',
        elevation: 'none',
        before: { agreement_version: null },
        after: { agreement_version: '1' },
      },
    ]);
    expect(await onlyRow('app.agreement', 'artisan_id', input.applicantId)).toMatchObject({
      witnessed_by: fromDisplayId('user', reviewer.actor),
    });
  });

  it('is left alone by an erasure that is not of this maker’s identity', async () => {
    const { input } = await verified('+919876500032');
    const eraser = running?.consumers?.find(({ group }) => group === 'artisan.erasure_applier');
    if (eraser === undefined) throw new Error('Expected the erasure consumer');
    const principal = newId('principal');
    const erased = (over: object, isSynthetic = true) => ({
      ...ErasureCompleted.create({
        aggregateId: toDisplayId('principal', principal),
        payload: {
          principal_id: principal,
          subject_type: 'artisan',
          subject_ref: input.applicantId,
          request_ref: toDisplayId('dsar', newId('dsar')),
          retention_classes: ['identity'],
          tokens: ['tok_' + 'A'.repeat(26)],
          carve_outs: [],
          ...over,
        },
        context: { actor: caller.actor, correlationId: caller.correlationId, isSynthetic },
      }),
      recorded_at: rfc3339(new Date()),
    });
    const before = await onlyRow('app.artisan', 'artisan_id', input.applicantId);
    await eraser.handle(erased({ retention_classes: ['financial'] }));
    await eraser.handle(erased({ subject_type: 'buyer' }));
    await eraser.handle(erased({}, false));
    expect(await onlyRow('app.artisan', 'artisan_id', input.applicantId)).toEqual(before);
    expect((await auditsOf('applicant', input.applicantId)).map(({ action }) => action)).toEqual([
      'captured',
      'approved',
    ]);
    await eraser.handle(erased({}));
    expect((await auditsOf('applicant', input.applicantId))[2]).toMatchObject({
      action: 'erasure_applied',
      actor: 'system:artisan.privacy_projection',
    });
  });

  it('changes the self-registration switch once under step-up and audits both directions', async () => {
    // All actors are generated fixtures. The module has no explicit development
    // setting in this suite, so only the fixture assigned to the real partition can act.
    const desk = contracts.resolve(ARTISAN_DESK);
    const key = 'artisan_self_registration';
    const seed = await desk.registrationSwitch(real);
    expect(lastAsked).toMatchObject({ permission: 'system.audit.view' });
    expect(seed).toMatchObject({ engaged: false, changedBy: 'seed:DM-05', reason: null });
    expect(seed.changedAt).toMatch(/\.\d{6}Z$/);
    const input = { expectedAt: seed.changedAt ?? '', engaged: true, reason: 'Synthetic pause' };
    await expect(desk.registrationSwitch(caller)).rejects.toThrow('ARTISAN.SWITCH_ENVIRONMENT');
    await expect(desk.setRegistrationSwitch(caller, input)).rejects.toThrow(
      'ARTISAN.SWITCH_ENVIRONMENT',
    );
    try {
      denied = 'system.audit.view';
      await expect(desk.registrationSwitch(real)).rejects.toThrow(NotPermitted);
      denied = 'system.flags.edit';
      await expect(desk.setRegistrationSwitch(real, input)).rejects.toThrow(NotPermitted);
    } finally {
      denied = undefined;
    }
    for (const reason of ['   ', 'test', 'x'.repeat(241), 'test@example.test', 'test\ntest']) {
      await expect(desk.setRegistrationSwitch(real, { ...input, reason })).rejects.toThrow(
        'ARTISAN.SWITCH_INVALID',
      );
    }
    await expect(
      desk.setRegistrationSwitch(real, { ...input, engaged: 'yes' as never }),
    ).rejects.toThrow('ARTISAN.SWITCH_INVALID');
    await expect(desk.setRegistrationSwitch(real, { ...input, engaged: false })).rejects.toThrow(
      'ARTISAN.SWITCH_INVALID',
    );
    expect(await desk.registrationSwitch(real)).toEqual(seed);
    expect(await auditsOf('artisan_switch', key)).toEqual([]);
    const results = await Promise.allSettled([
      desk.setRegistrationSwitch(real, input),
      desk.setRegistrationSwitch(real, input),
    ]);
    expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((row) => row.status === 'rejected')).toMatchObject({
      reason: { code: 'ARTISAN.SWITCH_CHANGED' },
    });
    const stopped = await desk.registrationSwitch(real);
    expect(stopped).toMatchObject({ engaged: true, reason: input.reason, changedBy: real.actor });
    expect(stopped.changedAt).not.toEqual(seed.changedAt);
    expect(await desk.selfRegistrationOpen()).toBe(false);
    const resume = {
      expectedAt: stopped.changedAt ?? '',
      engaged: false,
      reason: 'Synthetic resume',
    };
    const opened = await desk.setRegistrationSwitch(real, resume);
    expect(lastAsked).toMatchObject({ permission: 'system.flags.edit' });
    expect(opened).toMatchObject({ engaged: false, reason: null, changedBy: real.actor });
    expect(await desk.registrationSwitch(real)).toEqual(opened);
    expect(await desk.selfRegistrationOpen()).toBe(true);
    // A later return to the original state still invalidates the first form.
    await expect(desk.setRegistrationSwitch(real, input)).rejects.toThrow('ARTISAN.SWITCH_CHANGED');
    const meta = {
      actor: real.actor,
      permission: 'system.flags.edit',
      action: 'registration_changed',
      elevation: 'step_up',
    };
    const after = { is_engaged: 'true', reason: input.reason, changed_at: stopped.changedAt };
    expect(await auditsOf('artisan_switch', key)).toEqual([
      { ...meta, before: { is_engaged: 'false', reason: null, changed_at: seed.changedAt }, after },
      {
        ...meta,
        before: after,
        after: { is_engaged: 'false', reason: resume.reason, changed_at: opened.changedAt },
      },
    ]);
  });

  it('reads the self-registration switch live and keeps field intake available', async () => {
    const desk = contracts.resolve(ARTISAN_DESK);
    await expect(desk.selfRegistrationOpen()).resolves.toBe(true);
    await database?.asSuperuser(
      DATABASE,
      `UPDATE app.kill_switch SET is_engaged = true, engaged_reason = 'Synthetic incident',
         changed_by = $1, changed_at = clock_timestamp() WHERE switch_key = 'artisan_self_registration'`,
      [caller.actor],
    );
    await expect(desk.selfRegistrationOpen()).resolves.toBe(false);
    const field = await application('+919876500007');
    expect(await desk.captureFieldApplicant(caller, field)).toMatchObject({ state: 'visited' });
    await database?.asSuperuser(
      DATABASE,
      "DELETE FROM app.kill_switch WHERE switch_key = 'artisan_self_registration'",
    );
    await expect(desk.selfRegistrationOpen()).resolves.toBe(false);
    expect(await desk.registrationSwitch(real)).toEqual({
      engaged: true,
      changedBy: null,
      changedAt: null,
      reason: null,
    });
    await expect(
      desk.setRegistrationSwitch(real, {
        expectedAt: '',
        engaged: false,
        reason: 'Synthetic recovery',
      }),
    ).rejects.toThrow('ARTISAN.SWITCH_CHANGED');
  });

  it('clears the search code, location and public values when the vault erases identity', async () => {
    const { input, artisan } = await verified('+919876500008');
    const eraser = running?.consumers?.find(({ group }) => group === 'artisan.erasure_applier');
    if (eraser === undefined) throw new Error('Expected the erasure consumer');
    await database?.asSuperuser(
      DATABASE,
      `UPDATE app.artisan SET public_display_name = 'Synthetic Maker',
         latitude_e6 = 32000000, longitude_e6 = 77000000, geo_precision = 'exact' WHERE artisan_id = $1`,
      [input.applicantId],
    );
    const principal = newId('principal');
    const event = {
      ...ErasureCompleted.create({
        aggregateId: toDisplayId('principal', principal),
        payload: {
          principal_id: principal,
          subject_type: 'artisan',
          subject_ref: input.applicantId,
          request_ref: toDisplayId('dsar', newId('dsar')),
          retention_classes: ['identity'],
          tokens: ['tok_' + 'A'.repeat(26), 'tok_' + 'B'.repeat(26)],
          carve_outs: [],
        },
        context: { actor: caller.actor, correlationId: caller.correlationId, isSynthetic: true },
      }),
      recorded_at: rfc3339(new Date()),
    };
    expect(await eraser.handle(event)).toBe('handled');
    expect(await eraser.handle(event)).toBe('duplicate');
    expect(
      await database?.asSuperuser(
        DATABASE,
        `SELECT public_display_name, phone_bidx_v1, latitude_e6, longitude_e6, geo_precision
         FROM app.artisan WHERE display_id = $1`,
        [artisan],
      ),
    ).toEqual([
      {
        public_display_name: null,
        phone_bidx_v1: null,
        latitude_e6: null,
        longitude_e6: null,
        geo_precision: 'withheld',
      },
    ]);
    expect(
      await database?.asSuperuser(
        DATABASE,
        `SELECT phone_bidx_v1 = $2 AS still_searchable, state FROM app.applicant WHERE applicant_id = $1`,
        [input.applicantId, phoneIndex(input.phone)],
      ),
    ).toEqual([{ still_searchable: false, state: 'approved' }]);
    // Never consented to be shown, so no sequence: the erasure still says why the name went.
    expect(await eventsOf(artisan, 'PublicProfileChanged')).toEqual([
      {
        public_display_name: null,
        public_village: null,
        public_story: null,
        consent_seq: 0,
        withheld_reason: 'PRIVACY.ERASED',
      },
    ]);
  });
});

const seed = (items: readonly unknown[]) =>
  ARTISAN.seed?.({
    env: { ...env, ARTISAN_CLUSTER_SEED: JSON.stringify(items) },
    auditActions: [],
  });

describe('DM-05 cluster reference data', () => {
  it('seeds through the migrator and reads through ARTISAN_DESK without overwriting existing rows', async () => {
    await seed([fixture]);
    const desk = contracts.resolve(ARTISAN_DESK);
    const initial = await desk.listClusters(caller);
    expect(initial).toMatchObject([{ ...fixture, status: 'active', statusReasonCode: null }]);
    expect(isUuidV7(initial[0]?.id ?? '')).toBe(true);
    await seed([{ ...fixture, batchWeekday: 4 }]);
    expect(await desk.listClusters(caller)).toEqual(initial);
    await expect(
      desk.listClusters({ ...caller, actor: toDisplayId('user', newId('user')) }),
    ).rejects.toMatchObject({ decision: { kind: 'deny', reason: 'ACCESS.NOT_HELD' } });
  });

  it('rejects invalid or repeated codes before writing any of that seed', async () => {
    const valid = { ...fixture, code: 'NEW' };
    await expect(seed([valid, { ...valid, code: 'BAD', batchWeekday: 8 }])).rejects.toThrow(
      'ARTISAN_CLUSTER_SEED',
    );
    await expect(seed([valid, valid])).rejects.toThrow('ARTISAN_CLUSTER_SEED');
    expect(
      await database?.asSuperuser(DATABASE, "SELECT 1 FROM app.cluster WHERE cluster_code = 'NEW'"),
    ).toEqual([]);
  });
});

describe('each cluster’s rhythm, for Logistics (2.01, DM-08 §03)', () => {
  it('tells its name, its weekday and whether it is working, to a service with no caller', async () => {
    const rhythm = contracts.resolve(CLUSTER_RHYTHM);
    const [cluster] = await contracts.resolve(ARTISAN_DESK).listClusters(caller);
    if (cluster === undefined || database === undefined) throw new Error('Expected a cluster');
    const ours = async () => (await rhythm.clusters()).find(({ id }) => id === cluster.id);
    const told = { id: cluster.id, name: cluster.name, batchWeekday: 3, active: true };
    expect(await ours()).toEqual(told);
    const status = (to: string, reason: string | null) =>
      database?.asSuperuser(
        DATABASE,
        'UPDATE app.cluster SET status = $2, status_reason_code = $3 WHERE cluster_id = $1',
        [cluster.id, to, reason],
      );
    try {
      await status('paused', 'CLUSTER.SYNTHETIC');
      expect(await ours()).toEqual({ ...told, active: false });
    } finally {
      await status('active', null);
    }
  });
});
