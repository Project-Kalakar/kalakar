import { createPool, databaseSettings, transaction } from '@kalakar/db';
import { newUuidV7 } from '@kalakar/ids';
import { DATABASE } from '../application/deps.js';
import type { CourierMaster, ServiceabilitySource } from '../application/serviceability.js';

/**
 * The development stand-in for the shipping aggregator's pincode master (decisions 0094 and 0096):
 * `LOGISTICS_SERVICEABILITY=stand-in`, refused in production. Its courier is a labelled stand-in
 * and its transit days are **synthetic**, chosen so a promise can be computed on the laptop; they
 * describe no real courier. The pincodes are a short fixed list to test with, as the design's
 * demonstration uses them: 190001 is listed as not served.
 */
export const STAND_IN_COURIER = {
  code: 'STANDIN',
  name: 'Stand-in courier (development, synthetic)',
  supportsGround: true,
} as const;

/**
 * The stand-in's rate card: **synthetic**, labelled, development only (plan §B14). The divisor is what
 * DM-08 §08's volumetric weight divides by; it is no real courier's.
 */
export const STAND_IN_RATE_CARD = {
  volumetric_divisor: 5000,
  synthetic: true,
  note: 'Stand-in courier, development only: not a real rate card (decision 0099)',
} as const;

/** The stand-in courier's own words, and what DM-08 calls each (decision 0099). */
export const STAND_IN_STATUS_MAP: readonly (readonly [string, string, string])[] = [
  ['Picked up', 'picked_up', 'none'],
  ['In transit', 'in_transit', 'facility'],
  ['Out for delivery', 'out_for_delivery', 'none'],
  ['Delivered', 'delivered', 'none'],
];

/** Synthetic transit days by pincode: [min, max], or null for "not served". */
const PINCODES: Readonly<Record<string, readonly [number, number] | null>> = {
  '110001': [2, 4],
  '122001': [2, 4],
  '176001': [3, 6],
  '176215': [3, 6],
  '400001': [2, 5],
  '560038': [2, 5],
  '600001': [3, 5],
  '700001': [3, 6],
  '190001': null,
};

export function standInSource(): ServiceabilitySource {
  const master: CourierMaster = {
    courier: STAND_IN_COURIER,
    rows: Object.entries(PINCODES).map(([pincode, days]) => ({
      pincode,
      serviceable: days !== null,
      oda: false,
      transitMin: days?.[0] ?? 0,
      transitMax: days?.[1] ?? 0,
      zone: 'SYN',
    })),
  };
  return { system: 'stand-in', fetch: () => Promise.resolve([master]) };
}

/** Whether this deployment asks for the stand-in; production may never. */
export function standInWanted(
  env: Readonly<Record<string, string | undefined>>,
  production: boolean,
): boolean {
  const asked = env['LOGISTICS_SERVICEABILITY']?.trim() ?? '';
  if (asked === '') return false;
  if (asked !== 'stand-in') {
    throw new Error('LOGISTICS_SERVICEABILITY: only "stand-in" is known, for development');
  }
  if (production) throw new Error('LOGISTICS_SERVICEABILITY: the stand-in is for development only');
  return true;
}

/**
 * The stand-in's courier, as reference data the service reads and cannot write (DM-08): added by
 * the deployment's seed, insert-if-absent, only where the stand-in is asked for.
 */
export async function seedStandInCourier(
  env: Readonly<Record<string, string | undefined>>,
  production: boolean,
): Promise<void> {
  if (!standInWanted(env, production)) return;
  const pool = createPool({ ...databaseSettings(env, DATABASE, 'migrator'), max: 1 });
  try {
    await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      await tx.query('SET LOCAL ROLE kalakar_logistics_owner');
      await tx.query(
        `INSERT INTO app.courier (courier_id, courier_code, display_name, supports_ground)
         VALUES ($1, $2, $3, $4) ON CONFLICT (courier_code) DO NOTHING`,
        [
          newUuidV7(),
          STAND_IN_COURIER.code,
          STAND_IN_COURIER.name,
          STAND_IN_COURIER.supportsGround,
        ],
      );
      // The stand-in courier's rate card (decision 0099): synthetic, labelled, development only. No
      // person approved a figure here: its approver names the stand-in it came from, as DM-18's
      // seeds name their source.
      await tx.query(
        `INSERT INTO app.rate_card_version (rule_version_id, rule_set, version_no, effective_from,
           body, status, created_by, approved_by)
         SELECT $1, 'logistics.rate_card.standin', 1, '2026-01-01T00:00:00+05:30', $2::jsonb,
                'active', 'seed:stand-in', 'source:stand-in-development'
          WHERE NOT EXISTS (SELECT 1 FROM app.rate_card_version
                             WHERE rule_set = 'logistics.rate_card.standin')`,
        [newUuidV7(), JSON.stringify(STAND_IN_RATE_CARD)],
      );
      // Its words for what happened, in DM-08's vocabulary, as any carrier's are mapped.
      for (const [raw, normalised, granularity] of STAND_IN_STATUS_MAP) {
        await tx.query(
          `INSERT INTO app.tracking_status_map (tracking_status_map_id, courier_id,
             carrier_status_raw, normalised_status, implied_granularity, is_terminal)
           SELECT $1, courier_id, $2, $3, $4, $3 IN ('delivered', 'returned', 'lost')
             FROM app.courier WHERE courier_code = $5
           ON CONFLICT (courier_id, carrier_status_raw) DO NOTHING`,
          [newUuidV7(), raw, normalised, granularity, STAND_IN_COURIER.code],
        );
      }
    });
  } finally {
    await pool.end();
  }
}
