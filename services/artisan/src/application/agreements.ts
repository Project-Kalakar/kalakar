import { writeAudit } from '@kalakar/audit';
import type { Agreement, ArtisanContract, SignedAgreement } from '@kalakar/contracts';
import { transaction } from '@kalakar/db';
import { AgreementSigned } from '@kalakar/events';
import { fromDisplayId, isDisplayId, isUuidV7 } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { artisanAuthority, lockArtisan } from './artisan.js';
import { FORM, SERVICE, type ArtisanDeps } from './deps.js';
import { ArtisanError } from '../domain/errors.js';

interface AgreementRow {
  agreement_id: string;
  artisan_id: string;
  agreement_version: number;
  template_version: string;
  locale: Agreement['locale'];
  document_hash: Buffer;
  document_ref: string;
  signed_form: Agreement['signedForm'];
  explained_verbally: boolean;
  copies_left_with_artisan: number;
  status: Agreement['status'];
  signed_at: Date;
}

export function agreements(
  deps: ArtisanDeps,
): Pick<ArtisanContract, 'signAgreement' | 'listAgreements'> {
  const { pool } = deps;
  return {
    async listAgreements(caller, artisan) {
      const { id } = await artisanAuthority(deps, caller, artisan, 'artisan.agreement.manage');
      const { rows } = await pool.query<AgreementRow>(
        `SELECT * FROM app.agreement WHERE artisan_id = $1 ORDER BY agreement_version DESC`,
        [id],
      );
      return rows.map((row) => toAgreement(artisan, row));
    },
    async signAgreement(caller, input) {
      const { artisan, agreementId, signedAt, signedForm, explainedVerbally } = input;
      const now = new Date();
      checkSignature(input, now);
      const { id, authority } = await artisanAuthority(
        deps,
        caller,
        artisan,
        'artisan.agreement.manage',
      );
      const actor = authority.context.actor;
      if (!isDisplayId('user', actor)) throw new ArtisanError('ARTISAN.WITNESS_REQUIRED');
      const witness = signedForm === 'paper' ? fromDisplayId('user', actor) : null;
      const documentHash = input.documentHash.toLowerCase();

      return transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await lockArtisan(tx, id);
        const { rows: replay } = await tx.query<AgreementRow>(
          'SELECT * FROM app.agreement WHERE agreement_id = $1',
          [agreementId],
        );
        const [saved] = replay;
        if (saved !== undefined) {
          if (
            saved.artisan_id !== id ||
            saved.document_hash.toString('hex') !== documentHash ||
            saved.document_ref !== input.documentRef ||
            saved.signed_at.getTime() !== signedAt.getTime()
          )
            throw new ArtisanError('ARTISAN.AGREEMENT_CONFLICT');
          return toAgreement(artisan, saved);
        }
        const { rows: versions } = await tx.query<{ agreement_version: number; signed_at: Date }>(
          `SELECT agreement_version, signed_at FROM app.agreement WHERE artisan_id = $1
           ORDER BY agreement_version DESC LIMIT 1`,
          [id],
        );
        const [latest] = versions;
        if (latest !== undefined && signedAt < latest.signed_at)
          throw new ArtisanError('ARTISAN.STALE_AGREEMENT');
        const version = (latest?.agreement_version ?? 0) + 1;
        await tx.query(
          `UPDATE app.agreement SET status = 'superseded', superseded_at = $2
            WHERE artisan_id = $1 AND status = 'active'`,
          [id, signedAt],
        );
        const { rows } = await tx.query<AgreementRow>(
          `INSERT INTO app.agreement
             (agreement_id, artisan_id, agreement_version, template_version, locale, document_hash,
              document_ref, signed_form, witnessed_by, explained_verbally, copies_left_with_artisan,
              signed_at, is_synthetic)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
           RETURNING *`,
          [
            agreementId,
            id,
            version,
            input.templateVersion,
            input.locale,
            Buffer.from(documentHash, 'hex'),
            input.documentRef,
            signedForm,
            witness,
            explainedVerbally,
            input.copiesLeftWithArtisan,
            signedAt,
            authority.context.isSynthetic,
          ],
        );
        const [row] = rows;
        if (row === undefined) throw new ArtisanError('ARTISAN.AGREEMENT_NOT_SAVED');
        await writeOutbox(
          tx,
          FORM,
          AgreementSigned.topic,
          AgreementSigned.create({
            aggregateId: artisan,
            context: authority.context,
            payload: { agreement_version: version, document_hash: documentHash },
            occurredAt: signedAt,
          }),
        );
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'artisan',
          entityId: artisan,
          action: 'agreement_signed',
          change: {
            kind: 'update',
            before: { agreement_version: latest?.agreement_version.toString() ?? null },
            after: { agreement_version: version.toString() },
          },
        });
        return toAgreement(artisan, row);
      });
    },
  };
}

function checkSignature(input: SignedAgreement, now: Date): void {
  if (
    !isUuidV7(input.agreementId) ||
    !/^[a-f0-9]{64}$/i.test(input.documentHash) ||
    !/^s3:\/\/[a-z0-9.-]{3,63}\/[A-Za-z0-9._/-]+$/.test(input.documentRef) ||
    !/^[A-Za-z0-9_.-]{1,80}$/.test(input.templateVersion) ||
    !['hi-IN', 'en-IN', 'bn-IN', 'ta-IN'].includes(input.locale) ||
    !['paper', 'digital'].includes(input.signedForm) ||
    !Number.isInteger(input.copiesLeftWithArtisan) ||
    input.copiesLeftWithArtisan < 1 ||
    !(input.signedAt.getTime() <= now.getTime())
  )
    throw new ArtisanError('ARTISAN.BAD_AGREEMENT');
  if (input.signedForm === 'paper' && !input.explainedVerbally) {
    throw new ArtisanError('ARTISAN.EXPLANATION_REQUIRED');
  }
}

function toAgreement(artisan: string, row: AgreementRow): Agreement {
  return {
    artisan,
    agreementId: row.agreement_id,
    version: row.agreement_version,
    templateVersion: row.template_version,
    locale: row.locale,
    documentHash: row.document_hash.toString('hex'),
    signedForm: row.signed_form,
    explainedVerbally: row.explained_verbally,
    copiesLeftWithArtisan: row.copies_left_with_artisan,
    status: row.status,
    signedAt: row.signed_at,
  };
}
