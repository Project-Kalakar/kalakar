import { writeAudit } from '@kalakar/audit';
import type { Pool, Tx } from '@kalakar/db';
import {
  ArtisanStatusChanged,
  AssetApproved,
  AssetWithdrawn,
  type Envelope,
} from '@kalakar/events';
import { fromDisplayId, parseDisplayId } from '@kalakar/ids';
import { consumer, type Consumer } from '@kalakar/outbox';
import { systemAuthority, type Authority } from '@kalakar/permissions';
import { FORM, SERVICE } from '../application/deps.js';
import { moveState } from '../application/lifecycle.js';

/** What the recorder acts under: a machine, never elevated (DM-00 §20). */
export function recorderAuthority(envelope: Envelope): Authority {
  return systemAuthority('system:piece.recorder', 'piece.record', {
    correlationId: envelope.correlation_id,
    causedBy: { event_id: envelope.event_id },
    isSynthetic: envelope.is_synthetic,
  });
}

const audit = (tx: Tx, envelope: Envelope, piece: string, action: string) =>
  writeAudit(tx, FORM, {
    ...recorderAuthority(envelope),
    serviceId: SERVICE,
    entityType: 'piece',
    entityId: piece,
    action,
    change: { kind: 'command' },
  });

/**
 * DM-06 §05 (rev. 1.1) and DM-15 §11: the primary photograph a buyer sees must have passed Media's
 * review. An approved `piece_primary` picture becomes the piece's, with the event that approved it;
 * a withdrawal of that picture clears both, and unlists a listed piece in the same transaction,
 * since a listed piece with no approved photograph is refused. Other pictures are acknowledged.
 */
export function primaryPhoto(pool: Pool): Consumer {
  return consumer({
    group: 'piece.primary_photo',
    topic: AssetApproved.topic,
    eventTypes: [AssetApproved.eventType, AssetWithdrawn.eventType],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      const approved = envelope.event_type === AssetApproved.eventType;
      const subject = approved ? AssetApproved.read(envelope) : AssetWithdrawn.read(envelope);
      if (subject.media_kind !== undefined && subject.media_kind !== 'image') return;
      if (subject.usage !== 'piece_primary' || subject.subject_kind !== 'piece') return;
      const asset = parseDisplayId(envelope.aggregate_id).id;
      const { rows } = await tx.query<{
        display_id: string;
        state: string;
        is_synthetic: boolean;
        primary_asset_ref: string | null;
      }>(
        `SELECT display_id, state, is_synthetic, primary_asset_ref FROM app.piece
          WHERE piece_id = $1 FOR UPDATE`,
        [subject.subject_id],
      );
      const [piece] = rows;
      // Media takes a picture for any subject it is given. One of a piece this service never held
      // attaches to nothing, and waiting would not help: a piece is never deleted, so it will not
      // appear later. Holding the event would hold it from every other consumer too.
      if (piece === undefined) return;
      if (piece.is_synthetic !== envelope.is_synthetic) return;
      if (approved) {
        await tx.query(
          `UPDATE app.piece SET primary_asset_ref = $2, primary_asset_approved_id = $2,
                  primary_asset_approval_event_id = $3
            WHERE piece_id = $1`,
          [subject.subject_id, asset, envelope.event_id],
        );
        await audit(tx, envelope, piece.display_id, 'primary_photo_set');
        return;
      }
      // Only the picture the piece shows is taken off it; an older one withdrawn changes nothing.
      if (piece.primary_asset_ref !== asset) return;
      const clear = `, primary_asset_ref = NULL, primary_asset_approved_id = NULL,
        primary_asset_approval_event_id = NULL`;
      const context = recorderAuthority(envelope).context;
      const moved =
        piece.state === 'listed' &&
        (await moveState(
          tx,
          { piece_id: subject.subject_id, display_id: piece.display_id },
          'listed',
          'documented',
          null,
          context,
          clear,
        ));
      if (!moved) {
        await tx.query(
          `UPDATE app.piece SET primary_asset_ref = NULL, primary_asset_approved_id = NULL,
                  primary_asset_approval_event_id = NULL WHERE piece_id = $1`,
          [subject.subject_id],
        );
      }
      await audit(tx, envelope, piece.display_id, 'primary_photo_cleared');
    },
  });
}

/**
 * DM-06 §13: a suspended maker's pieces stop being offered. Each listed piece of theirs is unlisted
 * (listed → documented), through the matrix like any other move; nothing else changes.
 */
export function makerSuspension(pool: Pool): Consumer {
  return consumer({
    group: 'piece.maker_status',
    topic: ArtisanStatusChanged.topic,
    eventTypes: [ArtisanStatusChanged.eventType],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      const { status } = ArtisanStatusChanged.read(envelope);
      if (status !== 'suspended') return;
      const { rows } = await tx.query<{ piece_id: string; display_id: string }>(
        `SELECT piece_id, display_id FROM app.piece
          WHERE artisan_id = $1 AND state = 'listed' AND is_synthetic = $2
          ORDER BY piece_id FOR UPDATE`,
        [fromDisplayId('artisan', envelope.aggregate_id), envelope.is_synthetic],
      );
      const context = recorderAuthority(envelope).context;
      for (const row of rows) {
        if (await moveState(tx, row, 'listed', 'documented', null, context)) {
          await audit(tx, envelope, row.display_id, 'unlisted');
        }
      }
    },
  });
}
