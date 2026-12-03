import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { auditRecorded, type AuditEntry } from '@kalakar/audit';
import type { AuditAction } from '@kalakar/contracts';
import { createPool, guardCode, type Pool } from '@kalakar/db';
import { parseEnvelope, rfc3339, type Envelope } from '@kalakar/events';
import { newUuidV7 } from '@kalakar/ids';
import type { AccessContract, Caller } from '@kalakar/permissions';
import { mint, startPostgres, testContext, type TestPostgres } from '@kalakar/testing';
import { auditTrail } from '../../src/application/trail.js';
import { ingest } from '../../src/events/consumer.js';
import { AUDIT } from '../../src/index.js';
import { registerActions } from '../../src/infrastructure/registry.js';

const DB = 'kalakar_audit';
let server: TestPostgres;
let pool: Pool;
let env: Record<string, string>;

const action = (over: Partial<AuditAction> = {}): AuditAction => ({
  entityType: 'synthetic_thing',
  action: 'changed',
  serviceId: 'SVC-01',
  entityIdPattern: '^piece_[0-7][0-9A-HJKMNP-TV-Z]{25}$',
  changeKind: 'update',
  retentionClass: 'standard',
  description: 'A synthetic action',
  ...over,
});
const ACTIONS = [action(), action({ action: 'made', changeKind: 'create' })];

beforeAll(async () => {
  server = await startPostgres(['DM-17']);
  const { host, port } = server.connection(DB, 'kalakar_audit_app');
  env = { KLK_PG_HOST: host, KLK_PG_PORT: port.toString(), KLK_PG_TRUST: 'true' };
  await AUDIT.seed?.({ env, auditActions: ACTIONS });
  pool = createPool(server.connection(DB, 'kalakar_audit_app'));
}, 180_000);

afterAll(async () => {
  await pool.end();
  await server.stop();
});

const sql = (text: string, params: readonly unknown[] = []) => server.asSuperuser(DB, text, params);
const count = async (where: string, params: readonly unknown[] = []) =>
  Number(
    (await sql(`SELECT count(*) AS n FROM app.audit_record WHERE ${where}`, params))[0]?.['n'],
  );

const entry = (over: Partial<AuditEntry> = {}): AuditEntry => ({
  serviceId: 'SVC-01',
  entityType: 'synthetic_thing',
  entityId: mint('piece').displayId,
  action: 'changed',
  change: { kind: 'update', before: { status: 'a' }, after: { status: 'b' } },
  permissionUsed: 'piece.edit',
  granted: { via: 'role', roleId: newUuidV7() },
  elevation: { kind: 'none' },
  context: testContext(),
  ...over,
});
const envelope = (over: Partial<AuditEntry> = {}): Envelope =>
  parseEnvelope({ ...auditRecorded(entry(over)), recorded_at: rfc3339(new Date()) });
const record = (e: Envelope) => ingest(pool).handle(e);

describe('the registry', () => {
  it('is added to by the deployment, insert-if-absent, and only read by the application', async () => {
    expect(await registerActions(env, ACTIONS)).toBe(0);
    await expect(
      pool.query(
        `INSERT INTO app.audit_action SELECT 'x', 'y', 'SVC-01', '^x$', 'create', 'standard', 'z'`,
      ),
    ).rejects.toThrow('permission denied');
  });

  it.each<[string, Partial<AuditAction>]>([
    ['another kind of change', { changeKind: 'create' }],
    ['another retention class', { retentionClass: 'financial' }],
    ['another form of ID', { entityIdPattern: '^x$' }],
    ['another owner', { serviceId: 'SVC-02' }],
  ])('refuses a registered action restated with %s', async (_name, over) => {
    await expect(registerActions(env, [action(over)])).rejects.toMatchObject({
      code: 'AUDIT.ACTION_DIFFERS',
    });
  });

  it.each<[string, Partial<AuditAction>, string]>([
    ['another service', { action: 'other', serviceId: 'SVC-02' }, 'audit_action_one_owner_ex'],
    ['another ID form', { action: 'other', entityIdPattern: '^x$' }, 'audit_action_one_id_form_ex'],
  ])('keeps an entity type to one owner and one form: not %s', async (_name, over, constraint) => {
    await expect(registerActions(env, [action(over)])).rejects.toMatchObject({ constraint });
  });

  it('a reworded description changes nothing', async () => {
    expect(await registerActions(env, [action({ description: 'Other words' })])).toBe(0);
  });
});

