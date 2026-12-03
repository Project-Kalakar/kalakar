export type EventErrorCode =
  | 'EVENT.BAD_ENVELOPE'
  | 'EVENT.BAD_PAYLOAD'
  | 'EVENT.NOT_IN_CATALOGUE'
  | 'EVENT.WRONG_KEY'
  | 'EVENT.UNKNOWN_TYPE'
  | 'EVENT.ALREADY_DEFINED'
  | 'EVENT.SKEW_EXCEEDED';

/** Carries the failing field paths, never field values: a payload may hold anything. */
export class EventError extends Error {
  override readonly name = 'EventError';
  constructor(
    readonly code: EventErrorCode,
    detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
  }
}
