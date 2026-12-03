import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { createPool, guardCode, transaction, type Pool } from '@kalakar/db';
import { parseEnvelope, type Envelope } from '@kalakar/events';
import { consumer, formOf } from '@kalakar/outbox';
import { mint, startPostgres, testContext, type TestPostgres } from '@kalakar/testing';
import { writeAudit, type AuditEntry } from '../../src/index.js';

// The producer is ENG-03 (its actions ship in DM-17's registry); the consumer is SVC-18's own
// ingest function, which recomputes every rule and the leaf hash.
let server: TestPostgres;
let engine: Pool;
let audit: Pool;

beforeAll(async () => {
  server = await startPostgres(['DM-17', 'DM-18']);
  engine = createPool(server.connection('kalakar_eng_pricing', 'kalakar_eng_pricing_app'));
  audit = createPool(server.connection('kalakar_audit', 'kalakar_audit_app'));
}, 180_000);

afterAll(async () => {
  await Promise.all([engine.end(), audit.end()]);
  await server.stop();
});

const entry = (over: Partial<AuditEntry> = {}): AuditEntry => ({
  serviceId: 'ENG-03',
  entityType: 'pricing_bands',
  entityId: mint('rule').displayId,
  action: 'version_created',
  change: { kind: 'create', after: { status: 'draft', floor_minor: '9876543210' } },
  permissionUsed: 'engine.rule_version.approve',
  granted: { via: 'role', roleId: mint('user').id },
  elevation: { kind: 'none' },
  context: testContext(),
  ...over,
});

async function produced(e: AuditEntry): Promise<Envelope> {
  await transaction(engine, { isolation: 'READ COMMITTED' }, (tx) =>
    writeAudit(tx, formOf('kalakar_eng_pricing'), e),
  );
  const [row] = await server.asSuperuser(
    'kalakar_eng_pricing',
    'DELETE FROM app.outbox RETURNING envelope',
  );
  return parseEnvelope(row?.['envelope']);
}

// The pool exists only once the server has started.
const lazy = { connect: () => audit.connect() } as unknown as Pool;
const ingest = consumer({
  group: 'audit.ingest',
  topic: 'kalakar.platform.audit.v1',
  eventTypes: ['AuditRecorded'],
  pool: lazy,
  form: 'standard',
  isolation: 'READ COMMITTED',
  effect: async (tx, envelope) => {
    await tx.query('SELECT app.ingest_audit($1::jsonb)', [JSON.stringify(envelope)]);
  },
});
const recorded = async (envelope: Envelope) =>
  server.asSuperuser('kalakar_audit', 'SELECT * FROM app.audit_record WHERE event_id = $1', [
    envelope.event_id,
  ]);

describe('what this package writes is what DM-17 accepts', () => {
  const session = () => ({
    sessionId: mint('user').id,
    ipToken: mint('tok').displayId,
    userAgentToken: mint('tok').displayId,
  });

  it.each<[string, () => Partial<AuditEntry>]>([
    ['a create by a person, with a session', () => ({ session: session() })],
    [
      'an update under dual control',
      () => ({
        action: 'version_approved',
        change: { kind: 'update', before: { status: 'draft' }, after: { status: 'active' } },
        elevation: {
          kind: 'dual_control',
          elevationId: mint('user').id,
          approvedBy: mint('user').displayId,
        },
        session: session(),
      }),
    ],
    ['a step-up', () => ({ elevation: { kind: 'step_up', elevationId: mint('user').id } })],
    ['a break-glass', () => ({ elevation: { kind: 'break_glass', elevationId: mint('user').id } })],
    ['a direct grant', () => ({ granted: { via: 'direct_grant' } })],
    [
      'a system principal',
      () => ({ context: testContext({ actor: 'system:eng_pricing.taxonomy_drafter' }) }),
    ],
    [
      'a delegate, caused by an event',
      () => ({
        context: testContext({
          onBehalfOf: mint('artisan').displayId,
          causedBy: { event_id: mint('evt').id },
        }),
      }),
    ],
  ])('%s', async (_name, over) => {
    const envelope = await produced(entry(over()));
    expect(await ingest.handle(envelope)).toBe('handled');
    const [row] = await recorded(envelope);
    expect(row).toMatchObject({
      entity_type: 'pricing_bands',
      actor: envelope.actor,
      on_behalf_of: envelope.on_behalf_of,
      causation_id: envelope.causation_id,
      is_synthetic: true,
      retention_class: 'standard',
      before_state: envelope.payload['before'],
      after_state: envelope.payload['after'],
    });
    expect(await ingest.handle(envelope)).toBe('duplicate');
    expect(await recorded(envelope)).toHaveLength(1);
  });

  it('is refused when no producer registered the action', async () => {
    const envelope = await produced(entry({ action: 'never_registered' }));
    const error: unknown = await ingest.handle(envelope).catch((e: unknown) => e);
    expect(guardCode(error)).toBe('KLK.AUDIT_ACTION_UNREGISTERED');
  });
});

describe('writeAudit', () => {
  it('commits with the change or not at all', async () => {
    await expect(
      transaction(engine, { isolation: 'READ COMMITTED' }, async (tx) => {
        await writeAudit(tx, 'standard', entry());
        throw new Error('business refusal');
      }),
    ).rejects.toThrow();
    expect(await server.asSuperuser('kalakar_eng_pricing', 'SELECT 1 FROM app.outbox')).toEqual([]);
  });
});
