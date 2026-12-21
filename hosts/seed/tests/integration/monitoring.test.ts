import 'reflect-metadata';
import { expect, it } from '@jest/globals';
import {
  ACCESS,
  ContractRegistry,
  ORDER_FIGURES,
  PIPELINE,
  STUCK_ORDERS,
  STUCK_PAYOUTS,
  SUPPLY_FIGURES,
  type RunningModule,
} from '@kalakar/contracts';
import { mint, startPostgres, type TestPostgres } from '@kalakar/testing';
import { MODULES } from '../../src/modules.js';

const caller = {
  actor: mint('user').displayId,
  sessionId: mint('user').id,
  correlationId: 'synthetic',
  onBehalfOf: null,
};
const month = { start: '2026-12-01', end: '2027-01-01' };
async function inspect(db: TestPostgres, sample: boolean) {
  const running: RunningModule[] = [];
  const contracts = new ContractRegistry();
  const pg = db.connection('kalakar_order', 'kalakar_order_app');
  const env = {
    KALAKAR_ENV: 'test',
    KLK_PG_HOST: pg.host,
    KLK_PG_PORT: String(pg.port),
    KLK_PG_TRUST: 'true',
  };
  let refused = false;
  let synthetic = true;
  const asked: string[] = [];
  contracts.bind(ACCESS, {
    evaluate: ({ permission }) => {
      asked.push(permission);
      return Promise.resolve(
        refused
          ? { kind: 'deny', reason: 'ACCESS.NOT_HELD' }
          : {
              kind: 'permit',
              authority: {
                context: {
                  actor: caller.actor,
                  correlationId: caller.correlationId,
                  isSynthetic: synthetic,
                },
                permissionUsed: permission,
                granted: { via: 'direct_grant' },
                elevation: { kind: 'none' },
              },
            },
      );
    },
  });
  try {
    for (const m of MODULES.filter((x) =>
      [
        'services/order',
        'services/artisan',
        'services/corporate',
        'engines/order',
        'engines/payout',
      ].includes(x.folder),
    )) {
      running.push(await m.start({ env, contracts, provide: contracts.bind.bind(contracts) }));
    }
    const reads = [
      () => contracts.resolve(ORDER_FIGURES).read(caller, month),
      () => contracts.resolve(SUPPLY_FIGURES).read(caller, month),
      () => contracts.resolve(PIPELINE).read(caller),
      () => contracts.resolve(STUCK_ORDERS).read(caller),
      () => contracts.resolve(STUCK_PAYOUTS).read(caller),
    ] as const;
    const empty = { paid: 0, totalMinor: 0n, delivered: 0, returned: 0, dispatched: 0, days: null };
    const results = await Promise.all(reads.map((read) => read()));
    expect(asked).toEqual([
      'order.view',
      'artisan.view',
      'corporate.lead.manage',
      'order.view',
      'payout.view',
    ]);
    if (!sample) {
      expect(results).toEqual([
        empty,
        { observed: 0, reliable: 0 },
        [{ kind: 'enquiry', stage: 'received', count: 0 }],
        [],
        [],
      ]);
    } else {
      expect(results[0]).toEqual({
        paid: 3,
        totalMinor: 9007199254740995n,
        delivered: 2,
        returned: 1,
        dispatched: 2,
        days: '1.50',
      });
      expect(results[1]).toEqual({ observed: 3, reliable: 1 });
      expect(results[2]).toEqual([
        { kind: 'enquiry', stage: 'received', count: 1 },
        { kind: 'order', stage: 'confirmed', count: 1 },
        { kind: 'quote', stage: 'draft', count: 2 },
      ]);
      for (const result of results.slice(3))
        expect(result).toEqual([
          { saga: 'late', step: 'pending', deadline: new Date('2000-01-01Z'), exception: false },
          { saga: 'blocked', step: 'compensate', deadline: null, exception: true },
        ]);
      synthetic = false;
      expect(await reads[0]()).toMatchObject({ paid: 1, totalMinor: 65n });
      expect(await reads[1]()).toBeNull();
      expect(await reads[2]()).toBeNull();
    }
    refused = true;
    for (const read of reads) await expect(read()).rejects.toThrow();
  } finally {
    for (const r of running) await r.stop?.();
  }
}

