import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import type { ModuleContext } from '@kalakar/contracts';
import { transaction, type Pool, type Tx } from '@kalakar/db';

const verifier = fileURLToPath(new URL('../../scripts/verify-day.py', import.meta.url));

/** Preserve the database's microseconds. Keep raw state off disk and out of diagnostics. */
async function* entries(tx: Tx, day: string) {
  await tx.query(
    `DECLARE day_entries NO SCROLL CURSOR FOR
    SELECT json_build_object('id',audit_id,'saved',encode(leaf_hash,'hex'),'record',raw)::text AS line
    FROM (
      SELECT audit_id,leaf_hash,row_to_json(r) AS raw FROM app.audit_record r WHERE anchor_date=$1
      UNION ALL
      SELECT audit_id,leaf_hash,NULL::json FROM app.audit_disposal_leaf WHERE anchor_date=$1
    ) entries ORDER BY audit_id`,
    [day],
  );
  for (;;) {
    const { rows } = await tx.query<{ line: string }>('FETCH FORWARD 100 FROM day_entries');
    if (rows.length === 0) return;
    for (const { line } of rows) yield line + '\n';
  }
}

/** The child is a pure local computation. No shell, inherited credentials, files or network calls. */
export async function pythonRoot(lines: AsyncIterable<string> | Iterable<string>): Promise<string> {
  const child = spawn(
    process.platform === 'win32' ? 'python.exe' : '/usr/bin/python3',
    ['-I', '-B', verifier],
    {
      windowsHide: true,
      env: process.platform === 'win32' ? { SystemRoot: process.env['SystemRoot'] } : {},
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: 120_000,
    },
  );
  let result = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (data: string) => {
    result += data;
  });
  try {
    const [closed] = await Promise.all([once(child, 'close'), pipeline(lines, child.stdin)]);
    const status: unknown = closed[0];
    if (status !== 0 || !/^\d+ [0-9a-f]{64}$/.test(result.trim()))
      throw new Error('verifier failed');
    return result.trim();
  } catch {
    child.kill();
    throw new Error('Audit day could not be verified');
  }
}

export async function previousDay(pool: Pool) {
  const {
    rows: [row],
  } = await pool.query<{ day: string }>(`SELECT
    to_char((clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date - 1,'YYYY-MM-DD') AS day`);
  if (!row) throw new Error('Audit day unavailable');
  return row.day;
}

/** Compare raw records, kept leaves, the database fold and any existing index in one snapshot. */
export async function verifyDay(pool: Pool, day: string, alarm: ModuleContext['alarm']) {
  try {
    return await transaction(pool, { isolation: 'REPEATABLE READ' }, async (tx) => {
      const {
        rows: [row],
      } = await tx.query<DayDigest>(
        `
        WITH leaves AS MATERIALIZED (SELECT app.audit_day_leaves($1) AS hashes),
          daily AS (SELECT cardinality(hashes) AS n,app.merkle_root(hashes) AS digest FROM leaves)
        SELECT n::text AS count,encode(digest,'hex') AS root,
          NOT EXISTS (SELECT FROM app.merkle_anchor
                       WHERE anchor_date=$1 AND (leaf_count<>n OR merkle_root<>digest)) AS matches
        FROM daily`,
        [day],
      );
      if (!row) throw new Error('Audit day unavailable');
      confirmRoot(row, await pythonRoot(entries(tx, day)));
      return { day, count: row.count, root: row.root };
    });
  } catch {
    alarm?.('audit.verification_failed', { severity: 'P1', day });
    throw new Error('P1 audit verification failed');
  }
}

interface DayDigest {
  count: string;
  root: string;
  matches: boolean;
}
export function confirmRoot(day: DayDigest, independent: string): void {
  if (!day.matches || independent !== day.count + ' ' + day.root)
    throw new Error('Audit day mismatch');
}
