export type PayoutEngineErrorCode =
  /** A `payout.timing` body this engine cannot read; the schema's CHECK should make it impossible. */
  | 'PAYOUT.BAD_TIMING'
  /** The ledger's payout event came before the delivery that starts its saga: delivered again. */
  | 'PAYOUT.NO_SAGA';

export class PayoutEngineError extends Error {
  override readonly name = 'PayoutEngineError';
  constructor(
    readonly code: PayoutEngineErrorCode,
    detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
  }
}
