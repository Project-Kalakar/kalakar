import { paymentTellings } from './payment.js';
import type { PaymentRecipient, PieceTravelContract } from '@kalakar/contracts';
import {
  ArtisanStatusChanged,
  BatchSealed,
  ConsentRecorded,
  ConsentWithdrawn,
  DamageRecorded,
  DiscrepancyRaised,
  MfaEnrolled,
  InvoiceIssued,
  PaymentFailed,
  RefundCompleted,
  PayoutReleased,
  PayoutScheduled,
  QCFailed,
  UserRegistered,
  type Envelope,
  type Topic,
} from '@kalakar/events';
import { fromDisplayId, isDisplayId, newUuidV7, type Uuid } from '@kalakar/ids';
import { MongoServerError } from '@kalakar/mongo';
import type { Consumer } from '@kalakar/outbox';
import type { Subject, VaultContract } from '@kalakar/privacy';
import {
  defaultLocale,
  tell,
  type NotTold,
  type Recipient,
  type Telling,
} from '../application/births.js';
import { collections, named, nowOf, type NotificationDeps } from '../application/store.js';
import { NotificationError } from '../domain/errors.js';

export interface ConsumerDeps extends NotificationDeps {
  readonly vault: () => VaultContract;
  /** SVC-03's read of a piece's maker (decision 0084). */
  readonly pieces: () => PieceTravelContract;
  readonly alarm?: (event: string, fields: Readonly<Record<string, string | number>>) => void;
}

const ACCOUNT_KINDS: readonly Subject['type'][] = ['staff', 'buyer', 'corporate_contact'];

/** India's calendar day of an instant: a parameter named `…_date` (DM-16 N25). */
const indiaDate = (instant: string | Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(instant));

/** The vault's handle for the person a service knows by its own ID. */
async function recipient(
  deps: ConsumerDeps,
  types: readonly Subject['type'][],
  ref: string,
): Promise<Recipient | null> {
  const found = await deps.vault().principalOf(types, ref as Uuid);
  return found === null ? null : { principalId: found.principalId, kind: found.type };
}

const maker = (deps: ConsumerDeps, artisanRef: string) =>
  isDisplayId('artisan', artisanRef)
    ? recipient(deps, ['artisan'], fromDisplayId('artisan', artisanRef))
    : Promise.resolve(null);

/** The makers of these pieces, each once, by SVC-03's record of who made what. */
async function makersOf(deps: ConsumerDeps, pieces: readonly string[]): Promise<Recipient[]> {
  const found = await deps.pieces().pieces([...new Set(pieces)]);
  const artisans = [...new Set(found.map((p) => p.artisan))];
  const people = await Promise.all(artisans.map((a) => maker(deps, a)));
  return people.filter((p): p is Recipient => p !== null);
}

/**
 * A consumer that turns an event into what it asks to be said (DM-16 §08). `tellings` reads other
 * services outside any transaction; `tell` writes the notifications with the dedup row. Nothing is
 * written for an event that says nothing to anyone.
 */
function tellingConsumer(
  deps: ConsumerDeps,
  spec: {
    readonly group: string;
    readonly topic: Topic;
    readonly eventTypes: readonly string[];
    readonly tellings: (envelope: Envelope) => Promise<readonly Telling[]>;
  },
): Consumer {
  return {
    group: spec.group,
    topic: spec.topic,
    eventTypes: spec.eventTypes,
    async handle(envelope) {
      const tellings = (await spec.tellings(envelope)).filter((t) => t.recipients.length > 0);
      if (tellings.length === 0) return 'handled';
      const { outcome, notTold } = await tell(deps, spec.group, spec.topic, envelope, tellings);
      report(deps, envelope, notTold);
      return outcome;
    },
  };
}

/** Why nobody was told: a person should look, unless no rule version exists yet (DM-16 §04). */
function report(deps: ConsumerDeps, envelope: Envelope, notTold: readonly NotTold[]): void {
  const counts = new Map<NotTold, number>();
  for (const why of notTold) counts.set(why, (counts.get(why) ?? 0) + 1);
  for (const [why, count] of counts) {
    deps.alarm?.('notification-not-told', { event_type: envelope.event_type, why, count });
  }
}

