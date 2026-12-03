export type MoneyErrorCode =
  | 'MONEY.NON_INTEGER_RUPEES'
  | 'MONEY.CURRENCY_MISMATCH'
  | 'MONEY.BAD_CURRENCY'
  | 'MONEY.BAD_WIRE_FORM'
  | 'MONEY.OUT_OF_RANGE'
  | 'MONEY.NOT_WHOLE_RUPEES'
  | 'MONEY.BAD_WEIGHTS'
  | 'MONEY.BAD_BASIS_POINTS'
  | 'GST.BAD_HSN_CODE'
  | 'GST.BAD_DATE'
  | 'GST.NO_RATE_IN_FORCE'
  | 'GST.RATE_AMBIGUOUS'
  | 'GST.CESS_NOT_SUPPORTED';

export class MoneyError extends Error {
  override readonly name = 'MoneyError';
  constructor(
    readonly code: MoneyErrorCode,
    detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
  }
}
