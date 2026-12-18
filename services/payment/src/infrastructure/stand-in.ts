import { randomBytes } from 'node:crypto';
import type { RawRequest } from '@kalakar/contracts';
import type { FailureClass } from '@kalakar/events';
import type {
  GatewayPayment,
  GatewayStatus,
  PaymentGateway,
  PaymentMethod,
  SettlementReport,
} from '../domain/gateway.js';
import {
  EVENT_ID_HEADER,
  SIGNATURE_HEADER,
  readRazorpayWebhook,
  signRazorpay,
} from './razorpay-wire.js';

/** The stand-in's page on the buyer site, served by the buyer BFF in development and tests only. */
export const STAND_IN_PAGE = '/api/buyer/pay/stand-in';

/**
 * What a buyer can choose on the stand-in's page. `pending` is a UPI payment still waiting on the
 * bank: no answer yet, so nothing is released and nothing is confirmed.
 */
export type StandInOutcome = 'paid' | 'declined' | 'insufficient' | 'cancelled' | 'pending';

/**
 * Synthetic, labelled, stand-in only (plan §B14): a fee in basis points so that a settlement's
 * arithmetic has something to subtract. It is not Razorpay's fee, which comes with the account.
 */
export const STAND_IN_SYNTHETIC_FEE_BP = 200n;

interface Payment {
  readonly paymentRef: string;
  status: 'pending' | 'captured' | 'failed';
  readonly method: PaymentMethod;
  failure: { readonly reason: string; readonly source: string } | null;
  capturedAt: Date | null;
  refunded: bigint;
}

interface Order {
  readonly orderRef: string;
  readonly receipt: string;
  readonly amountMinor: bigint;
  readonly payments: Payment[];
  /** The buyer closed the window: nothing paid, and nothing will be. */
  abandoned: boolean;
}

