import { consumer, type Consumer } from '@kalakar/outbox';
import { systemAuthority } from '@kalakar/permissions';
import type { OrderClosure } from '@kalakar/contracts';
import { fromDisplayId, newUuidV7 } from '@kalakar/ids';
import { VaultError } from '../domain/errors.js';
import { ORDER_TOPIC, OrderClosed, UserRegistered } from '@kalakar/events';
import { FORM, nowOf, type VaultDeps } from '../application/deps.js';
import { lockOrRegister, lockPerson } from '../application/people.js';
import { refuseRealDataOnLocalKeys } from '../application/tokens.js';

/**
 * A person SVC-01 has announced has a principal (DM-02 §13). Almost always it is there already,
 * because their email was tokenised first; a machine's account has none.
 */
export function userRegistered(deps: VaultDeps): Consumer {
  return consumer({
    group: 'privacy.principal_registrar',
    topic: 'kalakar.identity.user.v1',
    eventTypes: ['UserRegistered'],
    pool: deps.pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      const { user_id, user_kind } = UserRegistered.read(envelope);
      if (user_kind === 'system') return;
      const authority = systemAuthority(
        'system:privacy.principal_registrar',
        'privacy.principal.register',
        {
          correlationId: envelope.correlation_id,
          causedBy: { event_id: envelope.event_id },
          isSynthetic: envelope.is_synthetic,
        },
      );
      refuseRealDataOnLocalKeys(deps, authority);
      await lockOrRegister(tx, { type: user_kind, ref: user_id }, authority, nowOf(deps));
    },
  });
}

/** DM-01 §12. One binding per person and clock, even across out-of-order closures. */
export function orderClosed(deps: VaultDeps, orders: () => OrderClosure): Consumer {
  return consumer({
    group: 'privacy.order_closure',
    topic: ORDER_TOPIC,
    eventTypes: ['OrderClosed'],
    pool: deps.pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      const at = new Date(OrderClosed.read(envelope).closed_at);
      const buyer = await orders().buyerFor(envelope.aggregate_id, at, envelope.is_synthetic);
      if (buyer === null) throw new VaultError('PRIVACY.WRONG_STATE', 'unmatched order closure');
      const person = await lockPerson(tx, { type: 'buyer', ref: fromDisplayId('user', buyer) });
      if (person === null) throw new VaultError('PRIVACY.UNKNOWN_PERSON');
      if (person.isSynthetic !== envelope.is_synthetic)
        throw new VaultError('PRIVACY.SYNTHETIC_MISMATCH');
      const {
        rows: [extended],
      } = await tx.query<{ until_day: string }>(
        `INSERT INTO app.retention_binding AS b
           (binding_id,principal_id,retention_class,clock_started_at,shred_not_before,origin,origin_ref)
         SELECT $1,$2,r.retention_class,$3::timestamptz,
             (($3::timestamptz AT TIME ZONE 'Asia/Kolkata')::date + make_interval(months=>r.floor_months))::date,
             'order_closure',$4 FROM app.retention_class r
          WHERE r.retention_class='operational' AND r.clock_start='closure_date'
         ON CONFLICT (principal_id,retention_class) DO UPDATE SET
           clock_started_at=excluded.clock_started_at,shred_not_before=excluded.shred_not_before,
           origin=excluded.origin,origin_ref=excluded.origin_ref,state='running'
         WHERE b.state IN ('running','due') AND b.shred_not_before < excluded.shred_not_before
         RETURNING shred_not_before::text AS until_day`,
        [newUuidV7(), person.principalId, at, fromDisplayId('order', envelope.aggregate_id)],
      );
      if (extended === undefined) return;
      // An earlier approved erasure may have deferred this live key. Never restore a destroyed one.
      await tx.query(
        `UPDATE app.principal_dek SET shred_not_before=$2
        WHERE principal_id=$1 AND retention_class='operational' AND status='active'
          AND shred_not_before < $2`,
        [person.principalId, extended.until_day],
      );
    },
  });
}
