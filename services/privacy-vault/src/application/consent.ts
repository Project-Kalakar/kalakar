import { createHash } from 'node:crypto';
import { writeAudit } from '@kalakar/audit';
import { transaction, type Tx } from '@kalakar/db';
import { chainHash, ConsentRecorded, ConsentWithdrawn } from '@kalakar/events';
import { newUuidV7, toDisplayId, type Uuid } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import type { Authority } from '@kalakar/permissions';
import {
  LOCALES,
  type ConsentInput,
  type ConsentState,
  type Locale,
  type NoticeInput,
  type Subject,
} from '@kalakar/privacy';
import { VaultError } from '../domain/errors.js';
import { FORM, nowOf, SERVICE, type VaultDeps } from './deps.js';
import { lockOrRegister, type Principal } from './people.js';
import { refuseRealDataOnLocalKeys, refuseUnlessActive } from './tokens.js';

const TOPIC = 'kalakar.platform.privacy.v1';

/** The SHA-256 of the words, so that words changed in place fail every record that cites them. */
export const noticeHash = (text: string): Buffer =>
  createHash('sha256').update(text.normalize('NFC'), 'utf8').digest();

/**
 * Adds a draft of a notice's words (rule set `consent.notice`). The words are the lawyer's: nothing
 * here writes any (plan §B14).
 */