interface Refund {
  readonly refundRef: string;
  readonly paymentRef: string;
  readonly amountMinor: bigint;
  readonly receipt: string;
  readonly at: Date;
}

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** Razorpay's IDs: a prefix and fourteen letters and digits. */
function gatewayId(prefix: string): string {
  const bytes = randomBytes(14);
  return prefix + '_' + Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

/** A refund outcome a test may set, so that a gateway's refusal can be seen. */
export type RefundAnswer = 'processed' | 'failed';

export interface StandInGateway extends PaymentGateway {
  readonly name: 'stand_in';
  /** Connects the stand-in to the webhook it calls, once the webhook exists. */
  readonly connect: (deliver: (request: RawRequest) => Promise<number>) => void;
  /** What the stand-in's page shows: the gateway order, its amount and the intent it is for. */
  readonly attempt: (orderRef: string) => {
    readonly orderRef: string;
    readonly intent: string;
    readonly amountMinor: bigint;
    readonly state: 'open' | 'paid' | 'pending' | 'closed';
    readonly failedBefore: boolean;
  } | null;
  /** The buyer's choice on the page, told to the webhook before the browser is sent back. */
  readonly finish: (orderRef: string, outcome: StandInOutcome) => Promise<void>;
  /** A pending payment's late answer from the bank (UPI). */
  readonly settlePending: (orderRef: string, answer: 'captured' | 'failed') => Promise<void>;
  /**
   * The documented failure followed by a capture of the same payment (Razorpay: "payment.failed can
   * be followed by payment.captured"): the drill for a late capture (task 3.31).
   */
  readonly captureAfterFailure: (orderRef: string) => Promise<void>;
  /** Delivers the webhooks waiting to be sent: refunds, which a real gateway tells later. */
  readonly flush: () => Promise<void>;
  /** How the next refund ends; `processed` unless a test says otherwise. */
  readonly nextRefund: (answer: RefundAnswer) => void;
}

/**
 * Razorpay, stood in for (decision 0097): an order per intent, a page instead of Razorpay's window,
 * webhooks in Razorpay's own form and signed as Razorpay signs them, refunds and settlements. It
 * keeps its state in memory: a restart forgets its orders, and one it does not know has had no
 * payment, which is what the abandonment rule then reads. Refused in production.
 */
export function standInGateway(given: {
  readonly siteOrigin: string;
  readonly now?: () => Date;
  /** A test's own webhook secret, so that it can sign calls of its own. */
  readonly secret?: string;
}): StandInGateway {
  const now = given.now ?? (() => new Date());
  const secret = given.secret ?? randomBytes(32).toString('base64url');
  const orders = new Map<string, Order>();
  const refunds: Refund[] = [];
  const queue: Uint8Array[] = [];
  let deliver: ((request: RawRequest) => Promise<number>) | null = null;
  let nextRefund: RefundAnswer = 'processed';

  function paymentEntity(order: Order, payment: Payment) {
    return {
      id: payment.paymentRef,
      entity: 'payment',
      amount: Number(order.amountMinor),
      currency: 'INR',
      status: payment.status,
      order_id: order.orderRef,
      method: payment.method,
      amount_refunded: Number(payment.refunded),
      captured: payment.status === 'captured',
      error_code: payment.failure === null ? null : 'BAD_REQUEST_ERROR',
      error_description: payment.failure === null ? null : 'Payment failed',
      error_source: payment.failure?.source ?? null,
      error_step: payment.failure === null ? null : 'payment_authorization',
      error_reason: payment.failure?.reason ?? null,
      created_at: Math.floor(now().getTime() / 1000),
    };
  }

  function message(event: string, payload: Record<string, unknown>): Uint8Array {
    return Buffer.from(
      JSON.stringify({
        entity: 'event',
        account_id: 'acc_StandIn0000000',
        event,
        contains: Object.keys(payload),
        payload,
        created_at: Math.floor(now().getTime() / 1000),
      }),
      'utf8',
    );
  }

  async function send(bytes: Uint8Array): Promise<void> {
    if (deliver === null) throw new Error('the stand-in gateway is not connected to its webhook');
    const headers: Record<string, string> = {
      [SIGNATURE_HEADER]: signRazorpay(secret, bytes),
      [EVENT_ID_HEADER]: gatewayId('evt'),
      'content-type': 'application/json',
    };
    const status = await deliver({ body: bytes, header: (name) => headers[name.toLowerCase()] });
    // Razorpay retries anything that is not 2xx; the stand-in keeps it for the next flush.
    if (status < 200 || status > 299) queue.push(bytes);
  }

  const tell = (order: Order, payment: Payment, event: string) =>
    send(message(event, { payment: { entity: paymentEntity(order, payment) } }));

  function known(orderRef: string): Order {
    const order = orders.get(orderRef);
    if (order === undefined) throw new Error('the stand-in has no such order');
    return order;
  }

  async function fail(order: Order, payment: Payment, reason: string, source: string) {
    payment.status = 'failed';
    payment.failure = { reason, source };
    await tell(order, payment, 'payment.failed');
  }

  async function capture(order: Order, payment: Payment) {
    payment.status = 'captured';
    payment.failure = null;
    payment.capturedAt = now();
    await tell(order, payment, 'payment.authorized');
    await tell(order, payment, 'payment.captured');
  }

  return {
    name: 'stand_in',
    connect(to) {
      deliver = to;
    },

    createOrder({ amountMinor, receipt }) {
      const orderRef = gatewayId('order');
      orders.set(orderRef, { orderRef, receipt, amountMinor, payments: [], abandoned: false });
      return Promise.resolve({ orderRef });
    },

    checkout({ orderRef }) {
      const url = new URL(STAND_IN_PAGE, given.siteOrigin);
      url.search = new URLSearchParams({ order: orderRef }).toString();
      return { gateway: 'stand_in', url: url.toString() };
    },

    readWebhook: (request, at) => readRazorpayWebhook(secret, request, at),

    status(orderRef) {
      const order = orders.get(orderRef);
      const answer = (status: GatewayStatus) => Promise.resolve(status);
      if (order === undefined) return answer({ kind: 'failed', failure: 'user_abandoned' });
      const captured = order.payments.find((one) => one.status === 'captured');
      if (captured !== undefined) {
        const payment: GatewayPayment = {
          paymentRef: captured.paymentRef,
          orderRef,
          amountMinor: order.amountMinor,
          currency: 'INR',
          method: captured.method,
          failure: null,
        };
        return answer({ kind: 'captured', payment });
      }
      if (order.payments.some((one) => one.status === 'pending'))
        return answer({ kind: 'pending' });
      const last = order.payments.at(-1);
      const failure: FailureClass =
        last?.failure === null || last?.failure === undefined
          ? 'user_abandoned'
          : last.failure.reason === 'insufficient_funds'
            ? 'insufficient_funds'
            : 'user_declined';
      return answer({ kind: 'failed', failure });
    },

    refund({ paymentRef, amountMinor, receipt }) {
      const order = [...orders.values()].find((one) =>
        one.payments.some((p) => p.paymentRef === paymentRef && p.status === 'captured'),
      );
      const payment = order?.payments.find((p) => p.paymentRef === paymentRef);
      if (order === undefined || payment === undefined) {
        return Promise.reject(new Error('the stand-in has no such captured payment'));
      }
      // The gateway refuses a second refund with the same receipt (Razorpay's idempotency key).
      const again = refunds.find((one) => one.receipt === receipt);
      if (again !== undefined)
        return Promise.resolve({ refundRef: again.refundRef, state: 'pending' });
      if (payment.refunded + amountMinor > order.amountMinor) {
        return Promise.reject(new Error('the stand-in refuses to refund more than was captured'));
      }
      const refund: Refund = {
        refundRef: gatewayId('rfnd'),
        paymentRef,
        amountMinor,
        receipt,
        at: now(),
      };
      refunds.push(refund);
      const answer = nextRefund;
      nextRefund = 'processed';
      if (answer === 'processed') payment.refunded += amountMinor;
      queue.push(
        message(answer === 'processed' ? 'refund.processed' : 'refund.failed', {
          refund: {
            entity: {
              id: refund.refundRef,
              entity: 'refund',
              amount: Number(amountMinor),
              currency: 'INR',
              payment_id: paymentRef,
              receipt,
              status: answer,
              created_at: Math.floor(refund.at.getTime() / 1000),
            },
          },
          payment: { entity: paymentEntity(order, payment) },
        }),
      );
      return Promise.resolve({ refundRef: refund.refundRef, state: 'pending' });
    },

    settlements(day) {
      const items: SettlementReport['items'][number][] = [];
      const dayOf = (at: Date) =>
        new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(at);
      for (const order of orders.values()) {
        for (const payment of order.payments) {
          if (payment.capturedAt === null || dayOf(payment.capturedAt) !== day) continue;
          const fee = (order.amountMinor * STAND_IN_SYNTHETIC_FEE_BP) / 10_000n;
          items.push({
            kind: 'payment',
            entityRef: payment.paymentRef,
            paymentRef: payment.paymentRef,
            orderRef: order.orderRef,
            amountMinor: order.amountMinor,
            feeMinor: fee,
            taxMinor: 0n,
          });
        }
      }
      for (const refund of refunds) {
        if (dayOf(refund.at) !== day) continue;
        items.push({
          kind: 'refund',
          entityRef: refund.refundRef,
          paymentRef: refund.paymentRef,
          orderRef: null,
          amountMinor: refund.amountMinor,
          feeMinor: 0n,
          taxMinor: 0n,
        });
      }
      if (items.length === 0) return Promise.resolve([]);
      // One settlement a day, with the same reference however often it is asked for.
      const settlementRef = `setl_StandIn${day.replaceAll('-', '')}`;
      return Promise.resolve([{ settlementRef, settledOn: day, items }]);
    },

    attempt(orderRef) {
      const order = orders.get(orderRef);
      if (order === undefined) return null;
      const state = order.payments.some((p) => p.status === 'captured')
        ? 'paid'
        : order.payments.some((p) => p.status === 'pending')
          ? 'pending'
          : order.abandoned
            ? 'closed'
            : 'open';
      const failedBefore = order.payments.some((p) => p.status === 'failed');
      return {
        orderRef,
        intent: order.receipt,
        amountMinor: order.amountMinor,
        state,
        failedBefore,
      };
    },

    async finish(orderRef, outcome) {
      const order = known(orderRef);
      if (order.abandoned || order.payments.some((p) => p.status !== 'failed')) return;
      if (outcome === 'cancelled') {
        order.abandoned = true;
        return;
      }
      const payment: Payment = {
        paymentRef: gatewayId('pay'),
        status: 'pending',
        method: outcome === 'pending' ? 'upi' : 'card',
        failure: null,
        capturedAt: null,
        refunded: 0n,
      };
      order.payments.push(payment);
      if (outcome === 'paid') await capture(order, payment);
      else if (outcome === 'declined') await fail(order, payment, 'card_declined', 'customer');
      else if (outcome === 'insufficient') {
        await fail(order, payment, 'insufficient_funds', 'customer');
      }
    },

    async settlePending(orderRef, answer) {
      const order = known(orderRef);
      const payment = order.payments.find((p) => p.status === 'pending');
      if (payment === undefined) throw new Error('the stand-in has no pending payment there');
      if (answer === 'captured') await capture(order, payment);
      else await fail(order, payment, 'payment_failed', 'bank');
    },

    async captureAfterFailure(orderRef) {
      const order = known(orderRef);
      const payment = order.payments.findLast((p) => p.status === 'failed');
      if (payment === undefined) throw new Error('the stand-in has no failed payment there');
      await capture(order, payment);
    },

    async flush() {
      for (const bytes of queue.splice(0)) await send(bytes);
    },

    nextRefund(answer) {
      nextRefund = answer;
    },
  };
}
