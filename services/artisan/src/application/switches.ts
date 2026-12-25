import { AuditError, writeAudit } from '@kalakar/audit';
import type { ArtisanContract, RegistrationSwitch } from '@kalakar/contracts';
import { transaction } from '@kalakar/db';
import { authorise } from '@kalakar/permissions';
import { ArtisanError } from '../domain/errors.js';
import { FORM, SERVICE, type ArtisanDeps } from './deps.js';

const key = 'artisan_self_registration';
// Compare the full database clock, including changes less than a millisecond apart.
const metadata = `changed_by AS "changedBy",
  to_char(changed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "changedAt",
  engaged_reason AS reason`;
const columns = `is_engaged AS engaged, ${metadata}`;
const read = `SELECT app.switch_engaged($1) AS engaged, ${metadata} FROM app.kill_switch WHERE switch_key = $1`;
const lock = `SELECT ${columns} FROM app.kill_switch WHERE switch_key = $1 FOR UPDATE`;

export function registrationControls(
  { access, pool }: ArtisanDeps,
  production: boolean,
): Pick<ArtisanContract, 'registrationSwitch' | 'setRegistrationSwitch'> {
  return {
    async registrationSwitch(caller) {
      const authority = await authorise(access(), { caller, permission: 'system.audit.view' });
      if (authority.context.isSynthetic === production)
        throw new ArtisanError('ARTISAN.SWITCH_ENVIRONMENT');
      const { rows } = await pool.query<RegistrationSwitch>(read, [key]);
      return rows[0] ?? { engaged: true, changedBy: null, changedAt: null, reason: null };
    },
    async setRegistrationSwitch(caller, input) {
      const authority = await authorise(access(), { caller, permission: 'system.flags.edit' });
      if (authority.context.isSynthetic === production)
        throw new ArtisanError('ARTISAN.SWITCH_ENVIRONMENT');
      const reason = input.reason.trim();
      if (
        reason.length < 5 ||
        reason.length > 240 ||
        /[\r\n]/.test(reason) ||
        typeof input.engaged !== 'boolean'
      )
        throw new ArtisanError('ARTISAN.SWITCH_INVALID');
      return transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const old = (await tx.query<RegistrationSwitch>(lock, [key])).rows[0];
        if (old?.changedAt !== input.expectedAt) throw new ArtisanError('ARTISAN.SWITCH_CHANGED');
        if (old.engaged === input.engaged) throw new ArtisanError('ARTISAN.SWITCH_INVALID');
        // DM-05 permits a stored reason only while stopped. Audit both directions.
        const changed = (
          await tx.query<RegistrationSwitch>(
            `UPDATE app.kill_switch
             SET is_engaged=$2, engaged_reason=$3, changed_by=$4, changed_at=clock_timestamp()
             WHERE switch_key=$1 RETURNING ${columns}`,
            [key, input.engaged, input.engaged ? reason : null, authority.context.actor],
          )
        ).rows[0];
        if (!changed) throw new ArtisanError('ARTISAN.SWITCH_CHANGED');
        try {
          await writeAudit(tx, FORM, {
            ...authority,
            serviceId: SERVICE,
            entityType: 'artisan_switch',
            entityId: key,
            action: 'registration_changed',
            change: {
              kind: 'update',
              before: {
                is_engaged: String(old.engaged),
                changed_at: old.changedAt,
                reason: old.reason,
              },
              after: { is_engaged: String(changed.engaged), changed_at: changed.changedAt, reason },
            },
          });
        } catch (error) {
          if (error instanceof AuditError && error.code === 'AUDIT.DIFF_PERSONAL_DATA')
            throw new ArtisanError('ARTISAN.SWITCH_INVALID');
          throw error;
        }
        return changed;
      });
    },
  };
}
