import { createHash } from 'node:crypto';
import type { Bff } from '@kalakar/contracts';
import { transaction, type Tx } from '@kalakar/db';
import { PaymentCaptured, RefundCompleted, rfc3339 } from '@kalakar/events';
import { newUuidV7 } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import type { WebhookEvent, WebhookRejection } from '../domain/gateway.js';
import { FORM, RECORDER, nowOf, type PaymentDeps } from './deps.js';
import {
  intentByGatewayOrder,
  intentById,
  orderRefOf,
  recordFailure,
  type IntentRow,
} from './intents.js';

/** Where the gateway calls: `POST /api/payments/razorpay/webhook`, the stand-in included. */
export const WEBHOOK_PATH = '/razorpay/webhook';

type Outcome =
  'applied' | 'duplicate_ignored' | 'rejected_signature' | 'rejected_stale' | 'rejected_unknown';

interface Logged {
  readonly providerEventId: string;
  readonly eventType: string;
  readonly intent: string | null;
  readonly verified: boolean;
  readonly fresh: boolean;
  readonly outcome: Outcome;
  readonly reason: string | null;
  readonly providerTimestamp: Date;
}

/** DM-04 T-04.03: every arrival, applied or not, with why; the body itself only as its digest. */
async function log(tx: Tx, gateway: string, hash: Buffer, row: Logged, synthetic: boolean) {
  await tx.query(
    `INSERT INTO app.gateway_event (gateway_event_id, gateway, provider_event_id, event_type,
       payment_intent_id, signature_verified, within_replay_window, processing_outcome,
       rejection_reason_code, provider_timestamp, payload_hash, is_synthetic)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      newUuidV7(),
      gateway,
      row.providerEventId,
      row.eventType,
      row.intent,
      row.verified,
      row.fresh,
      row.outcome,
      row.reason,
      row.providerTimestamp,
      hash,
      synthetic,
    ],
  );
}

/** The global dedup (DM-04 §04): true the first time this gateway's event ID is seen, ever. */
async function firstSeen(tx: Tx, gateway: string, providerEventId: string): Promise<boolean> {
  const { rows } = await tx.query<{ seen_count: number }>(
    `INSERT INTO app.gateway_event_seen (gateway, provider_event_id) VALUES ($1, $2)
     ON CONFLICT (gateway, provider_event_id)
       DO UPDATE SET seen_count = app.gateway_event_seen.seen_count + 1
     RETURNING seen_count`,
    [gateway, providerEventId],
  );
  return rows[0]?.seen_count === 1;
}

interface RefundRow {
  refund_id: string;
  payment_intent_id: string;
  amount_minor: bigint;
  reason_code: string;
  state: string;
  credit_note_id: string | null;
}

async function refundOf(tx: Tx, event: WebhookEvent): Promise<RefundRow | undefined> {
  const refund = event.refund;
  if (refund === null) return undefined;
  // Our own key came back as its receipt: found even before the gateway's reference was stored.
  const { rows } = await tx.query<RefundRow>(
    `SELECT refund_id, payment_intent_id, amount_minor, reason_code, state, credit_note_id
       FROM app.refund
      WHERE gateway_refund_ref = $1 OR refund_id::text = $2
      ORDER BY (gateway_refund_ref = $1) DESC NULLS LAST LIMIT 1 FOR UPDATE`,
    [refund.refundRef, refund.receipt ?? ''],
  );
  return rows[0];
}

const capturedStates = new Set(['captured', 'refunded', 'partly_refunded']);

/** What one proven, fresh event does to its intent; the outcome the log records. */
async function apply(
  deps: PaymentDeps,
  tx: Tx,
  event: WebhookEvent,
  row: IntentRow,
  refund: RefundRow | undefined,
  context: { readonly actor: string; readonly correlationId: string },
): Promise<{ outcome: Outcome; reason: string | null }> {
  const at = nowOf(deps);
  const applied = { outcome: 'applied' as const, reason: null };
  const again = { outcome: 'duplicate_ignored' as const, reason: null };
  const shared = { context: { ...context, isSynthetic: row.is_synthetic }, occurredAt: at };
  const payment = event.payment;
  switch (event.eventType) {
    case 'payment.authorized': {
      if (row.state !== 'created') return again;
      await tx.query(
        `UPDATE app.payment_intent SET state = 'pending', method = $2 WHERE payment_intent_id = $1`,
        [row.payment_intent_id, payment?.method ?? null],
      );
      return applied;
    }
    case 'payment.captured': {
      if (payment === null) return { outcome: 'rejected_unknown', reason: 'GATEWAY.UNREADABLE' };
      // The same money told again under a new event ID: the over-capture arithmetic's case (§03).
      if (capturedStates.has(row.state)) return again;
      if (payment.amountMinor !== row.amount_minor || payment.currency !== 'INR') {
        deps.alarm('payment.capture_differs', { intent: row.display_id });
        return { outcome: 'rejected_unknown', reason: 'GATEWAY.AMOUNT_MISMATCH' };
      }
      const capturedAt = event.createdAt;
      await tx.query(
        `UPDATE app.payment_intent
            SET state = 'captured', failure_class = NULL, captured_amount_minor = $2,
                captured_at = $3, method = COALESCE($4, method)
          WHERE payment_intent_id = $1`,
        [row.payment_intent_id, payment.amountMinor.toString(), capturedAt, payment.method],
      );
      await writeOutbox(
        tx,
        FORM,
        PaymentCaptured.topic,
        PaymentCaptured.create({
          aggregateId: row.display_id,
          ...shared,
          payload: {
            order_ref: orderRefOf(row),
            currency_code: 'INR',
            captured_minor: payment.amountMinor.toString(),
            method: payment.method,
            captured_at: rfc3339(capturedAt),
          },
        }),
      );
      return applied;
    }
    case 'payment.failed': {
      if (payment?.failure === null || payment?.failure === undefined) {
        return { outcome: 'rejected_unknown', reason: 'GATEWAY.UNREADABLE' };
      }
      return (await recordFailure(tx, row, payment.failure, at, context)) ? applied : again;
    }
    case 'refund.created':
      return applied;
    case 'refund.processed': {
      if (refund === undefined || event.refund === null) {
        deps.alarm('payment.refund_unknown', { intent: row.display_id });
        return { outcome: 'rejected_unknown', reason: 'GATEWAY.UNKNOWN_REFUND' };
      }
      if (refund.state === 'completed') return again;
      if (event.refund.amountMinor !== refund.amount_minor) {
        deps.alarm('payment.refund_differs', { intent: row.display_id });
        return { outcome: 'rejected_unknown', reason: 'GATEWAY.AMOUNT_MISMATCH' };
      }
      await tx.query(
        `UPDATE app.refund SET state = 'completed', completed_at = $2, gateway_refund_ref = $3
          WHERE refund_id = $1`,
        [refund.refund_id, event.createdAt, event.refund.refundRef],
      );
      const refunded = row.refunded_amount_minor + refund.amount_minor;
      await tx.query(
        `UPDATE app.payment_intent SET refunded_amount_minor = $2,
                state = CASE WHEN $2 = captured_amount_minor THEN 'refunded' ELSE 'partly_refunded' END
          WHERE payment_intent_id = $1`,
        [row.payment_intent_id, refunded.toString()],
      );
      await writeOutbox(
        tx,
        FORM,
        RefundCompleted.topic,
        RefundCompleted.create({
          aggregateId: row.display_id,
          ...shared,
          payload: {
            order_ref: orderRefOf(row),
            refund_ref: refund.refund_id,
            currency_code: 'INR',
            refunded_minor: refund.amount_minor.toString(),
            reason_code: refund.reason_code,
            credit_note_ref: refund.credit_note_id,
            completed_at: rfc3339(event.createdAt),
          },
        }),
      );
      return applied;
    }
    case 'refund.failed': {
      if (refund === undefined)
        return { outcome: 'rejected_unknown', reason: 'GATEWAY.UNKNOWN_REFUND' };
      if (refund.state === 'completed' || refund.state === 'failed') return again;
      await tx.query(
        `UPDATE app.refund SET state = 'failed', state_reason_code = 'GATEWAY.REFUND_FAILED'
          WHERE refund_id = $1`,
        [refund.refund_id],
      );
      // Money owed back that did not move: a person must see it within the hour.
      deps.alarm('payment.refund_failed', { intent: row.display_id });
      return applied;
    }
    default:
      return { outcome: 'rejected_unknown', reason: 'GATEWAY.EVENT_NOT_USED' };
  }
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest();

/**
 * The gateway's door (DM-04 §04; task 3.15). Anyone can reach it, so its signature over the exact
 * bytes comes first, then its age, then the global dedup; only then is anything changed, in the
 * same transaction that logs it. A call that is not proven is logged and answered 401, so the
 * gateway keeps retrying while a secret is wrong; one that is too old 400; one we cannot act on 200,
 * because asking again would not change it.
 */
export function paymentWebhook(deps: PaymentDeps): Bff {
  return {
    name: 'payments',
    wantsRaw: true,
    isPublic: (method, path) => method === 'POST' && path === WEBHOOK_PATH,
    async handle({ path, raw, correlationId }) {
      const gateway = deps.gateway;
      if (gateway === null || raw === undefined || path !== WEBHOOK_PATH) return { status: 404 };
      const at = nowOf(deps);
      const read = gateway.readWebhook(raw, at);
      const hash = sha256(raw.body);
      const synthetic = !deps.production;
      const context = { actor: RECORDER, correlationId };
      const rejected = (read: WebhookRejection) =>
        transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
          const event = read.kind === 'stale' ? read.event : null;
          await log(
            tx,
            gateway.name,
            hash,
            {
              providerEventId:
                event?.providerEventId ??
                (read.kind === 'stale' ? null : read.providerEventId) ??
                `unproven:${hash.toString('hex').slice(0, 32)}`,
              eventType: event?.eventType ?? 'unknown',
              intent: null,
              verified: read.kind !== 'unproven',
              fresh: false,
              outcome:
                read.kind === 'unproven'
                  ? 'rejected_signature'
                  : read.kind === 'stale'
                    ? 'rejected_stale'
                    : 'rejected_unknown',
              reason:
                read.kind === 'unproven'
                  ? 'GATEWAY.BAD_SIGNATURE'
                  : read.kind === 'stale'
                    ? 'GATEWAY.OUTSIDE_WINDOW'
                    : 'GATEWAY.UNREADABLE',
              providerTimestamp: event?.createdAt ?? at,
            },
            synthetic,
          );
        });
      if ('kind' in read) {
        await rejected(read);
        if (read.kind === 'unproven')
          deps.alarm('payment.webhook_unproven', { gateway: gateway.name });
        return { status: read.kind === 'unproven' ? 401 : 400 };
      }
      await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const refund = await refundOf(tx, read);
        const orderRef = read.payment?.orderRef ?? null;
        const found =
          refund !== undefined
            ? await intentById(tx, refund.payment_intent_id, true)
            : orderRef === null
              ? undefined
              : await intentByGatewayOrder(tx, gateway.name, orderRef);
        const base = {
          providerEventId: read.providerEventId,
          eventType: read.eventType,
          verified: true,
          fresh: true,
          providerTimestamp: read.createdAt,
        };
        if (found === undefined) {
          await log(
            tx,
            gateway.name,
            hash,
            { ...base, intent: null, outcome: 'rejected_unknown', reason: 'GATEWAY.UNKNOWN_ORDER' },
            synthetic,
          );
          return;
        }
        const row = await intentById(tx, found.payment_intent_id, true);
        if (!(await firstSeen(tx, gateway.name, read.providerEventId))) {
          await log(
            tx,
            gateway.name,
            hash,
            { ...base, intent: row.payment_intent_id, outcome: 'duplicate_ignored', reason: null },
            row.is_synthetic,
          );
          return;
        }
        const { outcome, reason } = await apply(deps, tx, read, row, refund, context);
        await log(
          tx,
          gateway.name,
          hash,
          { ...base, intent: row.payment_intent_id, outcome, reason },
          row.is_synthetic,
        );
      });
      return { status: 200 };
    },
  };
}
