import type {
  PaymentFailureClass,
  PaymentHandoff,
  PaymentIntentState,
  PaymentIntentView,
  PaymentStatusAnswer,
} from '@kalakar/contracts';
import { transaction, type Tx } from '@kalakar/db';
import { PaymentFailed, rfc3339 } from '@kalakar/events';
import { fromDisplayId, isDisplayId, newId, toDisplayId, type Id } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { PaymentError } from '../domain/errors.js';
import type { GatewayStatus, PaymentGateway } from '../domain/gateway.js';
import { FORM, nowOf, type PaymentDeps } from './deps.js';

type Reader = Pick<Tx, 'query'>;

export interface IntentRow {
  payment_intent_id: string;
  display_id: string;
  order_ref: string;
  amount_minor: bigint;
  state: PaymentIntentState;
  failure_class: PaymentFailureClass | null;
  gateway: 'razorpay' | 'stand_in';
  gateway_intent_ref: string | null;
  method: string | null;
  captured_amount_minor: bigint;
  refunded_amount_minor: bigint;
  created_at: Date;
  captured_at: Date | null;
  is_synthetic: boolean;
}

const COLUMNS = `payment_intent_id, display_id, order_ref, amount_minor, state, failure_class,
  gateway, gateway_intent_ref, method, captured_amount_minor, refunded_amount_minor, created_at,
  captured_at, is_synthetic`;

export const orderRefOf = (row: Pick<IntentRow, 'order_ref'>) =>
  toDisplayId('order', row.order_ref as Id<'order'>);

export function viewOf(row: IntentRow): PaymentIntentView {
  return {
    intent: row.display_id,
    order: orderRefOf(row),
    state: row.state,
    failureClass: row.failure_class,
    amountMinor: row.amount_minor,
    capturedMinor: row.captured_amount_minor,
    refundedMinor: row.refunded_amount_minor,
    gateway: row.gateway,
    createdAt: row.created_at,
    capturedAt: row.captured_at,
    isSynthetic: row.is_synthetic,
  };
}

export async function intentByRef(
  db: Reader,
  intent: string,
  lock = false,
): Promise<IntentRow | undefined> {
  if (!isDisplayId('pay', intent)) return undefined;
  const { rows } = await db.query<IntentRow>(
    `SELECT ${COLUMNS} FROM app.payment_intent WHERE display_id = $1${lock ? ' FOR UPDATE' : ''}`,
    [intent],
  );
  return rows[0];
}

export async function intentById(db: Reader, id: string, lock = false): Promise<IntentRow> {
  const { rows } = await db.query<IntentRow>(
    `SELECT ${COLUMNS} FROM app.payment_intent WHERE payment_intent_id = $1${lock ? ' FOR UPDATE' : ''}`,
    [id],
  );
  const [row] = rows;
  if (row === undefined) throw new PaymentError('PAYMENT.UNKNOWN_INTENT');
  return row;
}

/** The intent a gateway's order is, if it is ours. */
export async function intentByGatewayOrder(
  db: Reader,
  gateway: string,
  orderRef: string,
): Promise<IntentRow | undefined> {
  const { rows } = await db.query<IntentRow>(
    `SELECT ${COLUMNS} FROM app.payment_intent WHERE gateway = $1 AND gateway_intent_ref = $2`,
    [gateway, orderRef],
  );
  return rows[0];
}

export function gatewayOf(deps: PaymentDeps): PaymentGateway {
  if (deps.gateway === null) throw new PaymentError('PAYMENT.GATEWAY_OFF');
  return deps.gateway;
}

/**
 * The failure recorded and told (DM-04 §03, §11), once: an intent already decided is left as it is.
 * `failed` carries its class, and nothing but its class leaves this service.
 */
export async function recordFailure(
  tx: Tx,
  row: IntentRow,
  failure: PaymentFailureClass,
  at: Date,
  context: { readonly actor: string; readonly correlationId: string },
): Promise<boolean> {
  if (row.state !== 'created' && row.state !== 'pending') return false;
  await tx.query(
    `UPDATE app.payment_intent SET state = 'failed', failure_class = $2
      WHERE payment_intent_id = $1`,
    [row.payment_intent_id, failure],
  );
  await writeOutbox(
    tx,
    FORM,
    PaymentFailed.topic,
    PaymentFailed.create({
      aggregateId: row.display_id,
      context: { ...context, isSynthetic: row.is_synthetic },
      occurredAt: at,
      payload: { order_ref: orderRefOf(row), failure_class: failure, failed_at: rfc3339(at) },
    }),
  );
  return true;
}

const OPEN_ACTOR = /^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|system:[a-z_]+\.[a-z_]+)$/;
const CORRELATION = /^req_[0-9A-HJKMNP-TV-Z]+$/;

/**
 * One intent per order, keyed by the order (DM-04's idempotency key), and one gateway order for it
 * whose receipt is the intent's display ID. Asking again gives the same intent and the same page,
 * and a gateway order that was not made the first time is made now: the gateway is called outside
 * any transaction (DM-00 §22).
 */
