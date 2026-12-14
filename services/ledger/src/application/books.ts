import { writeAudit } from '@kalakar/audit';
import type { Tx } from '@kalakar/db';
import { PostingRecorded, chainHash, type CanonicalField } from '@kalakar/events';
import { newUuidV7 } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import type { Authority } from '@kalakar/permissions';
import { normalSide, typeOf, type AccountCode } from '../domain/chart.js';
import { indiaDay } from '../domain/days.js';
import { totals, type Entry } from '../domain/entries.js';
import { LedgerError } from '../domain/errors.js';
import { FORM, SERVICE } from './deps.js';

export type Reader = Pick<Tx, 'query'>;

interface PostingRow {
  posting_id: string;
  posting_seq: bigint;
  event_id: string;
  event_type: string;
  source_service: string;
  narrative: string;
  reverses_posting_id: string | null;
  reversal_reason_code: string | null;
  business_date: string;
  currency_code: string;
  total_debit_minor: bigint;
  total_credit_minor: bigint;
  prev_row_hash: Buffer | null;
  row_hash: Buffer;
  is_synthetic: boolean;
  occurred_at: Date;
}

interface LineRow {
  posting_id: string;
  line_no: number;
  account_code: AccountCode;
  side: Entry['side'];
  amount_minor: bigint;
  counterparty_ref: string | null;
}

/** What a posting's hash is over: the header, then every line, in this order for good. */
function hashed(
  row: Omit<PostingRow, 'prev_row_hash' | 'row_hash'>,
  lines: readonly Omit<LineRow, 'posting_id'>[],
): CanonicalField[] {
  return [
    row.posting_id,
    row.posting_seq,
    row.event_id,
    row.event_type,
    row.source_service,
    row.narrative,
    row.reverses_posting_id,
    row.reversal_reason_code,
    row.business_date,
    row.currency_code,
    row.total_debit_minor,
    row.total_credit_minor,
    row.is_synthetic,
    row.occurred_at,
    ...lines.flatMap((line) => [
      line.line_no,
      line.account_code,
      line.side,
      line.amount_minor,
      line.counterparty_ref,
    ]),
  ];
}

export interface Posting {
  /** The document's own ID where a later posting must find this one (an invoice's); else minted. */
  readonly posting?: string;
  readonly event: string;
  readonly eventType: string;
  readonly source: `SVC-${string}`;
  /** What a person reads in the books: what happened and to which document, never who. */
  readonly narrative: string;
  readonly entries: readonly Entry[];
  readonly occurredAt: Date;
  readonly reverses?: { readonly posting: string; readonly reasonCode: string };
  /** The display ID of what the event is about (DM-03 §11). */
  readonly key: string;
}

/**
 * Enters one event in the books (DM-03 §04, §05). The transaction is SERIALIZABLE: two at once must
 * not both follow the same last posting. The same event twice is refused by `posting_event_uq`.
 */