/** DM-01 §13 and DM-16 §06: the vault's decisions on the two refusable purposes, newest first. */
export function consentMirror(deps: NotificationDeps): Consumer {
  const group = 'notification.consent';
  const c = collections(deps.mongo.db);
  return {
    group,
    topic: ConsentRecorded.topic,
    eventTypes: [ConsentRecorded.eventType, ConsentWithdrawn.eventType],
    async handle(envelope) {
      const withdrawn = envelope.event_type === ConsentWithdrawn.eventType;
      const payload = (withdrawn ? ConsentWithdrawn : ConsentRecorded).read(envelope);
      const purpose = payload.purpose_code;
      if (purpose !== 'lifecycle' && purpose !== 'marketing') return 'handled';
      if (
        (await c.processed.findOne({ consumer_group: group, event_id: envelope.event_id })) !== null
      ) {
        return 'duplicate';
      }
      const now = nowOf(deps);
      try {
        return await deps.mongo.transaction(async (session): Promise<'handled'> => {
          await named('processed_event', () =>
            c.processed.insertOne(
              {
                _id: newUuidV7(now),
                consumer_group: group,
                event_id: envelope.event_id,
                topic: ConsentRecorded.topic,
                processed_at: now,
              },
              { session },
            ),
          );
          const key = `${payload.principal_id}.${purpose}`;
          const before = await c.consent.findOne({ _id: key }, { session });
          // Newest sequence wins (DM-16 R21 to R23): an older event, late, changes nothing.
          if (before !== null && before.vault_consent_seq >= payload.consent_seq) return 'handled';
          await named('consent_mirror', () =>
            c.consent.replaceOne(
              { _id: key, vault_consent_seq: { $lt: payload.consent_seq } },
              {
                principal_id: payload.principal_id,
                purpose,
                decision: withdrawn ? 'withdrawn' : 'granted',
                vault_consent_seq: payload.consent_seq,
                notice_version: payload.notice_version,
                source_event_id: envelope.event_id,
                updated_at: now,
              },
              { upsert: true, session },
            ),
          );
          return 'handled';
        });
      } catch (error) {
        if (duplicate(error)) return 'duplicate';
        throw error;
      }
    },
  };
}

/**
 * DM-02 §13: a person's choices begin at registration (DM-16 T-16.03), in the language and time of
 * decision 0084 until they choose; and a second factor enrolled is told to its owner.
 */
export function userEvents(deps: ConsumerDeps): Consumer {
  const group = 'notification.user';
  const c = collections(deps.mongo.db);
  const told = tellingConsumer(deps, {
    group,
    topic: MfaEnrolled.topic,
    eventTypes: [MfaEnrolled.eventType],
    async tellings(envelope) {
      const { user_id } = MfaEnrolled.read(envelope);
      const who = await recipient(deps, ACCOUNT_KINDS, user_id);
      return [
        {
          templateKey: 'identity.mfa_enrolled',
          recipients: who === null ? [] : [who],
          available: { user: envelope.aggregate_id },
        },
      ];
    },
  });
  return {
    group,
    topic: UserRegistered.topic,
    eventTypes: [UserRegistered.eventType, MfaEnrolled.eventType],
    async handle(envelope) {
      if (envelope.event_type === MfaEnrolled.eventType) return told.handle(envelope);
      const { user_id, user_kind } = UserRegistered.read(envelope);
      if (user_kind === 'system') return 'handled';
      const who = await recipient(deps, [user_kind], user_id);
      if (who === null) {
        deps.alarm?.('notification-unknown-person', { event_type: envelope.event_type });
        return 'handled';
      }
      if (
        (await c.processed.findOne({ consumer_group: group, event_id: envelope.event_id })) !== null
      ) {
        return 'duplicate';
      }
      const now = nowOf(deps);
      try {
        return await deps.mongo.transaction(async (session): Promise<'handled'> => {
          await named('processed_event', () =>
            c.processed.insertOne(
              {
                _id: newUuidV7(now),
                consumer_group: group,
                event_id: envelope.event_id,
                topic: UserRegistered.topic,
                processed_at: now,
              },
              { session },
            ),
          );
          // One set of choices per person, made once: a later registration of theirs keeps them.
          if ((await c.preference.findOne({ _id: who.principalId }, { session })) !== null) {
            return 'handled';
          }
          await named('channel_preference', () =>
            c.preference.insertOne(
              {
                _id: who.principalId,
                recipient_kind: who.kind,
                locale: defaultLocale(who.kind),
                timezone: 'Asia/Kolkata',
                opted_out_categories: [],
                version: 1,
                updated_at: now,
              },
              { session },
            ),
          );
          return 'handled';
        });
      } catch (error) {
        if (duplicate(error)) return 'duplicate';
        throw error;
      }
    },
  };
}

/** DM-05 §11: a maker is told their standing changed. */
export function artisanEvents(deps: ConsumerDeps): Consumer {
  return tellingConsumer(deps, {
    group: 'notification.artisan',
    topic: ArtisanStatusChanged.topic,
    eventTypes: [ArtisanStatusChanged.eventType],
    async tellings(envelope) {
      const { reason_code } = ArtisanStatusChanged.read(envelope);
      const who = await maker(deps, envelope.aggregate_id);
      return [
        {
          templateKey: 'artisan.status_changed',
          recipients: who === null ? [] : [who],
          available: {
            artisan: envelope.aggregate_id,
            ...(reason_code === null ? {} : { reason: reason_code }),
          },
        },
      ];
    },
  });
}

