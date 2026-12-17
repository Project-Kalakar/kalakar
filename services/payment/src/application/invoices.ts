import { writeAudit } from '@kalakar/audit';
import {
  INVOICE_SERIES,
  type InvoiceBuyer,
  type InvoiceLineView,
  type InvoiceSeries,
  type InvoiceView,
  type NewInvoice,
  type PaymentContract,
} from '@kalakar/contracts';
import { constraintOf, transaction, type Tx } from '@kalakar/db';
import { CreditNoteIssued, InvoiceIssued, rfc3339 } from '@kalakar/events';
import {
  fromDisplayId,
  isDisplayId,
  isUuidV7,
  newUuidV7,
  toDisplayId,
  type Id,
} from '@kalakar/ids';
import {
  INR,
  MoneyError,
  allocate,
  basisPoints,
  extractGst,
  fromMinor,
  gstRateInForce,
  hsnCode,
  sum,
  type GstRateVersion,
} from '@kalakar/money';
import { writeOutbox } from '@kalakar/outbox';
import { authorise, type Authority, type Caller, type Permission } from '@kalakar/permissions';
import { PaymentError } from '../domain/errors.js';
import { creditSeries, financialYear, indiaDay, invoiceNumber } from '../domain/invoice.js';
import { FORM, SERVICE, type PaymentDeps } from './deps.js';

type Reader = Pick<Tx, 'query'>;

const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]{3}$/;
const MOST_LINES = 200;
const PAGE = 100;
const INT_MAX = 2_147_483_647;

interface RateRow {
  hsn_rate_id: string;
  hsn_code: string;
  description: string;
  rate_bp: number;
  cess_bp: number;
  effective_from: string;
  effective_to: string | null;
  confirmed_by_ca: boolean;
}

interface InvoiceRow {
  invoice_id: string;
  invoice_number: string;
  series: InvoiceSeries;
  financial_year: string;
  serial_in_series: bigint;
  order_ref: string;
  buyer_kind: InvoiceBuyer['kind'];
  buyer_gstin: string | null;
  buyer_po_reference: string | null;
  place_of_supply: string;
  gross_minor: bigint;
  tax_minor: bigint;
  net_minor: bigint;
  hsn_rate_id: string;
  rate_bp_snapshot: number;
  reverses_invoice_id: string | null;
  credited_by: string | null;
  issued_at: Date;
}

interface LineRow {
  invoice_id: string;
  piece_ref: string | null;
  description: string;
  hsn_code: string;
  quantity: number;
  gross_minor: bigint;
  tax_minor: bigint;
  net_minor: bigint;
}

const fromRegister = `SELECT i.*, (SELECT c.invoice_id FROM app.invoice_register c
  WHERE c.reverses_invoice_id = i.invoice_id) AS credited_by FROM app.invoice_register i`;

/** One checked request, with what the register keeps of it. */
interface Checked {
  readonly invoice: string;
  readonly buyer: InvoiceBuyer;
  readonly orderId: string;
  readonly placeOfSupply: string;
  readonly lines: readonly {
    readonly pieceId: string | null;
    readonly description: string;
    readonly hsn: string;
    readonly quantity: number;
    readonly grossMinor: bigint;
  }[];
}

function text(value: string, most: number): string {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.length > most) throw new PaymentError('PAYMENT.BAD_ENTRY');
  return trimmed;
}

