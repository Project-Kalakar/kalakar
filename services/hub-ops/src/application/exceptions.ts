import type { HubContract, HubExceptionView } from '@kalakar/contracts';
import { transaction } from '@kalakar/db';
import { isDisplayId, isUuidV7 } from '@kalakar/ids';
import { HubError } from '../domain/errors.js';
import type { HubDeps } from './deps.js';
import { codesFor, desk, raise, text, type Reader } from './shared.js';

const MOST = 500;

interface ExceptionRow {
  hub_exception_id: string;
  hub_id: string;
  kind: HubExceptionView['kind'];
  subject_ref: string;
  raised_reason: string;
  detail: string;
  owner_principal: string;
  sla_due_at: Date;
  status: HubExceptionView['status'];
  resolution_reason: string | null;
  resolved_by: string | null;
  resolved_at: Date | null;
  raised_at: Date;
}

const fromException = `SELECT hub_exception_id, hub_id, kind, subject_ref, raised_reason, detail,
  owner_principal, sla_due_at, status, resolution_reason, resolved_by, resolved_at, raised_at
  FROM app.hub_exception`;

const exceptionOut = (row: ExceptionRow): HubExceptionView => ({
  exception: row.hub_exception_id,
  hub: row.hub_id,
  kind: row.kind,
  subject: row.subject_ref,
  reasonCode: row.raised_reason,
  detail: row.detail,
  owner: row.owner_principal,
  dueAt: row.sla_due_at,
  status: row.status,
  resolutionReason: row.resolution_reason,
  resolvedBy: row.resolved_by,
  resolvedAt: row.resolved_at,
  raisedAt: row.raised_at,
});

/**
 * The exception queue (task 2.15, DM-09 §11): one ordered list of everything at the hub that needs
 * somebody today. An escalated one stays on it, because it is more urgent and not less.
 */
export function exceptions(
  deps: HubDeps,
): Pick<
  HubContract,
  'exceptions' | 'raiseException' | 'progressException' | 'resolveException' | 'hubCodes'
> {
  const { pool, now, may, audited } = desk(deps);

  const byId = async (db: Reader, id: string, lock = ''): Promise<ExceptionRow> => {
    const { rows } = isUuidV7(id)
      ? await db.query<ExceptionRow>(`${fromException} WHERE hub_exception_id = $1 ${lock}`, [id])
      : { rows: [] };
    const [row] = rows;
    if (row === undefined) throw new HubError('HUB.UNKNOWN_EXCEPTION');
    return row;
  };

  return {
    async exceptions(caller, hub) {
      await may(caller, 'hub.view');
      if (!isUuidV7(hub)) return [];
      const { rows } = await pool.query<ExceptionRow>(
        `${fromException} WHERE hub_id = $1 AND status IN ('open', 'in_progress', 'escalated')
          ORDER BY sla_due_at, hub_exception_id LIMIT ${String(MOST)}`,
        [hub],
      );
      return rows.map(exceptionOut);
    },

    async raiseException(caller, input) {
      const authority = await may(caller, 'hub.intake');
      const subject = text(input.subject, 100);
      const detail = text(input.detail, 1000);
      if (
        !isUuidV7(input.exception) ||
        !isUuidV7(input.hub) ||
        !['unscannable_tag', 'intake_mismatch'].includes(input.kind) ||
        !(input.dueAt.getTime() > now().getTime())
      ) {
        throw new HubError('HUB.BAD_ENTRY');
      }
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const { rowCount } = await tx.query(
          'SELECT 1 FROM app.hub_exception WHERE hub_exception_id = $1',
          [input.exception],
        );
        if (rowCount !== 0) return;
        const { rowCount: hubs } = await tx.query('SELECT 1 FROM app.hub WHERE hub_id = $1', [
          input.hub,
        ]);
        if (hubs !== 1) throw new HubError('HUB.UNKNOWN_HUB');
        await raise(tx, authority, {
          exception: input.exception,
          hub: input.hub,
          kind: input.kind,
          subjectKind: isDisplayId('piece', subject)
            ? 'piece'
            : isDisplayId('batch', subject)
              ? 'batch'
              : 'none',
          subject,
          detail,
          owner: caller.actor,
          at: now(),
          dueAt: input.dueAt,
        });
      });
      return exceptionOut(await byId(pool, input.exception));
    },

    async progressException(caller, { exception, to }) {
      const authority = await may(caller, 'hub.intake');
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const row = await byId(tx, exception, 'FOR UPDATE');
        if (row.status === to) return;
        // DM-09 §11: open → in progress; open or in progress → escalated; nothing goes back.
        const from = to === 'in_progress' ? ['open'] : ['open', 'in_progress'];
        if (!from.includes(row.status)) throw new HubError('HUB.WRONG_STATE');
        await tx.query('UPDATE app.hub_exception SET status = $2 WHERE hub_exception_id = $1', [
          exception,
          to,
        ]);
        await audited(
          tx,
          authority,
          ['hub_exception', exception],
          to === 'escalated' ? 'escalated' : 'claimed',
          { kind: 'update', before: { status: row.status }, after: { status: to } },
        );
      });
      return exceptionOut(await byId(pool, exception));
    },

    async resolveException(caller, { exception, reasonCode }) {
      // The two people are on the row: whose it is, and who settles it (DM-09 §11).
      const authority = await may(caller, 'hub.exception.resolve', { dualControl: 'own_row' });
      if (!codesFor(authority).resolutions.includes(reasonCode)) {
        throw new HubError('HUB.CODE_UNKNOWN');
      }
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const row = await byId(tx, exception, 'FOR UPDATE');
        if (row.status === 'resolved') {
          if (row.resolved_by === caller.actor && row.resolution_reason === reasonCode) return;
          throw new HubError('HUB.SETTLED_ALREADY');
        }
        if (row.owner_principal === caller.actor) throw new HubError('HUB.OWN_EXCEPTION');
        await tx.query(
          `UPDATE app.hub_exception SET status = 'resolved', resolution_reason = $2,
                  resolved_by = $3, resolved_at = $4 WHERE hub_exception_id = $1`,
          [exception, reasonCode, caller.actor, now()],
        );
        await audited(tx, authority, ['hub_exception', exception], 'resolved', {
          kind: 'update',
          before: { status: row.status, reason_code: null },
          after: { status: 'resolved', reason_code: reasonCode },
        });
      });
      return exceptionOut(await byId(pool, exception));
    },

    async hubCodes(caller) {
      return codesFor(await may(caller, 'hub.view'));
    },
  };
}
