import { writeAudit } from '@kalakar/audit';
import type { Pool } from '@kalakar/db';
import { ListingPublished, ListingUnpublished } from '@kalakar/events';
import { fromDisplayId } from '@kalakar/ids';
import { consumer, type Consumer } from '@kalakar/outbox';
import { FORM, SERVICE } from '../application/deps.js';
import { moveState } from '../application/lifecycle.js';
import { recorderAuthority } from './subjects.js';

interface ListedRow {
  piece_id: string;
  display_id: string;
  craft_id: string;
  state: string;
  is_synthetic: boolean;
  ready: boolean;
}

/**
 * DM-06 §03 and DM-10 §09: Catalogue published or unpublished a piece's page, so the piece is listed
 * (documented or returned → listed, PieceListed) or unlisted (listed → documented). A piece that is no
 * longer documented, or no longer has what a listed piece must, is left as it is: DM-10 says the
 * listing is then unpublished on Catalogue's side, by the piece's own event.
 */
export function listingState(pool: Pool): Consumer {
  return consumer({
    group: 'piece.listing_state',
    topic: ListingPublished.topic,
    eventTypes: [ListingPublished.eventType, ListingUnpublished.eventType],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      const published = envelope.event_type === ListingPublished.eventType;
      const listing = (published ? ListingPublished : ListingUnpublished).read(envelope);
      if (listing.piece_ref === null) return;
      const { rows } = await tx.query<ListedRow>(
        `SELECT piece_id, display_id, craft_id, state, is_synthetic,
                verification_ref IS NOT NULL AND primary_asset_approved_id IS NOT NULL
                  AND shop_price_minor IS NOT NULL AS ready
           FROM app.piece WHERE piece_id = $1 FOR UPDATE`,
        [fromDisplayId('piece', listing.piece_ref)],
      );
      const [piece] = rows;
      if (piece?.is_synthetic !== envelope.is_synthetic) return;
      const authority = recorderAuthority(envelope);
      let moved = false;
      if (
        published &&
        (piece.state === 'documented' || piece.state === 'returned') &&
        piece.ready
      ) {
        moved = await moveState(tx, piece, piece.state, 'listed', null, authority.context);
      }
      if (!published && piece.state === 'listed') {
        moved = await moveState(tx, piece, 'listed', 'documented', null, authority.context);
      }
      if (!moved) return;
      await writeAudit(tx, FORM, {
        ...authority,
        serviceId: SERVICE,
        entityType: 'piece',
        entityId: piece.display_id,
        action: published ? 'listed' : 'delisted',
        change: { kind: 'command' },
      });
    },
  });
}
