import { toDisplayId, type Id } from '@kalakar/ids';

/**
 * The four engines that run sagas (DM-18 §05), each in its own database, with the namespace its
 * reason codes take and the root of its system principals' names.
 */
export const SAGA_ENGINES = {
  'ENG-01': { namespace: 'FULFIL', principal: 'eng_order' },
  'ENG-02': { namespace: 'CORPFLOW', principal: 'eng_corporate' },
  'ENG-05': { namespace: 'PAYOUT', principal: 'eng_payout' },
  'ENG-06': { namespace: 'COMM', principal: 'eng_commission' },
} as const;

export type SagaEngineId = keyof typeof SAGA_ENGINES;

/** DM-00 §18's six statuses. */
export type SagaStatus =
  'running' | 'awaiting' | 'compensating' | 'completed' | 'failed' | 'abandoned';

export type StepKind = 'forward' | 'compensation';

/** §18's five outcomes of one attempt: written pending, decided once. */
export type StepOutcome = 'pending' | 'succeeded' | 'failed' | 'skipped' | 'compensated';

export type CompensationOutcome = 'succeeded' | 'failed' | 'manual_required';

/** Figure 05.1: twelve edges, seeded in `app.saga_transition`; a terminal has none out. */
const EDGES: ReadonlySet<string> = new Set([
  'running>awaiting',
  'running>compensating',
  'running>completed',
  'running>failed',
  'running>abandoned',
  'awaiting>running',
  'awaiting>compensating',
  'awaiting>failed',
  'awaiting>abandoned',
  'compensating>running',
  'compensating>failed',
  'compensating>abandoned',
]);

export function canMove(from: SagaStatus, to: SagaStatus): boolean {
  return EDGES.has(`${from}>${to}`);
}

export function isTerminal(status: SagaStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'abandoned';
}

/** A compensating, failed or abandoned saga says why; any other says nothing (S15 to S17). */
export function isExplained(status: SagaStatus): boolean {
  return status === 'compensating' || status === 'failed' || status === 'abandoned';
}

/** `saga_` and the Crockford encoding of the saga's own ID, as the schema's CHECK computes it (S04). */
export function sagaRefOf(sagaId: Id<'saga'>): string {
  return toDisplayId('saga', sagaId);
}

/**
 * The key a step sends (T02): derived from the saga, the step and the attempt, so a resumed step
 * sends the same key and a retried one a new key (DM-18 §05, "the sentence it had to settle").
 */
export function stepKeyOf(sagaRef: string, stepName: string, attempt: number): string {
  return `${sagaRef}:${stepName}:${attempt.toString()}`;
}

/** A saga's own reason: `<NAMESPACE>.<CODE>` in the engine's namespace (S05 in each database). */
export function reasonFits(engine: SagaEngineId, reason: string): boolean {
  return new RegExp(`^${SAGA_ENGINES[engine].namespace}\\.[A-Z_]+$`).test(reason);
}

/** A step's or a compensation's reason, in any namespace: QC.MATERIAL_MISMATCH, RAIL.TIMEOUT. */
export function isReasonCode(reason: string): boolean {
  return /^[A-Z]+\.[A-Z_]+$/.test(reason);
}

const PERSON = /^user_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

export function isPerson(actor: string): boolean {
  return PERSON.test(actor);
}

/** Who may write a compensation: a person, or this engine's own principal (C02). */
export function actorFits(engine: SagaEngineId, actor: string): boolean {
  return (
    isPerson(actor) ||
    new RegExp(`^system:${SAGA_ENGINES[engine].principal}\\.[a-z_]+$`).test(actor)
  );
}

export const CORRELATION = /^req_[0-9A-HJKMNP-TV-Z]+$/;
