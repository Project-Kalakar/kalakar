/** A refusal of Payment's, with the code the console turns into words for the person. */
export class PaymentError extends Error {
  override readonly name = 'PaymentError';
  constructor(readonly code: `PAYMENT.${string}`) {
    super(code);
  }
}
