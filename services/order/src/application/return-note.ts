import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { fromDisplayId, isUuidV7, type Uuid } from '@kalakar/ids';
import { authorise, type Authority, type Caller } from '@kalakar/permissions';
import { Personal } from '@kalakar/privacy';
import { OrderError } from '../domain/errors.js';
import type { OrderDeps } from './deps.js';

// 0109. The vault mapping is append-only. Seal before tokenising, so a decision can
// discard the only message key without destroying this buyer's other operational data.
export async function keepNote(
  deps: OrderDeps,
  request: string,
  order: string,
  buyer: Uuid,
  authority: Authority,
  note: Personal,
) {
  const text = note.reveal().trim();
  if (
    deps.sampleNotes !== true ||
    !authority.context.isSynthetic ||
    text.length === 0 ||
    text.length > 500
  )
    throw new OrderError('ORDER.BAD_REQUEST');
  const { rowCount } = await deps.pool.query(
    `SELECT 1 FROM app.customer_order
       WHERE order_id=$1 AND buyer_principal_id=$2 AND is_synthetic`,
    [fromDisplayId('order', order), buyer],
  );
  if (rowCount !== 1) throw new OrderError('ORDER.NOT_RETURNABLE');
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(request));
  const encrypted = Buffer.concat([
    nonce,
    cipher.update(text, 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const { token } = await deps.vault.tokenise({
    subject: { type: 'buyer', ref: buyer },
    tokenClass: 'message_body',
    value: Personal.of(encrypted.toString('base64')),
    authority,
  });
  return { token, key };
}

export async function readNote(
  deps: OrderDeps,
  caller: Caller,
  request: string,
): Promise<Personal | null> {
  if (deps.sampleNotes !== true || !isUuidV7(request)) throw new OrderError('ORDER.UNKNOWN_RETURN');
  const auth = await authorise(deps.access(), { caller, permission: 'order.view' });
  if (!auth.context.isSynthetic) throw new OrderError('ORDER.UNKNOWN_RETURN');
  await authorise(deps.access(), { caller, permission: 'privacy.token.detokenize' });
  const query = ` FROM app.return_request r
   JOIN app.customer_order o USING(order_id) WHERE r.return_request_id=$1
   AND o.is_synthetic AND r.state='requested' AND r.buyer_note_token IS NOT NULL`;
  const {
    rows: [row],
  } = await deps.pool.query<{ buyer_note_token: string }>('SELECT r.buyer_note_token' + query, [
    request,
  ]);
  if (row === undefined) return null;
  const result = await deps.vault.detokenise({
    token: row.buyer_note_token,
    caller,
    purpose: 'review a pending return',
  });
  if (result.kind !== 'value') return null;
  // A decision during the vault read also removes access.
  const {
    rows: [current],
  } = await deps.pool.query<{ buyer_note_key: Buffer; buyer_note_token: string }>(
    'SELECT r.buyer_note_token,r.buyer_note_key' + query,
    [request],
  );
  if (current?.buyer_note_token !== row.buyer_note_token) return null;
  const encrypted = Buffer.from(result.value.reveal(), 'base64');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    current.buyer_note_key,
    encrypted.subarray(0, 12),
    { authTagLength: 16 },
  );
  decipher.setAAD(Buffer.from(request));
  decipher.setAuthTag(encrypted.subarray(-16));
  return Personal.of(
    Buffer.concat([decipher.update(encrypted.subarray(12, -16)), decipher.final()]).toString(
      'utf8',
    ),
  );
}
