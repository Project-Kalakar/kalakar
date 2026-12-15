export type SagaErrorCode =
  | 'SAGA.UNKNOWN_KIND'
  | 'SAGA.UNKNOWN_STEP'
  | 'SAGA.UNKNOWN_ACTION'
  | 'SAGA.NO_SUCH_STEP'
  | 'SAGA.BAD_KEY'
  | 'SAGA.BAD_CORRELATION'
  | 'SAGA.BAD_REASON'
  | 'SAGA.BAD_OUTCOME'
  | 'SAGA.BAD_ACTOR'
  | 'SAGA.NO_RULE'
  | 'SAGA.STEP_KIND'
  | 'SAGA.TRANSITION'
  | 'SAGA.TERMINAL'
  | 'SAGA.MOVED'
  | 'SAGA.STEP_DECIDED'
  | 'SAGA.CLOCK'
  | 'SAGA.NOT_AN_EXCEPTION'
  | 'SAGA.ALREADY_RESOLVED';

/** A saga refused: what DM-18's constraints and guards would refuse, named before they do. */
export class SagaError extends Error {
  override readonly name = 'SagaError';
  constructor(
    readonly code: SagaErrorCode,
    detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
  }
}
