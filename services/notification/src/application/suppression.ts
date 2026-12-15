import type { SuppressionContract } from '@kalakar/contracts';
import { isDisplayId, newUuidV7 } from '@kalakar/ids';
import { MongoServerError } from '@kalakar/mongo';
import { NotificationError } from '../domain/errors.js';
import { collections, named, nowOf, type NotificationDeps } from './store.js';

const RECORDER = 'system:notification.suppression_recorder';

/**
 * DM-16 §06, T-16.05: the one record kept so an erased person is never contacted again. A digest
 * under the suppression pepper, beside nothing: no principal, no token. The vault calls it before it
 * destroys the key, and goes on only when it succeeds; a contact already recorded is no error, so
 * the vault can call again after a crash.
 */
export function suppression(deps: NotificationDeps): SuppressionContract {
  return {
    async recordErasure({ requestRef, contacts }) {
      if (!isDisplayId('dsar', requestRef)) throw new NotificationError('NOTIFY.BAD_REQUEST');
      const c = collections(deps.mongo.db);
      for (const contact of contacts) {
        if (contact.digest.length !== 32) throw new NotificationError('NOTIFY.BAD_REQUEST');
        const now = nowOf(deps);
        try {
          await named('suppression_entry', () =>
            c.suppression.insertOne({
              _id: newUuidV7(now),
              contact_kind: contact.kind,
              digest: contact.digest.toString('hex'),
              pepper: 'suppression',
              reason_code: 'NOTIFY.PRINCIPAL_ERASED',
              dsar_ref: requestRef,
              recorded_by: RECORDER,
              recorded_at: now,
            }),
          );
        } catch (error) {
          // suppression_entry_one_per_contact: recorded already, for this request or another.
          if (alreadyRecorded(error)) continue;
          throw error;
        }
      }
    },
  };
}

const alreadyRecorded = (error: unknown): boolean =>
  (error instanceof MongoServerError && error.code === 11000) ||
  (error instanceof NotificationError &&
    error.rules.some((rule) => rule.startsWith('suppression_entry_one_per')));
