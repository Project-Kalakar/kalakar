import { writeAudit } from '@kalakar/audit';
import {
  CLOSURE_REASON_CODES,
  SYNTHETIC_CLOSURE_CODES,
  type ClosureView,
  type ClosureWindow,
  type CourierView,
  type DepartureView,
  type LogisticsContract,
} from '@kalakar/contracts';
import { constraintOf, transaction, type Tx } from '@kalakar/db';
import { isUuidV7, newUuidV7 } from '@kalakar/ids';
import { authorise, type Authority, type Caller } from '@kalakar/permissions';
import { LogisticsError } from '../domain/errors.js';
import { departureDays, indiaDay, isDay } from '../domain/days.js';
import { FORM, SERVICE, type LogisticsDeps } from './deps.js';

interface ClosureRow {
  closure: string;
  cluster_id: string;
  closed_from: string;
  closed_to: string;
  reason_code: string;
  note: string;
  recorded_by: string;
  recorded_at: Date;
}

const COLUMNS = `cluster_closure_id AS closure, cluster_id, closed_from::text, closed_to::text,
  reason_code, note, recorded_by, recorded_at`;

const closureOut = (row: ClosureRow): ClosureView => ({
  closure: row.closure,
  clusterId: row.cluster_id,
  closedFrom: row.closed_from,
  closedTo: row.closed_to,
  reasonCode: row.reason_code,
  note: row.note,
  recordedBy: row.recorded_by,
  recordedAt: row.recorded_at,
});

const isWindow = ({ closedFrom, closedTo }: ClosureWindow): boolean =>
  isDay(closedFrom) && isDay(closedTo) && closedTo > closedFrom;

const reasonsFor = (authority: Authority): readonly string[] =>
  authority.context.isSynthetic
    ? [...CLOSURE_REASON_CODES, ...SYNTHETIC_CLOSURE_CODES]
    : CLOSURE_REASON_CODES;

/**
 * The cluster calendar (task 2.01, DM-08 §03): the closures that shut a cluster, and the dates its
 * batch leaves on. Each date keeps the weekday it was made from, so a changed weekday never re-dates
 * a departure a promise was quoted against, and a day already past is never rewritten.
 */
export function calendar(deps: Omit<LogisticsDeps, 'pieces'>): Pick<
  LogisticsContract,
  'couriers' | 'calendar' | 'closureCodes' | 'recordClosure' | 'changeClosure' | 'removeClosure'
