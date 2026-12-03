import { describe, expect, it } from '@jest/globals';
import { uuidV7Time, fromDisplayId } from '@kalakar/ids';
import { mint, testContext } from '@kalakar/testing';
import {
  AuditError,
  auditRecorded,
  changedFields,
  flatten,
  type AuditEntry,
  type AuditErrorCode,
} from '../../src/index.js';

const token = () => mint('tok').displayId;
const entry = (over: Partial<AuditEntry> = {}): AuditEntry => ({
  serviceId: 'ENG-03',
  entityType: 'pricing_bands',
  entityId: mint('rule').displayId,
  action: 'version_created',
  change: { kind: 'create', after: { status: 'draft' } },
  permissionUsed: 'engine.rule_version.approve',
  granted: { via: 'role', roleId: mint('user').id },
  elevation: { kind: 'none' },
  context: testContext(),
  ...over,
});
function codeOf(run: () => unknown): AuditErrorCode | 'no error' {
  try {
    run();
  } catch (error) {
    if (error instanceof AuditError) return error.code;
    throw error;
  }
  return 'no error';
}
const withAfter = (after: Record<string, string | null>) =>
  codeOf(() => auditRecorded(entry({ change: { kind: 'create', after } })));

describe('auditRecorded', () => {
  it('is keyed by its own ID, whose millisecond is the action', () => {
    const occurredAt = new Date('2026-08-04T09:12:00.123Z');
    const envelope = auditRecorded(entry({ occurredAt }));
    expect(envelope.aggregate_type).toBe('audit_record');
    expect(envelope.occurred_at).toBe('2026-08-04T09:12:00.123000Z');
    expect(uuidV7Time(fromDisplayId('audit', envelope.aggregate_id))).toEqual(occurredAt);
  });

  it('carries the sixteen payload fields of DM-17 §03, every one present', () => {
    expect(Object.keys(auditRecorded(entry()).payload).sort()).toEqual(
      (
        'service_id entity_type entity_id action change_kind permission_used granted_via role_id ' +
        'session_id elevation elevation_id approved_by ip_token user_agent_token before after'
      )
        .split(' ')
        .sort(),
    );
  });

  it('puts each change kind’s sides where DM-17 wants them', () => {
    const of = (change: AuditEntry['change']) => {
      const { before, after, change_kind: kind } = auditRecorded(entry({ change })).payload;
      return [kind, before !== null, after !== null];
    };
    expect(of({ kind: 'create', after: { a: '1' } })).toEqual(['create', false, true]);
    expect(of({ kind: 'update', before: { a: '1' }, after: { a: '2' } })).toEqual([
      'update',
      true,
      true,
    ]);
    expect(of({ kind: 'delete', before: { a: '1' } })).toEqual(['delete', true, false]);
    expect(of({ kind: 'command' })).toEqual(['command', false, false]);
  });

  it('records dual control with its second person, who is not the actor', () => {
    const approver = mint('user').displayId;
    const elevationId = mint('user').id;
    const elevation = { kind: 'dual_control', elevationId, approvedBy: approver } as const;
    expect(auditRecorded(entry({ elevation })).payload).toMatchObject({
      elevation: 'dual_control',
      elevation_id: elevationId,
      approved_by: approver,
    });
    expect(
      codeOf(() => auditRecorded(entry({ elevation, context: testContext({ actor: approver }) }))),
    ).toBe('AUDIT.APPROVER');
  });

  it('refuses acting on one’s own behalf', () => {
    const me = mint('user').displayId;
    expect(
      codeOf(() => auditRecorded(entry({ context: testContext({ actor: me, onBehalfOf: me }) }))),
    ).toBe('AUDIT.ON_BEHALF_OF_SELF');
  });

  it('gives a system principal no elevation, session, address or browser', () => {
    const context = testContext({ actor: 'system:eng_pricing.taxonomy_drafter' });
    expect(codeOf(() => auditRecorded(entry({ context })))).toBe('no error');
    expect(
      codeOf(() =>
        auditRecorded(
          entry({ context, elevation: { kind: 'step_up', elevationId: mint('user').id } }),
        ),
      ),
    ).toBe('AUDIT.SYSTEM_PRINCIPAL');
    expect(
      codeOf(() =>
        auditRecorded(
          entry({
            context,
            session: { sessionId: mint('user').id, ipToken: token(), userAgentToken: token() },
          }),
        ),
      ),
    ).toBe('AUDIT.SYSTEM_PRINCIPAL');
  });

  it('takes only vault tokens for the address and the browser', () => {
    const session = { sessionId: mint('user').id, ipToken: '203.0.113.7', userAgentToken: token() };
    expect(() => auditRecorded(entry({ session }))).toThrow('ip_token');
    expect(() => auditRecorded(entry({ session }))).not.toThrow('203.0.113.7');
  });
});

