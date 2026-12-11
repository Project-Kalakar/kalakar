import { writeAudit } from '@kalakar/audit';
import type { Pool } from '@kalakar/db';
import { VerificationReferenceMinted } from '@kalakar/events';
import { fromDisplayId } from '@kalakar/ids';
import { consumer, type Consumer } from '@kalakar/outbox';
import { systemAuthority } from '@kalakar/permissions';
import { FORM, SERVICE } from '../application/deps.js';
import { PieceError } from '../domain/errors.js';

/**
 * DM-06 §07: Provenance minted the piece's verification reference, so the piece keeps a copy. It is
 * set once, by this consumer, and the schema refuses any later change. A piece Provenance names but
 * this service does not hold, or a second, different reference, is a fault and is not acknowledged.
 */
export function verificationReference(pool: Pool): Consumer {
  return consumer({
    group: 'piece.verification_ref',
    topic: VerificationReferenceMinted.topic,
    eventTypes: [VerificationReferenceMinted.eventType],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      const minted = VerificationReferenceMinted.read(envelope);
      const pieceId = fromDisplayId('piece', minted.piece_ref);
      const { rows } = await tx.query<{ verification_ref: string | null }>(
        'SELECT verification_ref FROM app.piece WHERE piece_id = $1 FOR UPDATE',
        [pieceId],
      );
      const [piece] = rows;
      if (piece === undefined) throw new PieceError('PIECE.UNKNOWN');
      if (piece.verification_ref === minted.verification_ref) return;
      if (piece.verification_ref !== null) throw new PieceError('PIECE.REFERENCE_DIFFERS');
      await tx.query('UPDATE app.piece SET verification_ref = $2 WHERE piece_id = $1', [
        pieceId,
        minted.verification_ref,
      ]);
      await writeAudit(tx, FORM, {
        ...systemAuthority('system:piece.recorder', 'piece.record', {
          correlationId: envelope.correlation_id,
          causedBy: { event_id: envelope.event_id },
          isSynthetic: envelope.is_synthetic,
        }),
        serviceId: SERVICE,
        entityType: 'piece',
        entityId: minted.piece_ref,
        action: 'reference_set',
        // The reference itself is on the piece; twelve base-32 symbols can run to ten digits,
        // which an audit diff refuses as a phone number.
        change: { kind: 'command' },
      });
    },
  });
}