export async function draftNotice(
  deps: VaultDeps,
  authority: Authority,
  input: NoticeInput,
): Promise<Uuid> {
  if (input.text.trim() === '') throw new VaultError('PRIVACY.BAD_VALUE', 'notice');
  const noticeId = newUuidV7(nowOf(deps));
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    await purposeOf(tx, input.purpose);
    await tx.query(
      `INSERT INTO app.consent_notice
         (notice_id, purpose_code, notice_version, locale, notice_text, notice_hash)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [noticeId, input.purpose, input.version, input.locale, input.text, noticeHash(input.text)],
    );
    await writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType: 'consent_notice',
      entityId: noticeKey(input.purpose, input.version, input.locale),
      action: 'drafted',
      change: { kind: 'create', after: { status: 'draft' } },
    });
  });
  return noticeId;
}

/**
 * Publishes one version of a purpose's notice in both languages at one instant, and closes the
 * version before it: a purpose is never offered in one language only (DM-01 §08).
 */
export async function publishNotice(
  deps: VaultDeps,
  authority: Authority,
  input: { readonly purpose: string; readonly version: number; readonly effectiveFrom: Date },
): Promise<void> {
  await transaction(deps.pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
    const { rows } = await tx.query<{ notice_id: string; locale: Locale; status: string }>(
      `SELECT notice_id, locale, status FROM app.consent_notice
        WHERE purpose_code = $1 AND notice_version = $2 ORDER BY notice_id FOR UPDATE`,
      [input.purpose, input.version],
    );
    const drafts = rows.filter(({ status }) => status === 'draft');
    if (LOCALES.some((locale) => !drafts.some((draft) => draft.locale === locale))) {
      throw new VaultError('PRIVACY.NOTICE_NOT_PUBLISHED', 'both languages are needed');
    }
    const closed = await tx.query<{ notice_version: number; locale: Locale }>(
      `UPDATE app.consent_notice SET status = 'superseded', effective_to = $2
        WHERE purpose_code = $1 AND status = 'published' AND effective_to IS NULL
        RETURNING notice_version, locale`,
      [input.purpose, input.effectiveFrom],
    );
    await tx.query(
      `UPDATE app.consent_notice SET status = 'published', effective_from = $3
        WHERE purpose_code = $1 AND notice_version = $2`,
      [input.purpose, input.version, input.effectiveFrom],
    );
    const audits = [
      ...closed.rows.map((row) => ({ ...row, from: 'published', to: 'superseded' })),
      ...LOCALES.map((locale) => ({
        notice_version: input.version,
        locale,
        from: 'draft',
        to: 'published',
      })),
    ];
    for (const { notice_version, locale, from, to } of audits) {
      await writeAudit(tx, FORM, {
        ...authority,
        serviceId: SERVICE,
        entityType: 'consent_notice',
        entityId: noticeKey(input.purpose, notice_version, locale),
        action: to,
        change: { kind: 'update', before: { status: from }, after: { status: to } },
      });
    }
  });
}

/**
 * Records one decision as a new link of the person's chain, against the exact words that were in
 * force (DM-01 §08). A withdrawal is a new row, never an edit, and as easy as a grant.
 */
export async function recordConsent(
  deps: VaultDeps,
  authority: Authority,
  input: ConsentInput,
): Promise<ConsentState> {
  refuseRealDataOnLocalKeys(deps, authority);
  const now = nowOf(deps);
  const occurredAt = input.occurredAt ?? now;
  if (occurredAt > now) throw new VaultError('PRIVACY.BAD_VALUE', 'occurred in the future');
  if (input.channel === 'field_paper' && (input.evidenceRef ?? '').trim() === '') {
    throw new VaultError('PRIVACY.EVIDENCE_REQUIRED');
  }
  return transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const purpose = await purposeOf(tx, input.purpose);
    if (purpose.principal_type !== input.subject.type) {
      throw new VaultError('PRIVACY.WRONG_PERSON_FOR_PURPOSE', input.purpose);
    }
    // Necessary processing is recorded so the registry is complete, never offered as a choice.
    if (!purpose.is_refusable) throw new VaultError('PRIVACY.NOT_REFUSABLE', input.purpose);
    const principal = await lockOrRegister(tx, input.subject, authority, now);
    refuseUnlessActive(principal);

    const { rows: chain } = await tx.query<{
      consent_seq: number;
      row_hash: Buffer;
    }>(
      `SELECT consent_seq, row_hash FROM app.consent_record
        WHERE principal_id = $1 ORDER BY consent_seq DESC LIMIT 1`,
      [principal.principalId],
    );
    const last = chain[0];
    const before = await currentDecision(tx, principal.principalId, input.purpose);
    const notice =
      input.decision === 'granted'
        ? await noticeInForce(tx, input.purpose, input.locale, occurredAt)
        : withdrawable(before);
    if (
      input.decision === 'granted' &&
      before?.decision === 'granted' &&
      before.noticeVersion === notice.noticeVersion
    ) {
      throw new VaultError('PRIVACY.ALREADY_GRANTED', input.purpose);
    }

    const record = {
      id: newUuidV7(now),
      seq: (last?.consent_seq ?? 0) + 1,
      previous: last?.row_hash ?? null,
    };
    const { actor, onBehalfOf, isSynthetic } = authority.context;
    const evidence = input.evidenceRef ?? null;
    const reason = input.reasonCode ?? null;
    const hash = consentHash({
      consentRecordId: record.id,
      principalId: principal.principalId,
      consentSeq: record.seq,
      purposeCode: input.purpose,
      noticeId: notice.noticeId,
      noticeHash: notice.hash,
      decision: input.decision,
      channel: input.channel,
      actor,
      onBehalfOf: onBehalfOf ?? null,
      evidenceRef: evidence,
      reasonCode: reason,
      isSynthetic,
      occurredAt,
      previous: record.previous,
    });
    await tx.query(
      `INSERT INTO app.consent_record
         (consent_record_id, principal_id, consent_seq, purpose_code, notice_id, decision, channel,
          actor, on_behalf_of, evidence_ref, reason_code, prev_row_hash, row_hash, is_synthetic,
          occurred_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [
        record.id,
        principal.principalId,
        record.seq,
        input.purpose,
        notice.noticeId,
        input.decision,
        input.channel,
        actor,
        onBehalfOf ?? null,
        evidence,
        reason,
        record.previous,
        hash,
        isSynthetic,
        occurredAt,
      ],
    );
    if (input.decision === 'withdrawn' && input.purpose === 'marketing') {
      await scheduleMarketingShred(tx, principal, now);
    }
    await publish(tx, authority, input, principal, notice.noticeVersion, record.seq, occurredAt);
    await auditConsent(tx, authority, input, principal, before, notice.noticeVersion);
    return {
      decision: input.decision,
      noticeVersion: notice.noticeVersion,
      consentSeq: record.seq,
    };
  });
}

export async function consentState(
  deps: VaultDeps,
  subject: Subject,
  purpose: string,
): Promise<ConsentState | null> {
  return transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    await purposeOf(tx, purpose);
    const { rows } = await tx.query<{ principal_id: string; status: Principal['status'] }>(
      `SELECT principal_id, status FROM app.principal
        WHERE subject_type = $1 AND subject_ref = $2`,
      [subject.type, subject.ref],
    );
    const [person] = rows;
    // Someone who has asked to be erased consents to nothing from that moment.
    if (person?.status !== 'active') return null;
    return currentDecision(tx, person.principal_id, purpose);
  });
}