> & {
  readonly extend: () => Promise<void>;
} {
  const { pool } = deps;
  const today = () => indiaDay((deps.now ?? (() => new Date()))());

  /** One writer of a cluster's calendar at a time: a nightly run and a closure never cross. */
  const alone = (tx: Tx, clusterId: string) =>
    tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [clusterId]);

  const editor = async (caller: Caller, clusterId: string): Promise<Authority> => {
    const authority = await authorise(deps.access(), {
      caller,
      permission: 'batch.calendar.edit',
      scope: { cluster: clusterId },
    });
    if (deps.production && authority.context.isSynthetic) {
      throw new LogisticsError('LOGISTICS.TEST_ACCOUNT');
    }
    return authority;
  };

  const find = async (closure: string): Promise<ClosureRow> => {
    if (!isUuidV7(closure)) throw new LogisticsError('LOGISTICS.UNKNOWN_CLOSURE');
    const { rows } = await pool.query<ClosureRow>(
      `SELECT ${COLUMNS} FROM app.cluster_closure WHERE cluster_closure_id = $1`,
      [closure],
    );
    const [row] = rows;
    if (row === undefined) throw new LogisticsError('LOGISTICS.UNKNOWN_CLOSURE');
    return row;
  };

  /** From today on: departures outside the closure are planned again, those inside it are not. */
  const align = async (tx: Tx, closure: string, day: string) => {
    await tx.query(
      `UPDATE app.batch_departure d
          SET status = 'planned', suppressed_by_closure_id = NULL, suppression_reason = NULL
         FROM app.cluster_closure c
        WHERE c.cluster_closure_id = $1 AND d.suppressed_by_closure_id = $1
          AND d.departure_date >= $2::date
          AND NOT (d.departure_date >= c.closed_from AND d.departure_date < c.closed_to)`,
      [closure, day],
    );
    await tx.query(
      `UPDATE app.batch_departure d
          SET status = 'suppressed', suppressed_by_closure_id = $1, suppression_reason = c.reason_code
         FROM app.cluster_closure c
        WHERE c.cluster_closure_id = $1 AND d.cluster_id = c.cluster_id AND d.status = 'planned'
          AND d.departure_date >= $2::date
          AND d.departure_date >= c.closed_from AND d.departure_date < c.closed_to`,
      [closure, day],
    );
  };

  /** A departure missed before today stays missed for its reason: the closure must still cover it. */
  const keepsHistory = async (
    tx: Tx,
    closure: string,
    day: string,
    window: ClosureWindow | null,
  ) => {
    const { rowCount } = await tx.query(
      `SELECT 1 FROM app.batch_departure
        WHERE suppressed_by_closure_id = $1 AND departure_date < $2::date
          AND ($3::date IS NULL
               OR NOT (departure_date >= $3::date AND departure_date < $4::date)) LIMIT 1`,
      [closure, day, window?.closedFrom ?? null, window?.closedTo ?? null],
    );
    if (rowCount !== 0) throw new LogisticsError('LOGISTICS.CLOSURE_IN_HISTORY');
  };

  const audited = (
    tx: Tx,
    authority: Authority,
    closure: string,
    action: string,
    change: Parameters<typeof writeAudit>[2]['change'],
  ) =>
    writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType: 'cluster_closure',
      entityId: closure,
      action,
      change,
    });

  const overlapping = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      if (constraintOf(error) === 'cluster_closure_no_overlap_ex') {
        throw new LogisticsError('LOGISTICS.CLOSURE_OVERLAPS');
      }
      throw error;
    }
  };

  return {
    async couriers(caller) {
      await authorise(deps.access(), { caller, permission: 'batch.view' });
      const { rows } = await pool.query<CourierView>(
        `SELECT courier_code AS code, display_name AS name, is_active AS active,
                supports_ground AS ground FROM app.courier ORDER BY courier_code`,
      );
      return rows;
    },

    async calendar(caller, clusterId) {
      if (!isUuidV7(clusterId)) throw new LogisticsError('LOGISTICS.UNKNOWN_CLUSTER');
      await authorise(deps.access(), {
        caller,
        permission: 'batch.view',
        scope: { cluster: clusterId },
      });
      const [closures, departures] = await Promise.all([
        pool.query<ClosureRow>(
          `SELECT ${COLUMNS} FROM app.cluster_closure WHERE cluster_id = $1 ORDER BY closed_from`,
          [clusterId],
        ),
        pool.query<{
          id: string;
          date: string;
          status: DepartureView['status'];
          reason: string | null;
        }>(
          `SELECT batch_departure_id AS id, departure_date::text AS date, status,
                  suppression_reason AS reason
             FROM app.batch_departure WHERE cluster_id = $1 AND departure_date >= $2::date
            ORDER BY departure_date`,
          [clusterId, today()],
        ),
      ]);
      return {
        closures: closures.rows.map(closureOut),
        departures: departures.rows.map(({ id, date, status, reason }) => ({
          departure: id,
          clusterId,
          date,
          status,
          reasonCode: reason,
        })),
      };
    },

    async closureCodes(caller) {
      const authority = await authorise(deps.access(), { caller, permission: 'batch.view' });
      return { reasons: reasonsFor(authority), synthetic: authority.context.isSynthetic };
    },

    async recordClosure(caller, input) {
      if (
        !isUuidV7(input.closure) ||
        !isUuidV7(input.clusterId) ||
        !isWindow(input) ||
        input.note.trim() === ''
      ) {
        throw new LogisticsError('LOGISTICS.BAD_CLOSURE');
      }
      const authority = await editor(caller, input.clusterId);
      if (!reasonsFor(authority).includes(input.reasonCode)) {
        throw new LogisticsError('LOGISTICS.CODE_UNKNOWN');
      }
      const known = await deps.clusters().clusters();
      if (!known.some(({ id }) => id === input.clusterId)) {
        throw new LogisticsError('LOGISTICS.UNKNOWN_CLUSTER');
      }
      const note = input.note.trim();
      await overlapping(() =>
        transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
          await alone(tx, input.clusterId);
          const { rowCount: earlier } = await tx.query(
            'SELECT 1 FROM app.cluster_closure WHERE cluster_closure_id = $1',
            [input.closure],
          );
          if (earlier !== 0) return;
          await tx.query(
            `INSERT INTO app.cluster_closure (cluster_closure_id, cluster_id, closed_from, closed_to,
               reason_code, note, recorded_by) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              input.closure,
              input.clusterId,
              input.closedFrom,
              input.closedTo,
              input.reasonCode,
              note,
              authority.context.actor,
            ],
          );
          await align(tx, input.closure, today());
          await audited(tx, authority, input.closure, 'recorded', {
            kind: 'create',
            after: {
              cluster_id: input.clusterId,
              closed_from_date: input.closedFrom,
              closed_to_date: input.closedTo,
              reason_code: input.reasonCode,
            },
          });
        }),
      );
      const saved = await find(input.closure);
      if (
        saved.cluster_id !== input.clusterId ||
        saved.closed_from !== input.closedFrom ||
        saved.closed_to !== input.closedTo ||
        saved.reason_code !== input.reasonCode ||
        saved.note !== note
      ) {
        throw new LogisticsError('LOGISTICS.CONFLICT');
      }
      return closureOut(saved);
    },

    async changeClosure(caller, input) {
      if (!isWindow(input)) throw new LogisticsError('LOGISTICS.BAD_CLOSURE');
      const { cluster_id: clusterId } = await find(input.closure);
      const authority = await editor(caller, clusterId);
      await overlapping(() =>
        transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
          await alone(tx, clusterId);
          const day = today();
          const { rows } = await tx.query<ClosureRow>(
            `SELECT ${COLUMNS} FROM app.cluster_closure WHERE cluster_closure_id = $1 FOR UPDATE`,
            [input.closure],
          );
          const [prior] = rows;
          if (prior === undefined) throw new LogisticsError('LOGISTICS.UNKNOWN_CLOSURE');
          if (prior.closed_from === input.closedFrom && prior.closed_to === input.closedTo) return;
          await keepsHistory(tx, input.closure, day, input);
          await tx.query(
            `UPDATE app.cluster_closure SET closed_from = $2, closed_to = $3
              WHERE cluster_closure_id = $1`,
            [input.closure, input.closedFrom, input.closedTo],
          );
          await align(tx, input.closure, day);
          await audited(tx, authority, input.closure, 'changed', {
            kind: 'update',
            before: { closed_from_date: prior.closed_from, closed_to_date: prior.closed_to },
            after: { closed_from_date: input.closedFrom, closed_to_date: input.closedTo },
          });
        }),
      );
      return closureOut(await find(input.closure));
    },

    async removeClosure(caller, closure) {
      const { cluster_id: clusterId } = await find(closure);
      const authority = await editor(caller, clusterId);
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await alone(tx, clusterId);
        const day = today();
        await keepsHistory(tx, closure, day, null);
        await tx.query(
          `UPDATE app.batch_departure
              SET status = 'planned', suppressed_by_closure_id = NULL, suppression_reason = NULL
            WHERE suppressed_by_closure_id = $1`,
          [closure],
        );
        const { rows } = await tx.query<ClosureRow>(
          `DELETE FROM app.cluster_closure WHERE cluster_closure_id = $1 RETURNING ${COLUMNS}`,
          [closure],
        );
        const [gone] = rows;
        if (gone === undefined) throw new LogisticsError('LOGISTICS.UNKNOWN_CLOSURE');
        await audited(tx, authority, closure, 'removed', {
          kind: 'delete',
          before: {
            cluster_id: gone.cluster_id,
            closed_from_date: gone.closed_from,
            closed_to_date: gone.closed_to,
            reason_code: gone.reason_code,
          },
        });
      });
    },

    /** The nightly run: every active cluster has its departures for the weeks ahead. */
    async extend() {
      for (const { id, batchWeekday, active } of await deps.clusters().clusters()) {
        if (!active) continue;
        await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
          await alone(tx, id);
          const { rows } = await tx.query<{ last: string | null }>(
            'SELECT max(departure_date)::text AS last FROM app.batch_departure WHERE cluster_id = $1',
            [id],
          );
          const days = departureDays(today(), rows[0]?.last ?? null, batchWeekday);
          if (days.length === 0) return;
          await tx.query(
            `INSERT INTO app.batch_departure (batch_departure_id, cluster_id, departure_date,
               generated_from_weekday, status, suppressed_by_closure_id, suppression_reason)
             SELECT s.id, $1, s.day, $2,
                    CASE WHEN c.cluster_closure_id IS NULL THEN 'planned' ELSE 'suppressed' END,
                    c.cluster_closure_id, c.reason_code
               FROM unnest($3::uuid[], $4::date[]) AS s (id, day)
               LEFT JOIN app.cluster_closure c
                 ON c.cluster_id = $1 AND s.day >= c.closed_from AND s.day < c.closed_to`,
            [id, batchWeekday, days.map(() => newUuidV7()), days],
          );
        });
      }
    },
  };
}
