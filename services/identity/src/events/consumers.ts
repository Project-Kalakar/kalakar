import { randomBytes } from 'node:crypto';
import { writeAudit } from '@kalakar/audit';
import { ArtisanVerified, ErasureCompleted } from '@kalakar/events';
import { consumer, type Consumer } from '@kalakar/outbox';
import { systemAuthority } from '@kalakar/permissions';
import { FORM, nowOf, SERVICE, type IdentityDeps } from '../application/deps.js';
import { userRef } from '../application/ids.js';
import { revokeTokens } from '../application/sign-in.js';

/** R-0015. DM-05 v1 has no account reference. Record delivery and leave role assignment pending. */
export function artisanVerificationReceipt(deps: Pick<IdentityDeps, 'pool'>): Consumer {
  return consumer({
    group: 'identity.artisan_verification',
    topic: ArtisanVerified.topic,
    eventTypes: [ArtisanVerified.eventType],
    pool: deps.pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: (_tx, envelope) => {
      if (ArtisanVerified.read(envelope).artisan_ref !== envelope.aggregate_id) {
        throw new Error('IDENTITY.ARTISAN_EVENT_MISMATCH');
      }
      return Promise.resolve();
    },
  });
}

/**
 * Clears what SVC-01 can still find an erased person by (DM-01 §11): the search codes of the tokens
 * the event names. The account is closed and its sessions end. The tokens stay: they open nothing
 * once their key is gone.
 *
 * An invitation's code cannot be null (`email_bidx_v1 NOT NULL`), so random bytes take its place
 * (request R-0013).
 */
export function erasureCompleted(deps: Pick<IdentityDeps, 'pool' | 'now'>): Consumer {
  return consumer({
    group: 'identity.erasure_applier',
    topic: 'kalakar.platform.privacy.v1',
    eventTypes: ['ErasureCompleted'],
    pool: deps.pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      const { tokens } = ErasureCompleted.read(envelope);
      const now = nowOf(deps);
      const { rows: accounts } = await tx.query<{ user_id: string; status: string }>(
        `SELECT user_id, status FROM app.user_account
          WHERE email_token = ANY($1::text[]) OR phone_token = ANY($1::text[])
          ORDER BY user_id FOR UPDATE`,
        [tokens],
      );
      for (const account of accounts) {
        await tx.query(
          `UPDATE app.user_account
              SET email_bidx_v1 = NULL, phone_bidx_v1 = NULL, status = 'closed',
                  status_reason_code = 'PRIVACY.ERASED'
            WHERE user_id = $1`,
          [account.user_id],
        );
        const { rows: sessions } = await tx.query<{ session_id: string }>(
          `UPDATE app.session SET status = 'revoked', status_reason_code = 'PRIVACY.ERASED',
                  ended_at = $2, elevated_until = NULL, elevation_factor = NULL
            WHERE user_id = $1 AND status = 'active' RETURNING session_id`,
          [account.user_id, now],
        );
        for (const row of sessions) await revokeTokens(tx, row.session_id, 'PRIVACY.ERASED');
        if (account.status === 'closed') continue;
        await writeAudit(tx, FORM, {
          ...systemAuthority('system:identity.erasure_applier', 'account.erasure.apply', {
            correlationId: envelope.correlation_id,
            causedBy: { event_id: envelope.event_id },
            isSynthetic: envelope.is_synthetic,
          }),
          serviceId: SERVICE,
          entityType: 'user_account',
          entityId: userRef(account.user_id),
          action: 'erased',
          change: {
            kind: 'update',
            before: { status: account.status },
            after: { status: 'closed' },
          },
        });
      }
      const { rows: invitations } = await tx.query<{ invitation_id: string }>(
        `SELECT invitation_id FROM app.invitation WHERE email_token = ANY($1::text[])
          ORDER BY invitation_id FOR UPDATE`,
        [tokens],
      );
      for (const row of invitations) {
        await tx.query(
          `UPDATE app.invitation
              SET email_bidx_v1 = $2,
                  status = CASE WHEN status = 'pending' THEN 'revoked' ELSE status END,
                  status_reason_code = CASE WHEN status = 'pending' THEN 'PRIVACY.ERASED'
                                            ELSE status_reason_code END,
                  revoked_at = CASE WHEN status = 'pending' THEN $3 ELSE revoked_at END
            WHERE invitation_id = $1`,
          [row.invitation_id, randomBytes(32), now],
        );
      }
    },
  });
}
