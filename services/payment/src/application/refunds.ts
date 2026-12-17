import type { RefundState, RefundView } from '@kalakar/contracts';
import { transaction, type Tx } from '@kalakar/db';
import { newUuidV7 } from '@kalakar/ids';
import { PaymentError } from '../domain/errors.js';
import { nowOf, type PaymentDeps } from './deps.js';
import { askGateway, gatewayOf, intentById, intentByRef, type IntentRow } from './intents.js';

type Reader = Pick<Tx, 'query'>;

interface RefundRow {
  refund_id: string;
  payment_intent_id: string;
  amount_minor: bigint;
  reason_code: string;
  state: RefundState;
  idempotency_key: string;
  gateway_refund_ref: string | null;
  before_invoice: boolean;
  requested_at: Date;
  completed_at: Date | null;
}

const COLUMNS = `refund_id, payment_intent_id, amount_minor, reason_code, state, idempotency_key,
  gateway_refund_ref, before_invoice, requested_at, completed_at`;

const REASON = /^[A-Z]+\.[A-Z_]+$/;
const KEY = /^[A-Za-z0-9_.:-]{1,200}$/;
const ACTOR = /^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|system:[a-z_]+\.[a-z_]+)$/;

function viewOf(row: RefundRow, intent: string): RefundView {
  return {
    refund: row.refund_id,
    intent,
    amountMinor: row.amount_minor,
    reasonCode: row.reason_code,
    state: row.state,
    beforeInvoice: row.before_invoice,
    requestedAt: row.requested_at,
    completedAt: row.completed_at,
  };
}

async function refundByKey(db: Reader, key: string): Promise<RefundRow | undefined> {
  const { rows } = await db.query<RefundRow>(
    `SELECT ${COLUMNS} FROM app.refund WHERE idempotency_key = $1`,
    [key],
  );
  return rows[0];
}

/** Money already promised back: completed, or on its way. */
async function committed(db: Reader, intentId: string): Promise<bigint> {
  const { rows } = await db.query<{ total: bigint | null }>(
    `SELECT sum(amount_minor)::bigint AS total FROM app.refund
      WHERE payment_intent_id = $1 AND state IN ('requested', 'approved', 'processing', 'completed')`,
    [intentId],
  );
  return rows[0]?.total ?? 0n;
}

/** Whether an invoice of this order stands (a credit note reverses one whole). */
async function invoiced(db: Reader, row: IntentRow): Promise<boolean> {
  const { rowCount } = await db.query(
    `SELECT 1 FROM app.invoice_register i
      WHERE i.order_ref = $1 AND i.reverses_invoice_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM app.invoice_register c WHERE c.reverses_invoice_id = i.invoice_id)`,
    [row.order_ref],
  );
  return (rowCount ?? 0) > 0;
}

/**
 * Money back (DM-04 §09; task 3.16). One refund per key: asking again gives the same refund and,
 * if the gateway was never reached, reaches it now with the same receipt, which the gateway
 * refuses to pay twice. A refund of money taken before any invoice needs no credit note (DM-04
 * v1.3, decision 0098); one of an invoiced sale waits for its credit note, which is refused by name
 * until the invoice exists and the accountant's rates do.
 */
export async function refund(
  deps: PaymentDeps,
  input: {
    readonly intent: string;
    readonly amountMinor: bigint | null;
    readonly reasonCode: string;
    readonly key: string;
    readonly actor: string;
    readonly correlationId: string;
  },
): Promise<RefundView> {
  const gateway = gatewayOf(deps);
  if (
    !REASON.test(input.reasonCode) ||
    !KEY.test(input.key) ||
    !ACTOR.test(input.actor) ||
    (input.amountMinor !== null && input.amountMinor <= 0n)
  ) {
    throw new PaymentError('PAYMENT.BAD_REQUEST');
  }
  const found = await intentByRef(deps.pool, input.intent);
  if (found === undefined) throw new PaymentError('PAYMENT.UNKNOWN_INTENT');
  const at = nowOf(deps);
  const made = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const row = await intentById(tx, found.payment_intent_id, true);
    const again = await refundByKey(tx, input.key);
    if (again !== undefined) {
      if (again.payment_intent_id !== row.payment_intent_id) {
        throw new PaymentError('PAYMENT.REFUND_KEY_REUSED');
      }
      return again;
    }
    if (row.state !== 'captured' && row.state !== 'partly_refunded') {
      throw new PaymentError('PAYMENT.NOT_CAPTURED');
    }
    const left = row.captured_amount_minor - (await committed(tx, row.payment_intent_id));
    const amount = input.amountMinor ?? left;
    if (amount <= 0n || amount > left) throw new PaymentError('PAYMENT.NOTHING_TO_REFUND');
    if (await invoiced(tx, row)) throw new PaymentError('PAYMENT.CREDIT_NOTE_FIRST');
    const id = newUuidV7(at);
    await tx.query(
      `INSERT INTO app.refund (refund_id, payment_intent_id, amount_minor, currency_code,
         reason_code, state, idempotency_key, requested_at, before_invoice, is_synthetic)
       VALUES ($1, $2, $3, 'INR', $4, 'processing', $5, $6, true, $7)`,
      [
        id,
        row.payment_intent_id,
        amount.toString(),
        input.reasonCode,
        input.key,
        at,
        row.is_synthetic,
      ],
    );
    const { rows } = await tx.query<RefundRow>(
      `SELECT ${COLUMNS} FROM app.refund WHERE refund_id = $1`,
      [id],
    );
    const [inserted] = rows;
    if (inserted === undefined) throw new Error('refund not written');
    return inserted;
  });
  if (made.state !== 'processing' || made.gateway_refund_ref !== null) {
    return viewOf(made, input.intent);
  }
  // The gateway refunds a payment, not an order: its captured payment is asked for first.
  const answer = await askGateway(deps, found);
  if (answer.kind !== 'captured') {
    deps.alarm('payment.refund_not_sent', { intent: input.intent, gateway: gateway.name });
    throw new PaymentError('PAYMENT.GATEWAY_UNAVAILABLE');
  }
  let started;
  try {
    started = await gateway.refund({
      paymentRef: answer.payment.paymentRef,
      amountMinor: made.amount_minor,
      receipt: made.refund_id,
    });
  } catch {
    deps.alarm('payment.refund_not_sent', { intent: input.intent, gateway: gateway.name });
    throw new PaymentError('PAYMENT.GATEWAY_UNAVAILABLE');
  }
  const after = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    await tx.query(
      `UPDATE app.refund SET gateway_refund_ref = $2
        WHERE refund_id = $1 AND gateway_refund_ref IS NULL`,
      [made.refund_id, started.refundRef],
    );
    const { rows } = await tx.query<RefundRow>(
      `SELECT ${COLUMNS} FROM app.refund WHERE refund_id = $1`,
      [made.refund_id],
    );
    const [row] = rows;
    if (row === undefined) throw new Error('refund not found');
    return row;
  });
  return viewOf(after, input.intent);
}

export async function refundsOf(deps: PaymentDeps, intent: string): Promise<readonly RefundView[]> {
  const found = await intentByRef(deps.pool, intent);
  if (found === undefined) return [];
  const { rows } = await deps.pool.query<RefundRow>(
    `SELECT ${COLUMNS} FROM app.refund WHERE payment_intent_id = $1 ORDER BY requested_at, refund_id`,
    [found.payment_intent_id],
  );
  return rows.map((row) => viewOf(row, intent));
}
