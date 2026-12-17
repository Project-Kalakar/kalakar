import type { Tx } from '@kalakar/db';
import {
  BatchReconciled,
  BatchSealed,
  ItemDispatched,
  ItemPacked,
  ItemReceived,
  OrderClosed,
  OrderDelivered,
  OrderPaid,
  PieceReadyReported,
  QCFailed,
  QCPassed,
  type Envelope,
} from '@kalakar/events';
import { consumer, type Consumer } from '@kalakar/outbox';
import { isTerminal, type Saga } from '@kalakar/sagas';
import { FORM, RUNNER, SAGAS, SAGA_TYPE, nowOf, type OrderEngineDeps } from './deps.js';
import { recorded } from './payment-steps.js';

/**
 * DM-18 §06's forward path, in the order a piece walks it. A hub-held piece starts at its
 * inspection, a village-held one at its maker's confirmation.
 */
export const PATH = [
  'await_artisan_confirmation',
  'await_batch_departure',
  'await_hub_intake',
  'await_reconciliation',
  'await_quality_check',
  'await_packing',
  'await_dispatch',
  'await_delivery',
  'await_return_window',
] as const;
export type PathStep = (typeof PATH)[number];
const rank = (step: string) => PATH.indexOf(step as PathStep);

/** Where each piece of a routed order starts: its posture, as SVC-03 holds it at payment. */
export type Routes = Readonly<Record<string, PathStep>>;

const commandOf = (envelope: Envelope) => ({
  actor: RUNNER,
  correlationId: envelope.correlation_id,
});

/** The routed pieces, and each piece's price, as the saga recorded them. */
export async function routesOf(
  tx: Pick<Tx, 'query'>,
  saga: Saga,
): Promise<{ routes: Routes; prices: Readonly<Record<string, string>> }> {
  const steps = await SAGAS.steps(tx, saga.sagaId);
  const routed = steps.find(
    (step) => step.stepName === 'route_by_hold_status' && step.outcome === 'succeeded',
  );
  const placed = steps.find((step) => step.stepName === 'await_payment');
  const routes = (routed?.response as { routes?: Routes } | null)?.routes ?? {};
  const prices = (placed?.request as { prices?: Record<string, string> } | null)?.prices ?? {};
  return { routes, prices };
}

/** The furthest step each piece has passed, from the attempts that name it (DM-18 §06). */
async function passed(tx: Tx, saga: Saga): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const step of await SAGAS.steps(tx, saga.sagaId)) {
    const piece = (step.request as { piece?: string } | null)?.piece;
    const at = rank(step.stepName);
    if (
      piece === undefined ||
      at < 0 ||
      (step.outcome !== 'succeeded' && step.outcome !== 'skipped')
    ) {
      continue;
    }
    out.set(piece, Math.max(out.get(piece) ?? -1, at));
  }
  return out;
}

/**
 * The saga is where its slowest piece is (DM-18 §06): the earliest step any live piece waits at.
 * Released pieces (F-03) wait for nothing.
 */
async function settle(tx: Tx, saga: Saga, at: Date) {
  const { routes } = await routesOf(tx, saga);
  const steps = await SAGAS.steps(tx, saga.sagaId);
  // A piece refunded after its inspection (F-03) waits for nothing more.
  const gone = new Set(
    steps
      .filter((step) => step.stepName === 'refund_payment' && step.outcome === 'succeeded')
      .map((step) => (step.request as { piece?: string } | null)?.piece)
      .filter((piece): piece is string => piece !== undefined),
  );
  const done = await passed(tx, saga);
  let slowest: number = PATH.length;
  for (const [piece, start] of Object.entries(routes)) {
    if (gone.has(piece)) continue;
    const next = Math.max(rank(start), (done.get(piece) ?? -1) + 1);
    slowest = Math.min(slowest, next);
  }
  const target: PathStep = PATH[Math.min(slowest, PATH.length - 1)] ?? 'await_return_window';
  // Completed only from running, and running only at a forward step (DM-18 §05).
  const running =
    saga.status === 'running' && saga.currentStep === target
      ? saga
      : await SAGAS.move(tx, saga, { status: 'running', step: target, at });
  await SAGAS.move(tx, running, { status: slowest >= PATH.length ? 'completed' : 'awaiting', at });
}

