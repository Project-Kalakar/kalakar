export type OrderEngineErrorCode =
  /** A payment's event came before the order that starts its saga: delivered again. */
  'FULFIL.NO_SAGA';

export class OrderEngineError extends Error {
  override readonly name = 'OrderEngineError';
  constructor(
    readonly code: OrderEngineErrorCode,
    detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
  }
}