it('reads through the five shipped application roles and checks each permission', async () => {
  const db = await startPostgres(['DM-05', 'DM-12', 'DM-13', 'DM-18']);
  try {
    await inspect(db, false);
  } finally {
    await db.stop();
  }
}, 180000);

// A second blank server. Test-only views let us exercise the queries without changing any
// delivered schema or manufacturing account, approval, money or custody histories.
it('counts each order once, isolates samples and distinguishes exceptions from deadlines', async () => {
  const db = await startPostgres([]);
  async function fixture(name: string, sql: string) {
    const database = 'kalakar_' + name;
    await db.asSuperuser('postgres', 'CREATE DATABASE ' + database);
    await db.asSuperuser(database, 'CREATE ROLE ' + database + '_app LOGIN');
    await db.asSuperuser(database, 'CREATE SCHEMA app');
    await db.asSuperuser(database, sql);
    await db.asSuperuser(database, 'GRANT USAGE ON SCHEMA app TO ' + database + '_app');
    await db.asSuperuser(
      database,
      'GRANT SELECT ON ALL TABLES IN SCHEMA app TO ' + database + '_app',
    );
  }
  try {
    await fixture(
      'order',
      `
 CREATE VIEW app.customer_order AS SELECT * FROM (VALUES
 (1,true,9007199254740993::bigint,'2026-11-30 18:30Z'::timestamptz,now(),now()),
 (2,true,1,'2026-12-01 00:00Z',now(),now()),
 (3,true,1,'2026-12-31 18:29:59Z',now(),null),
 (4,true,2,'2026-12-31 18:30Z',now(),null),
 (5,true,3,'2026-11-30 18:29:59Z',now(),null),
 (6,true,4,'2026-12-01 00:00Z',null,null),
 (7,false,65,'2026-12-01 00:00Z',now(),null)) t(order_id,is_synthetic,payable_minor,placed_at,paid_at,delivered_at);
 CREATE VIEW app.shipment AS SELECT * FROM (VALUES (1,'2026-12-01 18:30Z'::timestamptz),(1,'2026-12-04 18:30Z'),(2,'2026-12-03 00:00Z')) t(order_id,dispatched_at);
 CREATE VIEW app.return_request AS SELECT * FROM (VALUES (1,now()),(1,now()),(2,null),(3,now())) t(order_id,received_at);`,
    );
    await fixture(
      'artisan',
      `
 CREATE VIEW app.artisan AS SELECT n artisan_id,n<>5 is_synthetic FROM generate_series(1,7) n;
 CREATE VIEW app.reliability_metric AS SELECT n artisan_id,CASE WHEN n=2 THEN 5000 ELSE 10000 END on_time_rate_bp,
 CASE WHEN n=3 THEN 5000 ELSE 10000 END qc_pass_rate_bp,CASE WHEN n=4 THEN 0 ELSE 2 END pieces_in_window,
 CASE WHEN n=6 THEN DATE '2026-11-01' ELSE DATE '2026-12-01' END window_start,
 CASE WHEN n=7 THEN DATE '2027-02-01' ELSE DATE '2027-01-01' END window_end FROM generate_series(1,7) n;`,
    );
    await fixture(
      'corporate',
      `
 CREATE VIEW app.gifting_enquiry AS SELECT * FROM (VALUES (true),(false)) t(is_synthetic);
 CREATE VIEW app.quote AS SELECT * FROM (VALUES (true,'draft'),(true,'draft'),(false,'accepted')) t(is_synthetic,state);
 CREATE VIEW app.corporate_order AS SELECT * FROM (VALUES (true,'confirmed'),(false,'confirmed')) t(is_synthetic,state);`,
    );
    for (const engine of ['eng_order', 'eng_payout'])
      await fixture(
        engine,
        `
 CREATE VIEW app.saga_instance AS SELECT * FROM (VALUES
 ('late','pending',true,'awaiting','2000-01-01Z'::timestamptz),
 ('blocked','compensate',true,'compensating',null),
 ('early','pending',true,'running','infinity'),
 ('other','pending',false,'running','2000-01-01Z'),
 ('done','pending',true,'completed','2000-01-01Z')) t(saga_ref,current_step,is_synthetic,status,deadline_at);
 CREATE VIEW app.exception_queue AS SELECT * FROM (VALUES ('blocked'),('blocked')) t(saga_ref);`,
      );
    await inspect(db, true);
  } finally {
    await db.stop();
  }
}, 180000);
