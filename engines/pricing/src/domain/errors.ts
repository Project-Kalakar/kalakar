export type PricingErrorCode =
  /** A body this engine cannot read; the schema's CHECK should make it impossible. */
  | 'PRICING.BAD_RULE'
  /** No version is in force: DM-18 seeds one, so the database is not as shipped. */
  | 'PRICING.NO_RULE'
  /** The craft has no class in the version in force (version 1 classes none). */
  | 'PRICING.NO_BAND'
  /** The craft's class is priced on a unit or component cost, not on a maker's payout. */
  | 'PRICING.OTHER_BASIS'
  | 'PRICING.BAD_ENTRY'
  /** A map naming a craft that is not a craft, or a class the version does not have. */
  | 'PRICING.BAD_MAP'
  /** Two founders wrote at once: the approval asked for names a version this is not. */
  | 'PRICING.WRITTEN_MEANWHILE'
  | 'PRICING.UNKNOWN_DRAFT'
  | 'PRICING.APPROVAL_REQUIRED'
  /** In production a test account changes no rule: there is one set of prices. */
  | 'PRICING.TEST_ACCOUNT';

export class PricingError extends Error {
  override readonly name = 'PricingError';
  constructor(
    readonly code: PricingErrorCode,
    detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
  }
}
