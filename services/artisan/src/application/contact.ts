import { writeAudit } from '@kalakar/audit';
import type { ArtisanContract, PersonContact } from '@kalakar/contracts';
import { transaction } from '@kalakar/db';
import { isUuidV7 } from '@kalakar/ids';
import { authorise, NotPermitted, type Authority, type Caller } from '@kalakar/permissions';
import type { Personal } from '@kalakar/privacy';
import { ArtisanError } from '../domain/errors.js';
import { artisanAuthority } from './artisan.js';
import { FORM, SERVICE, type ArtisanDeps } from './deps.js';

const DETOKENISE = 'privacy.token.detokenize';

/**
 * An applicant's or a verified artisan's name and phone, one person at a time, when a member of staff
 * asks (decision 0042). The caller must be allowed to see that person in their cluster, and to read a
 * personal value; the vault asks for the step-up again itself and logs each reading. Nothing read is
 * kept: the values go back to the one request that asked.
 */
export function contactReads(
  deps: ArtisanDeps,
): Pick<ArtisanContract, 'applicantContact' | 'artisanContact'> {
  const { pool, access } = deps;
  return {
    async applicantContact(caller, applicantId) {
      if (!isUuidV7(applicantId)) throw new ArtisanError('ARTISAN.UNKNOWN_APPLICATION');
      const { rows } = await pool.query<{
        claimed_cluster_id: string | null;
        is_synthetic: boolean;
        state: string;
        full_name_token: string;
        phone_token: string;
      }>(
        `SELECT claimed_cluster_id, is_synthetic, state, full_name_token, phone_token
           FROM app.applicant WHERE applicant_id = $1`,
        [applicantId],
      );
      const [row] = rows;
      // An applicant outside a cluster is nobody's to see from the console.
      if (row?.claimed_cluster_id === undefined || row.claimed_cluster_id === null)
        throw new ArtisanError('ARTISAN.UNKNOWN_APPLICATION');
      const authority = await authorise(access(), {
        caller,
        permission: 'artisan.view',
        scope: { cluster: row.claimed_cluster_id },
      });
      if (row.is_synthetic !== authority.context.isSynthetic)
        throw new ArtisanError('ARTISAN.UNKNOWN_APPLICATION');
      // An approved applicant is read as the artisan it became, under that one's record.
      if (row.state === 'approved') throw new ArtisanError('ARTISAN.UNKNOWN_APPLICATION');
      const reading = await authorise(access(), { caller, permission: DETOKENISE });
      const contact = await read(deps, caller, row, 'Reach an applicant');
      await record(deps, reading, 'applicant', applicantId);
      return contact;
    },
    async artisanContact(caller, artisan) {
      const { id } = await artisanAuthority(deps, caller, artisan, 'artisan.view');
      const reading = await authorise(access(), { caller, permission: DETOKENISE });
      const { rows } = await pool.query<{ full_name_token: string; phone_token: string }>(
        'SELECT full_name_token, phone_token FROM app.artisan WHERE artisan_id = $1',
        [id],
      );
      const [row] = rows;
      if (row === undefined) throw new ArtisanError('ARTISAN.UNKNOWN');
      const contact = await read(deps, caller, row, 'Reach an artisan');
      await record(deps, reading, 'artisan', artisan);
      return contact;
    },
  };
}

/** Two readings, each its own row in the vault's log. Never inside a transaction. */
async function read(
  deps: ArtisanDeps,
  caller: Caller,
  row: { readonly full_name_token: string; readonly phone_token: string },
  purpose: string,
): Promise<PersonContact> {
  const fullName = await readBack(deps, caller, row.full_name_token, purpose);
  const phone = await readBack(deps, caller, row.phone_token, purpose);
  return { fullName, phone };
}

async function readBack(
  deps: ArtisanDeps,
  caller: Caller,
  token: string,
  purpose: string,
): Promise<Personal | null> {
  const read = await deps.vault.detokenise({ token, purpose, caller });
  if (read.kind === 'value') return read.value;
  if (read.kind === 'withheld_erased') return null;
  // The vault asks SVC-01 again and has the last word: the step-up may have lapsed in between.
  throw new NotPermitted(
    read.reason === 'PRIVACY.NO_STEP_UP'
      ? { kind: 'step_up_required', factor: 'totp' }
      : { kind: 'deny', reason: 'ACCESS.NOT_HELD' },
  );
}

/**
 * The audit trail says who asked whose details, under the stepped-up permission that let them, never
 * what the details were (decision 0042).
 */
async function record(
  deps: ArtisanDeps,
  authority: Authority,
  entityType: 'applicant' | 'artisan',
  entityId: string,
): Promise<void> {
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, (tx) =>
    writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType,
      entityId,
      action: 'contact_shown',
      change: { kind: 'command' },
    }),
  );
}
