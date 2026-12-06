import {
  ARTISAN_CONSENT_PURPOSES,
  type ArtisanContract,
  type ArtisanConsentReference,
} from '@kalakar/contracts';
import type { PrivacyDesk } from '@kalakar/privacy';
import { artisanAuthority } from './artisan.js';
import type { ArtisanDeps } from './deps.js';
import { ArtisanError } from '../domain/errors.js';

export function consents(
  deps: ArtisanDeps,
  desk: () => PrivacyDesk,
): Pick<ArtisanContract, 'recordConsent' | 'listConsentReferences'> {
  return {
    async recordConsent(caller, { artisan, ...input }) {
      if (!ARTISAN_CONSENT_PURPOSES.includes(input.purpose))
        throw new ArtisanError('ARTISAN.BAD_CONSENT_PURPOSE');
      const { id } = await artisanAuthority(deps, caller, artisan, 'artisan.consent.manage');
      return desk().recordArtisanConsent(caller, {
        ...input,
        subject: { type: 'artisan', ref: id },
      });
    },
    async listConsentReferences(caller, artisan) {
      const { id } = await artisanAuthority(deps, caller, artisan, 'artisan.consent.manage');
      const { rows } = await deps.pool.query<ArtisanConsentReference>(
        `SELECT purpose_code AS purpose, decision, notice_version AS "noticeVersion",
                vault_consent_seq AS "consentSeq", decided_at AS "decidedAt"
           FROM app.consent_reference WHERE artisan_id = $1 ORDER BY purpose_code`,
        [id],
      );
      return rows;
    },
  };
}
