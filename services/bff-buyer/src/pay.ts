import type { BffRequest, BffResponse, PaymentIntentsContract } from '@kalakar/contracts';
import { BUYER_PAY_STAND_IN_PATH, BUYER_PREFIX } from '@kalakar/contracts/buyer';

const PAGE = BUYER_PAY_STAND_IN_PATH;
const ORDER_REF = /^order_[A-Za-z0-9]{1,40}$/;
const OUTCOMES = ['paid', 'pending', 'declined', 'insufficient', 'cancelled'] as const;
type Outcome = (typeof OUTCOMES)[number];
/** The bank's later word (decision 0104): what a person runs the late-capture drill with. */
const LATER = ['captured', 'failed', 'captured_after_failure'] as const;
type Later = (typeof LATER)[number];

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

const BUTTON = 'font:inherit;padding:.6rem 1rem;margin:.25rem 0;width:100%;text-align:left';

/** What the bank may still say of this order's payment, once the buyer has chosen. */
function laterForm(
  orderRef: string,
  state: 'open' | 'paid' | 'pending' | 'closed',
  failedBefore: boolean,
): string {
  const answer = (later: Later, words: string) =>
    `<button type="submit" name="answer" value="${later}" style="${BUTTON}">${words}</button>`;
  const choices =
    state === 'pending'
      ? answer('captured', 'The bank answers: the payment is taken') +
        answer('failed', 'The bank answers: the payment is refused')
      : state === 'open' && failedBefore
        ? answer(
            'captured_after_failure',
            'The bank takes the failed payment after all (the late-capture drill)',
          )
        : '';
  if (choices === '') return '';
  return `<h2 style="font-size:1.1rem;margin-top:2rem">The bank, later</h2>
<p>What a bank may still say about this order's payment, as Razorpay documents it.</p>
<form method="get" action="${BUYER_PREFIX}${PAGE}/later">
<input type="hidden" name="order" value="${orderRef}">
${choices}
</form>`;
}

function page(
  orderRef: string,
  amountMinor: bigint,
  state: 'open' | 'paid' | 'pending' | 'closed',
  failedBefore: boolean,
): string {
  const choice = (outcome: Outcome, words: string) =>
    `<button type="submit" name="outcome" value="${outcome}" style="${BUTTON}">${words}</button>`;
  const mayPay = state === 'open';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Development stand-in for Razorpay</title></head>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem">
<h1 style="font-size:1.4rem">Development stand-in for Razorpay</h1>
<p>Razorpay is not connected in this environment, so this page plays it. No money moves, and the
order is a test account's.</p>
<p style="font-size:1.6rem;margin:1rem 0">${rupees(amountMinor)}</p>
${
  mayPay
    ? `<form method="get" action="${BUYER_PREFIX}${PAGE}/finish">
<input type="hidden" name="order" value="${orderRef}">
${choice('paid', 'Pay: the payment is taken')}
${choice('pending', 'Pay by UPI: the bank has not answered yet')}
${choice('declined', 'Pay: the bank declines')}
${choice('insufficient', 'Pay: not enough money in the account')}
${choice('cancelled', 'Close without paying')}
</form>`
    : `<p>${state === 'paid' ? 'This order is paid.' : state === 'pending' ? 'The bank has not answered yet.' : 'This payment is closed.'}</p>`
}
${laterForm(orderRef, state, failedBefore)}
</body></html>`;
}

/**
 * The stand-in gateway's page (development and tests only; decision 0097), served here as Google's
 * stand-in is: Razorpay's window, played. Where Razorpay is connected there is no stand-in, and
 * these paths are not found. The buyer's choice is told to the webhook as Razorpay would tell it,
 * then the browser goes back to checkout to see what became of it.
 */
export function standInPayRoutes(payments: () => PaymentIntentsContract) {
  const owns = (method: string, path: string) =>
    method === 'GET' && (path === PAGE || path === `${PAGE}/finish` || path === `${PAGE}/later`);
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
          body: Buffer.from(
            page(orderRef, attempt.amountMinor, attempt.state, attempt.failedBefore),
            'utf8',
          ),
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy':
              "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
          },
        };
      }
      if (request.path === `${PAGE}/later`) {
        const answer = one(request, 'answer') as Later | undefined;
        if (answer === undefined || !LATER.includes(answer)) return notFound;
        const allowed =
          answer === 'captured_after_failure'
            ? attempt.state === 'open' && attempt.failedBefore
            : attempt.state === 'pending';
        if (!allowed) return redirect(`${BUYER_PREFIX}${PAGE}?order=${orderRef}`);
        await standIn.later(orderRef, answer);
        const intent = await payments().view(attempt.intent);
        if (intent === null) return notFound;
        return redirect(`/account/orders/${intent.order}`);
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
