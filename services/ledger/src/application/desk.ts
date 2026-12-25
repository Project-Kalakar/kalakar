import { writeAudit } from '@kalakar/audit';
import {
  PAYOUT_FAILURES,
  type AccountBalanceView,
  type LedgerContract,
  type PayoutView,
  type ReserveView,
  type TrialBalanceView,
} from '@kalakar/contracts';
import { constraintOf, transaction, type Tx } from '@kalakar/db';
import { PayoutFailed, PayoutReleased, rfc3339 } from '@kalakar/events';
import { fromDisplayId, isDisplayId, isUuidV7, newUuidV7 } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { authorise, type Authority, type Caller, type Permission } from '@kalakar/permissions';
import { indiaDay } from '../domain/days.js';
import { released, reserveMoved } from '../domain/entries.js';
import { LedgerError } from '../domain/errors.js';
import {
  artisanOf,
  coverage,
  fromPayout,
  orderOf,
  payoutOut,
  pieceOf,
  type PayoutRow,
} from './accounts.js';
import { post, type Reader } from './books.js';
import { FORM, SERVICE, type LedgerDeps } from './deps.js';

/** DM-03 §09's rail, for a founder who pays from the bank by hand (task 2.29, decision 0083). */
const RAIL = 'manual_bank';
/** A bank's reference as a person copies it from the statement. */
const BANK_REFERENCE = /^[A-Z0-9][A-Z0-9/-]{3,39}$/;
/** One crore of rupees: more than that in one movement is a typing mistake. */
const MOST_MOVED = 1_000_000_000n;
/** No `PAYOUT.` code is written (DM-03 §14): the reason restates the failure's class. */
const failureCode = (failure: string) => `PAYOUT.${failure.toUpperCase()}`;
/** What a caller may send is checked again here: the wire is not the only way in. */
const DIRECTIONS: readonly string[] = ['fund', 'release'];
const BY_HAND: readonly string[] = ['opening_balance', 'correction'];
const OPEN = ['scheduled', 'approved', 'releasing', 'failed', 'held'] as const;

type Movement = ReserveView['movements'][number];

interface MovementRow {
  movement_id: string;
  direction: Movement['direction'];
  amount_minor: bigint;
  reason: Movement['reason'];
  payout_display: string | null;
  balance_after_minor: bigint;
  occurred_at: Date;
}

