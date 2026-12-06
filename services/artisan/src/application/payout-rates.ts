import { writeAudit } from '@kalakar/audit';
import type {
  ArtisanContract,
  PayoutRate,
  PayoutRateTerms,
  StaffContract,
} from '@kalakar/contracts';
import { transaction, type Tx } from '@kalakar/db';
import { chainHash, PayoutRateChanged, type CanonicalField } from '@kalakar/events';
import { fromDisplayId, isDisplayId, isUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { INR, currencyCode, fromMinor, isWholeRupees } from '@kalakar/money';
import { writeOutbox } from '@kalakar/outbox';
import { authorise, type Caller } from '@kalakar/permissions';
import { z } from 'zod';
import { artisanAuthority, lockArtisan } from './artisan.js';
import { FORM, SERVICE, type ArtisanDeps } from './deps.js';
import { ArtisanError } from '../domain/errors.js';

interface RateRow {
  payout_rate_id: string;
  craft_ref: string;
  rate_seq: number;
  rate_minor: bigint;
  currency_code: string;
  trader_benchmark_minor: bigint | null;
  change_kind: PayoutRate['changeKind'];
  change_reason_code: string | null;
  approved_by: string | null;
  agreement_id: string | null;
  effective_from: string;
  effective_to: string | null;
  row_hash: Buffer;
}

const DECREASE = 'artisan.payout_rate.decrease';
const EDIT = 'artisan.payout_rate.edit';
type Queryable = Pick<Tx, 'query'>;
const date = z.iso.date();

export function payoutRates(
  deps: ArtisanDeps,
  staff: () => StaffContract,
): Pick<ArtisanContract, 'listPayoutRates' | 'requestPayoutDecrease' | 'recordPayoutRate'> {
  const { pool } = deps;
  return {
    async listPayoutRates(caller, { artisan, craft }) {
      const craftId = craftRef(craft);
      const { id } = await artisanAuthority(deps, caller, artisan, 'payout.view', {
        craft: craftId,
      });
      const { rows } = await pool.query<RateRow>(
        `SELECT * FROM app.payout_rate WHERE artisan_id = $1 AND craft_ref = $2 ORDER BY rate_seq DESC`,
        [id, craftId],
      );
      return rows.map((row) => toRate(artisan, row));
    },
    async requestPayoutDecrease(caller, input, justification) {
      const { id, craftId, previous } = await prepare(deps, caller, input);
      await checkReferences(pool, id, craftId, input.agreementId);
      if (previous === undefined || !takesFromMaker(input, previous)) {
        throw new ArtisanError('ARTISAN.DECREASE_REQUIRED');
      }
      return staff().requestApproval(caller, {
        permission: DECREASE,
        subjectRef: approvalSubject(input, previous),
        justification,
      });
    },
    async recordPayoutRate(caller, input, approvalId) {
      const prepared = await prepare(deps, caller, input);
      const { id, craftId, clusterId, previous } = prepared;
      const recorded = await existingRate(pool, id, input);
      if (recorded !== undefined) return recorded;
      await checkReferences(pool, id, craftId, input.agreementId);
      const kind = changeKind(input, previous);
      let authority = prepared.authority;
      let approver: Id<'user'> | null = null;
      if (previous !== undefined && takesFromMaker(input, previous)) {
        if (approvalId === undefined || !isUuidV7(approvalId)) {
          throw new ArtisanError('ARTISAN.RATE_APPROVAL_REQUIRED');
        }
        authority = await authorise(deps.access(), {
          caller,
          permission: DECREASE,
          scope: { cluster: clusterId, craft: craftId, valueMinor: input.rate.minor },
          dualControl: { requestId: approvalId, subjectRef: approvalSubject(input, previous) },
        });
        const proof = authority.elevation;
        if (
          proof.kind !== 'dual_control' ||
          proof.approvedBy === authority.context.actor ||
          !isDisplayId('user', proof.approvedBy)
        ) {
          throw new ArtisanError('ARTISAN.RATE_APPROVAL_REQUIRED');
        }
        approver = fromDisplayId('user', proof.approvedBy);
      } else if (approvalId !== undefined) {
        throw new ArtisanError('ARTISAN.RATE_APPROVAL_UNEXPECTED');
      }
      const actor = fromDisplayId('user', authority.context.actor);
      const sequence = (previous?.rate_seq ?? 0) + 1;
      const started = new Date();
      const expected = previous?.payout_rate_id;
      const rowHash = chainHash(previous?.row_hash ?? null, [
        ...rateTerms(input),
        sequence,
        kind,
        actor,
        approver,
        authority.context.isSynthetic,
        started,
      ]);

      return transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await lockArtisan(tx, id);
        const replay = await existingRate(tx, id, input);
        if (replay !== undefined) return replay;
        await checkReferences(tx, id, craftId, input.agreementId);
        if ((await latestRate(tx, id, craftId))?.payout_rate_id !== expected) {
          throw new ArtisanError('ARTISAN.STALE_RATE');
        }
        const { rows } = await tx.query<RateRow>(
          `INSERT INTO app.payout_rate
             (payout_rate_id, artisan_id, craft_ref, rate_seq, rate_minor, currency_code,
              trader_benchmark_minor, change_kind, change_reason_code, agreed_by, approved_by,
              agreement_id, effective_from, effective_to, prev_row_hash, row_hash, is_synthetic, recorded_at)
           VALUES ($1, $2, $3, $4, $5, 'INR', $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
           RETURNING *`,
          [
            input.rateId,
            id,
            craftId,
            sequence,
            input.rate.minor,
            input.traderBenchmark?.minor ?? null,
            kind,
            input.reasonCode,
            actor,
            approver,
            input.agreementId,
            input.effectiveFrom,
            input.effectiveTo,
            previous?.row_hash ?? null,
            rowHash,
            authority.context.isSynthetic,
            started,
          ],
        );
        const [row] = rows;
        if (row === undefined) throw new ArtisanError('ARTISAN.RATE_NOT_SAVED');
        const saved = toRate(input.artisan, row);
        await writeOutbox(
          tx,
          FORM,
          PayoutRateChanged.topic,
          PayoutRateChanged.create({
            aggregateId: input.artisan,
            context: authority.context,
            payload: {
              craft_ref: input.craft,
              rate_version_ref: saved.rateId,
              rate_minor: saved.rate.minor.toString(),
              currency_code: 'INR',
              change_kind: kind,
              approved_by: saved.approvedBy,
            },
          }),
        );
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'artisan_payout_rate',
          entityId: row.payout_rate_id,
          action: 'agreed',
          change: {
            kind: 'create',
            after: {
              artisan_id: input.artisan,
              craft_id: input.craft,
              rate_minor: row.rate_minor.toString(),
              trader_benchmark_minor: row.trader_benchmark_minor?.toString() ?? null,
              rate_seq: sequence.toString(),
              change_kind: kind,
              reason_code: input.reasonCode,
            },
          },
        });
        return saved;
      });
    },
  };
}

