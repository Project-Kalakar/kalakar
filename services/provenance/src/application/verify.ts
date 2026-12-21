import type { ModuleContext } from '@kalakar/contracts';
import { createPool, databaseSettings, transaction, type Pool } from '@kalakar/db';
import { newUuidV7 } from '@kalakar/ids';
import { DATABASE } from './deps.js';

type Alarm = ModuleContext['alarm'];
interface Checked {
  piece_id: string;
  events: bigint;
  first_break: number | null;
}

/** DM-07 T-07.07. Keep one read-only view throughout the walk. The delivered function
 * recomputes links with the database's full timestamp precision. Also check that the
 * sequence starts at one and has no holes, including a chain missing its genesis. */
async function walk(source: Pool, full: boolean, alarm: Alarm) {
  return transaction(source, { isolation: 'REPEATABLE READ' }, async (tx) => {
    const choose = full ? 'ORDER BY piece_id' : 'ORDER BY random() LIMIT 1000';
    await tx.query(`DECLARE provenance_walk NO SCROLL CURSOR FOR
    SELECT c.piece_id, counts.events,
      least(app.verify_chain(c.piece_id),counts.gap,
        CASE WHEN counts.events=0 THEN 1 END) AS first_break
      FROM (SELECT piece_id FROM app.provenance_chain ${choose}) c
      CROSS JOIN LATERAL (
       SELECT count(*) AS events, (min(expected) FILTER (WHERE chain_seq<>expected))::integer AS gap
        FROM (SELECT chain_seq, row_number() OVER (ORDER BY chain_seq) AS expected
                FROM app.provenance_event WHERE piece_id=c.piece_id) positions
      ) counts`);
    let chains = 0n,
      events = 0n,
      breaks = 0;
    let first: Checked | undefined;
    for (;;) {
      const { rows } = await tx.query<Checked>('FETCH FORWARD 100 FROM provenance_walk');
      if (rows.length === 0) break;
      for (const row of rows) {
        // A missing genesis is a break, never a chain successfully walked (events >= chains).
        if (row.events > 0n) chains += 1n;
        events += row.events;
        if (row.first_break !== null) {
          breaks += 1;
          if (first === undefined) {
            first = row;
            alarm?.('provenance-chain-break', {
              severity: 'P1',
              kind: full ? 'full_quarterly' : 'sampled_daily',
            });
          }
        }
      }
    }
    return { chains, events, breaks, first };
  });
}

async function record(live: Pool, source: Pool, snapshot: string | null, alarm: Alarm) {
  const full = snapshot !== null;
  const started = new Date();
  const { chains, events, breaks, first } = await walk(source, full, alarm);
  // One append after completion. An interrupted run cannot masquerade as a clean one.
  await live.query(
    `INSERT INTO app.chain_verification_run(verification_run_id,run_kind,scope_description,
    chains_walked,events_walked,breaks_found,first_break_piece_id,first_break_chain_seq,
    snapshot_label,started_at,completed_at)
   VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      newUuidV7(),
      full ? 'full_quarterly' : 'sampled_daily',
      full ? 'Every chain in the restored database' : 'Random sample of up to 1000 chains',
      chains,
      events,
      breaks,
      first?.piece_id ?? null,
      first?.first_break ?? null,
      snapshot,
      started,
      new Date(),
    ],
  );
  if (breaks > 0) throw new Error('P1 provenance verification failed');
}

export function verifyDaily(live: Pool, alarm: Alarm) {
  return record(live, live, null, alarm);
}

/** Run by operations after restoring DM-07 under a separate name. Never accept a live
 * database name or connection string as a snapshot. Only the live register receives evidence. */
export async function verifyRestored(
  env: ModuleContext['env'],
  snapshot: string | undefined,
  alarm: Alarm,
) {
  if (
    snapshot === undefined ||
    !/^kalakar_provenance_restore_[a-z0-9][a-z0-9_]{0,33}$/.test(snapshot)
  )
    throw new Error('A named provenance restore is required');
  const config = databaseSettings(env, DATABASE);
  const live = createPool({ ...config, max: 1 });
  const source = createPool({ ...config, database: snapshot, max: 1 });
  try {
    const { rows } = await source.query<{ name: string }>('SELECT current_database() AS name');
    if (rows[0]?.name !== snapshot) throw new Error('Wrong restore database');
    await record(live, source, snapshot, alarm);
  } finally {
    await Promise.all([live.end(), source.end()]);
  }
}
