export type IdErrorCode =
  | 'ID.NOT_A_UUID'
  | 'ID.NOT_UUIDV7'
  | 'ID.TIME_OUT_OF_RANGE'
  | 'ID.UNKNOWN_PREFIX'
  | 'ID.WRONG_PREFIX'
  | 'ID.BAD_DISPLAY_ID';

/** A value that is not the identifier it claims to be. The value itself is never in the message. */
export class IdError extends Error {
  override readonly name = 'IdError';
  constructor(
    readonly code: IdErrorCode,
    detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
  }
}
