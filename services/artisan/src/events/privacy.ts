import { randomBytes } from 'node:crypto';
import { writeAudit } from '@kalakar/audit';
import { ARTISAN_CONSENT_PURPOSES } from '@kalakar/contracts';
import type { Pool, Tx } from '@kalakar/db';
import {
  ConsentRecorded,
  ConsentWithdrawn,
  ErasureCompleted,
  PublicProfileChanged,
  type Envelope,
} from '@kalakar/events';
import { newUuidV7 } from '@kalakar/ids';
import { consumer, writeOutbox, type Consumer } from '@kalakar/outbox';
import { systemAuthority, type Authority } from '@kalakar/permissions';
import { FORM, SERVICE } from '../application/deps.js';

export function privacyAuthority(envelope: Envelope): Authority {
  return systemAuthority('system:artisan.privacy_projection', 'privacy.artisan.apply', {
    correlationId: envelope.correlation_id,
    causedBy: { event_id: envelope.event_id },
    isSynthetic: envelope.is_synthetic,
  });
}

export function consentProjection(pool: Pool): Consumer {
  return consumer({
    group: 'artisan.consent_projection',
    topic: ConsentRecorded.topic,
    eventTypes: [ConsentRecorded.eventType, ConsentWithdrawn.eventType],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      const withdrawn = envelope.event_type === ConsentWithdrawn.eventType;
      const payload = (withdrawn ? ConsentWithdrawn : ConsentRecorded).read(envelope);
      if (payload.subject_type !== 'artisan') return;
      const purpose = ARTISAN_CONSENT_PURPOSES.find((code) => code === payload.purpose_code);
      if (purpose === undefined) return;
      const { rows: artisans } = await tx.query<{ display_id: string }>(
        `SELECT display_id FROM app.artisan WHERE artisan_id = $1 AND is_synthetic = $2 FOR UPDATE`,
        [payload.subject_ref, envelope.is_synthetic],
      );
      const [artisan] = artisans;
      if (artisan === undefined) return;
      const { rows: existing } = await tx.query<{ vault_consent_seq: number; decision: string }>(
        `SELECT vault_consent_seq, decision FROM app.consent_reference
          WHERE artisan_id = $1 AND purpose_code = $2`,
        [payload.subject_ref, purpose],
      );
      const [prior] = existing;
      if (prior !== undefined && prior.vault_consent_seq >= payload.consent_seq) return;
      const decision = withdrawn ? 'withdrawn' : 'granted';
      await tx.query(
        `INSERT INTO app.consent_reference
           (consent_reference_id, artisan_id, purpose_code, decision, notice_version,
            vault_consent_seq, decided_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (artisan_id, purpose_code) DO UPDATE SET
           decision = EXCLUDED.decision, notice_version = EXCLUDED.notice_version,
           vault_consent_seq = EXCLUDED.vault_consent_seq, decided_at = EXCLUDED.decided_at,
           recorded_at = clock_timestamp()`,
        [
          newUuidV7(),
          payload.subject_ref,
          purpose,
          decision,
          payload.notice_version,
          payload.consent_seq,
          new Date(envelope.occurred_at),
        ],
      );
      const authority = privacyAuthority(envelope);
      if (purpose === 'platform_display' && withdrawn) {
        await clearPublicProfile(tx, payload.subject_ref, artisan.display_id, authority, {
          consentSeq: payload.consent_seq,
          reason: 'PRIVACY.CONSENT_WITHDRAWN',
        });
      }
      await writeAudit(tx, FORM, {
        ...authority,
        serviceId: SERVICE,
        entityType: 'artisan',
        entityId: artisan.display_id,
        action: 'consent_projected',
        change: {
          kind: 'update',
          before: {
            purpose_code: purpose,
            decision: prior?.decision ?? null,
            vault_consent_seq: prior?.vault_consent_seq.toString() ?? null,
          },
          after: {
            purpose_code: purpose,
            decision,
            vault_consent_seq: payload.consent_seq.toString(),
          },
        },
      });
    },
  });
}

