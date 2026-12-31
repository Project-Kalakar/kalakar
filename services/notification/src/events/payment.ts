import type { PaymentRecipient } from '@kalakar/contracts';
import { InvoiceIssued, PaymentFailed, RefundCompleted, type Envelope } from '@kalakar/events';
import { fromDisplayId, isDisplayId } from '@kalakar/ids';
import type { VaultContract } from '@kalakar/privacy';
import type { Telling } from '../application/births.js';

type Fact = Parameters<PaymentRecipient['buyerFor']>[2];
interface Notice {
  readonly order: string;
  readonly fact: Fact;
  readonly key: string;
  readonly at: string;
}

function notice(event: Envelope): Notice | null {
  const intent = event.aggregate_id;
  if (!isDisplayId('pay', intent)) return null;
  switch (event.event_type) {
    case InvoiceIssued.eventType: {
      const invoice = InvoiceIssued.read(event);
      if (
        invoice.buyer_kind !== 'consumer' ||
        invoice.series !== 'B2C' ||
        !isDisplayId('order', invoice.order_ref) ||
        fromDisplayId('pay', intent) !== invoice.invoice_ref
      )
        return null;
      return {
        order: invoice.order_ref,
        fact: { kind: 'invoice', grossMinor: invoice.gross_minor },
        key: 'invoice.issued',
        at: invoice.issued_at,
      };
    }
    case PaymentFailed.eventType: {
      const failed = PaymentFailed.read(event);
      return {
        order: failed.order_ref,
        fact: { kind: 'failure', intent },
        key: 'payment.failed',
        at: failed.failed_at,
      };
    }
    case RefundCompleted.eventType: {
      const refund = RefundCompleted.read(event);
      return {
        order: refund.order_ref,
        fact: { kind: 'refund', intent, refundedMinor: refund.refunded_minor },
        key: 'refund.completed',
        at: refund.completed_at,
      };
    }
    default:
      return null;
  }
}

// DM-18 §13. No failure class, gateway reference, free text or recipient
// supplied by the event may enter a buyer's message. Resolve just one role.
export async function paymentTellings(
  deps: {
    readonly orders: () => PaymentRecipient;
    readonly vault: () => Pick<VaultContract, 'principalOf'>;
  },
  event: Envelope,
): Promise<readonly Telling[]> {
  const data = notice(event);
  if (!data) return [];
  const user = await deps.orders().buyerFor(data.order, event.is_synthetic, data.fact);
  if (!user || !isDisplayId('user', user)) return [];
  const who = await deps.vault().principalOf(['buyer'], fromDisplayId('user', user));
  if (who?.type !== 'buyer') return [];
  const eventDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
    new Date(data.at),
  );
  return [
    {
      templateKey: data.key,
      recipients: [{ principalId: who.principalId, kind: 'buyer' }],
      available: { order: data.order, event_date: eventDate },
    },
  ];
}
