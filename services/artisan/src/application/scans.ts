import { writeAudit } from '@kalakar/audit';
import {
  AGREEMENT_SCAN_MAX_BYTES,
  AGREEMENT_SCAN_TYPES,
  type ArtisanContract,
  type ScanType,
} from '@kalakar/contracts';
import { transaction } from '@kalakar/db';
import { isUuidV7 } from '@kalakar/ids';
import { authorise } from '@kalakar/permissions';
import { ArtisanError } from '../domain/errors.js';
import type { ScanStore } from '../infrastructure/scans.js';
import { agreements } from './agreements.js';
import { artisanAuthority } from './artisan.js';
import { FORM, SERVICE, type ArtisanDeps } from './deps.js';

/** How long the console's browser has to send a scan once it has its link. */
export const SCAN_UPLOAD_SECONDS = 15 * 60;
/** How long a link that opens a scan lives: long enough to open it, no longer. */
export const SCAN_OPEN_SECONDS = 60;

export interface ScanDeps extends ArtisanDeps {
  /** Null when signed agreements are not stored here: every scan operation refuses. */
  readonly scans: ScanStore | null;
  /** The time links are signed at; a test passes its own clock rather than wait. */
  readonly now?: () => Date;
}

const keyOf = (artisan: string, agreementId: string) => `agreements/${artisan}/${agreementId}`;

/**
 * A signed agreement's scan (decision 0044): sent by the console's browser straight to Artisan's own
 * private bucket, recorded with the agreement once it is there, and opened again only by the
 * founders, one at a time, after step-up, each opening in the audit trail. `document_hash` is the
 * rendered PDF's, as DM-05 §08 says; `document_ref` is where the scan is.
 */
export function agreementScans(
  deps: ScanDeps,
): Pick<ArtisanContract, 'prepareAgreementScan' | 'recordAgreement' | 'openAgreementScan'> {
  const now = deps.now ?? (() => new Date());
  const store = (): ScanStore => {
    if (deps.scans === null) throw new ArtisanError('ARTISAN.SCANS_OFF');
    return deps.scans;
  };
  const { signAgreement } = agreements(deps);
  return {
    async prepareAgreementScan(caller, { artisan, agreementId, contentType, bytes }) {
      const scans = store();
      if (!isUuidV7(agreementId)) throw new ArtisanError('ARTISAN.BAD_AGREEMENT');
      checkScan(contentType, bytes);
      await artisanAuthority(deps, caller, artisan, 'artisan.agreement.manage');
      const at = now();
      const uploadUrl = await scans.signUpload({
        key: keyOf(artisan, agreementId),
        bytes,
        contentType,
        at,
        lifetimeSeconds: SCAN_UPLOAD_SECONDS,
      });
      return { uploadUrl, expiresAt: new Date(at.getTime() + SCAN_UPLOAD_SECONDS * 1000) };
    },
    async recordAgreement(caller, { scanBytes, scanType, ...input }) {
      const scans = store();
      if (!isUuidV7(input.agreementId)) throw new ArtisanError('ARTISAN.BAD_AGREEMENT');
      checkScan(scanType, scanBytes);
      await artisanAuthority(deps, caller, input.artisan, 'artisan.agreement.manage');
      const key = keyOf(input.artisan, input.agreementId);
      const held = await scans.inspect(key);
      if (held === null) throw new ArtisanError('ARTISAN.SCAN_MISSING');
      // Sent again with another file, the first one stays: say so rather than record the wrong one.
      if (held.bytes !== scanBytes || held.contentType !== scanType)
        throw new ArtisanError('ARTISAN.SCAN_DIFFERS');
      return signAgreement(caller, { ...input, documentRef: `s3://${scans.bucket}/${key}` });
    },
    async openAgreementScan(caller, { artisan, agreementId }) {
      const scans = store();
      if (!isUuidV7(agreementId)) throw new ArtisanError('ARTISAN.UNKNOWN_AGREEMENT');
      const { id } = await artisanAuthority(deps, caller, artisan, 'artisan.agreement.manage');
      const opening = await authorise(deps.access(), {
        caller,
        permission: 'artisan.agreement.scan.view',
      });
      const { rows } = await deps.pool.query<{ document_ref: string }>(
        `SELECT document_ref FROM app.agreement WHERE agreement_id = $1 AND artisan_id = $2`,
        [agreementId, id],
      );
      const [row] = rows;
      if (row === undefined) throw new ArtisanError('ARTISAN.UNKNOWN_AGREEMENT');
      const prefix = `s3://${scans.bucket}/`;
      // Recorded before this bucket, or somewhere else: not ours to open.
      if (!row.document_ref.startsWith(prefix)) throw new ArtisanError('ARTISAN.SCAN_ELSEWHERE');
      const at = now();
      const url = await scans.signOpen({
        key: row.document_ref.slice(prefix.length),
        at,
        lifetimeSeconds: SCAN_OPEN_SECONDS,
      });
      await transaction(deps.pool, { isolation: 'READ COMMITTED' }, (tx) =>
        writeAudit(tx, FORM, {
          ...opening,
          serviceId: SERVICE,
          entityType: 'agreement',
          entityId: agreementId,
          action: 'scan_opened',
          change: { kind: 'command' },
        }),
      );
      return { url, expiresAt: new Date(at.getTime() + SCAN_OPEN_SECONDS * 1000) };
    },
  };
}

function checkScan(contentType: string, bytes: number): asserts contentType is ScanType {
  if (
    !(AGREEMENT_SCAN_TYPES as readonly string[]).includes(contentType) ||
    !Number.isInteger(bytes) ||
    bytes < 1 ||
    bytes > AGREEMENT_SCAN_MAX_BYTES
  )
    throw new ArtisanError('ARTISAN.BAD_SCAN');
}