function checked(input: NewInvoice): Checked {
  const { buyer, lines } = input;
  const prefix = buyer.kind === 'corporate' ? 'corpord' : 'order';
  if (
    !isUuidV7(input.invoice) ||
    !isDisplayId(prefix, buyer.order) ||
    !/^[0-9]{2}$/.test(input.placeOfSupply) ||
    lines.length === 0 ||
    lines.length > MOST_LINES
  ) {
    throw new PaymentError('PAYMENT.BAD_ENTRY');
  }
  if (buyer.kind === 'corporate' && !GSTIN.test(buyer.gstin)) {
    throw new PaymentError('PAYMENT.BAD_GSTIN');
  }
  const read = lines.map((line) => {
    if (
      (line.piece !== null && !isDisplayId('piece', line.piece)) ||
      !Number.isSafeInteger(line.quantity) ||
      line.quantity < 1 ||
      line.quantity > INT_MAX ||
      // A piece is one object (D-05).
      (line.piece !== null && line.quantity !== 1) ||
      line.grossMinor <= 0n
    ) {
      throw new PaymentError('PAYMENT.BAD_ENTRY');
    }
    return {
      pieceId: line.piece === null ? null : fromDisplayId('piece', line.piece),
      description: text(line.description, 300),
      hsn: worded(() => hsnCode(line.hsn)),
      quantity: line.quantity,
      grossMinor: line.grossMinor,
    };
  });
  const pieces = read.flatMap(({ pieceId }) => pieceId ?? []);
  if (new Set(pieces).size !== pieces.length) throw new PaymentError('PAYMENT.PIECE_TWICE');
  return {
    invoice: input.invoice,
    buyer:
      buyer.kind === 'corporate'
        ? { ...buyer, poReference: text(buyer.poReference, 64) }
        : { kind: 'consumer', order: buyer.order },
    orderId: fromDisplayId(prefix, buyer.order),
    placeOfSupply: input.placeOfSupply,
    lines: read,
  };
}

const REFUSALS: Partial<Record<MoneyError['code'], `PAYMENT.${string}`>> = {
  'GST.BAD_HSN_CODE': 'PAYMENT.BAD_HSN',
  'GST.NO_RATE_IN_FORCE': 'PAYMENT.NO_RATE_IN_FORCE',
  'GST.CESS_NOT_SUPPORTED': 'PAYMENT.CESS_NOT_SUPPORTED',
};

/** The money package's refusals a person can cause, as Payment's own. */
function worded<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    const code = error instanceof MoneyError ? REFUSALS[error.code] : undefined;
    throw code === undefined ? error : new PaymentError(code);
  }
}

const version = (row: RateRow): GstRateVersion => ({
  hsnRateId: row.hsn_rate_id,
  hsnCode: row.hsn_code,
  rateBp: basisPoints(row.rate_bp),
  cessBp: basisPoints(row.cess_bp),
  effectiveFrom: row.effective_from,
  effectiveTo: row.effective_to,
});

async function ratesFor(db: Reader, codes: readonly string[] | null): Promise<RateRow[]> {
  const { rows } = await db.query<RateRow>(
    `SELECT hsn_rate_id, hsn_code, description, rate_bp, cess_bp, effective_from::text,
            effective_to::text, confirmed_by_ca
       FROM app.hsn_rate WHERE $1::text[] IS NULL OR hsn_code = ANY($1) ORDER BY hsn_code`,
    [codes],
  );
  return rows;
}

const pieceOf = (id: string) => toDisplayId('piece', id as Id<'piece'>);

const orderOf = (row: InvoiceRow) =>
  row.buyer_kind === 'corporate'
    ? toDisplayId('corpord', row.order_ref as Id<'corpord'>)
    : toDisplayId('order', row.order_ref as Id<'order'>);

async function views(db: Reader, rows: readonly InvoiceRow[]): Promise<readonly InvoiceView[]> {
  if (rows.length === 0) return [];
  const { rows: lines } = await db.query<LineRow>(
    `SELECT invoice_id, piece_ref, description, hsn_code, quantity, gross_minor, tax_minor,
            net_minor FROM app.invoice_line WHERE invoice_id = ANY($1::uuid[])
      ORDER BY invoice_id, line_no`,
    [rows.map((row) => row.invoice_id)],
  );
  return rows.map((row) => {
    const order = orderOf(row);
    return {
      invoice: row.invoice_id,
      number: row.invoice_number,
      series: row.series,
      financialYear: row.financial_year,
      serial: row.serial_in_series,
      buyer:
        row.buyer_gstin === null || row.buyer_po_reference === null
          ? { kind: 'consumer', order }
          : {
              kind: 'corporate',
              order,
              gstin: row.buyer_gstin,
              poReference: row.buyer_po_reference,
            },
      placeOfSupply: row.place_of_supply,
      grossMinor: row.gross_minor,
      taxMinor: row.tax_minor,
      netMinor: row.net_minor,
      rateBp: row.rate_bp_snapshot,
      lines: lines
        .filter((line) => line.invoice_id === row.invoice_id)
        .map((line): InvoiceLineView => ({
          piece: line.piece_ref === null ? null : pieceOf(line.piece_ref),
          description: line.description,
          hsn: line.hsn_code,
          quantity: line.quantity,
          grossMinor: line.gross_minor,
          taxMinor: line.tax_minor,
          netMinor: line.net_minor,
        })),
      reverses: row.reverses_invoice_id,
      creditedBy: row.credited_by,
      issuedAt: row.issued_at,
    };
  });
}

