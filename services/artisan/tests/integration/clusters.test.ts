import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  ACCESS,
  ARTISAN_DESK,
  VAULT,
  ContractRegistry,
  type RunningModule,
} from '@kalakar/contracts';
import { isUuidV7, newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import type { Caller } from '@kalakar/permissions';
import { Personal, type Subject } from '@kalakar/privacy';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { ARTISAN } from '../../src/index.js';

const DATABASE = 'kalakar_artisan';
const caller: Caller = {
  actor: toDisplayId('user', newId('user')),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
};
const reviewer: Caller = { ...caller, actor: toDisplayId('user', newId('user')) };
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
const phoneIndex = (value: Personal) => createHash('sha256').update(value.reveal()).digest();

beforeAll(async () => {
  database = await startPostgres(['DM-05']);
  const connection = database.connection(DATABASE, `${DATABASE}_app`);
  env = {
    KLK_PG_HOST: connection.host,
    KLK_PG_PORT: String(connection.port),
    KLK_PG_TRUST: 'true',
  };
  contracts.bind(ACCESS, {
    evaluate: ({ caller: actor, permission }) =>
      Promise.resolve(
        [caller.actor, reviewer.actor].includes(actor.actor) && permission.startsWith('artisan.')
          ? {
              kind: 'permit',
              authority: {
                context: {
                  actor: actor.actor,
                  correlationId: actor.correlationId,
                  isSynthetic: true,
                },
                permissionUsed: permission,
                granted: { via: 'direct_grant' },
                elevation: { kind: 'none' },
              },
            }
          : { kind: 'deny', reason: 'ACCESS.NOT_HELD' },
      ),
  });
  contracts.bind(VAULT, {
    tokenise: (_service, { subject, tokenClass, value }) => {
      issuedTo.push(subject);
      const phone = tokenClass === 'phone';
      return Promise.resolve({
        token: 'tok_' + (phone ? 'A' : 'B').repeat(26),
        bidx: phone ? phoneIndex(value) : null,
      });
    },
    detokenise: () => Promise.reject(new Error('No fixture detokenisation')),
    blindIndex: (_service, _class, value) => Promise.resolve(phoneIndex(value)),
    consentState: () => Promise.resolve(null),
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
    };
  };

  it('joins the existing application, records one visit, and lets only the other reviewer approve it', async () => {
    const desk = contracts.resolve(ARTISAN_DESK);
    const input = await application('+919876500001');
    const review = { applicantId: input.applicantId, village: 'Synthetic village' };
    const countBefore = issuedTo.length;
    expect(await desk.captureFieldApplicant(caller, input)).toMatchObject({ state: 'received' });
    expect(
      await desk.captureFieldApplicant(caller, { ...input, applicantId: newUuidV7() }),
    ).toMatchObject({
      applicantId: input.applicantId,
    });
    expect(issuedTo.slice(countBefore)).toEqual([
      { type: 'artisan', ref: input.applicantId },
      { type: 'artisan', ref: input.applicantId },
    ]);
    await expect(desk.approveApplicant(reviewer, review)).rejects.toThrow('ARTISAN.VISIT_REQUIRED');
    const visit = {
      applicantId: input.applicantId,
      visitedAt: new Date(),
      workObserved: true as const,
    };
    await desk.recordVisit(caller, visit);
    await desk.recordVisit(caller, visit);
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
        `SELECT a.display_id, a.user_ref, a.full_name_token, c.is_primary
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
      },
    ]);
    expect(
      await database?.asSuperuser(
        DATABASE,
        `SELECT envelope -> 'payload' AS payload FROM app.outbox WHERE event_type = 'ArtisanVerified'`,
      ),
    ).toEqual([
      {
        payload: { artisan_ref: artisan, cluster_ref: input.clusterId, primary_craft: input.craft },
      },
    ]);
  });

  it('keeps a rejected visit unverified and permits a subsequent submission', async () => {
    const desk = contracts.resolve(ARTISAN_DESK);
    const input = await application('+919876500002');
    const rejection = { applicantId: input.applicantId, reasonCode: 'ARTISAN.WORK_UNVERIFIED' };
    await desk.captureFieldApplicant(caller, input);
    await desk.recordVisit(caller, {
      applicantId: input.applicantId,
      visitedAt: new Date(),
      workObserved: true,
    });
    await expect(desk.rejectApplicant(caller, rejection)).rejects.toThrow('ARTISAN.SAME_PERSON');
    await desk.rejectApplicant(reviewer, rejection);
    const laterId = newUuidV7();
    expect(
      await desk.captureFieldApplicant(caller, { ...input, applicantId: laterId }),
    ).toMatchObject({
      applicantId: laterId,
      state: 'received',
    });
  });

  it('adds a secondary craft and switches the primary without removing the earlier craft', async () => {
    const desk = contracts.resolve(ARTISAN_DESK);
    const input = await application('+919876500003');
    await desk.captureFieldApplicant(caller, input);
    await desk.recordVisit(caller, {
      applicantId: input.applicantId,
      visitedAt: new Date(),
      workObserved: true,
    });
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
