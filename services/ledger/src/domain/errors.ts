/** A refusal of the ledger's, with the code the console turns into words for the person. */
export class LedgerError extends Error {
  override readonly name = 'LedgerError';
  constructor(readonly code: `LEDGER.${string}`) {
    super(code);
  }
}
