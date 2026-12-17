import { transaction, type Tx } from '@kalakar/db';
import { SettlementReconciled, rfc3339 } from '@kalakar/events';
import { newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import type { SettlementItem, SettlementReport } from '../domain/gateway.js';
import { FORM, nowOf, type PaymentDeps } from './deps.js';
import { gatewayOf, intentByGatewayOrder } from './intents.js';

const SETTLER = 'system:payment.settlement_reconciler';

/** The India calendar day before this instant: the day whose settlements are asked for. */
export function yesterdayInIndia(at: Date): string {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(at);
  const noon = new Date(`${day}T12:00:00+05:30`);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
    new Date(noon.getTime() - 24 * 60 * 60 * 1000),
  );
}

interface Line {
  readonly intent: string | null;
  readonly refund: string | null;
  readonly amountMinor: bigint;
  readonly feeMinor: bigint;
  readonly matched: boolean;
  readonly reason: string | null;
}

async function lineOf(tx: Tx, gateway: string, item: SettlementItem): Promise<Line | 'unknown'> {
  if (item.kind === 'payment') {
    const intent =
      item.orderRef === null ? undefined : await intentByGatewayOrder(tx, gateway, item.orderRef);
    if (intent === undefined) return 'unknown';
    const matched = intent.captured_amount_minor === item.amountMinor;
    return {
      intent: intent.payment_intent_id,
      refund: null,
      amountMinor: item.amountMinor,
      feeMinor: item.feeMinor + item.taxMinor,
      matched,
      reason: matched ? null : 'SETTLE.AMOUNT_DIFFERS',
    };
  }
  const { rows } = await tx.query<{ refund_id: string; amount_minor: bigint; state: string }>(
    `SELECT r.refund_id, r.amount_minor, r.state FROM app.refund r
       JOIN app.payment_intent p USING (payment_intent_id)
      WHERE r.gateway_refund_ref = $1 AND p.gateway = $2`,
    [item.entityRef, gateway],
  );
  const [refund] = rows;
  if (refund === undefined) return 'unknown';
  const matched = refund.state === 'completed' && refund.amount_minor === item.amountMinor;
  return {
    intent: null,
    refund: refund.refund_id,
    amountMinor: -item.amountMinor,
    feeMinor: item.feeMinor + item.taxMinor,
    matched,
    reason: matched ? null : 'SETTLE.REFUND_DIFFERS',
  };
}

/**
 * One gateway payout, line by line (DM-04 §10; task 3.17). A line is a capture or a refund of ours
 * and matched when the amounts agree; a payment the books do not know cannot be a line at all, so
 * it is the variance. A settlement with any variance stays disputed and a person is told; only a
 * clean one is reconciled, and only that funds the reserve (D-32).
 */
async function record(deps: PaymentDeps, gateway: string, report: SettlementReport) {
  const at = nowOf(deps);
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const { rowCount } = await tx.query(
      'SELECT 1 FROM app.settlement WHERE gateway = $1 AND gateway_settlement_ref = $2',
      [gateway, report.settlementRef],
    );
    if (rowCount !== 0) return;
    const lines: Line[] = [];
    let unknown = 0n;
    for (const item of report.items) {
      const line = await lineOf(tx, gateway, item);
      if (line === 'unknown') {
        unknown += item.kind === 'payment' ? item.amountMinor : -item.amountMinor;
        continue;
      }
      lines.push(line);
    }
    const signed = (item: SettlementItem) =>
      item.kind === 'payment' ? item.amountMinor : -item.amountMinor;
    const gross = report.items.reduce((sum, item) => sum + signed(item), 0n);
    const fee = report.items.reduce((sum, item) => sum + item.feeMinor, 0n);
    const tax = report.items.reduce((sum, item) => sum + item.taxMinor, 0n);
    if (gross <= 0n) {
      deps.alarm('payment.settlement_not_positive', { settlement: report.settlementRef });
      return;
    }
    const unmatched = lines
      .filter((line) => !line.matched)
      .reduce((sum, line) => sum + line.amountMinor, 0n);
    const variance = unknown + unmatched;
    const clean = variance === 0n && lines.every((line) => line.matched);
    const id = newUuidV7(at);
    await tx.query(
      `INSERT INTO app.settlement (settlement_id, gateway, gateway_settlement_ref, gross_minor,
         fee_minor, tax_on_fee_minor, net_minor, currency_code, state, variance_minor, settled_on,
         reconciled_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'INR', $8, $9, $10, $11)`,
      [
        id,
        gateway,
        report.settlementRef,
        gross.toString(),
        fee.toString(),
        tax.toString(),
        (gross - fee - tax).toString(),
        clean ? 'reconciled' : 'disputed',
        variance.toString(),
        report.settledOn,
        clean ? at : null,
      ],
    );
    for (const line of lines) {
      await tx.query(
        `INSERT INTO app.settlement_line (settlement_line_id, settlement_id, payment_intent_id,
           refund_id, amount_minor, fee_minor, matched, mismatch_reason_code)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          newUuidV7(at),
          id,
          line.intent,
          line.refund,
          line.amountMinor.toString(),
          line.feeMinor.toString(),
          line.matched,
          line.reason,
        ],
      );
    }
    if (!clean) {
      deps.alarm('payment.settlement_disputed', { settlement: report.settlementRef });
      return;
    }
    await writeOutbox(
      tx,
      FORM,
      SettlementReconciled.topic,
      SettlementReconciled.create({
        aggregateId: toDisplayId('pay', id as Id<'pay'>),
        context: {
          actor: SETTLER,
          correlationId: toDisplayId('req', newUuidV7(at) as Id<'req'>),
          isSynthetic: gateway === 'stand_in',
        },
        occurredAt: at,
        payload: {
          settlement_ref: id,
          gateway: gateway === 'razorpay' ? 'razorpay' : 'stand_in',
          settled_on: report.settledOn,
          currency_code: 'INR',
          gross_minor: gross.toString(),
          fee_minor: fee.toString(),
          tax_on_fee_minor: tax.toString(),
          net_minor: (gross - fee - tax).toString(),
          reconciled_at: rfc3339(at),
        },
      }),
    );
  });
}

/** The day's settlements from the gateway, each recorded once (plan §B9: daily). */
export async function reconcileDay(deps: PaymentDeps, day: string): Promise<void> {
  const gateway = gatewayOf(deps);
  const reports = await gateway.settlements(day);
  for (const report of reports) {
    try {
      await record(deps, gateway.name, report);
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : 'unexpected';
      deps.alarm('payment.settlement_not_recorded', {
        settlement: report.settlementRef,
        error: code,
      });
    }
  }
}
