import { writeAudit } from '@kalakar/audit';
import type { PieceTerms } from '@kalakar/contracts';
import type { Tx } from '@kalakar/db';
import {
  CreditNoteIssued,
  InvoiceIssued,
  OrderDelivered,
  PaymentCaptured,
  PayoutScheduled,
  RefundCompleted,
  SettlementReconciled,
  type Envelope,
} from '@kalakar/events';
import { fromDisplayId, newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import { consumer, writeOutbox, type Consumer } from '@kalakar/outbox';
import { systemAuthority, type Authority } from '@kalakar/permissions';
import { post } from '../application/books.js';
import { FORM, SERVICE, type LedgerDeps } from '../application/deps.js';
import { PAID_AFTER_DAYS, addDays, indiaDay } from '../domain/days.js';
import {
  captured,
  delivered,
  invoiceIssued,
  refundedBeforeInvoice,
  reversed,
  settled,
} from '../domain/entries.js';
import { LedgerError } from '../domain/errors.js';

const asRecorder = (envelope: Envelope): Authority =>
  systemAuthority('system:ledger.recorder', 'payout.record', {
    correlationId: envelope.correlation_id,
    causedBy: { event_id: envelope.event_id },
    isSynthetic: envelope.is_synthetic,
  });

/** A test event among real ones posts nothing: there is one set of books (decision 0083). */
const skips = (deps: LedgerDeps, envelope: Envelope) => deps.production && envelope.is_synthetic;

/**
 * An invoice's tax becomes a debt to the government, and its credit note takes that back (DM-03
 * §04). The posting has the invoice's own ID, which is how its credit note finds it.
 */
export function invoicing(deps: LedgerDeps): Consumer {
  return consumer({
    group: 'ledger.invoice',
    topic: InvoiceIssued.topic,
    eventTypes: [InvoiceIssued.eventType, CreditNoteIssued.eventType],
    pool: deps.pool,
    form: FORM,
    isolation: 'SERIALIZABLE',
    effect: async (tx, envelope) => {
      if (skips(deps, envelope)) return;
      const shared = {
        event: envelope.event_id,
        eventType: envelope.event_type,
        source: 'SVC-10',
        occurredAt: new Date(envelope.occurred_at),
        key: envelope.aggregate_id,
      } as const;
      if (envelope.event_type === InvoiceIssued.eventType) {
        const invoice = InvoiceIssued.read(envelope);
        const entries = invoiceIssued(invoice.buyer_kind, BigInt(invoice.tax_minor));
        // Goods free of GST owe nothing, and a posting of nothing is refused.
        if (entries.length === 0) return;
        await post(tx, asRecorder(envelope), {
          ...shared,
          posting: invoice.invoice_ref,
          narrative: `GST of invoice ${invoice.invoice_number}`,
          entries,
        });
        return;
      }
      const note = CreditNoteIssued.read(envelope);
      const entries = invoiceIssued(note.buyer_kind, -BigInt(note.tax_minor));
      if (entries.length === 0) return;
      const { rowCount } = await tx.query('SELECT 1 FROM app.posting WHERE posting_id = $1', [
        note.reverses_invoice_ref,
      ]);
      // Delivered again until the invoice's own posting is there, or looked at by a person.
      if (rowCount === 0) throw new LedgerError('LEDGER.INVOICE_NOT_POSTED');
      await post(tx, asRecorder(envelope), {
        ...shared,
        posting: note.invoice_ref,
        narrative: `Credit note ${note.invoice_number} for ${note.reverses_invoice_number}`,
        entries: reversed(entries),
        reverses: { posting: note.reverses_invoice_ref, reasonCode: 'INVOICE.CREDITED' },
      });
    },
  });
}

/**
 * The buyer has the object: revenue, its cost, what each maker is owed, and the day they are paid
 * (DM-03 §04, §06). What was agreed for a piece is SVC-03's, asked for before anything is written.
 */
export function delivery(deps: LedgerDeps): Consumer {
  const spec = {
    group: 'ledger.delivery',
    topic: OrderDelivered.topic,
    eventTypes: [OrderDelivered.eventType],
  } as const;
  return {
    ...spec,
    handle: async (envelope) => {
      const event = OrderDelivered.read(envelope);
      const pieces = [...new Set(event.piece_refs)].toSorted();
      const terms = skips(deps, envelope) ? [] : await deps.terms().terms(pieces);
      return consumer({
        ...spec,
        pool: deps.pool,
        form: FORM,
        isolation: 'SERIALIZABLE',
        effect: async (tx) => {
          if (skips(deps, envelope)) return;
          const deliveredAt = new Date(event.delivered_at);
          const authority = asRecorder(envelope);
          const owed: PieceTerms[] = [];
          for (const piece of pieces) {
            const { rowCount: before } = await tx.query(
              'SELECT 1 FROM app.payout_line WHERE piece_ref = $1',
              [fromDisplayId('piece', piece)],
            );
            // A piece is paid for once in its life, whoever it is sold to again (DM-03 §06).
            if (before !== 0) continue;
            const agreed = terms.find((one) => one.piece === piece);
            // Nothing delivered goes unpaid without somebody being told: the event is parked.
            if (agreed === undefined) throw new LedgerError('LEDGER.NO_TERMS');
            owed.push(agreed);
          }
          for (const one of owed.toSorted((a, b) => (a.artisan < b.artisan ? -1 : 1))) {
            await schedule(tx, authority, envelope.aggregate_id, one, deliveredAt);
          }
          await post(tx, authority, {
            event: envelope.event_id,
            eventType: envelope.event_type,
            source: 'SVC-09',
            narrative: `Delivered ${event.shipment_ref}`,
            entries: delivered(
              BigInt(event.net_minor),
              owed.map((one) => ({
                artisan: fromDisplayId('artisan', one.artisan),
                amountMinor: one.payoutMinor,
              })),
            ),
            occurredAt: deliveredAt,
            key: envelope.aggregate_id,
          });
        },
      }).handle(envelope);
    },
  };
}

/** One piece's payout, on the seventh India day after it arrived, and the maker's account with it. */
async function schedule(
  tx: Tx,
  authority: Authority,
  order: string,
  terms: PieceTerms,
  deliveredAt: Date,
): Promise<void> {
  const artisanId = fromDisplayId('artisan', terms.artisan);
  const amount = terms.payoutMinor.toString();
  const { isSynthetic } = authority.context;
  const { rows } = await tx.query<{ artisan_account_id: string }>(
    `INSERT INTO app.artisan_account (artisan_account_id, artisan_ref, payable_balance_minor,
       opened_at, is_synthetic) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT ON CONSTRAINT artisan_account_uq DO UPDATE
       SET payable_balance_minor = artisan_account.payable_balance_minor
                                   + excluded.payable_balance_minor
     RETURNING artisan_account_id`,
    [newUuidV7(), artisanId, amount, deliveredAt, isSynthetic],
  );
  const payoutId = newId('po');
  const payout = toDisplayId('po', payoutId);
  const dueOn = addDays(indiaDay(deliveredAt), PAID_AFTER_DAYS);
  await tx.query(
    `INSERT INTO app.payout (payout_id, display_id, artisan_account_id, artisan_ref,
       gross_amount_minor, net_amount_minor, scheduled_for, delivery_confirmed_at, is_synthetic)
     VALUES ($1, $2, $3, $4, $5, $5, $6, $7, $8)`,
    [
      payoutId,
      payout,
      rows[0]?.artisan_account_id,
      artisanId,
      amount,
      dueOn,
      deliveredAt,
      isSynthetic,
    ],
  );
  await tx.query(
    `INSERT INTO app.payout_line (payout_line_id, payout_id, order_ref, piece_ref,
       agreed_rate_minor, rate_version_ref) VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      newUuidV7(),
      payoutId,
      fromDisplayId('order', order),
      fromDisplayId('piece', terms.piece),
      amount,
      terms.rateVersion,
    ],
  );
  await writeOutbox(
    tx,
    FORM,
    PayoutScheduled.topic,
    PayoutScheduled.create({
      aggregateId: payout,
      context: authority.context,
      payload: {
        artisan_ref: terms.artisan,
        piece_ref: terms.piece,
        order_ref: order,
        currency_code: 'INR',
        amount_minor: amount,
        due_on: dueOn,
      },
    }),
  );
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'payout',
    entityId: payout,
    action: 'scheduled',
    change: {
      kind: 'create',
      after: {
        artisan_id: terms.artisan,
        piece_id: terms.piece,
        order_id: order,
        amount_minor: amount,
        due_date: dueOn,
      },
    },
  });
}

/**
 * The money's own movements (DM-03 §04; decision 0099): a capture as a receivable, a refund of money
 * taken before any invoice back out of deferred revenue, a reconciled settlement into the bank. A
 * refund of an invoiced sale reverses revenue through its credit note, which is not built: it is
 * parked for a person rather than marked done.
 */
export function money(deps: LedgerDeps): Consumer {
  return consumer({
    group: 'ledger.payment',
    topic: PaymentCaptured.topic,
    eventTypes: [
      PaymentCaptured.eventType,
      RefundCompleted.eventType,
      SettlementReconciled.eventType,
    ],
    pool: deps.pool,
    form: FORM,
    isolation: 'SERIALIZABLE',
    effect: async (tx, envelope) => {
      if (skips(deps, envelope)) return;
      const shared = {
        event: envelope.event_id,
        eventType: envelope.event_type,
        source: 'SVC-10',
        occurredAt: new Date(envelope.occurred_at),
        key: envelope.aggregate_id,
      } as const;
      if (envelope.event_type === PaymentCaptured.eventType) {
        const event = PaymentCaptured.read(envelope);
        await post(tx, asRecorder(envelope), {
          ...shared,
          narrative: `Captured for ${event.order_ref}`,
          entries: captured(BigInt(event.captured_minor)),
        });
        return;
      }
      if (envelope.event_type === RefundCompleted.eventType) {
        const event = RefundCompleted.read(envelope);
        if (event.credit_note_ref !== null) throw new LedgerError('LEDGER.CREDIT_NOTE_REFUND');
        await post(tx, asRecorder(envelope), {
          ...shared,
          narrative: `Refunded before invoice, ${event.order_ref}`,
          entries: refundedBeforeInvoice(BigInt(event.refunded_minor)),
        });
        return;
      }
      const event = SettlementReconciled.read(envelope);
      await post(tx, asRecorder(envelope), {
        ...shared,
        narrative: `Settlement ${event.settled_on}`,
        entries: settled(
          BigInt(event.gross_minor),
          BigInt(event.fee_minor) + BigInt(event.tax_on_fee_minor),
          BigInt(event.net_minor),
        ),
      });
    },
  });
}
