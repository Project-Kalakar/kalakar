import type { PayoutState, PayoutView } from '@kalakar/contracts';
import { toDisplayId, type Id } from '@kalakar/ids';
import { COVERAGE_DAYS, addDays } from '../domain/days.js';
import type { Reader } from './books.js';

export interface PayoutRow {
  payout_id: string;
  display_id: string;
  artisan_account_id: string;
  artisan_ref: string;
  gross_amount_minor: bigint;
  advance_netted_minor: bigint;
  net_amount_minor: bigint;
  state: PayoutState;
  state_reason_code: string | null;
  scheduled_for: string;
  delivery_confirmed_at: Date;
  released_at: Date | null;
  released_by: string | null;
  approved_by: string | null;
  is_synthetic: boolean;
  piece_ref: string;
  order_ref: string;
  attempts: number;
  bank_reference: string | null;
}

/** One payout is one piece's (decision 0083), so its line is part of it. */
export const fromPayout = `SELECT p.*, l.piece_ref, l.order_ref,
    (SELECT count(*)::int FROM app.payout_attempt a WHERE a.payout_id = p.payout_id) AS attempts,
    (SELECT a.rail_reference FROM app.payout_attempt a
      WHERE a.payout_id = p.payout_id AND a.state = 'succeeded') AS bank_reference
  FROM app.payout p JOIN app.payout_line l ON l.payout_id = p.payout_id`;

const person = (id: string | null) => (id === null ? null : toDisplayId('user', id as Id<'user'>));

export const artisanOf = (row: Pick<PayoutRow, 'artisan_ref'>) =>
  toDisplayId('artisan', row.artisan_ref as Id<'artisan'>);
export const pieceOf = (row: Pick<PayoutRow, 'piece_ref'>) =>
  toDisplayId('piece', row.piece_ref as Id<'piece'>);
export const orderOf = (row: Pick<PayoutRow, 'order_ref'>) =>
  toDisplayId('order', row.order_ref as Id<'order'>);

export const payoutOut = (row: PayoutRow): PayoutView => ({
  payout: row.display_id,
  artisan: artisanOf(row),
  piece: pieceOf(row),
  order: orderOf(row),
  amountMinor: row.net_amount_minor,
  state: row.state,
  reasonCode: row.state_reason_code,
  dueOn: row.scheduled_for,
  deliveredAt: row.delivery_confirmed_at,
  approvedBy: person(row.approved_by),
  releasedBy: person(row.released_by),
  paidAt: row.released_at,
  bankReference: row.bank_reference,
  attempts: row.attempts,
});

export interface Coverage {
  readonly balance: bigint;
  readonly due: bigint;
  /** 10,000 is exactly enough; null when nothing is due. */
  readonly bp: number | null;
}

const INT_MAX = 2_147_483_647n;

/** DM-03 §07: the reserve against what is to be paid in the fourteen days from a day. */
export async function coverage(db: Reader, today: string): Promise<Coverage> {
  const { rows } = await db.query<{ balance: bigint; due: string }>(
    `SELECT b.balance_minor AS balance,
            (SELECT COALESCE(SUM(p.net_amount_minor), 0)::text FROM app.payout p
              WHERE p.state IN ('scheduled', 'approved', 'releasing')
                AND p.scheduled_for <= $1::date) AS due
       FROM app.reserve_balance b WHERE b.currency_code = 'INR'`,
    [addDays(today, COVERAGE_DAYS)],
  );
  const balance = rows[0]?.balance ?? 0n;
  const due = BigInt(rows[0]?.due ?? 0);
  if (due === 0n) return { balance, due, bp: null };
  const bp = (balance * 10_000n) / due;
  return { balance, due, bp: Number(bp > INT_MAX ? INT_MAX : bp) };
}
