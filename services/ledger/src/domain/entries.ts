import type { AccountCode } from './chart.js';

/** One side of a posting. `artisan` is who a payable is owed to (an internal ID). */
export interface Entry {
  readonly account: AccountCode;
  readonly side: 'debit' | 'credit';
  readonly amountMinor: bigint;
  readonly artisan?: string;
}

const dr = (account: AccountCode, amountMinor: bigint): Entry => ({
  account,
  side: 'debit',
  amountMinor,
});
const cr = (account: AccountCode, amountMinor: bigint): Entry => ({
  account,
  side: 'credit',
  amountMinor,
});
/** A line of nothing is padding, which DM-03 §05 refuses. */
const real = (entries: readonly Entry[]) => entries.filter(({ amountMinor }) => amountMinor !== 0n);

/** The GST is owed from the invoice on, out of what the buyer had paid ahead. */
export function invoiceIssued(buyer: 'consumer' | 'corporate', taxMinor: bigint): Entry[] {
  return real([dr(buyer === 'corporate' ? '2100' : '2400', taxMinor), cr('2200', taxMinor)]);
}

/** What was posted, the other way round. */
export function reversed(entries: readonly Entry[]): Entry[] {
  return entries.map((entry) => ({
    ...entry,
    side: entry.side === 'debit' ? ('credit' as const) : ('debit' as const),
  }));
}

/** Revenue when the buyer has it, and what it cost: each maker's payable, in the same period. */
export function delivered(
  netMinor: bigint,
  owed: readonly { readonly artisan: string; readonly amountMinor: bigint }[],
): Entry[] {
  const cost = owed.reduce((sum, one) => sum + one.amountMinor, 0n);
  return real([
    dr('2400', netMinor),
    cr('4000', netMinor),
    dr('5000', cost),
    ...owed.map(({ artisan, amountMinor }) => ({ ...cr('2000', amountMinor), artisan })),
  ]);
}

/** The debt to the maker is settled in full: from an advance first, the rest from the reserve. */
export function released(artisan: string, grossMinor: bigint, advanceMinor: bigint): Entry[] {
  return real([
    { ...dr('2000', grossMinor), artisan },
    { ...cr('1200', advanceMinor), artisan },
    cr('1010', grossMinor - advanceMinor),
  ]);
}

/** Money a person moved between the two bank accounts. */
export function reserveMoved(direction: 'fund' | 'release', amountMinor: bigint): Entry[] {
  return direction === 'fund'
    ? [dr('1010', amountMinor), cr('1000', amountMinor)]
    : [dr('1000', amountMinor), cr('1010', amountMinor)];
}

export function totals(entries: readonly Entry[]): { debit: bigint; credit: bigint } {
  const side = (which: Entry['side']) =>
    entries.reduce((sum, one) => (one.side === which ? sum + one.amountMinor : sum), 0n);
  return { debit: side('debit'), credit: side('credit') };
}

/** A capture (DM-03 §04): a receivable from the gateway against goods not yet handed over. */
export function captured(grossMinor: bigint): Entry[] {
  return real([dr('1100', grossMinor), cr('2400', grossMinor)]);
}

/**
 * Money returned before any invoice (DM-04 v1.3; decision 0099): no revenue was recognised and no
 * GST raised, so it leaves deferred revenue, and the gateway nets it against what it owes us.
 */
export function refundedBeforeInvoice(amountMinor: bigint): Entry[] {
  return real([dr('2400', amountMinor), cr('1100', amountMinor)]);
}

/** A settlement reconciled (DM-03 §04): the bank receives the net, the fee is ours, the receivable clears. */
export function settled(grossMinor: bigint, feeMinor: bigint, netMinor: bigint): Entry[] {
  return real([dr('1000', netMinor), dr('6200', feeMinor), cr('1100', grossMinor)]);
}
