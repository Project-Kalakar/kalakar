/**
 * Blueprint §15's chart of accounts: the codes, names and purposes are its own. It gives the six
 * expenses from 6000 to 6500 as one row, "Shipping · packaging · gateway fees · breakage and returns
 * losses · apology credits · inbound freight", which is their order; its posting rules confirm 6200
 * and 6300. An account is seeded, never made while running (DM-03 §03).
 */
export const CHART = [
  ['1000', 'Operating bank', 'asset'],
  ['1010', 'Payout reserve', 'asset'],
  ['1100', 'Gateway settlement receivable', 'asset'],
  ['1200', 'Advances to artisans', 'asset'],
  ['1300', 'Inventory — owned stock', 'asset'],
  ['1400', 'Input GST credit', 'asset'],
  ['2000', 'Artisan payables', 'liability'],
  ['2100', 'Corporate advances', 'liability'],
  ['2200', 'GST output payable', 'liability'],
  ['2300', 'Refunds payable', 'liability'],
  ['2400', 'Deferred revenue — contract liability', 'liability'],
  ['4000', 'Product revenue — consumer', 'revenue'],
  ['4100', 'Product revenue — corporate', 'revenue'],
  ['4200', 'Service fee revenue', 'revenue'],
  ['5000', 'Artisan cost of goods', 'expense'],
  ['5100', 'Supply-item cost of goods', 'expense'],
  ['6000', 'Shipping', 'expense'],
  ['6100', 'Packaging', 'expense'],
  ['6200', 'Gateway fees', 'expense'],
  ['6300', 'Breakage and returns losses', 'expense'],
  ['6400', 'Apology credits', 'expense'],
  ['6500', 'Inbound freight', 'expense'],
  ['6600', 'Rounding adjustment', 'expense'],
] as const;
export type AccountCode = (typeof CHART)[number][0];
export type AccountType = (typeof CHART)[number][2];

/** The two the bank's statement is matched with (DM-03 §10). */
export const BANK_ACCOUNTS: readonly AccountCode[] = ['1000', '1010'];
export const RESERVE: AccountCode = '1010';

const types = new Map<AccountCode, AccountType>(CHART.map(([code, , type]) => [code, type]));

export function typeOf(code: AccountCode): AccountType {
  const type = types.get(code);
  if (type === undefined) throw new Error(`no account ${code}`);
  return type;
}

/** The side an account grows on. */
export function normalSide(type: AccountType): 'debit' | 'credit' {
  return type === 'asset' || type === 'expense' ? 'debit' : 'credit';
}