/** One piece passed one step: recorded as its own decided attempt, the piece in its request. */
async function pieceDid(
  tx: Tx,
  saga: Saga,
  piece: string,
  step: PathStep,
  outcome: 'succeeded' | 'skipped',
  at: Date,
  response: unknown = null,
) {
  const { step: attempt } = await SAGAS.begin(tx, saga, step, { request: { piece }, at });
  await SAGAS.decide(tx, attempt, {
    outcome,
    ...(outcome === 'skipped' ? { reason: 'FULFIL.PASSED_BY_LATER_FACT' } : {}),
    response,
    at,
  });
}

/** The saga that routed this piece, open, its row locked. */
async function sagaOfPiece(tx: Tx, piece: string): Promise<Saga | undefined> {
  const { rows } = await tx.query<{ saga_id: string }>(
    `SELECT saga_id FROM app.saga_step
      WHERE saga_type = $1 AND step_name = 'route_by_hold_status' AND outcome = 'succeeded'
        AND response -> 'routes' ? $2
      ORDER BY started_at DESC LIMIT 1`,
    [SAGA_TYPE, piece],
  );
  const found = rows[0] === undefined ? undefined : await SAGAS.lock(tx, rows[0].saga_id);
  return found === undefined || isTerminal(found.status) ? undefined : found;
}

/**
 * `OrderPaid`: route the order (DM-18 §06's `route_by_hold_status`). Each piece's posture is asked of
 * SVC-03 before the record; SVC-09 is told fulfilment has started (paid → fulfilling).
 */
export async function whenPaid(
  deps: OrderEngineDeps,
  envelope: Envelope,
): Promise<(tx: Tx) => Promise<void>> {
  const paid = OrderPaid.read(envelope);
  const pieces = paid.allocations.map((one) => one.piece_ref);
  const found = await deps.pieces().pieces(pieces);
  const routes: Record<string, PathStep> = {};
  for (const piece of pieces) {
    const travel = found.find((one) => one.piece === piece);
    routes[piece] =
      travel?.stockPosture === 'hub_held' || travel?.location === 'at_hub'
        ? 'await_quality_check'
        : 'await_artisan_confirmation';
  }
  await deps.orders().startFulfilment({ order: envelope.aggregate_id, ...commandOf(envelope) });
  return async (tx) => {
    const saga = await SAGAS.byKey(tx, SAGA_TYPE, envelope.aggregate_id);
    const now = saga === undefined ? undefined : await SAGAS.lock(tx, saga.sagaId);
    if (now === undefined || isTerminal(now.status) || now.currentStep !== 'route_by_hold_status') {
      return;
    }
    const at = nowOf(deps);
    const { step } = await SAGAS.begin(tx, now, 'route_by_hold_status', { at });
    await SAGAS.decide(tx, step, { outcome: 'succeeded', response: { routes }, at });
    const running = await SAGAS.move(tx, now, { status: 'running', at });
    await settle(tx, running, at);
  };
}

/** A fact about one piece moves it on; the saga follows its slowest piece. */
async function pieceFact(
  deps: OrderEngineDeps,
  tx: Tx,
  piece: string,
  step: PathStep,
  response: unknown,
) {
  const saga = await sagaOfPiece(tx, piece);
  if (saga === undefined) return;
  const at = nowOf(deps);
  const done = await passed(tx, saga);
  if ((done.get(piece) ?? -1) >= rank(step)) return;
  const { routes } = await routesOf(tx, saga);
  const start = routes[piece];
  if (start === undefined) return;
  // A later fact passes the steps before it that nobody reported (DM-08's batch, here only at the hub).
  for (let i = Math.max(rank(start), (done.get(piece) ?? -1) + 1); i < rank(step); i += 1) {
    const skipped = PATH[i];
    if (skipped !== undefined) await pieceDid(tx, saga, piece, skipped, 'skipped', at);
  }
  await pieceDid(tx, saga, piece, step, 'succeeded', at, response);
  const now = await SAGAS.lock(tx, saga.sagaId);
  if (now !== undefined && !isTerminal(now.status) && now.status !== 'compensating') {
    await settle(tx, now, at);
  }
}

/**
 * `eng_order.hub` and `eng_order.piece`: the village leg and the hub's work on a sold piece (DM-18
 * §06). A minor QC failure is rework at the hub; a major one is F-03, `qcFailed`'s.
 */
