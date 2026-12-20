import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from '@jest/globals';
import {
  ALL_PERMISSIONS,
  authorise,
  CATALOGUE_VERSION,
  catalogueHash,
  catalogueRows,
  guarded,
  isPermission,
  needsElevation,
  NotPermitted,
  PERMISSIONS,
  permissionSpec,
  refusal,
  secondPersonDiffers,
  SYSTEM_PRINCIPALS,
  systemAuthority,
  type AccessContract,
  type AccessRequest,
  type Authority,
  type Caller,
  type Decision,
  type Permission,
} from '../../src/index.js';

const USER = 'user_01J8BT9A62Y33FW0MFWTX1M0SM';
const caller: Caller = {
  actor: USER,
  onBehalfOf: null,
  sessionId: '01912f4c-8a31-7c62-9f04-2b7e5d1a6033',
  correlationId: 'req_01J8BT9A62Y33FW0MFWTX1M0SM',
};
const authority = (permission: Permission, over: Partial<Authority> = {}): Authority => ({
  context: { actor: USER, correlationId: caller.correlationId, isSynthetic: true },
  permissionUsed: permission,
  granted: { via: 'direct_grant' },
  elevation: { kind: 'none' },
  ...over,
});
const answering = (decision: Decision): AccessContract => ({
  evaluate: () => Promise.resolve(decision),
});
const permit = (permission: Permission, over: Partial<Authority> = {}) =>
  answering({ kind: 'permit', authority: authority(permission, over) });

