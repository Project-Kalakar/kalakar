import { isUuidV7, newUuidV7, parseDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import { z } from 'zod';
import { isTopic, keyPrefixes, type Topic } from './catalogue.js';
import { EventError } from './errors.js';

/** The version of the envelope itself, distinct from any payload's (DM-00 §16). */
export const ENVELOPE_SCHEMA_VERSION = 1;

const TIMESTAMP = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$/;
const timestamp = z
  .string()
  .regex(TIMESTAMP)
  .refine((text) => !Number.isNaN(Date.parse(text)));

/** A person, or a system principal `system:<service>.<job>` (DM-00 §20). Never null. */
export const actorSchema = z
  .string()
  .regex(/^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|system:[a-z_]+\.[a-z_]+)$/);

const envelopeShape = {
  event_id: z.string().refine(isUuidV7),
  event_type: z.string().regex(/^[A-Z][A-Za-z]+$/),
  event_version: z.int().min(1),
  aggregate_type: z.string().regex(/^[a-z][a-z_]*$/),
  aggregate_id: z.string().regex(/^[a-z]+_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
  occurred_at: timestamp,
  recorded_at: timestamp,
  client_occurred_at: timestamp.nullable(),
  observation_confidence: z.enum(['reported', 'confirmed']),
  correlation_id: z.string().regex(/^req_[0-9A-HJKMNP-TV-Z]+$/),
  // The causing event in its display form, which is what DM-17's audit record checks.
  causation_id: z
    .string()
    .regex(/^evt_[0-9A-HJKMNP-TV-Z]+$/)
    .nullable(),
  actor: actorSchema,
  on_behalf_of: z
    .string()
    .regex(/^[a-z]+_[0-7][0-9A-HJKMNP-TV-Z]{25}$/)
    .nullable(),
  is_synthetic: z.boolean(),
  schema_version: z.int().min(1),
  payload: z.record(z.string(), z.unknown()),
};

const strictEnvelope = z.strictObject(envelopeShape);
const readEnvelope = z.looseObject(envelopeShape);

/** The wire envelope in AsyncAPI. Domain definitions supply the payload and event identity. */
export function envelopeJsonSchema() {
  return z.toJSONSchema(strictEnvelope, { io: 'input' });
}

/** The sixteen fields of DM-00 §16. */
export type Envelope = z.infer<typeof strictEnvelope>;

/**
 * An envelope not yet written. `recorded_at` is missing because the database always assigns it
 * (DM-00 §07): the outbox stamps it in the insert.
 */
export type EnvelopeDraft = Omit<Envelope, 'recorded_at'>;

/** Events whose device time is worth keeping, a closed list (DM-00 §07). */
export const FIELD_OBSERVED = [
  'IntakeCaptured',
  // The same fact under the name the hub publishes it by (DM-09 §03).
  'ItemReceived',
  'BatchDispatched',
  'PieceReadyReported',
] as const;
const SKEW_WINDOW_MS = 72 * 60 * 60 * 1000;

/** What the caller knows about who and why. */
export interface EventContext {
  readonly actor: string;
  readonly onBehalfOf?: string;
  readonly correlationId: string;
  /** The event being handled, when this one is its consequence. */
  readonly causedBy?: { readonly event_id: string };
  readonly isSynthetic: boolean;
}

export interface EnvelopeInput {
  readonly topic: Topic;
  readonly eventType: string;
  readonly eventVersion: number;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly occurredAt?: Date;
  /** Only for a field-observed event: the device's own claim. */
  readonly clientOccurredAt?: Date;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly context: EventContext;
}

/** Builds an envelope and checks it against the catalogue. */
export function buildEnvelope(input: EnvelopeInput): EnvelopeDraft {
  checkAgainstCatalogue(input.topic, input.eventType, input.aggregateId);
  const now = new Date();
  const fieldObserved = (FIELD_OBSERVED as readonly string[]).includes(input.eventType);
  if (input.clientOccurredAt !== undefined) {
    if (!fieldObserved) {
      throw new EventError('EVENT.BAD_ENVELOPE', `${input.eventType} is not field-observed`);
    }
    // Refused, never clamped: a clamped timestamp is a fabricated fact (DM-00 §07).
    if (Math.abs(input.clientOccurredAt.getTime() - now.getTime()) > SKEW_WINDOW_MS) {
      throw new EventError('EVENT.SKEW_EXCEEDED', 'TIME.SKEW_EXCEEDED');
    }
  }
  const draft = {
    event_id: newUuidV7(now),
    event_type: input.eventType,
    event_version: input.eventVersion,
    aggregate_type: input.aggregateType,
    aggregate_id: input.aggregateId,
    occurred_at: rfc3339(input.occurredAt ?? now),
    client_occurred_at:
      input.clientOccurredAt === undefined ? null : rfc3339(input.clientOccurredAt),
    observation_confidence: fieldObserved ? ('reported' as const) : ('confirmed' as const),
    correlation_id: input.context.correlationId,
    causation_id:
      input.context.causedBy === undefined ? null : eventRef(input.context.causedBy.event_id),
    actor: input.context.actor,
    on_behalf_of: input.context.onBehalfOf ?? null,
    is_synthetic: input.context.isSynthetic,
    schema_version: ENVELOPE_SCHEMA_VERSION,
    payload: { ...input.payload },
  };
  const result = strictEnvelope.omit({ recorded_at: true }).safeParse(draft);
  if (!result.success) throw new EventError('EVENT.BAD_ENVELOPE', paths(result.error));
  return result.data;
}

/**
 * Reads an envelope a consumer was given. Unknown extra fields are kept and ignored, because the
 * envelope may gain optional fields (DM-00 §16).
 */
export function parseEnvelope(value: unknown): Envelope {
  const result = readEnvelope.safeParse(value);
  if (!result.success) throw new EventError('EVENT.BAD_ENVELOPE', paths(result.error));
  return result.data;
}

/** Refuses an event the catalogue does not list, or one keyed by the wrong kind of ID. */
export function checkAgainstCatalogue(topic: string, eventType: string, aggregateId: string): void {
  const prefixes = isTopic(topic) ? keyPrefixes(topic, eventType) : undefined;
  if (prefixes === undefined) {
    throw new EventError('EVENT.NOT_IN_CATALOGUE', `${eventType} on ${topic}`);
  }
  const { prefix } = parseDisplayId(aggregateId);
  if (!prefixes.includes('*') && !prefixes.includes(prefix)) {
    throw new EventError('EVENT.WRONG_KEY', `${eventType} keyed by ${prefix}_`);
  }
}

/** RFC 3339, UTC, six fractional digits (DM-00 §13, §16). */
export function rfc3339(at: Date): string {
  if (Number.isNaN(at.getTime())) throw new EventError('EVENT.BAD_ENVELOPE', 'invalid instant');
  return at.toISOString().replace('Z', '000Z');
}

/** An event's ID in the form `causation_id` carries. */
export function eventRef(eventId: string): string {
  if (!isUuidV7(eventId)) throw new EventError('EVENT.BAD_ENVELOPE', 'causing event_id');
  return toDisplayId('evt', eventId as Id<'evt'>);
}

/** The failing field paths and rules, without the values. */
export function paths(error: z.ZodError): string {
  return error.issues
    .map((issue) =>
      issue.code === 'unrecognized_keys'
        ? `unrecognised: ${issue.keys.join(', ')}`
        : `${issue.path.map(String).join('.') || '(root)'}: ${issue.code}`,
    )
    .join('; ');
}