export function fulfilmentFacts(
  deps: OrderEngineDeps,
  qcFailed: (envelope: Envelope) => Promise<'handled' | 'duplicate'>,
): Consumer[] {
  const record = (
    group: string,
    topic: Consumer['topic'],
    eventTypes: readonly string[],
    effect: (tx: Tx, envelope: Envelope) => Promise<void>,
  ) =>
    consumer({
      group,
      topic,
      eventTypes,
      pool: deps.pool,
      form: FORM,
      isolation: 'READ COMMITTED',
      effect,
    });
  const hub = record(
    'eng_order.hub',
    QCPassed.topic,
    [ItemReceived.eventType, QCPassed.eventType, ItemPacked.eventType, ItemDispatched.eventType],
    async (tx, envelope) => {
      const piece = envelope.aggregate_id;
      switch (envelope.event_type) {
        case ItemReceived.eventType:
          return pieceFact(deps, tx, piece, 'await_hub_intake', null);
        case QCPassed.eventType:
          return pieceFact(deps, tx, piece, 'await_quality_check', null);
        case ItemPacked.eventType:
          return pieceFact(deps, tx, piece, 'await_packing', null);
        default:
          return pieceFact(deps, tx, piece, 'await_dispatch', {
            awb: ItemDispatched.read(envelope).awb,
          });
      }
    },
  );
  const withFailures: Consumer = {
    ...hub,
    eventTypes: [...hub.eventTypes, QCFailed.eventType],
    handle: (envelope) =>
      envelope.event_type === QCFailed.eventType ? qcFailed(envelope) : hub.handle(envelope),
  };
  const village = record(
    'eng_order.piece',
    PieceReadyReported.topic,
    [PieceReadyReported.eventType],
    async (tx, envelope) => {
      const report = PieceReadyReported.read(envelope);
      if (!report.ready) return;
      await pieceFact(deps, tx, envelope.aggregate_id, 'await_artisan_confirmation', null);
    },
  );
  const batch = record(
    'eng_order.batch',
    BatchSealed.topic,
    [BatchSealed.eventType, BatchReconciled.eventType],
    async (tx, envelope) => {
      if (envelope.event_type === BatchSealed.eventType) {
        for (const line of BatchSealed.read(envelope).lines) {
          if (line.line_kind === 'sold_piece') {
            await pieceFact(deps, tx, line.piece_ref, 'await_batch_departure', {
              batch: envelope.aggregate_id,
            });
          }
        }
        return;
      }
      // A piece missing or damaged at reconciliation is DM-18's NOT_RECONCILED path, a person's
      // until its compensations are built; a matched one passes.
      for (const line of BatchReconciled.read(envelope).lines) {
        if (line.line_kind === 'sold_piece' && line.outcome === 'matched') {
          await pieceFact(deps, tx, line.piece_ref, 'await_reconciliation', {
            batch: envelope.aggregate_id,
          });
        }
      }
    },
  );
  return [withFailures, village, batch];
}

/** `OrderDelivered`: each delivered piece passes its delivery; `OrderClosed` ends the saga. */
export async function delivered(deps: OrderEngineDeps, tx: Tx, envelope: Envelope): Promise<void> {
  const event = OrderDelivered.read(envelope);
  for (const piece of event.piece_refs) {
    await pieceFact(deps, tx, piece, 'await_delivery', { shipment: event.shipment_ref });
  }
}

export async function closed(deps: OrderEngineDeps, tx: Tx, envelope: Envelope): Promise<void> {
  OrderClosed.read(envelope);
  const found = await SAGAS.byKey(tx, SAGA_TYPE, envelope.aggregate_id);
  const saga = found === undefined ? undefined : await SAGAS.lock(tx, found.sagaId);
  if (saga === undefined || isTerminal(saga.status)) return;
  const at = nowOf(deps);
  const { routes } = await routesOf(tx, saga);
  const done = await passed(tx, saga);
  for (const piece of Object.keys(routes)) {
    if ((done.get(piece) ?? -1) === rank('await_delivery')) {
      await pieceDid(tx, saga, piece, 'await_return_window', 'succeeded', at);
    }
  }
  await settle(tx, saga, at);
}

