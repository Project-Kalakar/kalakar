import type { BuyerAddress } from '@kalakar/contracts/buyer';
import { stateName } from './states';

/**
 * A saved address on one line, as the design writes it (Checkout.dc.html, Account.dc.html):
 * `line1, line2, city, State 560001`. Without its words (decision 0101), the state and pincode.
 */
export function addressLines(one: BuyerAddress): string {
  const where = `${stateName(one.stateCode)} ${one.pincode}`;
  if (one.words === null) return where;
  const { line1, line2, city } = one.words;
  return [line1, line2, `${city}, ${where}`]
    .filter((part): part is string => part !== null && part !== '')
    .join(', ');
}
