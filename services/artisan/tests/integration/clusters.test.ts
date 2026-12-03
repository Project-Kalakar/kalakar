import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ACCESS, ARTISAN_DESK, ContractRegistry, type RunningModule } from '@kalakar/contracts';
import { isUuidV7, newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import type { Caller } from '@kalakar/permissions';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { ARTISAN } from '../../src/index.js';

const DATABASE = 'kalakar_artisan';
const caller: Caller = {
  actor: toDisplayId('user', newId('user')),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
};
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
        actor.actor === caller.actor && permission === 'artisan.view'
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