describe('the catalogue', () => {
  it.each(ALL_PERMISSIONS)('%s has a form DM-02 accepts', (key) => {
    // permission_key_form, permission_group_is_key_prefix, and DM-17's audit_record_permission_format
    expect(key).toMatch(/^[a-z][a-z_]*\.[a-z][a-z_.]*$/);
    expect(key).toMatch(/^[a-z_]+(\.[a-z_]+)+$/);
    expect(permissionSpec(key).description.trim().length).toBeGreaterThan(5);
  });

  it('marks only standard permissions for machines (permission_machine_only_is_standard)', () => {
    const machine = catalogueRows().filter((row) => row.machineEligible);
    expect(machine.map(({ key }) => key)).toEqual([
      'account.artisan.activate',
      'account.erasure.apply',
      'audit.anchor.write',
      'audit.day.seal',
      'audit.disposal.execute',
      'batch.record',
      'batch.track',
      'catalogue.record',
      'corporate.enquiry.receive',
      'hub.record',
      'media.intake.process',
      'media.likeness.apply',
      'media.upload.expire',
      'payout.record',
      'piece.record',
      'privacy.artisan.apply',
      'privacy.principal.register',
      'provenance.record',
    ]);
    expect(new Set(machine.map(({ sensitivity }) => sensitivity))).toEqual(new Set(['standard']));
  });

  // The lists of DM-02 §06 and blueprint 1.2 §13, written out again by hand from the documents.
  it.each<[string, string]>([
    [
      'artisan',
      'view create verify reject status.edit bank_details.view payout_rate.edit payout_rate.decrease agreement.manage agreement.scan.view consent.manage availability.confirm_on_behalf',
    ],
    ['piece', 'view create edit price.set list unlist retire sibling.manage record'],
    [
      'hub',
      'view bin.manage intake qc.perform qc.verdict.record qc.approve qc.override pack dispatch damage.record exception.resolve record',
    ],
    ['stock', 'receive issue adjust adjust.approve count reorder.manage'],
    [
      'batch',
      'view create seal dispatch reconcile discrepancy.resolve discrepancy.write_off calendar.edit record track',
    ],
    [
      'order',
      'view edit cancel refund return.approve return.reject invoice.view invoice.issue invoice.credit',
    ],
    ['payout', 'view schedule release override reserve.view reserve.adjust record'],
    [
      'corporate',
      'enquiry.receive lead.manage quote.create quote.approve order.confirm credit_terms.approve impact_report.issue',
    ],
    ['campaign', 'view create publish coupon.create coupon.publish discount.rule.edit'],
    [
      'catalogue',
      'view edit publish content.edit content.publish translation.edit craft.manage craft.restructure record',
    ],
    ['provenance', 'view gi.claim gi.verify gi.registry.edit record'],
    ['availability', 'reservation.force_release rules.approve'],
    ['media', 'upload upload.expire intake.process likeness.apply review withdraw intake.approve'],
    ['notification', 'rules.approve template.approve'],
    ['support', 'ticket.handle conversation.read grievance.handle sla.approve article.publish'],
    [
      'privacy',
      'token.detokenize export.run erasure.execute consent.view retention.edit rights.lodge erasure.approve budget.raise notice.publish principal.register artisan.apply',
    ],
    ['audit', 'disposal.request disposal.approve disposal.execute day.seal anchor.write'],
    ['engine', 'rule_version.approve exception.resolve production_run.decide'],
    [
      'system',
      'role.view role.create role.edit role.assign user.invite user.suspend audit.view settings.edit flags.edit dr.failover.execute super_admin.grant',
    ],
    ['account', 'self.manage erasure.apply artisan.activate'],
  ])('holds the %s group exactly', (group, keys) => {
    const held = catalogueRows().filter((row) => row.group === group);
    expect(held.map(({ key }) => key)).toEqual(
      keys
        .split(' ')
        .map((key) => `${group}.${key}`)
        .toSorted(),
    );
  });

  it('has no other group, and no key for the four impossible acts', () => {
    expect(new Set(catalogueRows().map(({ group }) => group)).size).toBe(20);
    const impossible = /(audit|provenance)\.(record\.)?(edit|delete)|ledger|qc\.(edit|result)/;
    expect(ALL_PERMISSIONS.filter((key) => impossible.test(key))).toEqual([]);
  });

  it.each<[Permission, string]>([
    ['payout.release', 'step_up'],
    ['order.invoice.credit', 'step_up'],
    ['artisan.bank_details.view', 'step_up'],
    ['artisan.status.edit', 'step_up'],
    ['artisan.payout_rate.decrease', 'dual_control'],
    ['privacy.token.detokenize', 'step_up'],
    ['system.role.assign', 'step_up'],
    ['system.user.suspend', 'step_up'],
    ['system.flags.edit', 'step_up'],
    ['hub.qc.override', 'step_up'],
    ['system.super_admin.grant', 'dual_control'],
    ['privacy.erasure.execute', 'dual_control'],
    ['system.dr.failover.execute', 'dual_control'],
    ['batch.discrepancy.resolve', 'dual_control'],
    ['media.intake.approve', 'dual_control'],
  ])('%s is %s', (key, sensitivity) => {
    expect(PERMISSIONS[key].sensitivity).toBe(sensitivity);
  });

  it('matches the fixture of its version: a change needs a new version', () => {
    const file = new URL(`../../catalogue/${CATALOGUE_VERSION.toString()}.json`, import.meta.url);
    const now = { version: CATALOGUE_VERSION, hash: catalogueHash(), rows: catalogueRows() };
    if (!existsSync(file) && process.env['CI'] === undefined) {
      writeFileSync(file, `${JSON.stringify(now, null, 2)}\n`);
    }
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(now);
  });

  it('knows its own keys only', () => {
    expect(isPermission('payout.release')).toBe(true);
    expect(isPermission('payout.auto_release')).toBe(false);
    expect(isPermission('toString')).toBe(false);
  });
});

describe('asking', () => {
  it('returns the authority of a permit', async () => {
    const access = permit('piece.view');
    expect((await authorise(access, { caller, permission: 'piece.view' })).permissionUsed).toBe(
      'piece.view',
    );
  });

  it.each<Exclude<Decision, { kind: 'permit' }>>([
    { kind: 'deny', reason: 'ACCESS.NOT_HELD' },
    { kind: 'step_up_required', factor: 'totp' },
    { kind: 'approval_required', permission: 'system.super_admin.grant' },
    { kind: 'out_of_scope', scope: 'cluster' },
  ])('throws $kind with its reason', async (decision) => {
    const attempt = authorise(answering(decision), { caller, permission: 'piece.view' });
    await expect(attempt).rejects.toThrow(NotPermitted);
    await expect(attempt).rejects.toMatchObject({ decision });
  });

  it('does not act on a permit for something else', async () => {
    await expect(
      authorise(permit('piece.view'), { caller, permission: 'piece.edit' }),
    ).rejects.toThrow(NotPermitted);
  });

  it.each<[Permission, true | undefined]>([
    ['payout.release', undefined],
    ['system.super_admin.grant', undefined],
    ['piece.price.set', true],
  ])('does not act unelevated on %s', async (permission, stepUp) => {
    const request: AccessRequest = {
      caller,
      permission,
      ...(stepUp === undefined ? {} : { stepUp }),
    };
    expect(needsElevation(request)).toBe(true);
    await expect(authorise(permit(permission), request)).rejects.toMatchObject({
      decision: { kind: 'step_up_required' },
    });
    const elevated = permit(permission, {
      elevation: { kind: 'step_up', elevationId: caller.sessionId },
    });
    await expect(authorise(elevated, request)).resolves.toBeDefined();
  });

  it('is no permission when SVC-01 cannot answer', async () => {
    const down: AccessContract = { evaluate: () => Promise.reject(new Error('down')) };
    await expect(authorise(down, { caller, permission: 'piece.view' })).rejects.toThrow('down');
  });
});

