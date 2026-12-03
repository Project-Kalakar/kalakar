import { z } from 'zod';
import { keyPrefixes, type Topic } from './catalogue.js';
import {
  buildEnvelope,
  checkAgainstCatalogue,
  paths,
  type Envelope,
  type EnvelopeDraft,
  type EventContext,
} from './envelope.js';
import { EventError } from './errors.js';

export interface EventSpec<S extends z.ZodRawShape> {
  readonly topic: Topic;
  readonly eventType: string;
  /** Minor version within the topic's major version; a breaking change is a new topic. */
  readonly eventVersion: number;
  readonly aggregateType: string;
  readonly payload: S;
  /**
   * Fields the event archive does not keep, because a person may take them back and the archive is
   * never deleted (decision 0034). Each may be null, and is null in the archived copy.
   */
  readonly notArchived?: readonly string[];
}

/** What is true of every definition, whatever its payload. */
export interface AnyEventDefinition {
  readonly topic: Topic;
  readonly eventType: string;
  readonly eventVersion: number;
  readonly aggregateType: string;
  readonly notArchived?: readonly string[];
  /** The payload as JSON Schema, for the compatibility check and the AsyncAPI contract. */
  readonly jsonSchema: () => Record<string, unknown>;
}

export interface EventDefinition<S extends z.ZodRawShape> extends EventSpec<S>, AnyEventDefinition {
  /** Builds an envelope; the payload must be exactly the schema's fields. */
  readonly create: (input: {
    readonly aggregateId: string;
    readonly payload: z.input<z.ZodObject<S>>;
    readonly context: EventContext;
    readonly occurredAt?: Date;
    readonly clientOccurredAt?: Date;
  }) => EnvelopeDraft;
  /** Reads a payload; fields added later by the producer are dropped, not refused. */
  readonly read: (envelope: Envelope) => z.output<z.ZodObject<S>>;
}

/** Defines one catalogued event. */
export function defineEvent<S extends z.ZodRawShape>(spec: EventSpec<S>): EventDefinition<S> {
  if (keyPrefixes(spec.topic, spec.eventType) === undefined) {
    throw new EventError('EVENT.NOT_IN_CATALOGUE', `${spec.eventType} on ${spec.topic}`);
  }
  for (const field of spec.notArchived ?? []) {
    const schema: z.core.$ZodType | undefined = spec.payload[field];
    if (schema !== undefined && z.safeParse(schema, null).success) continue;
    throw new EventError('EVENT.BAD_PAYLOAD', `${spec.eventType}: ${field} cannot be left out`);
  }
  const strict = z.strictObject(spec.payload);
  const tolerant = z.object(spec.payload);
  return {
    ...spec,
    create(input) {
      const result = strict.safeParse(input.payload);
      if (!result.success) {
        throw new EventError('EVENT.BAD_PAYLOAD', `${spec.eventType}: ${paths(result.error)}`);
      }
      return buildEnvelope({
        topic: spec.topic,
        eventType: spec.eventType,
        eventVersion: spec.eventVersion,
        aggregateType: spec.aggregateType,
        aggregateId: input.aggregateId,
        payload: result.data,
        context: input.context,
        ...(input.occurredAt === undefined ? {} : { occurredAt: input.occurredAt }),
        ...(input.clientOccurredAt === undefined
          ? {}
          : { clientOccurredAt: input.clientOccurredAt }),
      });
    },
    read(envelope) {
      if (envelope.event_type !== spec.eventType) {
        throw new EventError('EVENT.UNKNOWN_TYPE', envelope.event_type);
      }
      checkAgainstCatalogue(spec.topic, envelope.event_type, envelope.aggregate_id);
      const result = tolerant.safeParse(envelope.payload);
      if (!result.success) {
        throw new EventError('EVENT.BAD_PAYLOAD', `${spec.eventType}: ${paths(result.error)}`);
      }
      return result.data;
    },
    jsonSchema() {
      return z.toJSONSchema(tolerant, { io: 'input' });
    },
  };
}

/** The definitions a program knows, by event type (types are unique across the catalogue). */
export class EventRegistry {
  readonly #definitions = new Map<string, AnyEventDefinition>();

  add(definition: AnyEventDefinition): this {
    if (this.#definitions.has(definition.eventType)) {
      throw new EventError('EVENT.ALREADY_DEFINED', definition.eventType);
    }
    this.#definitions.set(definition.eventType, definition);
    return this;
  }

  find(eventType: string): AnyEventDefinition | undefined {
    return this.#definitions.get(eventType);
  }

  get(eventType: string): AnyEventDefinition {
    const found = this.find(eventType);
    if (found === undefined) throw new EventError('EVENT.UNKNOWN_TYPE', eventType);
    return found;
  }

  all(): readonly AnyEventDefinition[] {
    return [...this.#definitions.values()];
  }
}
