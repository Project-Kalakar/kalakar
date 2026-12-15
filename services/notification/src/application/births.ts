import { NotificationQueued, type Envelope, type Topic } from '@kalakar/events';
import { newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { MongoServerError, type ClientSession, type Db } from '@kalakar/mongo';
import { writeMongoOutbox } from '@kalakar/outbox';
import { NotificationError } from '../domain/errors.js';
import { ruleAt, templateAt } from './rules.js';
import {
  collections,
  dedupKeyOf,
  named,
  nowOf,
  type CategoryRule,
  type Locale,
  type NotificationDeps,
  type NotificationDocument,
  type RecipientKind,
  type RuleVersionDocument,
} from './store.js';

/** Who is told, by the vault's handle for them (decision 0084). */
export interface Recipient {
  readonly principalId: string;
  readonly kind: RecipientKind;
}

/**
 * What one consumed event asks to be said: a template key (DM-16 §08's names), the people, and the
 * values it can offer. A template chooses which of them it shows; each is an identifier, an amount
 * in paise named `…_minor`, a date named `…_date`, or a reason code (DM-16 N21 to N25).
 */
export interface Telling {
  readonly templateKey: string;
  readonly recipients: readonly Recipient[];
  readonly available: Readonly<Record<string, string>>;
}

/** Why a recipient was told nothing: names only, for the host's log. */
export type NotTold =
  'no_rule_version' | 'no_template' | 'no_category' | 'parameter_missing' | 'no_consent';

export type Birth =
  | { readonly kind: 'born'; readonly document: NotificationDocument }
  | { readonly kind: 'not_told'; readonly why: NotTold };

const DEFAULT_TIMEZONE = 'Asia/Kolkata';
const ACTOR = 'system:notification.dispatcher';

/**
 * Who a person's messages are in until they say otherwise (decision 0084): Hindi for a maker,
 * English for everyone else, in India's time.
 */
export const defaultLocale = (kind: RecipientKind): Locale =>
  kind === 'artisan' ? 'hi_IN' : 'en_IN';

/** The minute of the day where the person is: quiet hours are theirs, never India's (DM-16 R07). */
export function minuteOfDay(at: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return hour * 60 + minute;
}

/** When quiet hours that hold `at` end, or null if `at` is not in them. */
export function quietUntil(
  quiet: { readonly start_minute: number; readonly end_minute: number } | undefined,
  at: Date,
  timezone: string,
): Date | null {
  if (quiet === undefined) return null;
  const m = minuteOfDay(at, timezone);
  const { start_minute: start, end_minute: end } = quiet;
  const inside = start < end ? m >= start && m < end : m >= start || m < end;
  if (!inside) return null;
  const minutes = (end - m + 1440) % 1440;
  const wholeMinute = Math.floor(at.getTime() / 60_000) * 60_000;
  return new Date(wholeMinute + minutes * 60_000);
}

/**
 * Works out, for one recipient, the notification DM-16 §07's matrix gives birth to, or why there is
 * none. Reads only: the write is `tell`'s, in one transaction with its dedup row.
 */
export async function birthOf(
  db: Db,
  envelope: Envelope,
  telling: Telling,
  recipient: Recipient,
  now: Date,
  session: ClientSession,
): Promise<Birth> {
  const synthetic = envelope.is_synthetic;
  const rule = await ruleAt(db, now, synthetic, session);
  if (rule === null) return { kind: 'not_told', why: 'no_rule_version' };
  const c = collections(db);
  const preference = await c.preference.findOne({ _id: recipient.principalId }, { session });
  const locale = preference?.locale ?? defaultLocale(recipient.kind);
  const other: Locale = locale === 'en_IN' ? 'hi_IN' : 'en_IN';
  const inApp =
    (await templateAt(db, telling.templateKey, 'in_app', locale, now, synthetic)) ??
    (await templateAt(db, telling.templateKey, 'in_app', other, now, synthetic));
  if (inApp === null) return { kind: 'not_told', why: 'no_template' };
  const category = rule.categories.find((cat) => cat.name === inApp.category);
  if (category === undefined) return { kind: 'not_told', why: 'no_category' };
  const params: { name: string; value: string }[] = [];
  for (const name of inApp.params) {
    const value = telling.available[name];
    if (value === undefined) return { kind: 'not_told', why: 'parameter_missing' };
    params.push({ name, value });
  }
  let consent: { vault_consent_seq: number } | undefined;
  if (category.purpose !== 'transactional') {
    // Lifecycle and marketing go only to someone who said yes (DM-16 N19, I12).
    const mirror = await c.consent.findOne(
      { _id: `${recipient.principalId}.${category.purpose}` },
      { session },
    );
    if (mirror?.decision !== 'granted') return { kind: 'not_told', why: 'no_consent' };
    consent = { vault_consent_seq: mirror.vault_consent_seq };
  }
  const base: NotificationDocument = {
    _id: newUuidV7(now),
    dedup_key: dedupKeyOf(envelope.event_id, recipient.principalId, category.name),
    source_event_id: envelope.event_id,
    source_event_type: envelope.event_type,
    recipient_principal_id: recipient.principalId,
    recipient_kind: recipient.kind,
    category: category.name,
    purpose: category.purpose,
    is_urgent: category.is_urgent,
    rule_version: rule.version,
    ...(consent === undefined ? {} : { consent }),
    in_app: {
      template_key: inApp.template_key,
      template_version: inApp.version,
      locale: inApp.locale,
    },
    params,
    state: 'queued',
    version: 1,
    created_at: now,
    updated_at: now,
    is_synthetic: synthetic,
  };
  return {
    kind: 'born',
    document: await placed(db, base, rule, category, preference, recipient, now, session),
  };
}

/** The first state: opted out, no channel, merged into a throttle's head, held, or queued. */
async function placed(
  db: Db,
  base: NotificationDocument,
  rule: RuleVersionDocument,
  category: CategoryRule,
  preference: { opted_out_categories: string[]; timezone: string } | null,
  recipient: Recipient,
  now: Date,
  session: ClientSession,
): Promise<NotificationDocument> {
  // A transactional category cannot be opted out of, whatever a preference says (DM-16 I15).
  if (category.allows_opt_out && preference?.opted_out_categories.includes(category.name)) {
    return { ...base, state: 'in_app_only', reason_code: 'NOTIFY.OPTED_OUT' };
  }
  const chain = category.chains[recipient.kind] ?? [];
  if (chain.length === 0) {
    return { ...base, state: 'in_app_only', reason_code: 'NOTIFY.NO_EXTERNAL_CHANNEL' };
  }
  const timezone = preference?.timezone ?? DEFAULT_TIMEZONE;
  const quiet = (at: Date) =>
    category.is_urgent ? null : quietUntil(rule.quiet_hours, at, timezone);
  if (category.throttle_window_seconds !== undefined) {
    // "Four sales in an hour is one message" (blueprint §10): the others join the one held.
    const head = await collections(db).notification.findOne(
      { recipient_principal_id: recipient.principalId, category: category.name, state: 'held' },
      { sort: { created_at: 1 }, session },
    );
    if (head !== null) return { ...base, state: 'merged', merged_into: head._id };
    const windowEnd = new Date(now.getTime() + category.throttle_window_seconds * 1000);
    const release = quiet(windowEnd) ?? windowEnd;
    return { ...base, state: 'held', chain, hold: { reason: 'throttle', release_at: release } };
  }
  const release = quiet(now);
  if (release !== null) {
    return { ...base, state: 'held', chain, hold: { reason: 'quiet_hours', release_at: release } };
  }
  return { ...base, state: 'queued', chain };
}

const isDuplicate = (error: unknown, index: string): boolean =>
  (error instanceof MongoServerError && error.code === 11000) ||
  (error instanceof NotificationError && error.rules.includes(index));

/**
 * One consumed event's notifications, its dedup row first, and `NotificationQueued` for each one that
 * will be sent, all in one transaction (DM-00 §23). A redelivery meets the dedup row; a dedup row
 * lost would meet `notification_once_per_event` (DM-16 W05). With nothing to say, nothing is
 * written, and the reasons are returned for the host's log.
 */
export async function tell(
  deps: NotificationDeps,
  group: string,
  topic: Topic,
  envelope: Envelope,
  tellings: readonly Telling[],
): Promise<{ readonly outcome: 'handled' | 'duplicate'; readonly notTold: readonly NotTold[] }> {
  const c = collections(deps.mongo.db);
  if (
    (await c.processed.findOne({ consumer_group: group, event_id: envelope.event_id })) !== null
  ) {
    return { outcome: 'duplicate', notTold: [] };
  }
  const now = nowOf(deps);
  let notTold: NotTold[] = [];
  try {
    return await deps.mongo.transaction(async (session) => {
      notTold = [];
      const born: NotificationDocument[] = [];
      for (const telling of tellings) {
        for (const recipient of telling.recipients) {
          const birth = await birthOf(deps.mongo.db, envelope, telling, recipient, now, session);
          if (birth.kind === 'born') born.push(birth.document);
          else notTold.push(birth.why);
        }
      }
      if (born.length === 0) return { outcome: 'handled' as const, notTold };
      await named('processed_event', () =>
        c.processed.insertOne(
          {
            _id: newUuidV7(now),
            consumer_group: group,
            event_id: envelope.event_id,
            topic,
            processed_at: now,
          },
          { session },
        ),
      );
      for (const document of born) {
        await named('notification', () => c.notification.insertOne(document, { session }));
        if (document.state === 'queued' || document.state === 'held') {
          await queuedEvent(deps.mongo.db, session, envelope, document);
        }
      }
      return { outcome: 'handled' as const, notTold };
    });
  } catch (error) {
    if (
      isDuplicate(error, 'processed_event_once') ||
      isDuplicate(error, 'notification_once_per_event')
    ) {
      return { outcome: 'duplicate', notTold: [] };
    }
    throw error;
  }
}

function queuedEvent(
  db: Db,
  session: ClientSession,
  envelope: Envelope,
  document: NotificationDocument,
): Promise<void> {
  return writeMongoOutbox(
    db,
    session,
    NotificationQueued.topic,
    NotificationQueued.create({
      aggregateId: toDisplayId('notif', document._id as Id<'notif'>),
      payload: {
        category: document.category,
        recipient_kind: document.recipient_kind,
        rule_version: document.rule_version,
        held: document.state === 'held',
      },
      context: {
        actor: ACTOR,
        correlationId: envelope.correlation_id,
        causedBy: { event_id: envelope.event_id },
        isSynthetic: document.is_synthetic,
      },
      occurredAt: document.created_at,
    }),
    document.version,
  );
}
