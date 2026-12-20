import { isUuidV7 } from '@kalakar/ids';
import { ArtisanVerified } from '@kalakar/events';
import { consumer, type Consumer } from '@kalakar/outbox';
import { systemAuthority, SYSTEM_PRINCIPALS } from '@kalakar/permissions';
import { insertAssignment, roleGranted } from '../application/accounts.js';
import { FORM, nowOf, type IdentityDeps } from '../application/deps.js';
import { permissionsOf } from '../application/evaluate.js';
import { loadRole, rolePermissions } from '../application/role-rows.js';
import { seededRole } from '../domain/roles.js';

const actor = 'system:identity.artisan_activation';

/** 0115. SVC-02 alone supplies the account link. Never infer it from a phone or maker ID. */
export function artisanVerified(deps: Pick<IdentityDeps, 'pool' | 'now'>): Consumer {
  const linked = consumer({
    group: 'identity.artisan_activation',
    topic: ArtisanVerified.topic,
    eventTypes: [ArtisanVerified.eventType],
    pool: deps.pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      const { user_ref: userId } = ArtisanVerified.read(envelope);
      if (userId === undefined || userId === null || !isUuidV7(userId))
        throw new Error('Missing artisan link');
      const { rows } = await tx.query<{ status: string }>(
        `SELECT status FROM app.user_account
          WHERE user_id=$1 AND user_kind='artisan' AND is_synthetic=$2 FOR UPDATE`,
        [userId, envelope.is_synthetic],
      );
      if (rows[0]?.status === 'closed') return;
      if (rows[0]?.status !== 'active') throw new Error('Linked artisan account unavailable');
      const expected = seededRole('ARTISAN');
      const prior = await tx.query(
        'SELECT 1 FROM app.role_assignment WHERE user_id=$1 AND role_id=$2',
        [userId, expected.roleId],
      );
      // This event can neither replace a scoped assignment nor undo a revocation.
      if (prior.rows.length !== 0) return;
      const role = await loadRole(tx, 'ARTISAN');
      if (role?.roleId !== expected.roleId) throw new Error('Missing seeded artisan role');
      const keys = await rolePermissions(tx, role.roleId);
      if (keys.length !== 1 || keys[0] !== 'account.self.manage')
        throw new Error('Unexpected artisan permissions');
      const before = await permissionsOf({ pool: tx }, userId);
      const assignedBy = SYSTEM_PRINCIPALS[actor].userId;
      const assignmentId = await insertAssignment(tx, {
        userId,
        role,
        assignedBy,
        isSynthetic: envelope.is_synthetic,
        now: nowOf(deps),
      });
      await roleGranted(
        tx,
        systemAuthority(actor, 'account.artisan.activate', {
          correlationId: envelope.correlation_id,
          causedBy: { event_id: envelope.event_id },
          isSynthetic: envelope.is_synthetic,
        }),
        {
          userId,
          role,
          assignmentId,
          assignedBy,
          before: [...before],
          after: [...(await permissionsOf({ pool: tx }, userId))],
        },
      );
    },
  });
  return {
    ...linked,
    async handle(envelope) {
      const record = ArtisanVerified.read(envelope);
      if (record.artisan_ref !== envelope.aggregate_id)
        throw new Error('Mismatched artisan reference');
      // Neither a v1 replay nor a field verification consumes a future grant.
      if (record.user_ref === null || record.user_ref === undefined) return 'handled';
      if (envelope.event_version < 2) throw new Error('Unexpected v1 account link');
      return linked.handle(envelope);
    },
  };
}