describe('recording', () => {
  it('keeps a change once: a second delivery is refused by its key', async () => {
    const e = envelope();
    expect(await record(e)).toBe('handled');
    expect(await record(e)).toBe('duplicate');
    expect(await count('event_id = $1', [e.event_id])).toBe(1);
  });

  it('keeps it once even when the dedup row is gone, as after its purge', async () => {
    const e = envelope();
    await record(e);
    await sql(`ALTER TABLE app.processed_event DISABLE TRIGGER ALL`);
    const [part] = await sql(
      `SELECT tableoid::regclass::text AS t FROM app.processed_event WHERE event_id = $1`,
      [e.event_id],
    );
    const table = String(part?.['t']);
    await sql(`ALTER TABLE ${table} DISABLE TRIGGER ALL`);
    await sql(`DELETE FROM ${table} WHERE event_id = $1`, [e.event_id]);
    expect(await record(e)).toBe('handled');
    expect(await count('event_id = $1', [e.event_id])).toBe(1);
  });

  it('keeps one when the same event arrives five times at once', async () => {
    const e = envelope();
    const outcomes = await Promise.all(Array.from({ length: 5 }, () => record(e)));
    expect(outcomes.filter((o) => o === 'handled')).toHaveLength(1);
    expect(await count('event_id = $1', [e.event_id])).toBe(1);
  });

  it.each<[string, () => Envelope, string]>([
    [
      'an unregistered action',
      () => envelope({ action: 'unknown' }),
      'KLK.AUDIT_ACTION_UNREGISTERED',
    ],
    [
      'an event that is not an audit event',
      () => ({ ...envelope(), event_type: 'PieceCreated' }),
      'KLK.AUDIT_NOT_AN_AUDIT_EVENT',
    ],
  ])('refuses %s, and leaves no dedup row behind', async (_name, make, code) => {
    const e = make();
    const error: unknown = await record(e).catch((x: unknown) => x);
    expect(guardCode(error)).toBe(code);
    expect(
      await sql(`SELECT 1 FROM app.processed_event WHERE event_id = $1`, [e.event_id]),
    ).toEqual([]);
  });

  it('refuses a service describing another’s thing', async () => {
    await expect(record(envelope({ serviceId: 'SVC-02' }))).rejects.toMatchObject({
      constraint: expect.stringContaining('audit_record') as unknown as string,
    });
  });

  it('can be neither changed nor deleted', async () => {
    const e = envelope();
    await record(e);
    for (const text of [
      `UPDATE app.audit_record SET action = 'x'`,
      `DELETE FROM app.audit_record`,
      `TRUNCATE app.audit_record`,
    ]) {
      await expect(pool.query(text)).rejects.toThrow('permission denied');
      await expect(sql(text)).rejects.toThrow('KLK.APPEND_ONLY_VIOLATION');
    }
  });
});

describe('the trail', () => {
  const viewer: Caller = {
    actor: mint('user').displayId,
    onBehalfOf: null,
    sessionId: newUuidV7(),
    correlationId: mint('req').displayId,
  };
  const access: AccessContract = {
    evaluate: ({ permission, caller }) =>
      Promise.resolve({
        kind: 'permit',
        authority: {
          context: testContext({ actor: caller.actor }),
          permissionUsed: permission,
          granted: { via: 'direct_grant' },
          elevation: { kind: 'none' },
        },
      }),
  };
  const trail = () => auditTrail(pool, () => access);
  const at = (minutes: number) => new Date(Date.UTC(2026, 11, 1, 0, minutes));

  it('tells a thing’s story, newest first, page by page, with nothing missed', async () => {
    const entityId = mint('piece').displayId;
    for (let i = 0; i < 7; i += 1) {
      await record(
        envelope({
          entityId,
          occurredAt: at(i),
          change: {
            kind: 'update',
            before: { price_minor: i.toString() },
            after: { price_minor: (i + 1).toString() },
          },
        }),
      );
    }
    await record(envelope({ occurredAt: at(3) }));
    const seen: string[] = [];
    let after: string | undefined;
    for (let pages = 0; pages < 10; pages += 1) {
      const { lines, next } = await trail().byEntity(viewer, {
        entityType: 'synthetic_thing',
        entityId,
        limit: 3,
        ...(after === undefined ? {} : { after }),
      });
      seen.push(...lines.map((line) => line.after?.['price_minor'] ?? ''));
      if (next === null) break;
      after = next;
      // A line written between pages is not mixed into the next one.
      await record(envelope({ entityId, occurredAt: at(60 + pages) }));
    }
    expect(seen).toEqual(['7', '6', '5', '4', '3', '2', '1']);
  });

  it('tells what a person did, what was done for them, and what they approved', async () => {
    const person = mint('user').displayId;
    const artisan = mint('artisan').displayId;
    const approver = mint('user').displayId;
    const approvalId = newUuidV7();
    await record(
      envelope({
        occurredAt: at(1),
        context: testContext({ actor: person, onBehalfOf: artisan }),
        session: {
          sessionId: newUuidV7(),
          ipToken: mint('tok').displayId,
          userAgentToken: mint('tok').displayId,
        },
      }),
    );
    await record(
      envelope({
        occurredAt: at(2),
        context: testContext({ actor: person }),
        elevation: { kind: 'dual_control', elevationId: approvalId, approvedBy: approver },
      }),
    );
    const ask = async (who: string, as: 'actor' | 'on_behalf_of' | 'approver') =>
      (await trail().byPerson(viewer, { person: who, as })).lines;
    expect((await ask(person, 'actor')).map((l) => l.elevation)).toEqual(['dual_control', 'none']);
    expect(await ask(artisan, 'on_behalf_of')).toMatchObject([
      {
        actor: person,
        onBehalfOf: artisan,
        ipToken: expect.stringMatching(/^tok_/) as unknown as string,
      },
    ]);
    expect(await ask(approver, 'approver')).toMatchObject([
      { actor: person, approvedBy: approver, elevationId: approvalId },
    ]);
    expect(await ask(approver, 'actor')).toEqual([]);
  });

  it('gathers everything one request caused', async () => {
    const context = testContext();
    await record(envelope({ context, occurredAt: at(5) }));
    await record(
      envelope({
        context,
        occurredAt: at(6),
        action: 'made',
        change: { kind: 'create', after: { status: 'x' } },
      }),
    );
    const { lines } = await trail().byCorrelation(viewer, {
      correlationId: context.correlationId,
    });
    expect(lines.map((l) => l.action)).toEqual(['made', 'changed']);
  });
});

describe('starting', () => {
  it('gives the host its consumer and its health, and no outbox', async () => {
    const running = await AUDIT.start({
      env,
      contracts: { resolve: () => undefined as never },
      provide: () => undefined,
    });
    expect(running.outboxes).toBeUndefined();
    expect(running.consumers?.map((c) => c.group)).toEqual(['audit.ingest']);
    await expect(running.health?.[0]?.check()).resolves.toBeUndefined();
    await running.stop?.();
  });
});
