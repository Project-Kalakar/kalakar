import { writeAudit } from '@kalakar/audit';
import type { Pool } from '@kalakar/db';
import { PieceRetired, PieceStateChanged } from '@kalakar/events';
import { fromDisplayId } from '@kalakar/ids';
import { consumer, type Consumer } from '@kalakar/outbox';
import { systemAuthority } from '@kalakar/permissions';
import { FORM, SERVICE } from '../application/deps.js';

/** DM-06 §03's states an object does not travel in: rejected or lost. Retirement is its own event. */
const STOPPED: readonly string[] = ['rejected', 'written_off'];

/**
 * DM-08 §12: a piece retired, rejected or lost between being put on a batch and the batch's seal must
 * not travel, so its line goes. A sealed manifest is evidence and stays as it was.
 */
export function stoppedPieces(pool: Pool): Consumer {
  return consumer({
    group: 'logistics.piece_projection',
    topic: PieceRetired.topic,
    eventTypes: [PieceRetired.eventType, PieceStateChanged.eventType],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      const stops =
        envelope.event_type === PieceRetired.eventType ||
        STOPPED.includes(PieceStateChanged.read(envelope).to_state);
      if (!stops) return;
      const { rows } = await tx.query<{ batch_ref: string; line: string }>(
        `SELECT b.batch_ref, m.manifest_line_id AS line
           FROM app.batch b JOIN app.manifest_line m USING (batch_id)
          WHERE m.piece_id = $1 AND b.state IN ('draft', 'open')
          ORDER BY b.batch_id FOR UPDATE OF b`,
        [fromDisplayId('piece', envelope.aggregate_id)],
      );
      for (const { batch_ref: batch, line } of rows) {
        const { rowCount } = await tx.query(
          'DELETE FROM app.manifest_line WHERE manifest_line_id = $1',
          [line],
        );
        if (rowCount !== 1) continue;
        await writeAudit(tx, FORM, {
          ...systemAuthority('system:logistics.recorder', 'batch.record', {
            correlationId: envelope.correlation_id,
            causedBy: { event_id: envelope.event_id },
            isSynthetic: envelope.is_synthetic,
          }),
          serviceId: SERVICE,
          entityType: 'batch',
          entityId: batch,
          action: 'line_removed',
          change: { kind: 'delete', before: { line_id: line, piece_id: envelope.aggregate_id } },
        });
      }
    },
  });
}
