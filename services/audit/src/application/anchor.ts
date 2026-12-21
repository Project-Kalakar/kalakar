import { environment, type Job, type ModuleContext } from '@kalakar/contracts';
import { transaction, type Pool } from '@kalakar/db';
import { lockedStore } from '../infrastructure/lock.js';
import { previousDay, verifyDay } from './verify.js';

type Store = ReturnType<typeof lockedStore>;

async function index(pool: Pool, day: string) {
  const {
    rows: [row],
  } = await pool.query<{ version: string }>(
    'SELECT s3_version_id AS version FROM app.merkle_anchor WHERE anchor_date=$1',
    [day],
  );
  return row?.version;
}

/** No database transaction spans object storage. A retry after a lost acknowledgement
 * can accept only one matching immutable version. An existing index is never repaired. */
export async function seal(pool: Pool, day: string, store: Store, alarm: ModuleContext['alarm']) {
  await pool.query('SELECT app.seal_day($1)', [day]);
  const digest = await verifyDay(pool, day, alarm);
  const previous = await index(pool, day);
  const version = await store.confirm(digest, previous);
  if (previous === undefined) {
    await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      const {
        rows: [row],
      } = await tx.query<{ root: string }>(
        "SELECT encode(app.record_anchor($1,$2),'hex') AS root",
        [day, version],
      );
      if (row?.root !== digest.root) throw new Error('Audit changed during anchor');
    });
  }
}

export function sealJobs(
  pool: Pool,
  env: ModuleContext['env'],
  alarm: ModuleContext['alarm'],
): Job[] {
  if (environment(env) !== 'production' && !env['AUDIT_LOCK_BUCKET']) return [];
  return [
    {
      name: 'audit.seal_day',
      every: { kind: 'daily', hour: 2, minute: 15 },
      async run() {
        try {
          const store = lockedStore(env);
          try {
            await store.check();
            const day = await previousDay(pool);
            await seal(pool, day, store, alarm);
            const {
              rows: [missing],
            } = await pool.query<{ n: string }>(
              `
        WITH start_day AS (
          SELECT min(anchor_date) AS first FROM app.audit_day WHERE anchor_date<=$1::date
        )
        SELECT count(*)::text AS n FROM start_day,
          LATERAL generate_series(0,$1::date-first) days(i)
        WHERE NOT EXISTS (
          SELECT FROM app.audit_day d JOIN app.merkle_anchor a USING(anchor_date)
          WHERE d.anchor_date=first+i AND d.sealed_at IS NOT NULL)`,
              [day],
            );
            if (missing?.n !== '0') throw new Error('Audit day missing');
            // Sunday's job covers Saturday as well as probing one existing version.
            if (new Date(day + 'T00:00:00Z').getUTCDay() === 6)
              await weeklyProbe(pool, store, alarm);
          } finally {
            store.close();
          }
        } catch {
          alarm?.('audit.anchor_failed', { severity: 'P1' });
          throw new Error('P1 audit anchoring failed');
        }
      },
    },
  ];
}

export async function weeklyProbe(pool: Pool, store: Store, alarm: ModuleContext['alarm']) {
  const {
    rows: [sample],
  } = await pool.query<{ day: string; version: string }>(`
   SELECT to_char(anchor_date,'YYYY-MM-DD') AS day,s3_version_id AS version
     FROM app.merkle_anchor ORDER BY random() LIMIT 1`);
  if (!sample) throw new Error('No version to check');
  const digest = await verifyDay(pool, sample.day, alarm);
  await store.confirm(digest, sample.version, true);
}