/** What a request asked for and what is on the register are the same document. */
function same(asked: Checked, view: InvoiceView): boolean {
  const shape = (buyer: InvoiceBuyer, place: string, lines: readonly unknown[]) =>
    JSON.stringify([
      buyer.kind,
      buyer.order,
      buyer.kind === 'corporate' ? [buyer.gstin, buyer.poReference] : null,
      place,
      lines,
    ]);
  return (
    shape(
      asked.buyer,
      asked.placeOfSupply,
      asked.lines.map((line) => [
        line.pieceId === null ? null : pieceOf(line.pieceId),
        line.description,
        line.hsn,
        line.quantity,
        line.grossMinor.toString(),
      ]),
    ) ===
    shape(
      view.buyer,
      view.placeOfSupply,
      view.lines.map((line) => [
        line.piece,
        line.description,
        line.hsn,
        line.quantity,
        line.grossMinor.toString(),
      ]),
    )
  );
}

/** The invoice register (tasks 2.23 to 2.25; DM-04 §05 to §08). */
export function invoices(
  deps: Pick<PaymentDeps, 'pool' | 'access' | 'production' | 'now'>,
): PaymentContract {
  const { pool } = deps;
  const now = deps.now ?? (() => new Date());

  const may = async (caller: Caller, permission: Permission): Promise<Authority> => {
    const authority = await authorise(deps.access(), { caller, permission });
    if (permission !== 'order.invoice.view' && deps.production && authority.context.isSynthetic) {
      throw new PaymentError('PAYMENT.TEST_ACCOUNT');
    }
    return authority;
  };

  /** A document of the same kind of account, test or real; another's does not exist here. */
  const find = async (db: Reader, id: string, synthetic: boolean): Promise<InvoiceView | null> => {
    if (!isUuidV7(id)) return null;
    const { rows } = await db.query<InvoiceRow>(
      `${fromRegister} WHERE i.invoice_id = $1 AND i.is_synthetic = $2`,
      [id, synthetic],
    );
    const [view] = await views(db, rows);
    return view ?? null;
  };

  /**
   * DM-04 §06: the next serial, read FOR UPDATE inside the transaction that writes the document, so
   * a rollback gives it back. The time is taken once the row is held, so that within a year a later
   * number is never dated earlier.
   */
  const allocateNumber = async (tx: Tx, series: InvoiceSeries) => {
    const asked = now();
    const year = financialYear(indiaDay(asked));
    const { rows } = await tx.query<{ next_value: bigint }>(
      `SELECT next_value FROM app.series_counter WHERE series = $1 AND financial_year = $2
        FOR UPDATE`,
      [series, year],
    );
    const [counter] = rows;
    if (counter === undefined) throw new PaymentError('PAYMENT.NO_COUNTER');
    await tx.query(
      `UPDATE app.series_counter SET next_value = next_value + 1, updated_at = clock_timestamp()
        WHERE series = $1 AND financial_year = $2`,
      [series, year],
    );
    const held = now();
    return {
      year,
      serial: counter.next_value,
      number: invoiceNumber(series, year, counter.next_value),
      // Across midnight on 31 March the number stays with the year it was counted in.
      issuedAt: financialYear(indiaDay(held)) === year ? held : asked,
    };
  };

  const register = async (
    tx: Tx,
    row: Omit<InvoiceRow, 'credited_by' | 'serial_in_series'> & {
      readonly serial_in_series: bigint;
      readonly is_synthetic: boolean;
    },
    lines: readonly Omit<LineRow, 'invoice_id'>[],
  ) => {
    await tx.query(
      `INSERT INTO app.invoice_register (invoice_id, invoice_number, series, financial_year,
         serial_in_series, order_ref, buyer_kind, buyer_gstin, buyer_po_reference, place_of_supply,
         gross_minor, tax_minor, net_minor, hsn_rate_id, rate_bp_snapshot, reverses_invoice_id,
         issued_at, is_synthetic)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
      [
        row.invoice_id,
        row.invoice_number,
        row.series,
        row.financial_year,
        row.serial_in_series.toString(),
        row.order_ref,
        row.buyer_kind,
        row.buyer_gstin,
        row.buyer_po_reference,
        row.place_of_supply,
        row.gross_minor.toString(),
        row.tax_minor.toString(),
        row.net_minor.toString(),
        row.hsn_rate_id,
        row.rate_bp_snapshot,
        row.reverses_invoice_id,
        row.issued_at,
        row.is_synthetic,
      ],
    );
    for (const [n, line] of lines.entries()) {
      await tx.query(
        `INSERT INTO app.invoice_line (invoice_line_id, invoice_id, line_no, piece_ref,
           description, hsn_code, quantity, gross_minor, tax_minor, net_minor, rate_bp_snapshot)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          newUuidV7(),
          row.invoice_id,
          n + 1,
          line.piece_ref,
          line.description,
          line.hsn_code,
          line.quantity,
          line.gross_minor.toString(),
          line.tax_minor.toString(),
          line.net_minor.toString(),
          row.rate_bp_snapshot,
        ],
      );
    }
  };

  /**
   * DM-04 §11 keys these events by the payment's `pay_` ID. Until the gateway (stage 3) no invoice
   * has a payment, so the key is the invoice's own ID in that form, and its credit note's is the
   * same: what matters is that one sale's events keep their order (decision 0082, R-0036).
   */
  const keyOf = (invoice: string) => toDisplayId('pay', invoice as Id<'pay'>);

  return {
    async issueInvoice(caller, input) {
      const authority = await may(caller, 'order.invoice.issue');
      const asked = checked(input);
      const synthetic = authority.context.isSynthetic;
      try {
        await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
          const { rowCount } = await tx.query(
            'SELECT 1 FROM app.invoice_register WHERE invoice_id = $1',
            [asked.invoice],
          );
          if (rowCount !== 0) return;
          // One document at a time for a piece, whichever series it is in.
          const pieces = asked.lines.flatMap(({ pieceId }) => pieceId ?? []).toSorted();
          for (const piece of pieces) {
            await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [piece]);
          }
          const { rowCount: sold } = await tx.query(
            `SELECT 1 FROM app.invoice_line l JOIN app.invoice_register i USING (invoice_id)
              WHERE l.piece_ref = ANY($1::uuid[]) AND i.reverses_invoice_id IS NULL
                AND NOT EXISTS (SELECT 1 FROM app.invoice_register c
                                 WHERE c.reverses_invoice_id = i.invoice_id)
              LIMIT 1`,
            [pieces],
          );
          if (sold !== 0) throw new PaymentError('PAYMENT.ALREADY_INVOICED');
          const series = asked.buyer.kind === 'corporate' ? 'B2B' : 'B2C';
          const { year, serial, number, issuedAt } = await allocateNumber(tx, series);
          const rows = await ratesFor(tx, [...new Set(asked.lines.map(({ hsn }) => hsn))]);
          const day = indiaDay(issuedAt);
          const rates = asked.lines.map(({ hsn }) =>
            worded(() => gstRateInForce(rows.map(version), hsn, day)),
          );
          const [rate] = rates;
          // The register keeps one rate for a document and recomputes its tax from it (DM-04 §07).
          if (rate === undefined || rates.some(({ rateBp }) => rateBp !== rate.rateBp)) {
            throw new PaymentError('PAYMENT.MIXED_RATES');
          }
          const used = new Set(rates.map(({ hsnRateId }) => hsnRateId));
          if (!synthetic && rows.some((row) => used.has(row.hsn_rate_id) && !row.confirmed_by_ca)) {
            throw new PaymentError('PAYMENT.RATE_NOT_CONFIRMED');
          }
          const gross = sum(
            asked.lines.map(({ grossMinor }) => fromMinor(grossMinor, INR)),
            INR,
          );
          const { net, tax } = worded(() => extractGst(gross, rate));
          // Every line's cess is refused, not only the first's.
          for (const one of rates) worded(() => extractGst(gross, one));
          // The lines' tax adds up to the document's: each takes its share, to the paisa.
          const shares = allocate(
            tax,
            asked.lines.map(({ grossMinor }) => grossMinor),
          );
          const { buyer } = asked;
          await register(
            tx,
            {
              invoice_id: asked.invoice,
              invoice_number: number,
              series,
              financial_year: year,
              serial_in_series: serial,
              order_ref: asked.orderId,
              buyer_kind: buyer.kind,
              buyer_gstin: buyer.kind === 'corporate' ? buyer.gstin : null,
              buyer_po_reference: buyer.kind === 'corporate' ? buyer.poReference : null,
              place_of_supply: asked.placeOfSupply,
              gross_minor: gross.minor,
              tax_minor: tax.minor,
              net_minor: net.minor,
              hsn_rate_id: rate.hsnRateId,
              rate_bp_snapshot: rate.rateBp,
              reverses_invoice_id: null,
              issued_at: issuedAt,
              is_synthetic: synthetic,
            },
            asked.lines.map((line, n) => {
              const share = shares[n]?.minor ?? 0n;
              return {
                piece_ref: line.pieceId,
                description: line.description,
                hsn_code: line.hsn,
                quantity: line.quantity,
                gross_minor: line.grossMinor,
                tax_minor: share,
                net_minor: line.grossMinor - share,
              };
            }),
          );
          await writeOutbox(
            tx,
            FORM,
            InvoiceIssued.topic,
            InvoiceIssued.create({
              aggregateId: keyOf(asked.invoice),
              context: authority.context,
              occurredAt: issuedAt,
              payload: {
                invoice_ref: asked.invoice,
                invoice_number: number,
                series,
                financial_year: year,
                order_ref: buyer.order,
                buyer_kind: buyer.kind,
                gross_minor: gross.minor.toString(),
                tax_minor: tax.minor.toString(),
                net_minor: net.minor.toString(),
                currency_code: 'INR',
                rate_bp: rate.rateBp,
                issued_at: rfc3339(issuedAt),
              },
            }),
          );
          await writeAudit(tx, FORM, {
            ...authority,
            serviceId: SERVICE,
            entityType: 'invoice',
            entityId: asked.invoice,
            action: 'issued',
            change: {
              kind: 'create',
              after: {
                invoice_number: number,
                order_id: buyer.order,
                gross_minor: gross.minor.toString(),
                tax_minor: tax.minor.toString(),
                rate_bp: rate.rateBp.toString(),
              },
            },
          });
        });
      } catch (error) {
        // Two people asked with one ID: the first one's document is compared below.
        if (constraintOf(error) !== 'invoice_register_pk') throw error;
      }
      const saved = await find(pool, asked.invoice, synthetic);
      if (saved === null || !same(asked, saved)) throw new PaymentError('PAYMENT.CONFLICT');
      return saved;
    },

    async creditInvoice(caller, { creditNote, invoice }) {
      const authority = await may(caller, 'order.invoice.credit');
      if (!isUuidV7(creditNote)) throw new PaymentError('PAYMENT.BAD_ENTRY');
      const synthetic = authority.context.isSynthetic;
      try {
        await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
          const original = await find(tx, invoice, synthetic);
          if (original === null) throw new PaymentError('PAYMENT.UNKNOWN_INVOICE');
          const series = creditSeries(original.series);
          if (original.creditedBy === creditNote) return;
          if (original.creditedBy !== null) throw new PaymentError('PAYMENT.ALREADY_CREDITED');
          const { year, serial, number, issuedAt } = await allocateNumber(tx, series);
          const { rows } = await tx.query<InvoiceRow>(`${fromRegister} WHERE i.invoice_id = $1`, [
            invoice,
          ]);
          const [was] = rows;
          if (was === undefined) throw new PaymentError('PAYMENT.UNKNOWN_INVOICE');
          await register(
            tx,
            {
              ...was,
              invoice_id: creditNote,
              invoice_number: number,
              series,
              financial_year: year,
              serial_in_series: serial,
              gross_minor: -was.gross_minor,
              tax_minor: -was.tax_minor,
              net_minor: -was.net_minor,
              reverses_invoice_id: invoice,
              issued_at: issuedAt,
              is_synthetic: synthetic,
            },
            original.lines.map((line) => ({
              piece_ref: line.piece === null ? null : fromDisplayId('piece', line.piece),
              description: line.description,
              hsn_code: line.hsn,
              quantity: line.quantity,
              gross_minor: -line.grossMinor,
              tax_minor: -line.taxMinor,
              net_minor: -line.netMinor,
            })),
          );
          const { buyer } = original;
          await writeOutbox(
            tx,
            FORM,
            CreditNoteIssued.topic,
            CreditNoteIssued.create({
              aggregateId: keyOf(invoice),
              context: authority.context,
              occurredAt: issuedAt,
              payload: {
                invoice_ref: creditNote,
                invoice_number: number,
                series: series === 'CN_B2B' ? 'CN_B2B' : 'CN_B2C',
                financial_year: year,
                reverses_invoice_ref: invoice,
                reverses_invoice_number: original.number,
                order_ref: buyer.order,
                buyer_kind: buyer.kind,
                gross_minor: (-was.gross_minor).toString(),
                tax_minor: (-was.tax_minor).toString(),
                net_minor: (-was.net_minor).toString(),
                currency_code: 'INR',
                rate_bp: was.rate_bp_snapshot,
                issued_at: rfc3339(issuedAt),
              },
            }),
          );
          await writeAudit(tx, FORM, {
            ...authority,
            serviceId: SERVICE,
            entityType: 'invoice',
            entityId: creditNote,
            action: 'credited',
            change: {
              kind: 'create',
              after: {
                invoice_number: number,
                reverses_id: invoice,
                gross_minor: (-was.gross_minor).toString(),
                tax_minor: (-was.tax_minor).toString(),
              },
            },
          });
        });
      } catch (error) {
        const refusal = constraintOf(error);
        if (refusal === 'invoice_register_one_credit_note_uq') {
          throw new PaymentError('PAYMENT.ALREADY_CREDITED');
        }
        if (refusal !== 'invoice_register_pk') throw error;
      }
      const saved = await find(pool, creditNote, synthetic);
      if (saved?.reverses !== invoice) throw new PaymentError('PAYMENT.CONFLICT');
      return saved;
    },

    async viewInvoice(caller, invoice) {
      const authority = await may(caller, 'order.invoice.view');
      const view = await find(pool, invoice, authority.context.isSynthetic);
      if (view === null) throw new PaymentError('PAYMENT.UNKNOWN_INVOICE');
      return view;
    },

    async listInvoices(caller, { series, financialYear: year, below }) {
      const authority = await may(caller, 'order.invoice.view');
      if (!INVOICE_SERIES.includes(series) || !/^[0-9]{2}-[0-9]{2}$/.test(year)) {
        throw new PaymentError('PAYMENT.BAD_ENTRY');
      }
      const { rows } = await pool.query<InvoiceRow>(
        `${fromRegister} WHERE i.financial_year = $1 AND i.series = $2 AND i.is_synthetic = $3
           AND ($4::bigint IS NULL OR i.serial_in_series < $4)
          ORDER BY i.serial_in_series DESC LIMIT ${PAGE.toString()}`,
        [year, series, authority.context.isSynthetic, below?.toString() ?? null],
      );
      return views(pool, rows);
    },

    async gstRates(caller) {
      await may(caller, 'order.invoice.view');
      const day = indiaDay(now());
      const rows = await ratesFor(pool, null);
      return rows
        .filter(
          (row) =>
            row.effective_from <= day && (row.effective_to === null || day < row.effective_to),
        )
        .map((row) => ({
          hsn: row.hsn_code,
          description: row.description,
          rateBp: row.rate_bp,
          confirmedByCa: row.confirmed_by_ca,
        }));
    },
  };
}
