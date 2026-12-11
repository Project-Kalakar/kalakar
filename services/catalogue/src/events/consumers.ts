import type { Topic } from '@kalakar/events';
import {
  ListingUpdated,
  PieceRetired,
  PieceStateChanged,
  PublicProfileChanged,
  type Envelope,
} from '@kalakar/events';
import { fromDisplayId, newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { MongoServerError, type ClientSession } from '@kalakar/mongo';
import type { Consumer } from '@kalakar/outbox';
import { systemAuthority, type Authority, type SystemPrincipal } from '@kalakar/permissions';
import { unpublishWithin } from '../application/listings.js';
import {
  collections,
  listingPayload,
  named,
  writeCatalogueAudit,
  writeCatalogueEvent,
  type CatalogueDeps,
} from '../application/store.js';

const DUPLICATE_KEY = 11000;

/**
 * DM-10 §13: a consumer records an event in `processed_event` only when it writes something, in the
 * same transaction; the piece topic carries every location change in the platform and this service
 * ignores them before dedup is consulted. `decide` says what to do, or null for nothing.
 */
function catalogueConsumer<T>(
  deps: CatalogueDeps,
  spec: {
    readonly group: string;
    readonly topic: Topic;
    readonly eventTypes: readonly string[];
    readonly decide: (envelope: Envelope) => T | null;
    readonly effect: (session: ClientSession, envelope: Envelope, decided: T) => Promise<boolean>;
  },
): Consumer {
  const processed = deps.mongo.db.collection<{
    _id: string;
    consumer_group: string;
    event_id: string;
    topic: string;
    processed_at: Date;
  }>('processed_event');
  return {
    group: spec.group,
    topic: spec.topic,
    eventTypes: spec.eventTypes,
    async handle(envelope): Promise<'handled' | 'duplicate'> {
      const decided = spec.decide(envelope);
      if (decided === null) return 'handled';
      if (
        (await processed.findOne({ consumer_group: spec.group, event_id: envelope.event_id })) !==
        null
      ) {
        return 'duplicate';
      }
      try {
        return await deps.mongo.transaction(async (session): Promise<'handled'> => {
          if (!(await spec.effect(session, envelope, decided))) return 'handled';
          await named('processed_event', () =>
            processed.insertOne(
              {
                _id: newUuidV7(),
                consumer_group: spec.group,
                event_id: envelope.event_id,
                topic: spec.topic,
                processed_at: new Date(),
              },
              { session },
            ),
          );
          return 'handled';
        });
      } catch (error) {
        if (error instanceof MongoServerError && error.code === DUPLICATE_KEY) return 'duplicate';
        throw error;
      }
    },
  };
}

function machine(actor: SystemPrincipal, envelope: Envelope): Authority {
  return systemAuthority(actor, 'catalogue.record', {
    correlationId: envelope.correlation_id,
    causedBy: { event_id: envelope.event_id },
    isSynthetic: envelope.is_synthetic,
  });
}

/**
 * DM-10 §09: the listing of a piece that was retired, rejected or written off is unpublished, with
 * §09's code. A rejected piece is republished after rework through the ordinary path.
 */
export function listingLifecycle(deps: CatalogueDeps): Consumer {
  const c = collections(deps.mongo.db);
  return catalogueConsumer(deps, {
    group: 'catalogue.listing_lifecycle',
    topic: PieceRetired.topic,
    eventTypes: [PieceRetired.eventType, PieceStateChanged.eventType],
    decide: (envelope) => {
      if (envelope.event_type === PieceRetired.eventType) {
        return { piece: PieceRetired.read(envelope).piece_ref, reason: 'LISTING.PIECE_RETIRED' };
      }
      const change = PieceStateChanged.read(envelope);
      if (change.to_state === 'rejected') {
        return { piece: change.piece_ref, reason: 'LISTING.PIECE_REJECTED' };
      }
      if (change.to_state === 'written_off') {
        return { piece: change.piece_ref, reason: 'LISTING.PIECE_WRITTEN_OFF' };
      }
      return null;
    },
    async effect(session, envelope, { piece, reason }) {
      const listing = await c.listing.findOne(
        {
          piece_id: fromDisplayId('piece', piece),
          status: 'published',
          is_synthetic: envelope.is_synthetic,
        },
        { session },
      );
      if (listing === null) return false;
      return unpublishWithin(
        deps,
        session,
        listing,
        reason,
        machine('system:catalogue.listing_lifecycle', envelope),
        new Date(),
      );
    },
  });
}

/**
 * DM-10 §09: when a maker is no longer shown, every listing of theirs is flagged for review, since
 * its copy may name them; an editor rewrites it. The maker block itself is composed at render from
 * the consented projection and goes with it.
 */
export function makerConsent(deps: CatalogueDeps): Consumer {
  const db = deps.mongo.db;
  const c = collections(db);
  return catalogueConsumer(deps, {
    group: 'catalogue.maker_consent',
    topic: PublicProfileChanged.topic,
    eventTypes: [PublicProfileChanged.eventType],
    decide: (envelope) =>
      PublicProfileChanged.read(envelope).public_display_name === null
        ? fromDisplayId('artisan', envelope.aggregate_id)
        : null,
    async effect(session, envelope, artisanId) {
      const found = await c.listing
        .find(
          {
            artisan_id: artisanId,
            is_synthetic: envelope.is_synthetic,
            review_reason_code: { $exists: false },
          },
          { session },
        )
        .toArray();
      const authority = machine('system:catalogue.maker_consent', envelope);
      const at = new Date();
      for (const listing of found) {
        const next = await named('listing', () =>
          c.listing.findOneAndUpdate(
            { _id: listing._id, version: listing.version },
            {
              $set: {
                review_reason_code: 'LISTING.MAKER_CONSENT_WITHDRAWN',
                review_raised_at: at,
                updated_at: at,
              },
              $inc: { version: 1 },
            },
            { session, returnDocument: 'after' },
          ),
        );
        if (next === null) continue;
        const ref = toDisplayId('listing', listing._id as Id<'listing'>);
        if (next.status === 'published') {
          await writeCatalogueEvent(
            db,
            session,
            ListingUpdated.topic,
            ListingUpdated.create({
              aggregateId: ref,
              context: authority.context,
              payload: {
                ...listingPayload(next),
                review_reason_code: 'LISTING.MAKER_CONSENT_WITHDRAWN',
              },
            }),
            next.version,
          );
        }
        await writeCatalogueAudit(db, session, {
          ...authority,
          entityType: 'listing',
          entityId: ref,
          action: 'review_flagged',
          change: {
            kind: 'update',
            before: { review_reason_code: null },
            after: { review_reason_code: 'LISTING.MAKER_CONSENT_WITHDRAWN' },
          },
        });
      }
      return found.length > 0;
    },
  });
}
