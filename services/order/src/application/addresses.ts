import type { AddressInput, AddressView, AddressWords } from '@kalakar/contracts';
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

interface Parts {
  readonly name: string;
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  readonly phone: string;
}

/** The words as kept: each part trimmed, an absent second line empty. */
function wordsOf(input: AddressInput): Parts {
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
  return parts;
}

function shown(parts: Parts): AddressWords {
  return {
    name: Personal.of(parts.name),
    line1: Personal.of(parts.line1),
    line2: parts.line2 === '' ? null : Personal.of(parts.line2),
    city: Personal.of(parts.city),
    phone: Personal.of(parts.phone),
  };
}

/** Why a saved address is read: kept in the vault's log, so no personal value in it. */
const SHOWN_TO_THEIR_BUYER = 'shown to the buyer as their saved address';

/**
 * A saved address's words, read through the vault as the caller's own (decision 0101): the vault
 * refuses anyone who is not the buyer the token belongs to. Anything but a value, or words that are
 * not what this service wrote, is no words.
 */
async function ownWords(
  deps: OrderDeps,
  caller: Caller,
  token: string,
): Promise<AddressWords | null> {
  const read = await deps.vault.readOwn({ token, purpose: SHOWN_TO_THEIR_BUYER, caller });
  if (read.kind !== 'value') return null;
  let kept: unknown;
  try {
    kept = JSON.parse(read.value.reveal());
  } catch {
    return null;
  }
  if (typeof kept !== 'object' || kept === null) return null;
  const record = kept as Record<string, unknown>;
  const text = (key: keyof Parts): string | null => {
    const value = record[key];
    return typeof value === 'string' ? value : null;
  };
  const name = text('name');
  const line1 = text('line1');
  const line2 = text('line2');
  const city = text('city');
  const phone = text('phone');
  if (name === null || line1 === null || line2 === null || city === null || phone === null) {
    return null;
  }
  return shown({ name, line1, line2, city, phone });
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
  const label = input.label ?? null;
  if (label !== null && !['Home', 'Office'].includes(label))
    throw new OrderError('ORDER.BAD_ADDRESS', 'label');
  const parts = wordsOf(input);
  const { authority, buyer } = await buyerOf(deps, caller);
  const { token } = await deps.vault.tokenise({
    subject: { type: 'buyer', ref: buyer },
    tokenClass: 'postal_address',
    value: Personal.of(JSON.stringify(parts)),
    authority,
  });
  const now = nowOf(deps);
  const address = newUuidV7(now);
  await deps.pool.query(
    `INSERT INTO app.address
       (address_id, principal_id, address_token, pincode, state_code, country_code, created_at,address_label)
     VALUES ($1, $2, $3, $4, $5, 'IN', $6,$7)`,
    [address, buyer, token, input.pincode, input.stateCode, now, label],
  );
  return {
    address,
    label,
    pincode: input.pincode,
    stateCode: input.stateCode,
    createdAt: now,
    words: shown(parts),
  };
}

/** The buyer's own active addresses, newest first, each with its words read back as theirs. */
export async function addresses(deps: OrderDeps, caller: Caller): Promise<readonly AddressView[]> {
  const { buyer } = await buyerOf(deps, caller);
  const { rows } = await deps.pool.query<{
    address_id: string;
    address_token: string;
    address_label: 'Home' | 'Office' | null;
    pincode: string;
    state_code: string;
    created_at: Date;
  }>(
    `SELECT address_id, address_token,address_label, pincode, state_code, created_at FROM app.address
      WHERE principal_id = $1 AND status = 'active' ORDER BY created_at DESC, address_id DESC`,
    [buyer],
  );
  return Promise.all(
    rows.map(async (row) => ({
      address: row.address_id,
      label: row.address_label,
      pincode: row.pincode,
      stateCode: row.state_code,
      createdAt: row.created_at,
      words: await ownWords(deps, caller, row.address_token),
    })),
  );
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
