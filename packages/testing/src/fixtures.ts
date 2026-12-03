import { newId, toDisplayId, type DisplayId, type Id, type Prefix } from '@kalakar/ids';
import type { EventContext } from '@kalakar/events';

/** A freshly minted key in both its forms. */
export interface Minted<P extends Prefix> {
  readonly id: Id<P>;
  readonly displayId: DisplayId<P>;
}

export function mint<P extends Prefix>(prefix: P, at?: Date): Minted<P> {
  const id = newId(prefix, at);
  return { id, displayId: toDisplayId(prefix, id) };
}

/** Who did it and why, for a test: always synthetic. */
export function testContext(over: Partial<EventContext> = {}): EventContext {
  return {
    actor: mint('user').displayId,
    correlationId: mint('req').displayId,
    isSynthetic: true,
    ...over,
  };
}