async function prepare(deps: ArtisanDeps, caller: Caller, input: PayoutRateTerms) {
  validateTerms(input);
  const craftId = craftRef(input.craft);
  const authorised = await artisanAuthority(deps, caller, input.artisan, EDIT, {
    craft: craftId,
    valueMinor: input.rate.minor,
  });
  const previous = await latestRate(deps.pool, authorised.id, craftId);
  return { ...authorised, craftId, previous };
}

async function checkReferences(
  db: Queryable,
  artisanId: string,
  craftId: string,
  agreementId: string | null,
): Promise<void> {
  const { rows } = await db.query<{ craft_retired_at: Date | null; agreement_exists: boolean }>(
    `SELECT craft_retired_at, ($3::uuid IS NULL OR EXISTS (
         SELECT 1 FROM app.agreement WHERE agreement_id = $3 AND artisan_id = $1
       )) AS agreement_exists FROM app.artisan_craft WHERE artisan_id = $1 AND craft_ref = $2`,
    [artisanId, craftId, agreementId],
  );
  const [row] = rows;
  if (row === undefined) throw new ArtisanError('ARTISAN.CRAFT_NOT_HELD');
  if (row.craft_retired_at !== null) throw new ArtisanError('ARTISAN.CRAFT_RETIRED');
  if (!row.agreement_exists) throw new ArtisanError('ARTISAN.UNKNOWN_AGREEMENT');
}

async function latestRate(
  db: Queryable,
  artisan: string,
  craft: string,
): Promise<RateRow | undefined> {
  const { rows } = await db.query<RateRow>(
    `SELECT * FROM app.payout_rate WHERE artisan_id = $1 AND craft_ref = $2 ORDER BY rate_seq DESC LIMIT 1`,
    [artisan, craft],
  );
  return rows[0];
}

