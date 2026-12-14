import { writeAudit } from '@kalakar/audit';
import { constraintOf, transaction } from '@kalakar/db';
import { ReserveShortfallForecast } from '@kalakar/events';
import { newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { systemAuthority } from '@kalakar/permissions';
import { addDays, COVERAGE_DAYS, indiaDay } from '../domain/days.js';
import { coverage } from './accounts.js';
import { prove, type Proof } from './books.js';
import { FORM, SERVICE, type LedgerDeps } from './deps.js';

export interface ProofResult {
  readonly day: string;
  readonly proof: Proof;
  /** Already proved today: the verdict that stands is the first one. */
  readonly again: boolean;
  readonly shortOn: string | null;
}

/**
 * The daily proof (task 2.31; DM-03 §10, plan §B9): every line ever posted adds up and the chain of
 * postings holds, recorded once a day with a verdict the database checks against its own numbers.
 * Anything else is an alarm, and so is a reserve that will not cover the next fourteen days (§07).
 */
export async function trialBalance(deps: LedgerDeps): Promise<ProofResult> {
  const at = (deps.now ?? (() => new Date()))();
  const day = indiaDay(at);
  const authority = systemAuthority('system:ledger.recorder', 'payout.record', {
    correlationId: toDisplayId('req', newId('req', at)),
    isSynthetic: false,
  });
  const forecast: { shortOn: string | null } = { shortOn: null };
  let again = false;
  const proof = await transaction(deps.pool, { isolation: 'REPEATABLE READ' }, (tx) => prove(tx));
  const balanced = proof.debit === proof.credit && proof.chainVerified;
  try {
    await transaction(deps.pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
      forecast.shortOn = null;
      const cover = await coverage(tx, day);
      await tx.query(
        `INSERT INTO app.trial_balance_run (run_id, business_date, total_debit_minor,
           total_credit_minor, posting_seq_high, chain_verified, reserve_coverage_bp, state, ran_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          newUuidV7(at),
          day,
          proof.debit.toString(),
          proof.credit.toString(),
          proof.lastSeq.toString(),
          proof.chainVerified,
          cover.bp,
          balanced ? 'balanced' : 'unbalanced',
          at,
        ],
      );
      await writeAudit(tx, FORM, {
        ...authority,
        serviceId: SERVICE,
        entityType: 'trial_balance',
        entityId: day,
        action: 'proved',
        occurredAt: at,
        change: {
          kind: 'create',
          after: {
            debit_minor: proof.debit.toString(),
            credit_minor: proof.credit.toString(),
            posting_seq: proof.lastSeq.toString(),
            chain_verified: String(proof.chainVerified),
          },
        },
      });
      if (cover.bp === null || cover.bp >= 10_000) return;
      // The first payout the reserve would not reach, paying them in the order they fall due.
      const { rows } = await tx.query<{ display_id: string; scheduled_for: string }>(
        `SELECT display_id, scheduled_for FROM (
           SELECT display_id, scheduled_for, SUM(net_amount_minor) OVER (
             ORDER BY scheduled_for, display_id) AS running
             FROM app.payout WHERE state IN ('scheduled', 'approved', 'releasing')
              AND scheduled_for <= $1::date) due
          WHERE running > $2 ORDER BY scheduled_for, display_id LIMIT 1`,
        [addDays(day, COVERAGE_DAYS), cover.balance.toString()],
      );
      const [first] = rows;
      if (first === undefined) return;
      forecast.shortOn = first.scheduled_for;
      await writeOutbox(
        tx,
        FORM,
        ReserveShortfallForecast.topic,
        ReserveShortfallForecast.create({
          aggregateId: first.display_id,
          context: authority.context,
          occurredAt: at,
          payload: {
            as_of: day,
            balance_minor: cover.balance.toString(),
            due_minor: cover.due.toString(),
            coverage_bp: cover.bp,
            first_short_on: first.scheduled_for,
          },
        }),
      );
    });
  } catch (error) {
    if (constraintOf(error) !== 'trial_balance_run_date_uq') throw error;
    again = true;
  }
  if (!again && !balanced) {
    deps.alarm('ledger.trial_balance_unbalanced', {
      day,
      chain: proof.chainVerified ? 'verified' : 'broken',
    });
  }
  const { shortOn } = forecast;
  if (!again && shortOn !== null) deps.alarm('ledger.reserve_short', { day, first: shortOn });
  return { day, proof, again, shortOn };
}
