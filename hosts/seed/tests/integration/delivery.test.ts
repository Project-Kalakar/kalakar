import 'reflect-metadata';
import { expect, it } from '@jest/globals';
import { ACCESS, PAYMENT_FAILURES, DELIVERY_REPORT } from '@kalakar/contracts';
import { PAYMENT } from '@kalakar/svc-payment';
import { mint, startPostgres } from '@kalakar/testing';
import { Host } from '../../src/host.js';

it('reads the real DM-04 register through the host, scopes both totals and ignores duplicates', async () => {
  const db = await startPostgres(['DM-04']);
  const database = 'kalakar_payment';
  const pg = db.connection(database, database + '_app');
  const caller = {
    actor: mint('user').displayId,
    correlationId: 'sample',
    sessionId: mint('user').id,
    onBehalfOf: null,
  };
  const at = new Date('2026-12-21T06:00:00Z');
  let synthetic = true;
  let refused = false;
  const asked: string[] = [];
  const host = new Host({
    now: () => at,
    log: () => undefined,
    config: {
      http: { host: 'localhost', port: 0 },
      database: () => pg,
      archive: {
        bucket: 'synthetic',
        region: 'ap-south-1',
        credentials: { accessKeyId: 'sample', secretAccessKey: 'sample' },
      },
      createArchiveBucket: false,
      env: {
        KALAKAR_ENV: 'test',
        KLK_PG_HOST: pg.host,
        KLK_PG_PORT: String(pg.port),
        KLK_PG_TRUST: 'true',
      },
    },
    modules: [
      PAYMENT,
      {
        folder: 'services/sample',
        start: ({ provide }) => {
          provide(ACCESS, {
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
          return Promise.resolve({});
        },
      },
    ],
  });
  try {
    await host.load();
    const read = () => host.contracts().resolve(PAYMENT_FAILURES).read(caller, at);
    const report = () => host.contracts().resolve(DELIVERY_REPORT).read(caller);
    const webhook = host.gateway().bffs.find((b) => b.name === 'payments');
    expect(
      await webhook?.handle({
        method: 'POST',
        path: '/razorpay/webhook',
        caller: null,
        body: null,
        query: {},
        correlationId: 'sample',
      }),
    ).toEqual({ status: 404 });
    expect(await report()).toEqual({
      at,
      observingSince: at,
      sources: [{ service: 'payment', counts: { unsent: 0, parked: 0, lagSeconds: null } }],
      hooks: [{ service: 'payments', refused: 1, errors: 0 }],
    });
    expect(await read()).toEqual({
      attempts: 0,
      failed: 0,
      signature: 0,
      stale: 0,
      unknown: 0,
      duplicates: 0,
    });
    expect(asked).toEqual(['system.audit.view', 'order.view']);
    // Synthetic boundary cases only, including a row of the opposite scope.
    await db.asSuperuser(
      database,
      `
 INSERT INTO app.payment_intent(payment_intent_id,display_id,order_ref,amount_minor,state,failure_class,gateway,idempotency_key,created_at,is_synthetic,captured_at,captured_amount_minor)
 SELECT gen_random_uuid(),'pay_'||lpad(n::text,26,'0'),gen_random_uuid(),1,
 CASE WHEN n=2 THEN 'captured' ELSE 'failed' END, CASE WHEN n<>2 THEN 'gateway_timeout' END,
 'sample',n::text,'2026-12-20 06:00Z'::timestamptz + delta,n<>5,CASE WHEN n=2 THEN now() END,CASE WHEN n=2 THEN 1 ELSE 0 END
 FROM (VALUES(1,interval '0'),(2,interval '24 hours -1 millisecond'),(3,interval '24 hours'),(4,interval '-1 millisecond'),(5,interval '1 hour')) t(n,delta);
 INSERT INTO app.gateway_event(recorded_at,gateway_event_id,gateway,provider_event_id,event_type,signature_verified,within_replay_window,processing_outcome,rejection_reason_code,provider_timestamp,payload_hash,is_synthetic)
 SELECT '2026-12-20 06:00Z'::timestamptz+delta,gen_random_uuid(),'sample',gen_random_uuid()::text,'test',true,true,outcome,
 CASE WHEN outcome LIKE 'rejected%' THEN 'SAMPLE' END,now(),decode(repeat('00',32),'hex'),sample
 FROM (VALUES ('rejected_signature',1,interval '0',true),('rejected_stale',2,interval '24 hours -1 millisecond',true),
 ('rejected_unknown',3,interval '2 hours',true),('duplicate_ignored',4,interval '1 hour',true),('applied',5,interval '1 hour',true),
 ('rejected_signature',1,interval '24 hours',true),('rejected_stale',1,interval '-1 millisecond',true),
 ('rejected_unknown',1,interval '2 hours',false)) t(outcome,n,delta,sample),lateral generate_series(1,n);`,
    );
    expect(await read()).toEqual({
      attempts: 2,
      failed: 1,
      signature: 1,
      stale: 2,
      unknown: 3,
      duplicates: 4,
    });
    synthetic = false;
    expect(await read()).toEqual({
      attempts: 1,
      failed: 1,
      signature: 0,
      stale: 0,
      unknown: 1,
      duplicates: 0,
    });
    refused = true;
    await expect(read()).rejects.toThrow('deny');
    await expect(report()).rejects.toThrow('deny');
  } finally {
    try {
      await host.stop();
    } finally {
      await db.stop();
    }
  }
}, 180000);