async function existingRate(
  db: Queryable,
  artisanId: string,
  input: PayoutRateTerms,
): Promise<PayoutRate | undefined> {
  const { rows } = await db.query<RateRow>(
    'SELECT * FROM app.payout_rate WHERE artisan_id = $1 AND payout_rate_id = $2',
    [artisanId, input.rateId],
  );
  const [row] = rows;
  if (row === undefined) return;
  const saved = toRate(input.artisan, row);
  if (!chainHash(null, rateTerms(saved)).equals(chainHash(null, rateTerms(input)))) {
    throw new ArtisanError('ARTISAN.RATE_CONFLICT');
  }
  return saved;
}

function approvalSubject(input: PayoutRateTerms, previous: RateRow): string {
  const digest = chainHash(previous.row_hash, [previous.payout_rate_id, ...rateTerms(input)]);
  const from = previous.rate_minor.toString();
  const to = input.rate.minor.toString();
  const benchmark = input.traderBenchmark?.minor.toString() ?? 'none';
  return [
    `${input.artisan} ${input.craft}`,
    `${from} to ${to} paise`,
    `benchmark ${benchmark}`,
    `${input.effectiveFrom} to ${input.effectiveTo ?? 'open'}`,
    `agreement ${input.agreementId ?? 'none'}`,
    input.reasonCode,
    digest.toString('hex'),
  ].join(' | ');
}

function rateTerms(input: PayoutRateTerms): readonly CanonicalField[] {
  return [
    input.artisan,
    input.craft,
    input.rateId,
    input.rate.currency,
    input.rate.minor,
    input.traderBenchmark?.minor ?? null,
    input.agreementId,
    input.effectiveFrom,
    input.effectiveTo,
    input.reasonCode,
  ];
}

function changeKind(
  input: PayoutRateTerms,
  previous: RateRow | undefined,
): PayoutRate['changeKind'] {
  if (previous === undefined) return 'initial';
  if (previous.currency_code !== input.rate.currency)
    throw new ArtisanError('ARTISAN.RATE_CURRENCY_DIFFERS');
  if (input.effectiveFrom < previous.effective_from)
    throw new ArtisanError('ARTISAN.BACKDATED_RATE');
  if (input.rate.minor > previous.rate_minor) return 'increase';
  return input.rate.minor < previous.rate_minor ? 'decrease' : 'correction';
}

/** A lower amount, or an end earlier than agreed: what one person may not do alone (0029, 0036). */
function takesFromMaker(input: PayoutRateTerms, previous: RateRow): boolean {
  const endsEarlier =
    input.effectiveTo !== null &&
    (previous.effective_to === null || input.effectiveTo < previous.effective_to);
  if (changeKind(input, previous) !== 'decrease' && !endsEarlier) return false;
  if (input.reasonCode === null) throw new ArtisanError('ARTISAN.RATE_REASON_REQUIRED');
  return true;
}

function validateTerms(input: PayoutRateTerms): void {
  const { rate, traderBenchmark, agreementId, effectiveFrom, effectiveTo, reasonCode, rateId } =
    input;
  if (
    !isUuidV7(rateId) ||
    (agreementId !== null && !isUuidV7(agreementId)) ||
    rate.currency !== INR ||
    rate.minor <= 0n ||
    !isWholeRupees(rate) ||
    (traderBenchmark !== null &&
      (traderBenchmark.currency !== INR || traderBenchmark.minor <= 0n)) ||
    !date.safeParse(effectiveFrom).success ||
    (effectiveTo !== null &&
      (!date.safeParse(effectiveTo).success || effectiveTo <= effectiveFrom)) ||
    (reasonCode !== null && !/^[A-Z]+\.[A-Z_]+$/.test(reasonCode))
  ) {
    throw new ArtisanError('ARTISAN.BAD_RATE');
  }
}

function craftRef(craft: string): Id<'craft'> {
  if (!isDisplayId('craft', craft)) throw new ArtisanError('ARTISAN.BAD_CRAFT');
  return fromDisplayId('craft', craft);
}

function toRate(artisan: string, row: RateRow): PayoutRate {
  const currency = currencyCode(row.currency_code);
  return {
    artisan,
    craft: toDisplayId('craft', row.craft_ref as Id<'craft'>),
    rateId: row.payout_rate_id,
    rate: fromMinor(row.rate_minor, currency),
    traderBenchmark:
      row.trader_benchmark_minor === null ? null : fromMinor(row.trader_benchmark_minor, currency),
    agreementId: row.agreement_id,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    reasonCode: row.change_reason_code,
    sequence: row.rate_seq,
    changeKind: row.change_kind,
    approvedBy:
      row.approved_by === null ? null : toDisplayId('user', row.approved_by as Id<'user'>),
  };
}