/**
 * Checks a person's whole chain: every hash, every link, and that the words each decision was made
 * against are still those words. Returns the sequence numbers that fail.
 */
export async function brokenLinks(deps: VaultDeps, principalId: string): Promise<number[]> {
  const { rows } = await deps.pool.query<{
    consent_record_id: string;
    consent_seq: number;
    purpose_code: string;
    notice_id: string;
    notice_text: string | null;
    notice_hash: Buffer | null;
    decision: string;
    channel: string;
    actor: string;
    on_behalf_of: string | null;
    evidence_ref: string | null;
    reason_code: string | null;
    prev_row_hash: Buffer | null;
    row_hash: Buffer;
    is_synthetic: boolean;
    occurred_at: Date;
  }>(
    `SELECT r.*, n.notice_text, n.notice_hash
       FROM app.consent_record r LEFT JOIN app.consent_notice n USING (notice_id)
      WHERE r.principal_id = $1 ORDER BY r.consent_seq`,
    [principalId],
  );
  const broken: number[] = [];
  let previous: Buffer | null = null;
  rows.forEach((row, index) => {
    const words = row.notice_text === null ? null : noticeHash(row.notice_text);
    const hash =
      words === null
        ? null
        : consentHash({
            consentRecordId: row.consent_record_id,
            principalId,
            consentSeq: row.consent_seq,
            purposeCode: row.purpose_code,
            noticeId: row.notice_id,
            noticeHash: words,
            decision: row.decision,
            channel: row.channel,
            actor: row.actor,
            onBehalfOf: row.on_behalf_of,
            evidenceRef: row.evidence_ref,
            reasonCode: row.reason_code,
            isSynthetic: row.is_synthetic,
            occurredAt: row.occurred_at,
            previous,
          });
    const linked =
      previous === null ? row.prev_row_hash === null : row.prev_row_hash?.equals(previous);
    if (hash?.equals(row.row_hash) !== true || linked !== true || row.consent_seq !== index + 1) {
      broken.push(row.consent_seq);
    }
    previous = row.row_hash;
  });
  return broken;
}

/** The hashed fields, in this order and no other (DM-00 §13). */
function consentHash(r: {
  readonly consentRecordId: string;
  readonly principalId: string;
  readonly consentSeq: number;
  readonly purposeCode: string;
  readonly noticeId: string;
  readonly noticeHash: Buffer;
  readonly decision: string;
  readonly channel: string;
  readonly actor: string;
  readonly onBehalfOf: string | null;
  readonly evidenceRef: string | null;
  readonly reasonCode: string | null;
  readonly isSynthetic: boolean;
  readonly occurredAt: Date;
  readonly previous: Buffer | null;
}): Buffer {
  return chainHash(r.previous, [
    r.consentRecordId,
    r.principalId,
    r.consentSeq,
    r.purposeCode,
    r.noticeId,
    r.noticeHash.toString('hex'),
    r.decision,
    r.channel,
    r.actor,
    r.onBehalfOf,
    r.evidenceRef,
    r.reasonCode,
    r.isSynthetic,
    r.occurredAt,
  ]);
}

interface Decided extends ConsentState {
  readonly noticeId: string;
  readonly hash: Buffer;
}

async function currentDecision(
  tx: Tx,
  principalId: string,
  purpose: string,
): Promise<Decided | null> {
  const { rows } = await tx.query<{
    decision: 'granted' | 'withdrawn';
    consent_seq: number;
    notice_version: number;
    notice_id: string;
    notice_hash: Buffer;
  }>(
    `SELECT r.decision, r.consent_seq, n.notice_version, n.notice_id, n.notice_hash
       FROM app.consent_record r JOIN app.consent_notice n USING (notice_id)
      WHERE r.principal_id = $1 AND r.purpose_code = $2
      ORDER BY r.consent_seq DESC LIMIT 1`,
    [principalId, purpose],
  );
  const [row] = rows;
  return row === undefined
    ? null
    : {
        decision: row.decision,
        consentSeq: row.consent_seq,
        noticeVersion: row.notice_version,
        noticeId: row.notice_id,
        hash: row.notice_hash,
      };
}

function withdrawable(before: Decided | null): Decided {
  if (before?.decision !== 'granted') throw new VaultError('PRIVACY.NOTHING_TO_WITHDRAW');
  return before;
}

