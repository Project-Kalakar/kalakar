import { writeAudit } from '@kalakar/audit';
import { ARTISAN_CONSENT_PURPOSES } from '@kalakar/contracts';
import type { Pool, Tx } from '@kalakar/db';
import {
  ConsentRecorded,
  ConsentWithdrawn,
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
        await clearPublicProfile(tx, payload.subject_ref, artisan.display_id, authority);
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

export async function clearPublicProfile(
  tx: Tx,
  id: string,
  artisan: string,
  authority: Authority,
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
      payload: { public_display_name: null, public_village: null, public_story: null },
    }),
  );
  return true;
}
