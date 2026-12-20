import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { createPool, type Pool } from '@kalakar/db';
import { ArtisanVerified, parseEnvelope } from '@kalakar/events';
import { newUuidV7 } from '@kalakar/ids';
import { SYSTEM_PRINCIPALS } from '@kalakar/permissions';
import { mint, startPostgres, testContext, type TestPostgres } from '@kalakar/testing';
import { IDENTITY } from '../../src/index.js';
import { artisanVerified } from '../../src/events/artisan-verified.js';
import { seededRole } from '../../src/domain/roles.js';

const database = 'kalakar_identity';
const actor = 'system:identity.artisan_activation';
const role = seededRole('ARTISAN').roleId;
let server: TestPostgres;
let pool: Pool;
let stopDb: (() => Promise<void>) | undefined;
let stopPool: (() => Promise<void>) | undefined;
beforeAll(async () => {
  server = await startPostgres(['DM-02']);
  stopDb = () => server.stop();
  const connection = server.connection(database, 'kalakar_identity_app');
  const env = {
    KLK_PG_HOST: connection.host,
    KLK_PG_PORT: connection.port.toString(),
    KLK_PG_TRUST: 'true',
  };
  await IDENTITY.seed?.({ env, auditActions: [] });
  pool = createPool(connection);
  stopPool = () => pool.end();
}, 180000);
afterAll(async () => {
  try {
    await stopPool?.();
  } finally {
    await stopDb?.();
  }
});
const sql = (query: string, args: readonly unknown[] = []) =>
  server.asSuperuser(database, query, args);
async function account(kind = 'artisan', status = 'active') {
  const { id, displayId } = mint('user');
  await sql(
    `INSERT INTO app.user_account(user_id,display_id,user_kind,phone_token,status,status_reason_code,registered_at,is_synthetic)
  VALUES($1,$2,$3,$4,$5,CASE WHEN $5='active' THEN NULL ELSE 'TEST.DISABLED' END,clock_timestamp(),true)`,
    [id, displayId, kind, mint('tok').displayId, status],
  );
  return id;
}
function verification(user: string | null | undefined) {
  const maker = mint('artisan').displayId;
  const draft = ArtisanVerified.create({
    aggregateId: maker,
    context: testContext(),
    payload: {
      artisan_ref: maker,
      cluster_ref: newUuidV7(),
      primary_craft: mint('craft').displayId,
      ...(user === undefined ? {} : { user_ref: user }),
    },
  });
  return parseEnvelope({ ...draft, recorded_at: draft.occurred_at });
}
const grant = (id: string) =>
  sql('SELECT status,role_id,is_synthetic,assigned_by FROM app.role_assignment WHERE user_id=$1', [
    id,
  ]);
const claims = (id: string) =>
  sql('SELECT event_id FROM app.processed_event WHERE event_id=$1', [id]);
const changes = (id: string) =>
  sql(
    `SELECT event_type,envelope FROM app.outbox WHERE envelope->>'correlation_id'=$1 ORDER BY outbox_id`,
    [id],
  );

it('leaves v1 and unlinked field events unclaimed and refuses an inconsistent envelope', async () => {
  const { handle } = artisanVerified({ pool });
  for (const event of [{ ...verification(undefined), event_version: 1 }, verification(null)]) {
    expect(await handle(event)).toBe('handled');
    expect(await claims(event.event_id)).toHaveLength(0);
    expect(await changes(event.correlation_id)).toHaveLength(0);
  }
  const id = await account();
  const event = verification(id);
  expect(event.event_version).toBe(2);
  await expect(handle({ ...event, aggregate_id: mint('artisan').displayId })).rejects.toThrow(
    'Mismatched',
  );
  await expect(handle({ ...event, event_version: 1 })).rejects.toThrow('v1');
  expect(await grant(id)).toHaveLength(0);
});
it('grants one own-account role and records the permission change and audit exactly once', async () => {
  const { handle } = artisanVerified({ pool });
  const id = await account();
  const event = verification(id);
  expect((await Promise.all([handle(event), handle(event)])).sort()).toEqual([
    'duplicate',
    'handled',
  ]);
  expect(await claims(event.event_id)).toHaveLength(1);
  expect(await grant(id)).toEqual([
    {
      role_id: role,
      status: 'active',
      assigned_by: SYSTEM_PRINCIPALS[actor].userId,
      is_synthetic: true,
    },
  ]);
  const shared = {
    actor,
    is_synthetic: true,
    correlation_id: event.correlation_id,
    causation_id: expect.stringMatching(/^evt_/),
  };
  expect(await changes(event.correlation_id)).toMatchObject([
    {
      event_type: 'RoleGranted',
      envelope: {
        ...shared,
        payload: {
          user_id: id,
          role_name: 'ARTISAN',
          role_id: role,
          scopes: [],
          permissions_before: [],
          permissions_after: ['account.self.manage'],
        },
      },
    },
    {
      event_type: 'AuditRecorded',
      envelope: { ...shared, payload: { permission_used: 'account.artisan.activate' } },
    },
  ]);
  await handle(verification(id));
  await sql(
    `UPDATE app.role_assignment SET status='revoked', revoked_at=clock_timestamp(),status_reason_code='TEST.REVOKED' WHERE user_id=$1`,
    [id],
  );
  const again = verification(id);
  await handle(again);
  expect(await grant(id)).toMatchObject([{ status: 'revoked' }]);
  expect(await changes(again.correlation_id)).toHaveLength(0);
});
it('never grants to another kind, a missing or inactive account or across the synthetic boundary', async () => {
  const { handle } = artisanVerified({ pool });
  for (const [id, synthetic] of [
    [await account('buyer'), true],
    [newUuidV7(), true],
    [await account('artisan', 'suspended'), true],
    [await account(), false],
  ] as const) {
    const event = { ...verification(id), is_synthetic: synthetic };
    await expect(handle(event)).rejects.toThrow('unavailable');
    expect(await grant(id)).toHaveLength(0);
    expect(await claims(event.event_id)).toHaveLength(0);
  }
  const closed = await account('artisan', 'closed');
  await handle(verification(closed));
  expect(await grant(closed)).toHaveLength(0);
});
it('retries after role drift or failed audit without leaving a grant or claim', async () => {
  const { handle } = artisanVerified({ pool });
  const id = await account();
  const event = verification(id);
  await sql(
    `INSERT INTO app.role_permission(role_id,permission_key,sensitivity,granted_at) VALUES($1,'artisan.view','standard',clock_timestamp())`,
    [role],
  );
  try {
    await expect(handle(event)).rejects.toThrow('Unexpected artisan permissions');
  } finally {
    await sql(
      `DELETE FROM app.role_permission WHERE role_id=$1 AND permission_key='artisan.view'`,
      [role],
    );
  }
  expect(await grant(id)).toHaveLength(0);
  await sql(
    `ALTER TABLE app.outbox ADD CONSTRAINT test_audit CHECK(event_type <> 'AuditRecorded') NOT VALID`,
  );
  try {
    await expect(handle(event)).rejects.toMatchObject({ constraint: 'test_audit' });
  } finally {
    await sql('ALTER TABLE app.outbox DROP CONSTRAINT test_audit');
  }
  expect(await grant(id)).toHaveLength(0);
  expect(await claims(event.event_id)).toHaveLength(0);
  expect(await changes(event.correlation_id)).toHaveLength(0);
  await handle(event);
  expect(await grant(id)).toHaveLength(1);
});
