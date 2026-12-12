/** A refusal of Logistics', with the code the console turns into words for the person. */
export class LogisticsError extends Error {
  override readonly name = 'LogisticsError';
  constructor(readonly code: `LOGISTICS.${string}`) {
    super(code);
  }
}