/** Where the founders pay makers and look at the books (tasks 2.28 to 2.31). */
export function ledgerDesk(deps: LedgerDeps): LedgerContract {
  const { pool } = deps;
  const now = deps.now ?? (() => new Date());

  const may = async (caller: Caller, permission: Permission, stepUp = false) => {
    const authority = await authorise(deps.access(), {
      caller,
      permission,
      ...(stepUp ? { stepUp: true } : {}),
    });
    // Production never accepts a write from a synthetic account.
    if (deps.production && authority.context.isSynthetic && !permission.endsWith('view')) {
      throw new LedgerError('LEDGER.TEST_ACCOUNT');
    }
    return authority;
  };

  // DM-03 has one reserve and a single set of daily proofs. Unlike an
  // individual payout, these totals cannot be sliced by the caller's account.
  const checkBooks = (authority: Authority) => {
    if (authority.context.isSynthetic === deps.production)
      throw new LedgerError('LEDGER.BOOKS_ENVIRONMENT');
  };

  const payoutRow = async (
    db: Reader,
    payout: string,
    synthetic: boolean,
  ): Promise<PayoutRow | undefined> => {
    if (!isDisplayId('po', payout)) return undefined;
    const { rows } = await db.query<PayoutRow>(
      `${fromPayout} WHERE p.display_id = $1 AND p.is_synthetic = $2`,
      [payout, synthetic],
    );
    return rows[0];
  };

  const viewOf = async (payout: string, synthetic: boolean): Promise<PayoutView> => {
    const row = await payoutRow(pool, payout, synthetic);
    if (row === undefined) throw new LedgerError('LEDGER.UNKNOWN_PAYOUT');
    return payoutOut(row);
  };

  /** The payout, locked, of the caller's kind of account, in one of these states. */
  const inState = async (
    tx: Tx,
    payout: string,
    synthetic: boolean,
    states: readonly PayoutRow['state'][],
  ): Promise<PayoutRow> => {
    if (isDisplayId('po', payout)) {
      await tx.query('SELECT 1 FROM app.payout WHERE display_id = $1 FOR UPDATE', [payout]);
    }
    const row = await payoutRow(tx, payout, synthetic);
    if (row === undefined) throw new LedgerError('LEDGER.UNKNOWN_PAYOUT');
    if (!states.includes(row.state)) throw new LedgerError('LEDGER.WRONG_STATE');
    return row;
  };

  const audited = (
    tx: Tx,
    authority: Authority,
    row: PayoutRow,
    action: string,
    before: Record<string, string | null>,
    after: Record<string, string | null>,
  ) =>
    writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType: 'payout',
      entityId: row.display_id,
      action,
      change: { kind: 'update', before, after },
    });

  const reserveView = async (synthetic: boolean): Promise<ReserveView> => {
    const cover = await coverage(pool, indiaDay(now()));
    const { rows } = await pool.query<MovementRow>(
      `SELECT m.movement_id, m.direction, m.amount_minor, m.reason, p.display_id AS payout_display,
              m.balance_after_minor, m.occurred_at
         FROM app.reserve_movement m LEFT JOIN app.payout p ON p.payout_id = m.payout_id
        WHERE m.is_synthetic = $1 ORDER BY m.movement_seq DESC LIMIT 50`,
      [synthetic],
    );
    return {
      balanceMinor: cover.balance,
      dueMinor: cover.due,
      coverageBp: cover.bp,
      movements: rows.map((row) => ({
        movement: row.movement_id,
        direction: row.direction,
        amountMinor: row.amount_minor,
        reason: row.reason,
        payout: row.payout_display,
        balanceAfterMinor: row.balance_after_minor,
        at: row.occurred_at,
      })),
    };
  };

  /**
   * DM-03 §07: one movement of the reserve, serialised on its one row, which may never go below
   * nothing. A release pays a payout; a person moves money only to open it or to correct it.
   */
  const move = async (
    tx: Tx,
    input: {
      readonly movement: string;
      readonly posting: string;
      readonly direction: Movement['direction'];
      readonly amount: bigint;
      readonly reason: Movement['reason'];
      readonly payoutId: string | null;
      readonly synthetic: boolean;
      readonly at: Date;
    },
  ) => {
    const { rows } = await tx.query<{ balance_minor: bigint; last_movement_seq: bigint }>(
      `SELECT balance_minor, last_movement_seq FROM app.reserve_balance
        WHERE currency_code = 'INR' FOR UPDATE`,
    );
    const [balance] = rows;
    if (balance === undefined) throw new LedgerError('LEDGER.NOT_SEEDED');
    const after =
      input.direction === 'fund'
        ? balance.balance_minor + input.amount
        : balance.balance_minor - input.amount;
    if (after < 0n) throw new LedgerError('LEDGER.RESERVE_SHORT');
    const seq = balance.last_movement_seq + 1n;
    await tx.query(
      `INSERT INTO app.reserve_movement (movement_id, movement_seq, posting_id, direction,
         amount_minor, reason, payout_id, balance_after_minor, is_synthetic, occurred_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        input.movement,
        seq.toString(),
        input.posting,
        input.direction,
        input.amount.toString(),
        input.reason,
        input.payoutId,
        after.toString(),
        input.synthetic,
        input.at,
      ],
    );
    await tx.query(
      `UPDATE app.reserve_balance SET balance_minor = $1, last_movement_seq = $2,
         updated_at = clock_timestamp() WHERE currency_code = 'INR'`,
      [after.toString(), seq.toString()],
    );
  };

  /** The schema's own refusals a person can cause, in the desk's words. */
  const worded = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      const refusal = constraintOf(error);
      if (refusal === 'payout_approver_differs') throw new LedgerError('LEDGER.SAME_PERSON');
      if (refusal === 'reserve_movement_balance_nonneg' || refusal === 'reserve_balance_nonneg') {
        throw new LedgerError('LEDGER.RESERVE_SHORT');
      }
      throw error;
    }
  };

  return {
    async openPayouts(caller) {
      const authority = await may(caller, 'payout.view');
      const { rows } = await pool.query<PayoutRow>(
        `${fromPayout} WHERE p.is_synthetic = $1 AND p.state = ANY($2::text[])
          ORDER BY p.scheduled_for, p.display_id LIMIT 500`,
        [authority.context.isSynthetic, OPEN],
      );
      return rows.map(payoutOut);
    },

    async makerBalances(caller) {
      const authority = await may(caller, 'payout.view');
      // Account totals cover all deliveries, including those outside the open queue.
      // One snapshot, with both India month boundaries independent of the database zone.
      const { rows } = await pool.query<{
        artisan_ref: string;
        payable_balance_minor: bigint;
        advance_balance_minor: bigint;
        lifetime_paid_minor: bigint;
        month_paid: string;
        month_count: number;
      }>(
        `WITH bounds AS (
           SELECT date_trunc('month', $2::timestamptz AT TIME ZONE 'Asia/Kolkata') AS first_day
         )
         SELECT a.artisan_ref, a.payable_balance_minor, a.advance_balance_minor,
                a.lifetime_paid_minor, coalesce(sum(p.net_amount_minor),0)::text AS month_paid,
                count(p.payout_id)::int AS month_count
           FROM app.artisan_account a CROSS JOIN bounds
           LEFT JOIN app.payout p ON p.artisan_account_id = a.artisan_account_id
            AND p.currency_code = a.currency_code AND p.is_synthetic = a.is_synthetic AND p.state = 'paid'
            AND p.released_at >= (first_day AT TIME ZONE 'Asia/Kolkata')
            AND p.released_at < ((first_day + interval '1 month') AT TIME ZONE 'Asia/Kolkata')
          WHERE a.is_synthetic = $1 AND a.currency_code = 'INR'
          GROUP BY a.artisan_account_id
          ORDER BY a.payable_balance_minor DESC, a.artisan_ref`,
        [authority.context.isSynthetic, now()],
      );
      return rows.map((row) => ({
        artisan: artisanOf(row),
        owedMinor: row.payable_balance_minor,
        advancesMinor: row.advance_balance_minor,
        paidMinor: row.lifetime_paid_minor,
        monthPaidMinor: BigInt(row.month_paid),
        monthCount: row.month_count,
      }));
    },

    async artisanAccount(caller, artisan) {
      const authority = await may(caller, 'payout.view');
      if (!isDisplayId('artisan', artisan)) throw new LedgerError('LEDGER.UNKNOWN_ARTISAN');
      const id = fromDisplayId('artisan', artisan);
      const { rows } = await pool.query<{
        payable_balance_minor: bigint;
        advance_balance_minor: bigint;
        lifetime_paid_minor: bigint;
        opened_at: Date;
      }>(
        `SELECT payable_balance_minor, advance_balance_minor, lifetime_paid_minor, opened_at
           FROM app.artisan_account
          WHERE artisan_ref = $1 AND currency_code = 'INR' AND is_synthetic = $2`,
        [id, authority.context.isSynthetic],
      );
      const [account] = rows;
      if (account === undefined) throw new LedgerError('LEDGER.UNKNOWN_ARTISAN');
      const { rows: payouts } = await pool.query<PayoutRow>(
        `${fromPayout} WHERE p.artisan_ref = $1
          ORDER BY p.scheduled_for DESC, p.display_id LIMIT 200`,
        [id],
      );
      return {
        artisan,
        owedMinor: account.payable_balance_minor,
        advancesMinor: account.advance_balance_minor,
        paidMinor: account.lifetime_paid_minor,
        openedAt: account.opened_at,
        payouts: payouts.map(payoutOut),
      };
    },

    async approvePayout(caller, payout) {
      const authority = await may(caller, 'payout.release');
      const synthetic = authority.context.isSynthetic;
      await transaction(pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
        const row = await inState(tx, payout, synthetic, ['scheduled', 'approved']);
        if (row.state === 'approved') return;
        await tx.query(
          `UPDATE app.payout SET state = 'approved', approved_by = $2 WHERE payout_id = $1`,
          [row.payout_id, fromDisplayId('user', authority.context.actor)],
        );
        await audited(
          tx,
          authority,
          row,
          'approved',
          { state: 'scheduled', approver_id: null },
          { state: 'approved', approver_id: authority.context.actor },
        );
      });
      return viewOf(payout, synthetic);
    },

    async startPayout(caller, { payout, attempt }) {
      const authority = await may(caller, 'payout.release');
      if (!isUuidV7(attempt)) throw new LedgerError('LEDGER.BAD_ENTRY');
      const synthetic = authority.context.isSynthetic;
      const actor = fromDisplayId('user', authority.context.actor);
      await transaction(pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
        const row = await inState(tx, payout, synthetic, ['approved', 'failed', 'releasing']);
        if (row.approved_by === actor) throw new LedgerError('LEDGER.SAME_PERSON');
        if (row.state === 'releasing') {
          const { rowCount } = await tx.query(
            "SELECT 1 FROM app.payout_attempt WHERE attempt_id = $1 AND payout_id = $2 AND state = 'submitted'",
            [attempt, row.payout_id],
          );
          if (rowCount !== 0) return;
          throw new LedgerError('LEDGER.WRONG_STATE');
        }
        // Paid on its day and not before: until then the buyer may still send it back.
        if (row.scheduled_for > indiaDay(now())) throw new LedgerError('LEDGER.NOT_DUE');
        const attemptNo = row.attempts + 1;
        await tx.query(
          `INSERT INTO app.payout_attempt (attempt_id, payout_id, attempt_no, idempotency_key,
             rail_provider, amount_minor, submitted_at) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            attempt,
            row.payout_id,
            attemptNo,
            `${row.display_id}:${String(attemptNo)}`,
            RAIL,
            row.net_amount_minor.toString(),
            now(),
          ],
        );
        await tx.query(
          `UPDATE app.payout SET state = 'releasing', state_reason_code = NULL
            WHERE payout_id = $1`,
          [row.payout_id],
        );
        await audited(
          tx,
          authority,
          row,
          'started',
          { state: row.state, attempt_id: null },
          { state: 'releasing', attempt_id: attempt },
        );
      });
      return viewOf(payout, synthetic);
    },

    async recordPaid(caller, { payout, attemptNo, bankReference }) {
      const authority = await may(caller, 'payout.release');
      const reference = bankReference.trim().toUpperCase();
      if (!BANK_REFERENCE.test(reference)) throw new LedgerError('LEDGER.BAD_REFERENCE');
      const synthetic = authority.context.isSynthetic;
      const actor = fromDisplayId('user', authority.context.actor);
      const at = now();
      await worded(() =>
        transaction(pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
          const row = await inState(tx, payout, synthetic, ['releasing', 'paid']);
          if (row.approved_by === actor) throw new LedgerError('LEDGER.SAME_PERSON');
          if (row.attempts !== attemptNo) throw new LedgerError('LEDGER.WRONG_STATE');
          if (row.state === 'paid') {
            if (row.bank_reference === reference) return;
            throw new LedgerError('LEDGER.WRONG_STATE');
          }
          // No advance is issued before stage 5, so none is netted (DM-03 §08).
          const advance = 0n;
          const gross = row.gross_amount_minor;
          const net = gross - advance;
          const posting = await post(tx, authority, {
            event: newUuidV7(at),
            eventType: PayoutReleased.eventType,
            source: SERVICE,
            narrative: `Paid ${row.display_id} from the reserve`,
            entries: released(row.artisan_ref, gross, advance),
            occurredAt: at,
            key: row.display_id,
          });
          await move(tx, {
            movement: newUuidV7(at),
            posting,
            direction: 'release',
            amount: net,
            reason: 'payout_release',
            payoutId: row.payout_id,
            synthetic,
            at,
          });
          await tx.query(
            `UPDATE app.payout_attempt SET state = 'succeeded', rail_reference = $2,
               resolved_at = $3 WHERE payout_id = $1 AND state = 'submitted'`,
            [row.payout_id, reference, at],
          );
          await tx.query(
            `UPDATE app.payout SET state = 'paid', released_at = $2, released_by = $3,
               advance_netted_minor = $4, net_amount_minor = $5 WHERE payout_id = $1`,
            [row.payout_id, at, actor, advance.toString(), net.toString()],
          );
          await tx.query(
            `UPDATE app.artisan_account SET payable_balance_minor = payable_balance_minor - $2,
               lifetime_paid_minor = lifetime_paid_minor + $3 WHERE artisan_account_id = $1`,
            [row.artisan_account_id, gross.toString(), net.toString()],
          );
          await writeOutbox(
            tx,
            FORM,
            PayoutReleased.topic,
            PayoutReleased.create({
              aggregateId: row.display_id,
              context: authority.context,
              occurredAt: at,
              payload: {
                artisan_ref: artisanOf(row),
                piece_ref: pieceOf(row),
                order_ref: orderOf(row),
                currency_code: 'INR',
                gross_minor: gross.toString(),
                advance_netted_minor: advance.toString(),
                net_minor: net.toString(),
                released_at: rfc3339(at),
              },
            }),
          );
          await audited(
            tx,
            authority,
            row,
            'paid',
            { state: 'releasing', posting_id: null },
            { state: 'paid', posting_id: posting },
          );
        }),
      );
      return viewOf(payout, synthetic);
    },

    async recordFailed(caller, { payout, attemptNo, failure }) {
      const authority = await may(caller, 'payout.release');
      if (!PAYOUT_FAILURES.includes(failure)) throw new LedgerError('LEDGER.BAD_ENTRY');
      const synthetic = authority.context.isSynthetic;
      const at = now();
      await transaction(pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
        const row = await inState(tx, payout, synthetic, ['releasing']);
        if (row.attempts !== attemptNo) throw new LedgerError('LEDGER.WRONG_STATE');
        if (row.approved_by === fromDisplayId('user', authority.context.actor))
          throw new LedgerError('LEDGER.SAME_PERSON');
        await tx.query(
          `UPDATE app.payout_attempt SET state = 'failed', failure_class = $2,
             failure_reason_code = $3, resolved_at = $4
            WHERE payout_id = $1 AND state = 'submitted'`,
          [row.payout_id, failure, failureCode(failure), at],
        );
        await tx.query(
          `UPDATE app.payout SET state = 'failed', state_reason_code = $2 WHERE payout_id = $1`,
          [row.payout_id, failureCode(failure)],
        );
        await writeOutbox(
          tx,
          FORM,
          PayoutFailed.topic,
          PayoutFailed.create({
            aggregateId: row.display_id,
            context: authority.context,
            occurredAt: at,
            payload: {
              artisan_ref: artisanOf(row),
              piece_ref: pieceOf(row),
              order_ref: orderOf(row),
              currency_code: 'INR',
              amount_minor: row.net_amount_minor.toString(),
              attempt_no: row.attempts,
              failure_class: failure,
            },
          }),
        );
        await audited(
          tx,
          authority,
          row,
          'failed',
          { state: 'releasing', reason_code: null },
          { state: 'failed', reason_code: failureCode(failure) },
        );
      });
      return viewOf(payout, synthetic);
    },

    async reserve(caller) {
      const authority = await may(caller, 'payout.reserve.view');
      checkBooks(authority);
      return reserveView(authority.context.isSynthetic);
    },

    async moveReserve(caller, input) {
      const authority = await may(caller, 'payout.reserve.adjust', true);
      checkBooks(authority);
      if (
        !isUuidV7(input.movement) ||
        !DIRECTIONS.includes(input.direction) ||
        !BY_HAND.includes(input.reason) ||
        (input.reason === 'opening_balance' && input.direction !== 'fund') ||
        input.amountMinor <= 0n ||
        input.amountMinor > MOST_MOVED
      ) {
        throw new LedgerError('LEDGER.BAD_ENTRY');
      }
      const synthetic = authority.context.isSynthetic;
      const at = now();
      await worded(() =>
        transaction(pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
          const { rows } = await tx.query<{
            direction: string;
            amount_minor: bigint;
            reason: string;
          }>(
            'SELECT direction, amount_minor, reason FROM app.reserve_movement WHERE movement_id = $1',
            [input.movement],
          );
          const [done] = rows;
          if (done !== undefined) {
            const same =
              done.direction === input.direction &&
              done.amount_minor === input.amountMinor &&
              done.reason === input.reason;
            if (same) return;
            throw new LedgerError('LEDGER.CONFLICT');
          }
          const posting = await post(tx, authority, {
            event: input.movement,
            eventType: 'ReserveMoved',
            source: SERVICE,
            narrative:
              input.direction === 'fund'
                ? 'Moved into the payout reserve at the bank'
                : 'Moved out of the payout reserve at the bank',
            entries: reserveMoved(input.direction, input.amountMinor),
            occurredAt: at,
            key: authority.context.actor,
          });
          await move(tx, {
            movement: input.movement,
            posting,
            direction: input.direction,
            amount: input.amountMinor,
            reason: input.reason,
            payoutId: null,
            synthetic,
            at,
          });
          await writeAudit(tx, FORM, {
            ...authority,
            serviceId: SERVICE,
            entityType: 'reserve_movement',
            entityId: input.movement,
            action: 'recorded',
            change: {
              kind: 'create',
              after: {
                direction: input.direction,
                amount_minor: input.amountMinor.toString(),
                reason: input.reason,
              },
            },
          });
        }),
      );
      return reserveView(synthetic);
    },

    async trialBalances(caller) {
      checkBooks(await may(caller, 'payout.view'));
      const { rows } = await pool.query<{
        business_date: string;
        total_debit_minor: bigint;
        total_credit_minor: bigint;
        posting_seq_high: bigint;
        chain_verified: boolean;
        reserve_coverage_bp: number | null;
        state: string;
        ran_at: Date;
      }>(
        `SELECT business_date::text, total_debit_minor, total_credit_minor, posting_seq_high,
                chain_verified, reserve_coverage_bp, state, ran_at
           FROM app.trial_balance_run ORDER BY business_date DESC LIMIT 60`,
      );
      return rows.map((row): TrialBalanceView => ({
        businessDate: row.business_date,
        debitMinor: row.total_debit_minor,
        creditMinor: row.total_credit_minor,
        postings: row.posting_seq_high,
        chainVerified: row.chain_verified,
        coverageBp: row.reserve_coverage_bp,
        balanced: row.state === 'balanced',
        ranAt: row.ran_at,
      }));
    },

    async accounts(caller) {
      checkBooks(await may(caller, 'payout.view'));
      const { rows } = await pool.query<{
        account_code: string;
        account_name: string;
        account_type: AccountBalanceView['type'];
        debit: string;
        credit: string;
      }>(
        `SELECT a.account_code, a.account_name, a.account_type,
                COALESCE(SUM(l.amount_minor) FILTER (WHERE l.side = 'debit'), 0)::text AS debit,
                COALESCE(SUM(l.amount_minor) FILTER (WHERE l.side = 'credit'), 0)::text AS credit
           FROM app.account a LEFT JOIN app.posting_line l ON l.account_code = a.account_code
          GROUP BY a.account_code ORDER BY a.account_code`,
      );
      return rows.map((row) => ({
        code: row.account_code,
        name: row.account_name,
        type: row.account_type,
        debitMinor: BigInt(row.debit),
        creditMinor: BigInt(row.credit),
      }));
    },
  };
}