/**
 * DM-08 §12: each maker with a piece on a sealed batch is told it leaves, once however many pieces
 * they have on it; a discrepancy is told to the person who owns it.
 */
export function batchEvents(deps: ConsumerDeps): Consumer {
  return tellingConsumer(deps, {
    group: 'notification.batch',
    topic: BatchSealed.topic,
    eventTypes: [BatchSealed.eventType, DiscrepancyRaised.eventType],
    async tellings(envelope) {
      if (envelope.event_type === BatchSealed.eventType) {
        const sealed = BatchSealed.read(envelope);
        return [
          {
            templateKey: 'batch.sealed',
            recipients: await makersOf(
              deps,
              sealed.lines.map((l) => l.piece_ref),
            ),
            available: { batch: sealed.batch_ref, departure_date: sealed.departure_date },
          },
        ];
      }
      const raised = DiscrepancyRaised.read(envelope);
      const owner = await recipient(deps, ['staff'], fromDisplayId('user', raised.owner));
      return [
        {
          templateKey: 'batch.discrepancy',
          recipients: owner === null ? [] : [owner],
          available: {
            batch: raised.batch_ref,
            reason: raised.reason_code,
            ...(raised.piece_ref === null ? {} : { piece: raised.piece_ref }),
          },
        },
      ];
    },
  });
}

/**
 * DM-09 §12: a maker is told their piece failed its inspection, with the structured reason the
 * event carries (DM-16 N61), or was found damaged.
 */
export function hubEvents(deps: ConsumerDeps): Consumer {
  return tellingConsumer(deps, {
    group: 'notification.hub',
    topic: QCFailed.topic,
    eventTypes: [QCFailed.eventType, DamageRecorded.eventType],
    async tellings(envelope) {
      if (envelope.event_type === QCFailed.eventType) {
        const failed = QCFailed.read(envelope);
        return [
          {
            templateKey: 'hub.qc_failed',
            recipients: await makersOf(deps, [failed.piece_ref]),
            available: { piece: failed.piece_ref, reason: failed.reason_code },
          },
        ];
      }
      const damage = DamageRecorded.read(envelope);
      return [
        {
          templateKey: 'hub.damage',
          recipients: await makersOf(deps, [damage.piece_ref]),
          available: {
            piece: damage.piece_ref,
            noticed_date: indiaDate(damage.noticed_at),
            ...(damage.batch_ref === null ? {} : { batch: damage.batch_ref }),
          },
        },
      ];
    },
  });
}

/** DM-03 §11 and blueprint F-10: "what sold · exact amount", to the maker paid. */
export function payoutEvents(deps: ConsumerDeps): Consumer {
  return tellingConsumer(deps, {
    group: 'notification.payout',
    topic: PayoutScheduled.topic,
    eventTypes: [PayoutScheduled.eventType, PayoutReleased.eventType],
    async tellings(envelope) {
      if (envelope.event_type === PayoutScheduled.eventType) {
        const scheduled = PayoutScheduled.read(envelope);
        const who = await maker(deps, scheduled.artisan_ref);
        return [
          {
            templateKey: 'payout.scheduled',
            recipients: who === null ? [] : [who],
            available: {
              payout: envelope.aggregate_id,
              piece: scheduled.piece_ref,
              amount_minor: scheduled.amount_minor,
              due_date: scheduled.due_on,
            },
          },
        ];
      }
      const released = PayoutReleased.read(envelope);
      const who = await maker(deps, released.artisan_ref);
      return [
        {
          templateKey: 'payout.released',
          recipients: who === null ? [] : [who],
          available: {
            payout: envelope.aggregate_id,
            piece: released.piece_ref,
            amount_minor: released.net_minor,
            released_date: indiaDate(released.released_at),
          },
        },
      ];
    },
  });
}

export function paymentEvents(
  deps: ConsumerDeps & { readonly orders: () => PaymentRecipient },
): Consumer {
  return tellingConsumer(deps, {
    group: 'notification.payment',
    topic: InvoiceIssued.topic,
    eventTypes: [InvoiceIssued.eventType, PaymentFailed.eventType, RefundCompleted.eventType],
    tellings: (event) => paymentTellings(deps, event),
  });
}

const duplicate = (error: unknown): boolean =>
  (error instanceof MongoServerError && error.code === 11000) ||
  (error instanceof NotificationError &&
    error.rules.some((r) => r === 'processed_event_once' || r === '_id_'));