describe('a guarded handler', () => {
  it('runs only with its authority, and receives it', async () => {
    const seen: unknown[] = [];
    const handler = (given: Authority, input: number) => {
      seen.push([given.permissionUsed, input]);
      return Promise.resolve(input + 1);
    };
    const allowed = guarded(() => permit('piece.edit'), 'piece.edit', handler);
    expect(await allowed(caller, 1)).toBe(2);
    const refused = guarded(
      () => answering({ kind: 'deny', reason: 'ACCESS.NOT_HELD' }),
      'piece.edit',
      handler,
    );
    await expect(refused(caller, 5)).rejects.toThrow(NotPermitted);
    expect(seen).toEqual([['piece.edit', 1]]);
  });

  it('asks for the scope of the input it was given', async () => {
    const asked: AccessRequest[] = [];
    const access: AccessContract = {
      evaluate: (request) => {
        asked.push(request);
        return Promise.resolve({ kind: 'permit', authority: authority('hub.qc.approve') });
      },
    };
    const work = guarded(
      () => access,
      'hub.qc.approve',
      () => Promise.resolve(),
      (valueMinor: bigint) => ({ scope: { valueMinor } }),
    );
    await work(caller, 500_000n);
    expect(asked).toEqual([
      { caller, permission: 'hub.qc.approve', scope: { valueMinor: 500_000n } },
    ]);
  });
});

describe('a system principal', () => {
  const context = { correlationId: caller.correlationId, isSynthetic: true };

  it('acts under its own role, unelevated and without a session', () => {
    const given = systemAuthority(
      'system:privacy.principal_registrar',
      'privacy.principal.register',
      context,
    );
    expect(given).toEqual({
      context: { ...context, actor: 'system:privacy.principal_registrar' },
      permissionUsed: 'privacy.principal.register',
      granted: { via: 'role', roleId: expect.any(String) },
      elevation: { kind: 'none' },
    });
  });

  it('holds only what its job needs, and nothing elevated', () => {
    for (const [actor, { permissions }] of Object.entries(SYSTEM_PRINCIPALS)) {
      expect(actor).toMatch(/^system:[a-z_]+[.][a-z_]+$/);
      for (const key of permissions) expect(permissionSpec(key).sensitivity).toBe('standard');
    }
    expect(() =>
      systemAuthority('system:privacy.principal_registrar', 'privacy.rights.lodge', context),
    ).toThrow('does not hold');
  });
});

describe('what a person is told', () => {
  it.each<[Exclude<Decision, { kind: 'permit' }>, number, Record<string, string>]>([
    [{ kind: 'deny', reason: 'ACCESS.NOT_HELD' }, 403, { kind: 'deny' }],
    [{ kind: 'deny', reason: 'ACCESS.SESSION_OVER' }, 401, { kind: 'deny' }],
    [{ kind: 'deny', reason: 'ACCESS.ACCOUNT_NOT_ACTIVE' }, 401, { kind: 'deny' }],
    [
      { kind: 'step_up_required', factor: 'totp' },
      403,
      { kind: 'step_up_required', factor: 'totp' },
    ],
    [
      { kind: 'approval_required', permission: 'privacy.erasure.execute' },
      403,
      { kind: 'approval_required', permission: 'privacy.erasure.execute' },
    ],
    [{ kind: 'out_of_scope', scope: 'craft' }, 403, { kind: 'out_of_scope', scope: 'craft' }],
  ])('%j', (decision, status, body) => {
    expect(refusal(decision)).toEqual({ status, body });
  });

  it('one person is never both', () => {
    expect(secondPersonDiffers(USER, USER)).toBe(false);
    expect(secondPersonDiffers(USER, USER.replace('SM', 'SN'))).toBe(true);
  });
});
