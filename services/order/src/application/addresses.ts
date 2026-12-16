import type { AddressInput, AddressView } from '@kalakar/contracts';
import { fromDisplayId, isDisplayId, isUuidV7, newUuidV7, type Uuid } from '@kalakar/ids';
import { authorise, type Authority, type Caller } from '@kalakar/permissions';
import { Personal } from '@kalakar/privacy';
import { OrderError } from '../domain/errors.js';
import { nowOf, type OrderDeps } from './deps.js';

/** A buyer acting on their own account, as SVC-01 says now (DM-02's BUYER role). */
export async function buyerOf(
  deps: OrderDeps,
  caller: Caller,
): Promise<{ readonly authority: Authority; readonly buyer: Uuid; readonly isSynthetic: boolean }> {
  if (!isDisplayId('user', caller.actor)) throw new OrderError('ORDER.BAD_REQUEST');
  const authority = await authorise(deps.access(), { caller, permission: 'account.self.manage' });
  return {
    authority,
    buyer: fromDisplayId('user', caller.actor),
    isSynthetic: authority.context.isSynthetic,
  };
}

/** Each part present and of a sensible length; the whole within the vault class's 1,024. */
const LIMITS = { name: 120, line1: 200, line2: 200, city: 80, phone: 20 } as const;

function wordsOf(input: AddressInput): string {
  const parts = {
    name: input.name.reveal().trim(),
    line1: input.line1.reveal().trim(),
    line2: input.line2?.reveal().trim() ?? '',
    city: input.city.reveal().trim(),
    phone: input.phone.reveal().trim(),
  };
  for (const [key, limit] of Object.entries(LIMITS) as [keyof typeof LIMITS, number][]) {
    const value = parts[key];
    if ((value === '' && key !== 'line2') || value.length > limit) {
      throw new OrderError('ORDER.BAD_ADDRESS', key);
    }
  }
  if (!/^\+?[0-9][0-9 -]{6,18}[0-9]$/.test(parts.phone)) {
    throw new OrderError('ORDER.BAD_ADDRESS', 'phone');
  }
  return JSON.stringify(parts);
}

/**
 * A delivery address (DM-12 §03): its words a vault token under the buyer's own subject, its pincode
 * and state code beside it, never rewritten. An edit is a new address.
 */
export async function saveAddress(
  deps: OrderDeps,
  caller: Caller,
  input: AddressInput,
): Promise<AddressView> {
  if (!/^[1-9][0-9]{5}$/.test(input.pincode)) throw new OrderError('ORDER.BAD_ADDRESS', 'pincode');
  if (!/^(0[1-9]|[12][0-9]|3[0-8])$/.test(input.stateCode)) {
    throw new OrderError('ORDER.BAD_ADDRESS', 'state');
  }
  const words = wordsOf(input);
  const { authority, buyer } = await buyerOf(deps, caller);
  const { token } = await deps.vault.tokenise({
    subject: { type: 'buyer', ref: buyer },
    tokenClass: 'postal_address',
    value: Personal.of(words),
    authority,
  });
  const now = nowOf(deps);
  const address = newUuidV7(now);
  await deps.pool.query(
    `INSERT INTO app.address
       (address_id, principal_id, address_token, pincode, state_code, country_code, created_at)
     VALUES ($1, $2, $3, $4, $5, 'IN', $6)`,
    [address, buyer, token, input.pincode, input.stateCode, now],
  );
  return { address, pincode: input.pincode, stateCode: input.stateCode, createdAt: now };
}

export async function addresses(deps: OrderDeps, caller: Caller): Promise<readonly AddressView[]> {
  const { buyer } = await buyerOf(deps, caller);
  const { rows } = await deps.pool.query<{
    address_id: string;
    pincode: string;
    state_code: string;
    created_at: Date;
  }>(
    `SELECT address_id, pincode, state_code, created_at FROM app.address
      WHERE principal_id = $1 AND status = 'active' ORDER BY created_at DESC, address_id DESC`,
    [buyer],
  );
  return rows.map((row) => ({
    address: row.address_id,
    pincode: row.pincode,
    stateCode: row.state_code,
    createdAt: row.created_at,
  }));
}

/** An address the buyer no longer wants offered; orders that used it keep it. */
export async function retireAddress(
  deps: OrderDeps,
  caller: Caller,
  address: string,
): Promise<void> {
  if (!isUuidV7(address)) throw new OrderError('ORDER.UNKNOWN_ADDRESS');
  const { buyer } = await buyerOf(deps, caller);
  const { rowCount } = await deps.pool.query(
    `UPDATE app.address SET status = 'retired'
      WHERE address_id = $1 AND principal_id = $2 AND status = 'active'`,
    [address, buyer],
  );
  if (rowCount !== 1) throw new OrderError('ORDER.UNKNOWN_ADDRESS');
}

/** The buyer's own active address, for a checkout. */
export async function addressOf(
  deps: OrderDeps,
  buyer: Uuid,
  address: string,
): Promise<{ readonly address: Uuid; readonly pincode: string }> {
  if (!isUuidV7(address)) throw new OrderError('ORDER.UNKNOWN_ADDRESS');
  const { rows } = await deps.pool.query<{ address_id: Uuid; pincode: string }>(
    `SELECT address_id, pincode FROM app.address
      WHERE address_id = $1 AND principal_id = $2 AND status = 'active'`,
    [address, buyer],
  );
  const [row] = rows;
  if (row === undefined) throw new OrderError('ORDER.UNKNOWN_ADDRESS');
  return { address: row.address_id, pincode: row.pincode };
}
