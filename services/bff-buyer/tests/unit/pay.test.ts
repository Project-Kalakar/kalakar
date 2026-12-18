import { describe, expect, it } from '@jest/globals';
import type {
  BffRequest,
  BffResponse,
  PaymentIntentsContract,
  StandInPaymentPage,
} from '@kalakar/contracts';
import { standInPayRoutes } from '../../src/pay.js';

// The stand-in's page (decisions 0097, 0104): Razorpay's window, played, and the bank's later word for
// the late-capture drill. Every order and amount is invented.
const GATEWAY_ORDER = 'order_SampleGateway0001';
const KALAKAR_ORDER = 'order_01JSAMPLE0000000000000000';
type Attempt = NonNullable<ReturnType<StandInPaymentPage['attempt']>>;

function played(over: Partial<Attempt> = {}, standIn = true) {
  const told: string[] = [];
  let attempt: Attempt | null = {
    orderRef: GATEWAY_ORDER,
    intent: 'pi_sample',
    amountMinor: 250_000n,
    state: 'open',
    failedBefore: false,
    ...over,
  };
  const page: StandInPaymentPage = {
    attempt: (ref) => (ref === GATEWAY_ORDER ? attempt : null),
    finish: (ref, outcome) => {
      told.push(`finish ${ref} ${outcome}`);
      if (outcome === 'declined' && attempt !== null) attempt = { ...attempt, failedBefore: true };
      return Promise.resolve();
    },
    later: (ref, answer) => {
      told.push(`later ${ref} ${answer}`);
      return Promise.resolve();
    },
  };
  const payments = {
    standIn: standIn ? page : null,
    view: () => Promise.resolve({ order: KALAKAR_ORDER }),
  } as unknown as PaymentIntentsContract;
  return { routes: standInPayRoutes(() => payments), told };
}

const asked = (path: string, query: Record<string, string>): BffRequest => ({
  method: 'GET',
  path,
  query,
  body: undefined,
  correlationId: 'req_synthetic',
  caller: null,
  browser: {
    adminRequest: false,
    fetchSite: 'same-origin',
    host: 'localhost:4320',
    origin: 'http://localhost:4320',
    cookie: undefined,
    ip: null,
    userAgent: null,
  },
});
const text = (body: unknown) => Buffer.from(body as Uint8Array).toString('utf8');
const location = (response: BffResponse) => response.headers?.['location'];

describe("the stand-in's page (decisions 0097, 0104)", () => {
  it('is not found where Razorpay is connected, or for an order it does not know', async () => {
    const off = played({}, false);
    expect((await off.routes.handle(asked('/pay/stand-in', { order: GATEWAY_ORDER }))).status).toBe(
      404,
    );
    const on = played();
    expect((await on.routes.handle(asked('/pay/stand-in', { order: 'order_Nobody' }))).status).toBe(
      404,
    );
    expect(on.routes.owns('GET', '/pay/stand-in/later')).toBe(true);
    expect(on.routes.owns('POST', '/pay/stand-in/later')).toBe(false);
  });

  it("offers the buyer's choices while unpaid, and nothing of the bank's later word yet", async () => {
    const { routes } = played();
    const shown = text(
      (await routes.handle(asked('/pay/stand-in', { order: GATEWAY_ORDER }))).body,
    );
    expect(shown).toContain('value="declined"');
    expect(shown).toContain('₹2,500');
    expect(shown).not.toContain('/later');
  });

  it('runs the late-capture drill: a declined payment, then taken after all, then the order', async () => {
    const { routes, told } = played();
    const declined = await routes.handle(
      asked('/pay/stand-in/finish', { order: GATEWAY_ORDER, outcome: 'declined' }),
    );
    expect(location(declined)).toBe(`/checkout?paying=${KALAKAR_ORDER}`);
    const again = text(
      (await routes.handle(asked('/pay/stand-in', { order: GATEWAY_ORDER }))).body,
    );
    expect(again).toContain('value="captured_after_failure"');
    expect(again).not.toContain('value="captured"');
    const taken = await routes.handle(
      asked('/pay/stand-in/later', { order: GATEWAY_ORDER, answer: 'captured_after_failure' }),
    );
    expect(location(taken)).toBe(`/account/orders/${KALAKAR_ORDER}`);
    expect(told).toEqual([
      `finish ${GATEWAY_ORDER} declined`,
      `later ${GATEWAY_ORDER} captured_after_failure`,
    ]);
  });

  it("gives a pending payment the bank's answer, and no pay buttons meanwhile", async () => {
    const { routes, told } = played({ state: 'pending' });
    const shown = text(
      (await routes.handle(asked('/pay/stand-in', { order: GATEWAY_ORDER }))).body,
    );
    expect(shown).not.toContain('value="paid"');
    expect(shown).toContain('value="captured"');
    expect(shown).toContain('value="failed"');
    for (const answer of ['captured', 'failed']) {
      await routes.handle(asked('/pay/stand-in/later', { order: GATEWAY_ORDER, answer }));
    }
    expect(told).toEqual([`later ${GATEWAY_ORDER} captured`, `later ${GATEWAY_ORDER} failed`]);
  });

  it('tells the bank nothing it could not say, and nothing it does not know', async () => {
    const open = played();
    const early = await open.routes.handle(
      asked('/pay/stand-in/later', { order: GATEWAY_ORDER, answer: 'captured_after_failure' }),
    );
    expect(location(early)).toBe(`/api/buyer/pay/stand-in?order=${GATEWAY_ORDER}`);
    const notPending = await open.routes.handle(
      asked('/pay/stand-in/later', { order: GATEWAY_ORDER, answer: 'captured' }),
    );
    expect(location(notPending)).toBe(`/api/buyer/pay/stand-in?order=${GATEWAY_ORDER}`);
    expect(
      (
        await open.routes.handle(
          asked('/pay/stand-in/later', { order: GATEWAY_ORDER, answer: 'refunded' }),
        )
      ).status,
    ).toBe(404);
    const paid = played({ state: 'paid', failedBefore: true });
    const after = await paid.routes.handle(
      asked('/pay/stand-in/later', { order: GATEWAY_ORDER, answer: 'captured_after_failure' }),
    );
    expect(location(after)).toBe(`/api/buyer/pay/stand-in?order=${GATEWAY_ORDER}`);
    expect([...open.told, ...paid.told]).toEqual([]);
  });
});
