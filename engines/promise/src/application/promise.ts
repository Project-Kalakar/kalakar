import type {
  DeliveryPromise,
  DeliveryPromiseContract,
  PiecePromise,
  PieceTravelContract,
  PromiseInputsContract,
  PromiseRequest,
} from '@kalakar/contracts';
import { transaction, type Pool } from '@kalakar/db';
import { fromDisplayId, isDisplayId, newUuidV7, uuidV7Time } from '@kalakar/ids';
import { pinOf, ruleInForceOrNone, type RulePin } from '@kalakar/rules';
import { PromiseError } from '../domain/errors.js';
import {
  deliveryRange,
  istDay,
  pathOf,
  piecePromise,
  readPolicy,
  slowestOf,
} from '../domain/promise.js';

export const ENGINE = 'ENG-04';
export const DATABASE = 'kalakar_eng_promise';
const RULE_SET = 'promise.policy';
const MOST_PIECES = 50;

export interface PromiseDeps {
  readonly pool: Pool;
  /** SVC-11: departures and serviceability, read at the moment of computation (DM-18 §09). */
  readonly inputs: () => PromiseInputsContract;
  /** SVC-03: each piece's posture, place and cluster. */
  readonly pieces: () => PieceTravelContract;
  readonly now?: () => Date;
}

function check(request: PromiseRequest): void {
  const { pieces, context, correlationId } = request;
  const fine =
    pieces.length > 0 &&
    pieces.length <= MOST_PIECES &&
    new Set(pieces).size === pieces.length &&
    pieces.every((piece) => isDisplayId('piece', piece)) &&
    /^req_[0-9A-HJKMNP-TV-Z]+$/.test(correlationId) &&
    (context.kind !== 'revision' || /^order_[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(context.order));
  if (!fine) throw new PromiseError('PROMISE.BAD_REQUEST');
  if (!/^[1-9][0-9]{5}$/.test(request.pincode)) throw new PromiseError('PROMISE.BAD_PINCODE');
}

/**
 * ENG-04 (DM-18 §09; task 3.21, decision 0092): the date shown at checkout, honestly. Every input is
 * read when it is asked for; a checkout's and a revision's answer is recorded with what each piece
 * waited for, so "why did we say the 14th" has an answer after the calendar has changed.
 */
export function deliveryPromise(deps: PromiseDeps): DeliveryPromiseContract {
  return {
    async promise(request) {
      check(request);
      const now = deps.now?.() ?? new Date();
      const version = await ruleInForceOrNone(deps.pool, RULE_SET, now);
      if (version === undefined) throw new PromiseError('PROMISE.NO_POLICY');
      const policy = readPolicy(version.body);
      const pin = pinOf(version);
      const master = await deps.inputs().serviceability(request.pincode);
      if (master === null) throw new PromiseError('PROMISE.NO_SYNC');
      const pinned = { sync: master.sync, rule: pin.text, ruleVersionId: pin.ruleVersionId };

      const travel = await deps.pieces().pieces(request.pieces);
      const byRef = new Map(travel.map((piece) => [piece.piece, piece]));
      const today = istDay(now);
      const promised: PiecePromise[] = [];
      for (const ref of request.pieces) {
        const piece = byRef.get(ref);
        if (piece === undefined) throw new PromiseError('PROMISE.UNKNOWN_PIECE', ref);
        const path = pathOf(piece);
        const departure =
          path === 'village_held'
            ? await deps.inputs().nextDeparture(piece.clusterId, today)
            : null;
        promised.push(piecePromise(now, policy, ref, path, departure));
      }
      const slowest = slowestOf(promised);
      const range = deliveryRange(slowest.dispatchBy, master.routes);
      const answer: DeliveryPromise =
        range === null
          ? { outcome: 'unserviceable', computation: null, ...pinned }
          : {
              outcome: 'promised',
              computation: null,
              ...pinned,
              dispatchBy: slowest.dispatchBy,
              deliveryEarliest: range.earliest,
              deliveryLatest: range.latest,
              slowestPiece: slowest.piece,
              // promise.policy@1 has no method: not assessed, and nothing is held on it (M30).
              confidenceBp: null,
              pieces: promised,
            };
      if (request.context.kind === 'lookup') return answer;
      return { ...answer, computation: await record(deps.pool, request, now, answer, pin) };
    },
  };
}

/** Both halves in one transaction: DM-18's check of the slowest piece runs at its commit. */
async function record(
  pool: Pool,
  request: PromiseRequest,
  now: Date,
  answer: DeliveryPromise,
  pin: RulePin,
): Promise<string> {
  const id = newUuidV7(now);
  const promised = answer.outcome === 'promised' ? answer : null;
  await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    await tx.query(
      `INSERT INTO app.promise_computation
         (promise_computation_id, computed_at, request_context, order_ref, destination_pincode,
          serviceability_sync_id, outcome, dispatch_by_date, delivery_earliest_date,
          delivery_latest_date, slowest_piece_id, promise_confidence_bp, rule_version_id, rule_set,
          rule_version_no, correlation_id, is_synthetic)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
      [
        id,
        uuidV7Time(id),
        request.context.kind,
        request.context.kind === 'revision' ? request.context.order : null,
        request.pincode,
        answer.sync,
        answer.outcome,
        promised?.dispatchBy ?? null,
        promised?.deliveryEarliest ?? null,
        promised?.deliveryLatest ?? null,
        promised === null ? null : fromDisplayId('piece', promised.slowestPiece),
        promised?.confidenceBp ?? null,
        pin.ruleVersionId,
        pin.ruleSet,
        pin.versionNo,
        request.correlationId,
        request.isSynthetic,
      ],
    );
    for (const piece of promised?.pieces ?? []) {
      await tx.query(
        `INSERT INTO app.promise_computation_piece
           (promise_computation_id, piece_id, stock_posture, departure_slot_id,
            piece_dispatch_by_date)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          id,
          fromDisplayId('piece', piece.piece),
          piece.path,
          piece.departure?.departure ?? null,
          piece.dispatchBy,
        ],
      );
    }
  });
  return id;
}
