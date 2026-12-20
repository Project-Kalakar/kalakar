import { createHash } from 'node:crypto';
import { writeAudit } from '@kalakar/audit';
import type { GiftingSubmission } from '@kalakar/contracts';
import { giftingInput } from '@kalakar/contracts/buyer';
import { transaction, type Pool } from '@kalakar/db';
import { GiftingEnquiryReceived } from '@kalakar/events';
import { newId, toDisplayId, type Id } from '@kalakar/ids';
import { formOf, writeOutbox } from '@kalakar/outbox';
import { systemAuthority } from '@kalakar/permissions';
import type { Personal, TokenClass, VaultClient } from '@kalakar/privacy';

export const SERVICE = 'SVC-14';
export const DATABASE = 'kalakar_corporate';
export const FORM = formOf(DATABASE);
const india = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });

/** No unauthenticated caller chooses a subject. A retry uses the same contact, even if
 * interrupted between vault calls. The volatile nonce is part of the digest only. */
export async function receive(
  pool: Pool,
  vault: Pick<VaultClient, 'tokenise'>,
  input: GiftingSubmission,
  correlationId: string,
  now: Date,
) {
  const result = giftingInput.safeParse({
    ...input,
    company: input.company.reveal(),
    name: input.name.reveal(),
    email: input.email.reveal(),
    phone: input.phone.reveal(),
    message: input.message.reveal(),
    nonce: input.nonce.reveal(),
  });
  if (!result.success || Buffer.byteLength(result.data.name) > 256) return null;
  const form = result.data;
  const digest = createHash('sha256').update(JSON.stringify(form)).digest();
  const lookup = async () => {
    const { rows } = await pool.query<{ request_id: Id<'req'>; received: boolean }>(
      `SELECT request_id, e.received_at IS NOT NULL AS received FROM app.enquiry_submission
       LEFT JOIN app.gifting_enquiry e USING (request_id) WHERE digest=$1`,
      [digest],
    );
    return rows[0];
  };
  let submission = await lookup();
  if (submission?.received === true)
    return { reference: toDisplayId('req', submission.request_id) };
  if (form.date <= india.format(now)) return null;
  if (submission === undefined) {
    await pool.query(
      'INSERT INTO app.enquiry_submission (request_id,digest) VALUES ($1,$2) ON CONFLICT (digest) DO NOTHING',
      [newId('req', now), digest],
    );
    submission = await lookup();
    if (submission === undefined) throw new Error('Missing enquiry reservation');
  }
  const id = submission.request_id;
  const reference = toDisplayId('req', id);
  const authority = systemAuthority(
    'system:corporate.enquiry_intake',
    'corporate.enquiry.receive',
    {
      correlationId,
      isSynthetic: true,
    },
  );
  const issue = async (tokenClass: TokenClass, value: Personal) =>
    (
      await vault.tokenise({
        subject: { type: 'corporate_contact', ref: id },
        authority,
        tokenClass,
        value,
      })
    ).token;
  const tokens = [
    await issue('full_name', input.name),
    await issue('email', input.email),
    form.phone === '' ? null : await issue('phone', input.phone),
    await issue('message_body', input.company),
    form.message === '' ? null : await issue('message_body', input.message),
  ];
  await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const inserted = await tx.query(
      `INSERT INTO app.gifting_enquiry (request_id,name_token,email_token,phone_token,company_token,
        message_token,occasion,estimated_gifts,needed_on,received_at,purpose_code,notice_hash,reply_consent,is_synthetic)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'gifting_reply',$11,$12,true)
       ON CONFLICT (request_id) DO NOTHING`,
      [
        id,
        ...tokens,
        form.occasion,
        form.count,
        form.date,
        now,
        createHash('sha256').update(form.notice).digest(),
        form.consent,
      ],
    );
    if (inserted.rowCount === 0) return;
    await writeOutbox(
      tx,
      FORM,
      GiftingEnquiryReceived.topic,
      GiftingEnquiryReceived.create({
        aggregateId: reference,
        payload: {},
        context: authority.context,
        occurredAt: now,
      }),
    );
    await writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType: 'gifting_enquiry',
      entityId: reference,
      action: 'received',
      change: { kind: 'create', after: { purpose: 'gifting_reply' } },
    });
  });
  return { reference };
}
