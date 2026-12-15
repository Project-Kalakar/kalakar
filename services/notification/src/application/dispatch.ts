import { NotificationFailed, NotificationSent } from '@kalakar/events';
import { newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { MongoServerError, type ClientSession, type Db } from '@kalakar/mongo';
import { writeMongoOutbox } from '@kalakar/outbox';
import type { Personal } from '@kalakar/privacy';
import { NotificationError } from '../domain/errors.js';
import { contactKindOf, type ChannelProvider, type ContactReader } from './ports.js';
import { render, templateAt } from './rules.js';
import {
  OPS_FLAG_AFTER_MS,
  SMS_AFTER_MS,
  collections,
  named,
  nowOf,
  sendKeyOf,
  type AttemptDocument,
  type AttemptFailure,
  type AttemptState,
  type Channel,
  type NotificationDeps,
  type NotificationDocument,
} from './store.js';

export interface DispatchDeps extends NotificationDeps {
  /** The providers that exist. None does yet (tasks 2.33 to 2.35): a channel without one is skipped. */
  readonly providers: Partial<Record<Channel, ChannelProvider>>;
  /** The vault's read for a send (R-0009). Absent, no channel can be tried. */
  readonly contacts?: ContactReader;
  /** Something a person should look at: names and counts, never a value. */
  readonly alarm?: (event: string, fields: Readonly<Record<string, string | number>>) => void;
}

const ACTOR = 'system:notification.dispatcher';
/** How long a send that may have gone waits before it is tried again under its key. */
const RETRY_AFTER_MS = 60_000;
const RETRY_AT_MOST_MS = 300_000;
const BATCH = 100;

type SendOutcome = AttemptState | 'unavailable' | 'deferred' | 'consent_withdrawn';

const notifRef = (id: string) => toDisplayId('notif', id as Id<'notif'>);

/**
 * One turn of the dispatcher (DM-16 §07): held messages whose time came and queued ones start their
 * chain; every started chain is taken a step on; one that reached its hour with nothing delivered
 * is escalated with `NotificationFailed`. Running it twice at once is harmless: every edge is a
 * conditional update on the state and version it read (W07). One message the database refuses is
 * reported and left; it never stops the others.
 */
export async function dispatch(deps: DispatchDeps): Promise<void> {
  const c = collections(deps.mongo.db);
  const now = nowOf(deps);
  // Nothing is moved to before it was made: a clock behind its writer's waits to catch up.
  const waiting = await c.notification
    .find({
      created_at: { $lte: now },
      $or: [{ state: 'queued' }, { state: 'held', 'hold.release_at': { $lte: now } }],
    })
    .sort({ created_at: 1 })
    .limit(BATCH)
    .toArray();
  for (const n of waiting) await alone(deps, n, () => start(deps, n, now));
  const started = await c.notification
    .find({ state: 'dispatching', updated_at: { $lte: now } })
    .sort({ chain_started_at: 1 })
    .limit(BATCH)
    .toArray();
  for (const n of started) await alone(deps, n, () => step(deps, n));
}

/** One notification's turn: a refusal is the host's to see, by its clause, and the rest go on. */
async function alone(
  deps: DispatchDeps,
  n: NotificationDocument,
  work: () => Promise<void>,
): Promise<void> {
  try {
    await work();
  } catch (error) {
    if (!(error instanceof NotificationError)) throw error;
    deps.alarm?.('notification-dispatch-refused', {
      state: n.state,
      rules: error.rules.join(',') || error.code,
    });
  }
}

/** queued or held → dispatching: the chain's start, and blueprint §10's two due times from it. */
async function start(deps: DispatchDeps, n: NotificationDocument, now: Date): Promise<void> {
  const chain = n.chain ?? [];
  await named('notification', () =>
    collections(deps.mongo.db).notification.updateOne(
      { _id: n._id, state: n.state, version: n.version },
      {
        $set: {
          state: 'dispatching',
          chain_started_at: now,
          ops_flag_due_at: new Date(now.getTime() + OPS_FLAG_AFTER_MS),
          ...(chain[0] === 'whatsapp'
            ? { sms_due_at: new Date(now.getTime() + SMS_AFTER_MS) }
            : {}),
          version: n.version + 1,
          updated_at: now,
        },
        $unset: { hold: '' },
      },
    ),
  );
}

/**
 * Takes one started chain a step on. The first channel goes at once; after WhatsApp, the SMS goes at
 * the tenth minute whatever WhatsApp's state (DM-16 §08: "never silently dropped" outranks "never
 * twice"); after any other channel, the next goes once it has definitely failed or cannot be tried.
 */
async function step(deps: DispatchDeps, read: NotificationDocument): Promise<void> {
  const c = collections(deps.mongo.db);
  const now = nowOf(deps);
  const chain = read.chain ?? [];
  const attempts = await c.attempt.find({ notification_id: read._id }).toArray();
  const delivered = attempts.find((a) => a.state === 'delivered');
  if (delivered !== undefined) {
    await deliver(deps, read, delivered.channel, delivered.delivered_at ?? now);
    return;
  }
  if (read.ops_flag_due_at !== undefined && now >= read.ops_flag_due_at) {
    await escalate(deps, read, attempts, now);
    return;
  }
  const settled: boolean[] = [];
  for (const [i, channel] of chain.entries()) {
    if (i === 1 && chain[0] === 'whatsapp') {
      if (read.sms_due_at === undefined || now < read.sms_due_at) break;
    } else if (i > 0 && settled[i - 1] !== true) break;
    const existing = attempts.find((a) => a.channel === channel);
    let outcome: SendOutcome;
    if (existing === undefined) outcome = await send(deps, read, channel);
    else if (existing.state === 'sending' && (existing.next_try_at ?? now) <= now) {
      outcome = await retry(deps, read, existing);
    } else outcome = existing.state;
    if (outcome === 'consent_withdrawn') return;
    settled[i] = outcome === 'failed' || outcome === 'unavailable';
  }
}

/** The words for this channel, in the notification's locale, rendered; null if there are none. */
async function wordsFor(
  db: Db,
  n: NotificationDocument,
  channel: Channel,
  now: Date,
): Promise<{ text: string; version: number } | null> {
  const template = await templateAt(
    db,
    n.in_app.template_key,
    channel,
    n.in_app.locale,
    now,
    n.is_synthetic,
  );
  if (template?.category !== n.category) return null;
  const text = render(template.body, n.params);
  return text === null ? null : { text, version: template.version };
}

/** Lifecycle and marketing are re-read against the mirror before every send (DM-16 §12, I12). */
async function stillConsented(db: Db, n: NotificationDocument): Promise<boolean> {
  if (n.purpose === 'transactional') return true;
  const mirror = await collections(db).consent.findOne({
    _id: `${n.recipient_principal_id}.${n.purpose}`,
  });
  return (
    mirror?.decision === 'granted' &&
    mirror.vault_consent_seq >= (n.consent?.vault_consent_seq ?? Number.POSITIVE_INFINITY)
  );
}

type Reached =
  | { readonly kind: 'value'; readonly value: Personal }
  | { readonly kind: 'failed'; readonly code: AttemptFailure }
  | { readonly kind: 'deferred' };

/**
 * The contact point for one send, and the suppression check on it (DM-16 §06): suppression blocks
 * lifecycle and marketing only; a receipt is owed to whoever bought. The digest is checked and
 * dropped; the value is held only for the call.
 */
async function reach(
  deps: DispatchDeps,
  n: NotificationDocument,
  channel: Channel,
): Promise<Reached | null> {
  if (deps.contacts === undefined) return null;
  const kind = contactKindOf(channel);
  let contact;
  try {
    contact = await deps.contacts.read({
      principalId: n.recipient_principal_id,
      kind,
      notification: notifRef(n._id),
      isSynthetic: n.is_synthetic,
    });
  } catch {
    deps.alarm?.('notification-contact-unreachable', { channel });
    return { kind: 'deferred' };
  }
  if (contact.kind === 'withheld') return { kind: 'failed', code: 'NOTIFY.CONTACT_WITHHELD' };
  if (n.purpose !== 'transactional') {
    const suppressed = await collections(deps.mongo.db).suppression.findOne({
      contact_kind: kind,
      digest: contact.digest.toString('hex'),
    });
    if (suppressed !== null) return { kind: 'failed', code: 'NOTIFY.SUPPRESSED' };
  }
  return { kind: 'value', value: contact.value };
}

/** A first send on a channel: its attempt, under the derived send key, then the provider's answer. */
async function send(
  deps: DispatchDeps,
  n: NotificationDocument,
  channel: Channel,
): Promise<SendOutcome> {
  const db = deps.mongo.db;
  const now = nowOf(deps);
  const provider = deps.providers[channel];
  const words = provider === undefined ? null : await wordsFor(db, n, channel, now);
  if (provider === undefined || words === null) {
    if (provider !== undefined) deps.alarm?.('notification-no-words', { channel });
    return 'unavailable';
  }
  if (!(await stillConsented(db, n))) return 'consent_withdrawn';
  const reached = await reach(deps, n, channel);
  if (reached === null) return 'unavailable';
  if (reached.kind === 'deferred') return 'deferred';
  const attempt: AttemptDocument = {
    _id: newUuidV7(now),
    notification_id: n._id,
    channel,
    purpose: n.purpose,
    template_key: n.in_app.template_key,
    template_version: words.version,
    locale: n.in_app.locale,
    send_key: sendKeyOf(n._id, channel, n.in_app.template_key, words.version),
    state: 'sending',
    tries: 1,
    // Recorded true only where it was checked: every lifecycle or marketing send (DM-16 A14).
    suppression_checked: n.purpose !== 'transactional',
    version: 1,
    created_at: now,
    updated_at: now,
  };
  try {
    await named('delivery_attempt', () => collections(db).attempt.insertOne(attempt));
  } catch (error) {
    // Another dispatcher made it first: its key is this key (DM-16 A27). Its state stands.
    if (isDuplicate(error)) return 'sending';
    throw error;
  }
  if (reached.kind === 'failed') return fail(deps, attempt, reached.code);
  return offer(deps, n, attempt, provider, words.text, reached.value);
}

/** A send that may have gone, tried again under the same key: the provider sends once (A28). */
async function retry(
  deps: DispatchDeps,
  n: NotificationDocument,
  attempt: AttemptDocument,
): Promise<SendOutcome> {
  const db = deps.mongo.db;
  const now = nowOf(deps);
  const provider = deps.providers[attempt.channel];
  const template = await collections(db).template.findOne({
    template_key: attempt.template_key,
    channel: attempt.channel,
    locale: attempt.locale,
    version: attempt.template_version,
  });
  const text = template?.body === undefined ? null : render(template.body, n.params);
  if (provider === undefined || text === null) return 'sending';
  if (!(await stillConsented(db, n))) return 'consent_withdrawn';
  const reached = await reach(deps, n, attempt.channel);
  if (reached === null || reached.kind === 'deferred') return 'sending';
  const tried = await move(db, attempt, { tries: attempt.tries + 1 }, now, ['next_try_at']);
  if (tried === null) return 'sending';
  if (reached.kind === 'failed') return fail(deps, tried, reached.code);
  return offer(deps, n, tried, provider, text, reached.value);
}

async function offer(
  deps: DispatchDeps,
  n: NotificationDocument,
  attempt: AttemptDocument,
  provider: ChannelProvider,
  text: string,
  to: Personal,
): Promise<SendOutcome> {
  const db = deps.mongo.db;
  let answer;
  try {
    answer = await provider.send({
      sendKey: attempt.send_key,
      to,
      templateKey: attempt.template_key,
      templateVersion: attempt.template_version,
      locale: attempt.locale,
      text,
      params: n.params,
      isSynthetic: n.is_synthetic,
    });
  } catch {
    answer = { kind: 'transient' } as const;
  }
  const now = nowOf(deps);
  if (answer.kind === 'accepted') {
    const accepted = await move(
      db,
      attempt,
      { state: 'accepted', provider_message_id: answer.providerMessageId, accepted_at: now },
      now,
      ['next_try_at'],
    );
    return accepted === null ? 'sending' : 'accepted';
  }
  if (answer.kind === 'refused') return fail(deps, attempt, answer.code);
  const wait = Math.min(RETRY_AFTER_MS * attempt.tries, RETRY_AT_MOST_MS);
  await move(db, attempt, { next_try_at: new Date(now.getTime() + wait) }, now);
  return 'sending';
}

async function fail(
  deps: DispatchDeps,
  attempt: AttemptDocument,
  code: AttemptFailure,
): Promise<SendOutcome> {
  const now = nowOf(deps);
  const failed = await move(
    deps.mongo.db,
    attempt,
    { state: 'failed', failed_at: now, reason_code: code },
    now,
    ['next_try_at'],
  );
  return failed === null ? 'sending' : 'failed';
}

/** One edge of an attempt: a conditional update on the state and version it was read at. */
async function move(
  db: Db,
  attempt: AttemptDocument,
  set: Partial<AttemptDocument>,
  now: Date,
  unset: readonly (keyof AttemptDocument)[] = [],
): Promise<AttemptDocument | null> {
  const next = { ...set, version: attempt.version + 1, updated_at: now };
  const result = await named('delivery_attempt', () =>
    collections(db).attempt.updateOne(
      { _id: attempt._id, state: attempt.state, version: attempt.version },
      {
        $set: next,
        ...(unset.length === 0 ? {} : { $unset: Object.fromEntries(unset.map((f) => [f, ''])) }),
      },
    ),
  );
  if (result.matchedCount === 0) return null;
  const gone = new Set<string>(unset);
  return Object.fromEntries(
    Object.entries({ ...attempt, ...next }).filter(([field]) => !gone.has(field)),
  ) as unknown as AttemptDocument;
}

/** dispatching → delivered, with `NotificationSent`, in one transaction. */
async function deliver(
  deps: NotificationDeps,
  n: NotificationDocument,
  channel: Channel,
  at: Date,
): Promise<void> {
  const deliveredAt =
    n.chain_started_at !== undefined && at < n.chain_started_at ? n.chain_started_at : at;
  await deps.mongo.transaction(async (session) => {
    const moved = await named('notification', () =>
      collections(deps.mongo.db).notification.updateOne(
        { _id: n._id, state: 'dispatching', version: n.version },
        {
          $set: {
            state: 'delivered',
            delivered_channel: channel,
            delivered_at: deliveredAt,
            version: n.version + 1,
            updated_at: nowOf(deps),
          },
        },
        { session },
      ),
    );
    if (moved.matchedCount === 0) return;
    await outcome(deps.mongo.db, session, n, n.version + 1, {
      kind: 'sent',
      channel,
    });
  });
}

/**
 * dispatching → escalated at the hour, with `NotificationFailed`: blueprint §10's ops flag. Never
 * before the hour, and never for one that a channel delivered (DM-16 N47, I14).
 */
async function escalate(
  deps: DispatchDeps,
  n: NotificationDocument,
  attempts: readonly AttemptDocument[],
  now: Date,
): Promise<void> {
  const chain = n.chain ?? [];
  const tried = chain.filter((ch) => attempts.some((a) => a.channel === ch));
  await deps.mongo.transaction(async (session) => {
    const moved = await named('notification', () =>
      collections(deps.mongo.db).notification.updateOne(
        { _id: n._id, state: 'dispatching', version: n.version },
        {
          $set: {
            state: 'escalated',
            ops_flagged_at: now,
            reason_code: 'NOTIFY.CHAIN_EXHAUSTED',
            version: n.version + 1,
            updated_at: now,
          },
        },
        { session },
      ),
    );
    if (moved.matchedCount === 0) return;
    await outcome(deps.mongo.db, session, n, n.version + 1, { kind: 'failed', tried });
  });
  deps.alarm?.('notification-escalated', { category: n.category, channels_tried: tried.length });
}

function outcome(
  db: Db,
  session: ClientSession,
  n: NotificationDocument,
  version: number,
  what: { kind: 'sent'; channel: Channel } | { kind: 'failed'; tried: readonly Channel[] },
): Promise<void> {
  const context = {
    actor: ACTOR,
    correlationId: toDisplayId('req', newUuidV7() as Id<'req'>),
    isSynthetic: n.is_synthetic,
  };
  const aggregateId = notifRef(n._id);
  const draft =
    what.kind === 'sent'
      ? NotificationSent.create({
          aggregateId,
          payload: {
            category: n.category,
            recipient_kind: n.recipient_kind,
            channel: what.channel,
          },
          context,
        })
      : NotificationFailed.create({
          aggregateId,
          payload: {
            category: n.category,
            recipient_kind: n.recipient_kind,
            channels_tried: [...what.tried],
            reason_code: 'NOTIFY.CHAIN_EXHAUSTED',
          },
          context,
        });
  return writeMongoOutbox(db, session, NotificationSent.topic, draft, version);
}

const isDuplicate = (error: unknown): boolean =>
  (error instanceof MongoServerError && error.code === 11000) ||
  (error instanceof NotificationError && error.rules.includes('delivery_attempt_once_per_send'));

/**
 * A provider's receipt for an accepted send (tasks 2.33 to 2.35 will call it from their webhooks):
 * delivered moves the notification to delivered, if it is still dispatching; failed lets the next
 * channel go. A receipt for an unknown message, or one already recorded, changes nothing.
 */
export async function receipt(
  deps: NotificationDeps,
  input: {
    readonly channel: Channel;
    readonly providerMessageId: string;
    readonly outcome:
      | { readonly kind: 'delivered'; readonly at: Date }
      | {
          readonly kind: 'failed';
          readonly code: Extract<
            AttemptFailure,
            'NOTIFY.UNDELIVERABLE' | 'NOTIFY.PROVIDER_REJECTED'
          >;
        };
  },
): Promise<void> {
  const db = deps.mongo.db;
  const c = collections(db);
  const now = nowOf(deps);
  const attempt = await c.attempt.findOne({
    channel: input.channel,
    provider_message_id: input.providerMessageId,
  });
  if (attempt?.state !== 'accepted') return;
  if (input.outcome.kind === 'failed') {
    await move(
      db,
      attempt,
      { state: 'failed', failed_at: now, reason_code: input.outcome.code },
      now,
    );
    return;
  }
  const acceptedAt = attempt.accepted_at ?? now;
  const at = input.outcome.at < acceptedAt ? acceptedAt : input.outcome.at;
  const moved = await move(db, attempt, { state: 'delivered', delivered_at: at }, now);
  if (moved === null) return;
  const n = await c.notification.findOne({ _id: attempt.notification_id });
  if (n?.state === 'dispatching') await deliver(deps, n, attempt.channel, at);
}
