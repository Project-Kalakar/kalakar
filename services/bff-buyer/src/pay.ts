import type { BffRequest, BffResponse, PaymentIntentsContract } from '@kalakar/contracts';
import { BUYER_PAY_STAND_IN_PATH, BUYER_PREFIX } from '@kalakar/contracts/buyer';

const PAGE = BUYER_PAY_STAND_IN_PATH;
const ORDER_REF = /^order_[A-Za-z0-9]{1,40}$/;
const OUTCOMES = ['paid', 'pending', 'declined', 'insufficient', 'cancelled'] as const;
type Outcome = (typeof OUTCOMES)[number];

const notFound: BffResponse = { status: 404, headers: { 'cache-control': 'no-store' } };
const redirect = (location: string): BffResponse => ({
  status: 303,
  headers: { location, 'cache-control': 'no-store' },
});
const one = (request: BffRequest, key: string): string | undefined => {
  const value = request.query[key];
  return typeof value === 'string' ? value : value?.[0];
};

const rupees = (minor: bigint) =>
  `₹${(minor / 100n).toLocaleString('en-IN')}${minor % 100n === 0n ? '' : `.${(minor % 100n).toString().padStart(2, '0')}`}`;

function page(orderRef: string, amountMinor: bigint): string {
  const choice = (outcome: Outcome, words: string) =>
    `<button type="submit" name="outcome" value="${outcome}" style="font:inherit;padding:.6rem 1rem;margin:.25rem 0;width:100%;text-align:left">${words}</button>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Development stand-in for Razorpay</title></head>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem">
<h1 style="font-size:1.4rem">Development stand-in for Razorpay</h1>
<p>Razorpay is not connected in this environment, so this page plays it. No money moves, and the
order is a test account's.</p>
<p style="font-size:1.6rem;margin:1rem 0">${rupees(amountMinor)}</p>
<form method="get" action="${BUYER_PREFIX}${PAGE}/finish">
<input type="hidden" name="order" value="${orderRef}">
${choice('paid', 'Pay: the payment is taken')}
${choice('pending', 'Pay by UPI: the bank has not answered yet')}
${choice('declined', 'Pay: the bank declines')}
${choice('insufficient', 'Pay: not enough money in the account')}
${choice('cancelled', 'Close without paying')}
</form></body></html>`;
}

/**
 * The stand-in gateway's page (development and tests only; decision 0097), served here as Google's
 * stand-in is: Razorpay's window, played. Where Razorpay is connected there is no stand-in, and
 * these paths are not found. The buyer's choice is told to the webhook as Razorpay would tell it,
 * then the browser goes back to checkout to see what became of it.
 */
export function standInPayRoutes(payments: () => PaymentIntentsContract) {
  const owns = (method: string, path: string) =>
    method === 'GET' && (path === PAGE || path === `${PAGE}/finish`);
  return {
    owns,
    async handle(request: BffRequest): Promise<BffResponse> {
      const standIn = payments().standIn;
      const orderRef = one(request, 'order') ?? '';
      if (standIn === null || !ORDER_REF.test(orderRef)) return notFound;
      const attempt = standIn.attempt(orderRef);
      if (attempt === null) return notFound;
      if (request.path === PAGE) {
        return {
          status: 200,
          // Bytes: the gateway would send a string as JSON, quotes and all.
          body: Buffer.from(page(orderRef, attempt.amountMinor), 'utf8'),
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy':
              "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
          },
        };
      }
      const outcome = one(request, 'outcome') as Outcome | undefined;
      if (outcome === undefined || !OUTCOMES.includes(outcome)) return notFound;
      await standIn.finish(orderRef, outcome);
      const intent = await payments().view(attempt.intent);
      if (intent === null) return notFound;
      const back = new URLSearchParams({ paying: intent.order });
      if (outcome === 'cancelled') back.set('closed', '1');
      return redirect(`/checkout?${back.toString()}`);
    },
  };
}