export async function post(tx: Tx, authority: Authority, input: Posting): Promise<string> {
  const { entries, occurredAt } = input;
  const { debit, credit } = totals(entries);
  if (debit !== credit || debit === 0n) throw new LedgerError('LEDGER.UNBALANCED');
  const { rows } = await tx.query<{ posting_seq: bigint; row_hash: Buffer }>(
    'SELECT posting_seq, row_hash FROM app.posting ORDER BY posting_seq DESC LIMIT 1',
  );
  const [last] = rows;
  const row = {
    posting_id: input.posting ?? newUuidV7(),
    posting_seq: (last?.posting_seq ?? 0n) + 1n,
    event_id: input.event,
    event_type: input.eventType,
    source_service: input.source,
    narrative: input.narrative,
    reverses_posting_id: input.reverses?.posting ?? null,
    reversal_reason_code: input.reverses?.reasonCode ?? null,
    business_date: indiaDay(occurredAt),
    currency_code: 'INR',
    total_debit_minor: debit,
    total_credit_minor: credit,
    is_synthetic: authority.context.isSynthetic,
    occurred_at: occurredAt,
  };
  const lines = entries.map((entry, n) => ({
    line_no: n + 1,
    account_code: entry.account,
    side: entry.side,
    amount_minor: entry.amountMinor,
    counterparty_ref: entry.artisan ?? null,
  }));
  const previous = last?.row_hash ?? null;
  await tx.query(
    `INSERT INTO app.posting (posting_id, posting_seq, event_id, event_type, source_service,
       narrative, reverses_posting_id, reversal_reason_code, business_date, currency_code,
       total_debit_minor, total_credit_minor, is_synthetic, occurred_at, prev_row_hash, row_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
    [
      row.posting_id,
      row.posting_seq.toString(),
      row.event_id,
      row.event_type,
      row.source_service,
      row.narrative,
      row.reverses_posting_id,
      row.reversal_reason_code,
      row.business_date,
      row.currency_code,
      debit.toString(),
      credit.toString(),
      row.is_synthetic,
      row.occurred_at,
      previous,
      chainHash(previous, hashed(row, lines)),
    ],
  );
  for (const line of lines) {
    const type = typeOf(line.account_code);
    await tx.query(
      `INSERT INTO app.posting_line (posting_line_id, posting_id, line_no, account_code,
         account_type, normal_balance, side, amount_minor, currency_code, counterparty_kind,
         counterparty_ref)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'INR', $9, $10)`,
      [
        newUuidV7(),
        row.posting_id,
        line.line_no,
        line.account_code,
        type,
        normalSide(type),
        line.side,
        line.amount_minor.toString(),
        line.counterparty_ref === null ? null : 'artisan',
        line.counterparty_ref,
      ],
    );
  }
  await writeOutbox(
    tx,
    FORM,
    PostingRecorded.topic,
    PostingRecorded.create({
      aggregateId: input.key,
      context: authority.context,
      occurredAt,
      payload: {
        posting_ref: row.posting_id,
        posting_seq: row.posting_seq.toString(),
        source_event_ref: row.event_id,
        source_event_type: row.event_type,
        total_minor: debit.toString(),
        currency_code: 'INR',
        business_date: row.business_date,
      },
    }),
  );
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'posting',
    entityId: row.posting_id,
    action: 'recorded',
    change: {
      kind: 'create',
      after: {
        posting_seq: row.posting_seq.toString(),
        event_type: row.event_type,
        total_minor: debit.toString(),
        reverses_id: row.reverses_posting_id,
      },
    },
  });
  return row.posting_id;
}

const BATCH = 500;

export interface Proof {
  readonly debit: bigint;
  readonly credit: bigint;
  readonly lastSeq: bigint;
  readonly chainVerified: boolean;
}

/**
 * Adds up every line ever posted and follows the chain from the first posting: each number is the
 * next one, each hash is the one its own row and lines give, after the one before it (DM-03 §10).
 */
export async function prove(db: Reader): Promise<Proof> {
  const { rows: sums } = await db.query<{ debit: string; credit: string }>(
    `SELECT COALESCE(SUM(amount_minor) FILTER (WHERE side = 'debit'), 0)::text AS debit,
            COALESCE(SUM(amount_minor) FILTER (WHERE side = 'credit'), 0)::text AS credit
       FROM app.posting_line`,
  );
  let seq = 0n;
  let previous: Buffer | null = null;
  let chainVerified = true;
  for (;;) {
    const { rows }: { rows: PostingRow[] } = await db.query<PostingRow>(
      `SELECT * FROM app.posting WHERE posting_seq > $1 ORDER BY posting_seq LIMIT ${BATCH.toString()}`,
      [seq.toString()],
    );
    if (rows.length === 0) break;
    const { rows: lines } = await db.query<LineRow>(
      `SELECT posting_id, line_no, account_code, side, amount_minor, counterparty_ref
         FROM app.posting_line WHERE posting_id = ANY($1::uuid[]) ORDER BY posting_id, line_no`,
      [rows.map((row) => row.posting_id)],
    );
    const byPosting = Map.groupBy(lines, (line) => line.posting_id);
    for (const row of rows) {
      const own = byPosting.get(row.posting_id) ?? [];
      const follows =
        row.posting_seq === seq + 1n &&
        (previous === null
          ? row.prev_row_hash === null
          : row.prev_row_hash !== null && previous.equals(row.prev_row_hash)) &&
        chainHash(previous, hashed(row, own)).equals(row.row_hash);
      if (!follows) chainVerified = false;
      seq = row.posting_seq;
      previous = row.row_hash;
    }
  }
  const [sum] = sums;
  return {
    debit: BigInt(sum?.debit ?? 0),
    credit: BigInt(sum?.credit ?? 0),
    lastSeq: seq,
    chainVerified,
  };
}