export async function openIntent(
  deps: PaymentDeps,
  input: {
    readonly order: string;
    readonly amountMinor: bigint;
    readonly actor: string;
    readonly correlationId: string;
    readonly isSynthetic: boolean;
  },
): Promise<{ view: PaymentIntentView; handoff: PaymentHandoff }> {
  const gateway = gatewayOf(deps);
  if (
    !isDisplayId('order', input.order) ||
    input.amountMinor <= 0n ||
    !OPEN_ACTOR.test(input.actor) ||
    !CORRELATION.test(input.correlationId)
  ) {
    throw new PaymentError('PAYMENT.BAD_REQUEST');
  }
  // A test account's order never reaches a real gateway, and a real one never the stand-in's.
  if (deps.production && input.isSynthetic) throw new PaymentError('PAYMENT.BAD_REQUEST');
  const at = nowOf(deps);
  let row = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const { rows } = await tx.query<IntentRow>(
      `SELECT ${COLUMNS} FROM app.payment_intent WHERE idempotency_key = $1 FOR UPDATE`,
      [input.order],
    );
    const [found] = rows;
    if (found !== undefined) {
      if (found.amount_minor !== input.amountMinor || found.is_synthetic !== input.isSynthetic) {
        throw new PaymentError('PAYMENT.INTENT_DIFFERS');
      }
      return found;
    }
    const id = newId('pay', at);
    await tx.query(
      `INSERT INTO app.payment_intent (payment_intent_id, display_id, order_ref, amount_minor,
         currency_code, state, gateway, idempotency_key, created_at, is_synthetic)
       VALUES ($1, $2, $3, $4, 'INR', 'created', $5, $6, $7, $8)`,
      [
        id,
        toDisplayId('pay', id),
        fromDisplayId('order', input.order),
        input.amountMinor.toString(),
        gateway.name,
        input.order,
        at,
        input.isSynthetic,
      ],
    );
    return intentById(tx, id);
  });
  if (row.gateway !== gateway.name) throw new PaymentError('PAYMENT.GATEWAY_CHANGED');
  if (row.state !== 'created' && row.state !== 'pending') {
    throw new PaymentError('PAYMENT.INTENT_CLOSED');
  }
  if (row.gateway_intent_ref === null) {
    let orderRef: string;
    try {
      ({ orderRef } = await gateway.createOrder({
        amountMinor: row.amount_minor,
        receipt: row.display_id,
      }));
    } catch {
      // Nothing was paid: no gateway order exists to pay. The buyer may try again.
      deps.alarm('payment.gateway_order_not_made', { gateway: gateway.name });
      throw new PaymentError('PAYMENT.GATEWAY_UNAVAILABLE');
    }
    row = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      await tx.query(
        `UPDATE app.payment_intent SET gateway_intent_ref = $2
          WHERE payment_intent_id = $1 AND gateway_intent_ref IS NULL`,
        [row.payment_intent_id, orderRef],
      );
      return intentById(tx, row.payment_intent_id);
    });
  }
  const orderRef = row.gateway_intent_ref ?? '';
  const handoff = gateway.checkout({
    orderRef,
    intent: row.display_id,
    amountMinor: row.amount_minor,
  });
  return {
    view: viewOf(row),
    handoff: { intent: row.display_id, gateway: handoff.gateway, url: handoff.url },
  };
}

/** The gateway's answer for one intent, asked outside any transaction. */
export async function askGateway(deps: PaymentDeps, row: IntentRow): Promise<GatewayStatus> {
  if (row.gateway_intent_ref === null) return { kind: 'failed', failure: 'user_abandoned' };
  try {
    return await gatewayOf(deps).status(row.gateway_intent_ref);
  } catch {
    return { kind: 'unknown' };
  }
}

export async function statusOf(deps: PaymentDeps, intent: string): Promise<PaymentStatusAnswer> {
  const row = await intentByRef(deps.pool, intent);
  if (row === undefined) throw new PaymentError('PAYMENT.UNKNOWN_INTENT');
  if (row.state === 'captured' || row.state === 'refunded' || row.state === 'partly_refunded') {
    return { kind: 'captured' };
  }
  const answer = await askGateway(deps, row);
  if (answer.kind === 'failed') return { kind: 'failed', failureClass: answer.failure };
  return { kind: answer.kind };
}

/**
 * The buyer closed the gateway's window (decision 0097). The gateway is asked first: a payment in
 * flight is refused by name, one already taken is left to its webhook, and only a gateway that says
 * nothing was paid makes the intent fail, `user_abandoned` or the class of its last attempt.
 */
export async function abandonIntent(
  deps: PaymentDeps,
  input: { readonly intent: string; readonly actor: string; readonly correlationId: string },
): Promise<PaymentIntentView> {
  if (!OPEN_ACTOR.test(input.actor) || !CORRELATION.test(input.correlationId)) {
    throw new PaymentError('PAYMENT.BAD_REQUEST');
  }
  const before = await intentByRef(deps.pool, input.intent);
  if (before === undefined) throw new PaymentError('PAYMENT.UNKNOWN_INTENT');
  if (before.state !== 'created' && before.state !== 'pending') return viewOf(before);
  const answer = await askGateway(deps, before);
  if (answer.kind === 'pending') throw new PaymentError('PAYMENT.STILL_PAYING');
  if (answer.kind === 'unknown') throw new PaymentError('PAYMENT.GATEWAY_UNAVAILABLE');
  if (answer.kind === 'captured') return viewOf(before);
  const at = nowOf(deps);
  const row = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const locked = await intentById(tx, before.payment_intent_id, true);
    await recordFailure(tx, locked, answer.failure, at, input);
    return intentById(tx, before.payment_intent_id);
  });
  return viewOf(row);
}
