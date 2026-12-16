import { transaction } from '@kalakar/db';
import { newUuidV7 } from '@kalakar/ids';
import { LogisticsError } from '../domain/errors.js';
import type { LogisticsDeps } from './deps.js';

/** One courier's pincodes, as a serviceability master gives them (DM-08 T-08.10). */
export interface CourierMaster {
  readonly courier: {
    readonly code: string;
    readonly name: string;
    readonly supportsGround: boolean;
  };
  readonly rows: readonly {
    readonly pincode: string;
    readonly serviceable: boolean;
    readonly oda: boolean;
    readonly transitMin: number;
    readonly transitMax: number;
    readonly zone: string;
  }[];
}

/**
 * Where the pincode master comes from: the shipping aggregator, once there is one (task 2.07). None
 * exists yet, so the host runs no sync; tests use a labelled synthetic source (decision 0090).
 */
export interface ServiceabilitySource {
  /** `serviceability_sync.source_system`. */
  readonly system: string;
  readonly fetch: () => Promise<readonly CourierMaster[]>;
}

const PINCODE = /^[1-9][0-9]{5}$/;
const ZONE = /^[A-Z]{1,4}$/;
const COURIER = /^[A-Z][A-Z0-9_]{1,15}$/;
const day = (n: number) => Number.isInteger(n) && n >= 0;

/** A master whose own rows disagree with DM-08's rules is refused whole, never half believed. */
function checked(master: readonly CourierMaster[]): readonly CourierMaster[] {
  if (master.length === 0) throw new LogisticsError('LOGISTICS.BAD_MASTER');
  const codes = new Set<string>();
  for (const { courier, rows } of master) {
    if (!COURIER.test(courier.code) || codes.has(courier.code) || rows.length === 0) {
      throw new LogisticsError('LOGISTICS.BAD_MASTER');
    }
    codes.add(courier.code);
    const pincodes = new Set<string>();
    for (const one of rows) {
      const transit = one.serviceable
        ? day(one.transitMin) && one.transitMin >= 1 && one.transitMax >= one.transitMin
        : one.transitMin === 0 && one.transitMax === 0;
      if (
        !PINCODE.test(one.pincode) ||
        pincodes.has(one.pincode) ||
        !ZONE.test(one.zone) ||
        !transit
      ) {
        throw new LogisticsError('LOGISTICS.BAD_MASTER');
      }
      pincodes.add(one.pincode);
    }
  }
  return master;
}

interface HeldRow {
  pincode_serviceability_id: string;
  courier_code: string;
  pincode: string;
  is_serviceable: boolean;
  is_oda: boolean;
  transit_days_min: number;
  transit_days_max: number;
  zone_code: string;
}

export interface SyncResult {
  readonly sync: string;
  readonly pincodesSeen: number;
  readonly pincodesChanged: number;
  readonly pincodesWithdrawn: number;
  readonly couriersCovered: number;
}

/**
 * Plan §B9's nightly serviceability sync (task 3.23; DM-08 T-08.09, T-08.10). The master is fetched
 * outside any transaction; then, in one, for couriers already known, the sync's own record is written first with its counts (it is never updated), and every pincode names the sync it
 * came from. A pincode a covered courier no longer lists is withdrawn: unserviceable, with no transit.
 */
export async function syncServiceability(
  deps: LogisticsDeps,
  source: ServiceabilitySource,
): Promise<SyncResult> {
  const startedAt = deps.now?.() ?? new Date();
  const master = checked(await source.fetch());
  const completedAt = deps.now?.() ?? new Date();
  return transaction(deps.pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
    const codes = master.map(({ courier }) => courier.code);
    const { rows: couriers } = await tx.query<{ courier_id: string; courier_code: string }>(
      'SELECT courier_id, courier_code FROM app.courier WHERE courier_code = ANY($1::text[])',
      [codes],
    );
    const idOf = new Map(couriers.map((one) => [one.courier_code, one.courier_id]));
    // Couriers are reference data, seeded with the aggregator (2.07); a master naming another is refused.
    if (idOf.size !== codes.length) throw new LogisticsError('LOGISTICS.UNKNOWN_COURIER');
    const { rows: held } = await tx.query<HeldRow>(
      `SELECT p.pincode_serviceability_id, c.courier_code, p.pincode, p.is_serviceable, p.is_oda,
              p.transit_days_min, p.transit_days_max, p.zone_code
         FROM app.pincode_serviceability p JOIN app.courier c USING (courier_id)
        WHERE c.courier_code = ANY($1::text[])`,
      [codes],
    );
    const heldBy = new Map(held.map((one) => [`${one.courier_code}/${one.pincode}`, one]));
    const seen = new Set<string>();
    let changed = 0;
    for (const { courier, rows } of master) {
      for (const one of rows) {
        const key = `${courier.code}/${one.pincode}`;
        seen.add(key);
        const before = heldBy.get(key);
        if (
          before?.is_serviceable !== one.serviceable ||
          before.is_oda !== one.oda ||
          before.transit_days_min !== one.transitMin ||
          before.transit_days_max !== one.transitMax ||
          before.zone_code !== one.zone
        ) {
          changed += 1;
        }
      }
    }
    const withdrawn = held.filter(
      (one) => one.is_serviceable && !seen.has(`${one.courier_code}/${one.pincode}`),
    );
    const sync = newUuidV7(completedAt);
    const result: SyncResult = {
      sync,
      // A pincode withdrawn was looked at too, against what was held: DM-08 refuses a run that changed
      // more than it examined.
      pincodesSeen: seen.size + withdrawn.length,
      pincodesChanged: changed + withdrawn.length,
      pincodesWithdrawn: withdrawn.length,
      couriersCovered: master.length,
    };
    await tx.query(
      `INSERT INTO app.serviceability_sync (serviceability_sync_id, source_system, pincodes_seen,
         pincodes_changed, pincodes_withdrawn, couriers_covered, started_at, completed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        sync,
        source.system,
        result.pincodesSeen,
        result.pincodesChanged,
        result.pincodesWithdrawn,
        result.couriersCovered,
        startedAt,
        completedAt,
      ],
    );
    for (const { courier, rows } of master) {
      for (const one of rows) {
        await tx.query(
          `INSERT INTO app.pincode_serviceability (pincode_serviceability_id, pincode, courier_id,
             is_serviceable, is_oda, transit_days_min, transit_days_max, zone_code,
             sourced_from_sync_id, last_confirmed_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (pincode, courier_id) DO UPDATE
             SET is_serviceable = excluded.is_serviceable, is_oda = excluded.is_oda,
                 transit_days_min = excluded.transit_days_min,
                 transit_days_max = excluded.transit_days_max, zone_code = excluded.zone_code,
                 sourced_from_sync_id = excluded.sourced_from_sync_id,
                 last_confirmed_at = excluded.last_confirmed_at`,
          [
            newUuidV7(completedAt),
            one.pincode,
            idOf.get(courier.code),
            one.serviceable,
            one.oda,
            one.transitMin,
            one.transitMax,
            one.zone,
            sync,
            completedAt,
          ],
        );
      }
    }
    for (const gone of withdrawn) {
      await tx.query(
        `UPDATE app.pincode_serviceability
            SET is_serviceable = false, transit_days_min = 0, transit_days_max = 0,
                sourced_from_sync_id = $2, last_confirmed_at = $3
          WHERE pincode_serviceability_id = $1`,
        [gone.pincode_serviceability_id, sync, completedAt],
      );
    }
    return result;
  });
}
