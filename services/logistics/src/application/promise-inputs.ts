import type { PromiseInputsContract } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { isUuid } from '@kalakar/ids';

const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const PINCODE = /^[1-9][0-9]{5}$/;

/**
 * What ENG-04 reads at the moment it computes (DM-18 §09): a cluster's next departure with one index
 * scan, closures already taken away (DM-08's `batch_departure_next_for_cluster`), and a pincode as the
 * local master has it, with the latest sync, which a promise names.
 */
export function promiseInputs(pool: Pool): PromiseInputsContract {
  return {
    async nextDeparture(clusterId, onOrAfter) {
      if (!isUuid(clusterId) || !DAY.test(onOrAfter)) return null;
      const { rows } = await pool.query<{ batch_departure_id: string; day: string }>(
        `SELECT batch_departure_id, to_char(departure_date, 'YYYY-MM-DD') AS day
           FROM app.batch_departure
          WHERE cluster_id = $1 AND status = 'planned' AND departure_date >= $2::date
          ORDER BY departure_date LIMIT 1`,
        [clusterId, onOrAfter],
      );
      const [row] = rows;
      return row === undefined ? null : { departure: row.batch_departure_id, date: row.day };
    },

    async serviceability(pincode) {
      const { rows: syncs } = await pool.query<{ serviceability_sync_id: string }>(
        `SELECT serviceability_sync_id FROM app.serviceability_sync
          ORDER BY completed_at DESC, serviceability_sync_id DESC LIMIT 1`,
      );
      const [sync] = syncs;
      if (sync === undefined) return null;
      if (!PINCODE.test(pincode)) return { sync: sync.serviceability_sync_id, routes: [] };
      const { rows } = await pool.query<{
        courier_id: string;
        is_serviceable: boolean;
        transit_days_min: number;
        transit_days_max: number;
      }>(
        `SELECT p.courier_id, p.is_serviceable, p.transit_days_min, p.transit_days_max
           FROM app.pincode_serviceability p JOIN app.courier c USING (courier_id)
          WHERE p.pincode = $1 AND c.is_active
          ORDER BY p.courier_id`,
        [pincode],
      );
      return {
        sync: sync.serviceability_sync_id,
        routes: rows.map((row) => ({
          courierId: row.courier_id,
          serviceable: row.is_serviceable,
          transitDaysMin: row.transit_days_min,
          transitDaysMax: row.transit_days_max,
        })),
      };
    },
  };
}