async function purposeOf(
  tx: Tx,
  purpose: string,
): Promise<{ principal_type: Subject['type']; is_refusable: boolean }> {
  const { rows } = await tx.query<{ principal_type: Subject['type']; is_refusable: boolean }>(
    `SELECT principal_type, is_refusable FROM app.consent_purpose
      WHERE purpose_code = $1 AND is_active`,
    [purpose],
  );
  const [row] = rows;
  if (row === undefined) throw new VaultError('PRIVACY.UNKNOWN_PURPOSE', purpose);
  return row;
}

/** The words in force at that instant, in the language shown. Both languages must be published. */
async function noticeInForce(
  tx: Tx,
  purpose: string,
  locale: Locale,
  at: Date,
): Promise<{ noticeId: string; noticeVersion: number; hash: Buffer }> {
  const { rows } = await tx.query<{
    notice_id: string;
    notice_version: number;
    locale: Locale;
    notice_hash: Buffer;
  }>(
    `SELECT notice_id, notice_version, locale, notice_hash FROM app.consent_notice
      WHERE purpose_code = $1 AND status <> 'draft'
        AND tstzrange(effective_from, effective_to) @> $2::timestamptz`,
    [purpose, at],
  );
  const shown = rows.find((row) => row.locale === locale);
  if (shown === undefined || rows.length !== LOCALES.length) {
    throw new VaultError('PRIVACY.NOTICE_NOT_PUBLISHED', purpose);
  }
  return {
    noticeId: shown.notice_id,
    noticeVersion: shown.notice_version,
    hash: shown.notice_hash,
  };
}

/**
 * Marketing contact points are kept on no other ground, so their key is due the day consent ends
 * (DM-01 §06). The sweep that destroys it is not built: a tombstone needs a rights request, which a
 * withdrawal does not have (request R-0010).
 */
async function scheduleMarketingShred(tx: Tx, principal: Principal, now: Date): Promise<void> {
  await tx.query(
    `INSERT INTO app.retention_binding
       (binding_id, principal_id, retention_class, clock_started_at, shred_not_before, origin, state)
     SELECT $1, $2, 'marketing', $3::timestamptz,
            ($3::timestamptz AT TIME ZONE 'Asia/Kolkata')::date, 'consent_withdrawal', 'due'
      WHERE EXISTS (SELECT 1 FROM app.principal_dek
                     WHERE principal_id = $2 AND retention_class = 'marketing'
                       AND status = 'active')
     ON CONFLICT (principal_id, retention_class) DO UPDATE SET state = 'due'`,
    [newUuidV7(now), principal.principalId, now],
  );
}

async function publish(
  tx: Tx,
  authority: Authority,
  input: ConsentInput,
  principal: Principal,
  noticeVersion: number,
  seq: number,
  occurredAt: Date,
): Promise<void> {
  const definition = input.decision === 'granted' ? ConsentRecorded : ConsentWithdrawn;
  await writeOutbox(
    tx,
    FORM,
    TOPIC,
    definition.create({
      aggregateId: toDisplayId('principal', principal.principalId),
      context: authority.context,
      occurredAt,
      payload: {
        principal_id: principal.principalId,
        subject_type: input.subject.type,
        subject_ref: input.subject.ref,
        purpose_code: input.purpose,
        notice_version: noticeVersion,
        channel: input.channel,
        consent_seq: seq,
      },
    }),
  );
}

/** Consent is an action on the person, so that their trail is one story (DM-01 §08). */
async function auditConsent(
  tx: Tx,
  authority: Authority,
  input: ConsentInput,
  principal: Principal,
  before: Decided | null,
  noticeVersion: number,
): Promise<void> {
  const field = `consent.${input.purpose}`;
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'principal',
    entityId: toDisplayId('principal', principal.principalId),
    action: `consent_${input.decision}`,
    change: {
      kind: 'update',
      before: {
        [`${field}.decision`]: before?.decision ?? null,
        [`${field}.notice_version`]: before?.noticeVersion.toString() ?? null,
      },
      after: {
        [`${field}.decision`]: input.decision,
        [`${field}.notice_version`]: noticeVersion.toString(),
      },
    },
  });
}

export function noticeKey(purpose: string, version: number, locale: Locale): string {
  return `${purpose}@${version.toString()}/${locale}`;
}
