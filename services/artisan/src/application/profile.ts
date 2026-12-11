import { writeAudit } from '@kalakar/audit';
import type { ArtisanContract, ArtisanStatus } from '@kalakar/contracts';
import { transaction } from '@kalakar/db';
import { ArtisanStatusChanged, PublicProfileChanged } from '@kalakar/events';
import { writeOutbox } from '@kalakar/outbox';
import { redactText, type VaultContract } from '@kalakar/privacy';
import { artisanAuthority, lockArtisan } from './artisan.js';
import { FORM, SERVICE, type ArtisanDeps } from './deps.js';
import { ArtisanError } from '../domain/errors.js';

export function artisanProfile(
  deps: ArtisanDeps,
  vault: () => VaultContract,
): Pick<ArtisanContract, 'setStatus' | 'setPublicProfile'> {
  const { pool } = deps;
  return {
    async setStatus(caller, { artisan, status, reasonCode }) {
      if (
        (status !== 'active' && reasonCode === null) ||
        (reasonCode !== null && !/^[A-Z]+\.[A-Z_]+$/.test(reasonCode))
      ) {
        throw new ArtisanError('ARTISAN.BAD_STATUS_REASON');
      }
      const { id, authority } = await artisanAuthority(
        deps,
        caller,
        artisan,
        'artisan.status.edit',
      );
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const { rows } = await tx.query<{
          status: ArtisanStatus;
          status_reason_code: string | null;
        }>('SELECT status, status_reason_code FROM app.artisan WHERE artisan_id = $1 FOR UPDATE', [
          id,
        ]);
        const [prior] = rows;
        if (prior === undefined) throw new ArtisanError('ARTISAN.UNKNOWN');
        if (prior.status === status && prior.status_reason_code === reasonCode) return;
        await tx.query(
          'UPDATE app.artisan SET status = $2, status_reason_code = $3 WHERE artisan_id = $1',
          [id, status, reasonCode],
        );
        await writeOutbox(
          tx,
          FORM,
          ArtisanStatusChanged.topic,
          ArtisanStatusChanged.create({
            aggregateId: artisan,
            context: authority.context,
            payload: { status, reason_code: reasonCode },
          }),
        );
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'artisan',
          entityId: artisan,
          action: 'status_changed',
          change: {
            kind: 'update',
            before: { status: prior.status, reason_code: prior.status_reason_code },
            after: { status, reason_code: reasonCode },
          },
        });
      });
    },
    async setPublicProfile(caller, artisan, profile) {
      const displayName = publicText(profile.displayName);
      const village = publicText(profile.village);
      const story = publicText(profile.story);
      if (displayName === null && (village !== null || story !== null)) {
        throw new ArtisanError('ARTISAN.DISPLAY_NAME_REQUIRED');
      }
      const { id, authority } = await artisanAuthority(
        deps,
        caller,
        artisan,
        'artisan.consent.manage',
      );
      const consent =
        displayName === null
          ? null
          : await vault().consentState({ type: 'artisan', ref: id }, 'platform_display');
      if (displayName !== null && consent?.decision !== 'granted') {
        throw new ArtisanError('ARTISAN.DISPLAY_CONSENT_REQUIRED');
      }
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await lockArtisan(tx, id);
        if (consent !== null) {
          const { rows } = await tx.query(
            `SELECT 1 FROM app.consent_reference
              WHERE artisan_id = $1 AND purpose_code = 'platform_display' AND decision = 'granted'
                AND vault_consent_seq = $2 AND notice_version = $3`,
            [id, consent.consentSeq, consent.noticeVersion],
          );
          if (rows.length === 0) throw new ArtisanError('ARTISAN.DISPLAY_CONSENT_NOT_PROJECTED');
        }
        // Emptying a shown profile is a withdrawal, and is recorded as one (decision 0060): the
        // provenance page then says why the maker is no longer named.
        const { rows: standing } = await tx.query<{ seq: number; granted: boolean }>(
          `SELECT c.vault_consent_seq AS seq, c.decision = 'granted' AS granted
             FROM app.artisan a JOIN app.consent_reference c
               ON c.artisan_id = a.artisan_id AND c.purpose_code = 'platform_display'
            WHERE a.artisan_id = $1 AND a.public_display_name IS NOT NULL`,
          [id],
        );
        const [shown] = standing;
        if (displayName === null && shown?.granted === true) {
          throw new ArtisanError('ARTISAN.WITHDRAW_DISPLAY_CONSENT');
        }
        const { rowCount } = await tx.query(
          `UPDATE app.artisan SET public_display_name = $2, public_village = $3, public_story = $4
             WHERE artisan_id = $1
               AND (public_display_name, public_village, public_story) IS DISTINCT FROM ($2, $3, $4)`,
          [id, displayName, village, story],
        );
        if (rowCount === 0) return;
        await writeOutbox(
          tx,
          FORM,
          PublicProfileChanged.topic,
          PublicProfileChanged.create({
            aggregateId: artisan,
            context: authority.context,
            payload: {
              public_display_name: displayName,
              public_village: village,
              public_story: story,
              consent_seq: consent?.consentSeq ?? shown?.seq ?? 0,
              withheld_reason: displayName === null ? 'PRIVACY.CONSENT_WITHDRAWN' : null,
            },
          }),
        );
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'artisan',
          entityId: artisan,
          action: 'public_profile_set',
          change: { kind: 'command' },
        });
      });
    },
  };
}

function publicText(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (redactText(trimmed) !== trimmed || /\btok_[0-9A-HJKMNP-TV-Z]{26}\b/.test(trimmed)) {
    throw new ArtisanError('ARTISAN.PRIVATE_PROFILE_VALUE');
  }
  return trimmed === '' ? null : trimmed;
}
