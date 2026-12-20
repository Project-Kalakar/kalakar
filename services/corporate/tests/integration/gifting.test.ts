import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from '@jest/globals';
import type { GiftingSubmission } from '@kalakar/contracts';
import { GIFTING_NOTICE } from '@kalakar/contracts/buyer';
import { createPool, type Pool } from '@kalakar/db';
import { newId, toDisplayId, type Uuid } from '@kalakar/ids';
import { Personal, type TokeniseRequest } from '@kalakar/privacy';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { DATABASE, receive } from '../../src/receive.js';

// Every input is synthetic, including the uncontactable example.test address.
let db: TestPostgres;
let pool: Pool;
beforeAll(async () => {
  db = await startPostgres(['DM-13']);
  pool = createPool(db.connection(DATABASE, 'kalakar_corporate_app'));
}, 180000);
afterAll(async () => {
  await pool.end();
  await db.stop();
});
const at = new Date('2026-12-31T18:30:00Z');
const sample = (): GiftingSubmission => ({
  nonce: Personal.of(randomUUID()),
  company: Personal.of('Example shop'),
  email: Personal.of('team@example.test'),
  phone: Personal.of('9123456789'),
  name: Personal.of('Sample maker'),
  message: Personal.of('Sample brief'),
  date: '2027-01-02',
  count: 41,
  occasion: 'Client gift',
  consent: true,
  notice: GIFTING_NOTICE,
});
const issued = new Map<string, string>();
const subjects = new Set<Uuid>();
const vault = {
  tokenise: ({ tokenClass, value, subject, authority }: TokeniseRequest) => {
    expect(subject.type).toBe('corporate_contact');
    expect(authority.context.isSynthetic).toBe(true);
    expect(authority.context.actor).toBe('system:corporate.enquiry_intake');
    subjects.add(subject.ref);
    const k = tokenClass + ':' + value.reveal();
    const token = issued.get(k) ?? toDisplayId('tok', newId('tok'));
    issued.set(k, token);
    return Promise.resolve({ token, bidx: null });
  },
};
const give = (s: GiftingSubmission, now = at) =>
  receive(pool, vault, s, toDisplayId('req', newId('req')), now);

it('rejects today in India, invalid scope, overlong names and a different consent before tokenising', async () => {
  for (const over of [
    { date: '2027-01-01' },
    { email: Personal.of('gift@example.org') },
    { name: Personal.of('आ'.repeat(86)) },
    { consent: false },
    { notice: 'Marketing' },
    { count: 0 },
    { occasion: 'unknown' },
  ]) {
    expect(await give({ ...sample(), ...over } as GiftingSubmission)).toBeNull();
  }
  expect(issued.size).toBe(0);
  expect((await pool.query('SELECT * FROM app.enquiry_submission')).rows).toHaveLength(0);
});
it('resumes a failed submission with one subject and one audited receipt under concurrent retries', async () => {
  const input = sample();
  const failed = {
    tokenise: (req: TokeniseRequest) =>
      req.tokenClass === 'email' ? Promise.reject(new Error('vault down')) : vault.tokenise(req),
  };
  await expect(receive(pool, failed, input, toDisplayId('req', newId('req')), at)).rejects.toThrow(
    'vault down',
  );
  expect((await pool.query('SELECT * FROM app.gifting_enquiry')).rows).toHaveLength(0);
  const [first, second] = await Promise.all([give(input), give(input)]);
  expect(first?.reference).toMatch(/^req_/);
  expect(second).toEqual(first);
  expect(subjects.size).toBe(1);
  const captured = await pool.query('SELECT * FROM app.gifting_enquiry');
  expect(captured.rows).toEqual([
    expect.objectContaining({
      name_token: issued.get('full_name:Sample maker'),
      company_token: issued.get('message_body:Example shop'),
      message_token: issued.get('message_body:Sample brief'),
      email_token: issued.get('email:team@example.test'),
      phone_token: issued.get('phone:9123456789'),
      needed_on: '2027-01-02',
      estimated_gifts: 41,
      occasion: 'Client gift',
      notice_hash: createHash('sha256').update(GIFTING_NOTICE).digest(),
      purpose_code: 'gifting_reply',
      reply_consent: true,
      is_synthetic: true,
    }),
  ]);
  const events = await pool.query<{ event_type: string; aggregate_id: string; envelope: unknown }>(
    'SELECT event_type, aggregate_id, envelope FROM app.outbox ORDER BY outbox_id',
  );
  expect(events.rows.map((r) => r.event_type)).toEqual(['GiftingEnquiryReceived', 'AuditRecorded']);
  expect(events.rows[0]?.aggregate_id).toBe(first?.reference);
  expect(JSON.stringify(events.rows)).not.toMatch(
    /Sample|9123456789|@example|Example shop|Client gift|tok_/,
  );
  expect(await give(input, new Date('2027-01-03'))).toEqual(first);
  expect(await give({ ...input, count: 42 })).not.toEqual(first);
});
it('requires both outbox entries to commit and leaves optional tokens absent', async () => {
  const enquiriesBefore = (await pool.query('SELECT * FROM app.gifting_enquiry')).rows.length;
  const eventsBefore = (await pool.query('SELECT * FROM app.outbox')).rows.length;
  const input = { ...sample(), message: Personal.of(''), phone: Personal.of('') };
  await db.asSuperuser(
    DATABASE,
    "ALTER TABLE app.outbox ADD CONSTRAINT simulate_failure CHECK (event_type <> 'AuditRecorded') NOT VALID",
  );
  try {
    await expect(give(input)).rejects.toMatchObject({ constraint: 'simulate_failure' });
  } finally {
    await db.asSuperuser(DATABASE, 'ALTER TABLE app.outbox DROP CONSTRAINT simulate_failure');
  }
  expect((await pool.query('SELECT * FROM app.gifting_enquiry')).rows).toHaveLength(
    enquiriesBefore,
  );
  expect((await pool.query('SELECT * FROM app.outbox')).rows).toHaveLength(eventsBefore);
  expect(await give(input)).not.toBeNull();
  expect(
    (
      await pool.query(
        'SELECT * FROM app.gifting_enquiry WHERE message_token IS NULL AND phone_token IS NULL',
      )
    ).rows,
  ).toHaveLength(1);
});