/**
 * F-03 (DM-18 §06, blueprint §11; task 3.32): a piece failed its inspection outright. A one-of-one has
 * no sibling to offer, and re-sourcing waits for a piece its maker has not made, so the ranked
 * resolution's one open path is the refund: the piece let go, or the order cancelled when it was the
 * last, the money for it sent back, and the apology credit left to a person while its figure is null.
 */
export function qcFailure(deps: OrderEngineDeps) {
  const spec = { group: 'eng_order.hub', topic: QCFailed.topic } as const;
  return async (envelope: Envelope): Promise<'handled' | 'duplicate'> => {
    const failed = QCFailed.read(envelope);
    const piece = envelope.aggregate_id;
    const quiet = () => recorded(deps, spec, envelope, () => Promise.resolve());
    if (failed.verdict !== 'failed_major') return quiet();
    const { rows } = await deps.pool.query<{ saga_id: string }>(
      `SELECT saga_id FROM app.saga_step
        WHERE saga_type = $1 AND step_name = 'route_by_hold_status' AND outcome = 'succeeded'
          AND response -> 'routes' ? $2
        ORDER BY started_at DESC LIMIT 1`,
      [SAGA_TYPE, piece],
    );
    const saga = rows[0] === undefined ? undefined : await SAGAS.get(deps.pool, rows[0].saga_id);
    if (saga === undefined || isTerminal(saga.status)) return quiet();
    const order = saga.businessKey;
    const state = await deps.orders().state(order);
    if (state === null) return quiet();
    if (state.paymentIntent === null) return quiet();
    const live = state.allocations
      .filter((one) => one.state === 'confirmed')
      .map((one) => one.piece);
    if (!live.includes(piece)) return quiet();
    const whole = live.length === 1;
    const { prices } = await routesOf(deps.pool, saga);
    const command = commandOf(envelope);
    // DM-00 §22's order: SVC-08 keeps its reservation (the sale happened; DM-11 §09), then the order,
    // then the money.
    if (whole) {
      await deps
        .orders()
        .cancel({ order, reason: 'ORDER.QC_FULL_REFUND', refundOwed: true, ...command });
    } else {
      await deps.orders().releaseObject({ order, piece, reason: 'ALLOC.QC_FAILED', ...command });
    }
    const key = `${order}:qc_failed:${piece}`;
    const refund = await deps.payments().refund({
      intent: state.paymentIntent,
      amountMinor: whole ? null : BigInt(prices[piece] ?? '0'),
      reasonCode: 'REFUND.QC_FAILED',
      key,
      ...command,
    });
    return recorded(deps, spec, envelope, async (tx) => {
      const now = await SAGAS.lock(tx, saga.sagaId);
      if (now === undefined || isTerminal(now.status)) return;
      const at = nowOf(deps);
      const comp =
        now.status === 'compensating'
          ? now
          : await SAGAS.move(tx, now, {
              status: 'compensating',
              step: 'find_sibling',
              reason: 'FULFIL.QC_FAILED',
              at,
            });
      const { step: looked } = await SAGAS.begin(tx, comp, 'find_sibling', {
        request: { piece },
        at,
      });
      await SAGAS.decide(tx, looked, { outcome: 'failed', reason: 'FULFIL.NO_SIBLING', at });
      const { step: offered } = await SAGAS.begin(tx, comp, 'offer_customer_choice', {
        request: { piece },
        at,
      });
      await SAGAS.decide(tx, offered, { outcome: 'skipped', reason: 'FULFIL.ONLY_REFUND', at });
      const { step: paid } = await SAGAS.begin(tx, comp, 'refund_payment', {
        request: { piece, key },
        at,
      });
      await SAGAS.decide(tx, paid, {
        outcome: 'succeeded',
        response: { refund: refund.refund },
        at,
      });
      const log = (action: string, outcome: 'succeeded' | 'manual_required') =>
        SAGAS.compensate(tx, comp, {
          forStepSeq: paid.stepSeq,
          action,
          reason: 'FULFIL.QC_FAILED',
          outcome,
          actor: RUNNER,
          at,
        });
      await log(whole ? 'refund_payment' : 'refund_proportional', 'succeeded');
      await log('issue_apology_credit', 'manual_required');
      if (whole) {
        await log('cancel_order', 'succeeded');
        await SAGAS.move(tx, comp, { status: 'failed', reason: 'FULFIL.QC_FAILED', at });
        return;
      }
      await settle(tx, comp, at);
    });
  };
}