describe('the diff (DM-17 §06)', () => {
  it.each([
    ['a blind index', { email_bidx_v1: 'ab' }, 'AUDIT.DIFF_PERSONAL_DATA'],
    ['a contact field', { phone: null }, 'AUDIT.DIFF_PERSONAL_DATA'],
    ['a nested contact field', { 'contact.email': 'x' }, 'AUDIT.DIFF_PERSONAL_DATA'],
    ['a token field without a token', { email_token: 'x' }, 'AUDIT.DIFF_PERSONAL_DATA'],
    ['an e-mail address in a note', { note: 'ask a@b.example' }, 'AUDIT.DIFF_PERSONAL_DATA'],
    ['a phone number in a note', { note: '+9 1 98765 43210' }, 'AUDIT.DIFF_PERSONAL_DATA'],
    ['a decimal amount', { price_minor: '10.5' }, 'AUDIT.DIFF_VALUE'],
    ['a bad field name', { 'Not Snake': 'x' }, 'AUDIT.DIFF_SHAPE'],
    ['nothing', {}, 'AUDIT.DIFF_SHAPE'],
  ])('refuses %s', (_name, after, code) => {
    expect(withAfter(after)).toBe(code);
  });

  it.each([
    ['a ten-digit amount, which is money', { price_minor: '9876543210' }],
    ['a token', { email_token: token() }],
    ['an ID full of digits', { order_id: '12345678901234' }],
    ['a null', { note: null }],
    ['a dotted path', { 'seo.title': 'synthetic' }],
  ])('allows %s', (_name, after) => {
    expect(withAfter(after)).toBe('no error');
  });

  it('refuses an update that names different fields, or changes nothing', () => {
    const update = (before: Record<string, string>, after: Record<string, string>) =>
      codeOf(() => auditRecorded(entry({ change: { kind: 'update', before, after } })));
    expect(update({ a: '1' }, { b: '2' })).toBe('AUDIT.DIFF_SHAPE');
    expect(update({ a: '1' }, { a: '1' })).toBe('AUDIT.DIFF_SHAPE');
  });

  it('flattens every kind of value to its settled text', () => {
    expect(
      flatten({
        n: 5,
        big: 2n ** 60n,
        yes: true,
        at: new Date('2026-08-04T09:12:00.123Z'),
        none: null,
        seo: { title: 'x', tags: ['a', { b: false }] },
      }),
    ).toEqual({
      n: '5',
      big: '1152921504606846976',
      yes: 'true',
      at: '2026-08-04T09:12:00.123000Z',
      none: null,
      'seo.title': 'x',
      'seo.tags.0': 'a',
      'seo.tags.1.b': 'false',
    });
  });

  it.each([[0.5], [2 ** 53], [Number.NaN], [new Map()], [Buffer.from('x')], [Symbol('x')]])(
    'refuses a value with no settled text: %p',
    (value) => {
      expect(codeOf(() => flatten({ a: value }))).toBe('AUDIT.DIFF_VALUE');
    },
  );

  it('keeps only what changed, the same names on both sides', () => {
    expect(changedFields({ a: 1, b: 2, gone: 'x' }, { a: 1, b: 3, added: 'y' })).toEqual({
      before: { b: '2', gone: 'x', added: null },
      after: { b: '3', gone: null, added: 'y' },
    });
  });
});
