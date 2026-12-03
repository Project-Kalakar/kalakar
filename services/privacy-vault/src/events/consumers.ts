import { consumer, type Consumer } from '@kalakar/outbox';
import { systemAuthority } from '@kalakar/permissions';
import { UserRegistered } from '@kalakar/events';
import { FORM, nowOf, type VaultDeps } from '../application/deps.js';
import { lockOrRegister } from '../application/people.js';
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