/**
 * Empties a maker's public fields and says so on the artisan topic, with the consent sequence it
 * happened under and why (PublicProfileChanged v2, decision 0060).
 */
export async function clearPublicProfile(
  tx: Tx,
  id: string,
  artisan: string,
  authority: Authority,
  why: {
    readonly consentSeq: number;
    readonly reason: 'PRIVACY.CONSENT_WITHDRAWN' | 'PRIVACY.ERASED';
  },
): Promise<boolean> {
  const { rowCount } = await tx.query(
    `UPDATE app.artisan SET public_display_name = NULL, public_village = NULL, public_story = NULL
      WHERE artisan_id = $1 AND (public_display_name IS NOT NULL OR public_village IS NOT NULL OR public_story IS NOT NULL)`,
    [id],
  );
  if (rowCount === 0) return false;
  await writeOutbox(
    tx,
    FORM,
    PublicProfileChanged.topic,
    PublicProfileChanged.create({
      aggregateId: artisan,
      context: authority.context,
      payload: {
        public_display_name: null,
        public_village: null,
        public_story: null,
        consent_seq: why.consentSeq,
        withheld_reason: why.reason,
      },
    }),
  );
  return true;
}

/** DM-01 §11. Keep commercial history while clearing the identity values this service can find. */
export function artisanErasure(pool: Pool): Consumer {
  return consumer({
    group: 'artisan.erasure_applier',
    topic: ErasureCompleted.topic,
    eventTypes: [ErasureCompleted.eventType],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      const payload = ErasureCompleted.read(envelope);
      if (payload.subject_type !== 'artisan' || !payload.retention_classes.includes('identity'))
        return;
      const id = payload.subject_ref;
      const authority = privacyAuthority(envelope);
      const { rows: artisans } = await tx.query<{ display_id: string }>(
        `UPDATE app.artisan SET phone_bidx_v1 = NULL, village_name = 'Withheld',
                  latitude_e6 = NULL, longitude_e6 = NULL, geo_precision = 'withheld'
          WHERE artisan_id = $1 AND is_synthetic = $2 RETURNING display_id`,
        [id, envelope.is_synthetic],
      );
      const [artisan] = artisans;
      if (artisan !== undefined) {
        // The last display consent's sequence, read before the mirror is cleared, so the
        // erasure is never older than what the provenance page already shows.
        const { rows: shown } = await tx.query<{ seq: number }>(
          `SELECT vault_consent_seq AS seq FROM app.consent_reference
            WHERE artisan_id = $1 AND purpose_code = 'platform_display'`,
          [id],
        );
        await clearPublicProfile(tx, id, artisan.display_id, authority, {
          consentSeq: shown[0]?.seq ?? 0,
          reason: 'PRIVACY.ERASED',
        });
        await tx.query('DELETE FROM app.consent_reference WHERE artisan_id = $1', [id]);
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'artisan',
          entityId: artisan.display_id,
          action: 'erasure_applied',
          change: { kind: 'command' },
        });
      }
      const { rowCount } = await tx.query(
        `UPDATE app.applicant SET phone_bidx_v1 = $2,
           state_reason_code = CASE WHEN state IN ('received','queued','visited')
             THEN 'PRIVACY.ERASED' ELSE state_reason_code END,
           state = CASE WHEN state IN ('received','queued','visited') THEN 'withdrawn' ELSE state END
         WHERE applicant_id = $1 AND is_synthetic = $3`,
        [id, randomBytes(32), envelope.is_synthetic],
      );
      if (rowCount === 0) return;
      await writeAudit(tx, FORM, {
        ...authority,
        serviceId: SERVICE,
        entityType: 'applicant',
        entityId: id,
        action: 'erasure_applied',
        change: { kind: 'command' },
      });
    },
  });
}
