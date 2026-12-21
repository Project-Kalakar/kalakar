import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import { createPool, type Pool } from '@kalakar/db';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { confirmRoot, previousDay, pythonRoot, verifyDay } from '../../src/application/verify.js';
import { AUDIT } from '../../src/index.js';

const db = 'kalakar_audit';
let server: TestPostgres;
let pool: Pool;
const opened: { server?: TestPostgres; pool?: Pool } = {};
let env: Record<string, string>;
const alarm = jest.fn();
const empty = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

beforeAll(async () => {
  server = await startPostgres(['DM-17']);
  opened.server = server;
  const connection = server.connection(db, 'kalakar_audit_app');
  env = {
    KLK_PG_HOST: connection.host,
    KLK_PG_PORT: connection.port.toString(),
    KLK_PG_TRUST: 'true',
  };
  pool = createPool(connection);
  opened.pool = pool;
}, 180_000);
afterAll(async () => {
  try {
    await opened.pool?.end();
  } finally {
    await opened.server?.stop();
  }
});

it('checks the prior India day including an empty tree from the host job', async () => {
  const day = await previousDay(pool);
  const { rows } = await pool.query<{ expected: string }>(
    "SELECT ((now() AT TIME ZONE 'Asia/Kolkata')::date - 1)::text AS expected",
  );
  expect(day).toBe(rows[0]?.expected);
  expect(await verifyDay(pool, day, alarm)).toEqual({ day, root: empty, count: '0' });
  const running = await AUDIT.start({
    env,
    contracts: { resolve: () => undefined as never },
    provide: () => undefined,
    alarm,
  });
  try {
    const job = running.jobs?.find((item) => item.name === 'audit.verify_day');
    if (!job) throw new Error('missing audit verifier');
    expect(job.every).toEqual({ kind: 'daily', hour: 3, minute: 15 });
    await job.run();
    expect(alarm).not.toHaveBeenCalled();
  } finally {
    await running.stop?.();
  }
});

function* stream(lines: string[]) {
  for (const line of lines) yield line + '\n';
}

it('checks the raw rows of an odd tree including microseconds, diffs and nulls', async () => {
  // Each seal and index write appends its own row to the current day in this throwaway database.
  const day = await previousDay(pool);
  for (let i = 0; i < 3; i++) {
    await pool.query('SELECT app.seal_day($1::date-$2::int)', [day, i]);
    if (i < 2)
      await pool.query("SELECT app.record_anchor($1::date-$2::int,'synthetic-version')", [day, i]);
  }
  const { rows } = await pool.query<{
    today: string;
    root: string;
    raw: string;
    id: string;
  }>(`SELECT
   anchor_date::text AS today,encode(app.audit_day_root(anchor_date),'hex') AS root,
   row_to_json(r)::text AS raw,audit_id::text AS id
   FROM app.audit_record r ORDER BY audit_id`);
  expect(rows).toHaveLength(5);
  const row = rows[0];
  if (!row) throw new Error('missing seal');
  const count = rows.filter((item) => item.today === row.today).length.toString();
  expect(await verifyDay(pool, row.today, alarm)).toEqual({
    day: row.today,
    root: row.root,
    count,
  });
  expect(await verifyDay(pool, day, alarm)).toEqual({ day, root: empty, count: '0' });
  expect(alarm).not.toHaveBeenCalled();
  const forged = JSON.stringify({
    id: row.id,
    record: JSON.parse(row.raw) as unknown,
    saved: empty,
  });
  await expect(pythonRoot(stream([forged]))).rejects.toThrow('could not be verified');
});

it('preserves kept leaves at their original positions and refuses invalid lengths, disorder or repeated positions', async () => {
  const first = JSON.stringify({ id: 'a', record: null, saved: empty });
  const last = JSON.stringify({ id: 'b', record: null, saved: 'ab'.repeat(32) });
  expect(await pythonRoot(stream([first]))).toBe('1 ' + empty);
  await expect(pythonRoot(stream([last, first]))).rejects.toThrow('could not be verified');
  await expect(pythonRoot(stream([first, first]))).rejects.toThrow('could not be verified');
  await expect(
    pythonRoot(stream([JSON.stringify({ id: 'a', record: null, saved: 'ab' }), last])),
  ).rejects.toThrow('could not be verified');
});

it('cannot report success when the database fold cannot read the retained leaves', async () => {
  const day = await previousDay(pool);
  const role = 'kalakar_audit_app';
  await server.asSuperuser(db, 'REVOKE SELECT ON app.audit_disposal_leaf FROM ' + role);
  try {
    await expect(verifyDay(pool, day, alarm)).rejects.toThrow('P1');
    expect(alarm).toHaveBeenCalledWith('audit.verification_failed', { severity: 'P1', day });
  } finally {
    await server.asSuperuser(db, 'GRANT SELECT ON app.audit_disposal_leaf TO ' + role);
  }
});

it('requires agreement on both count and root, and checks the anchor index when present', () => {
  const day = { count: '0', root: empty, matches: true };
  expect(() => {
    confirmRoot(day, '1 ' + empty);
  }).toThrow('mismatch');
  expect(() => {
    confirmRoot(day, '0 ' + 'ab'.repeat(32));
  }).toThrow('mismatch');
  expect(() => {
    confirmRoot({ ...day, matches: false }, '0 ' + empty);
  }).toThrow('mismatch');
});
