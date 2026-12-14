import type { MakerRateContract } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { fromDisplayId, isDisplayId } from '@kalakar/ids';

const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

/**
 * The rate a maker agreed for a craft, in force on an India day (DM-05 §07): the latest version of
 * the chain that had begun by then, if it had not ended. A version is never edited, so an earlier one
 * whose own window still holds the day was replaced, and is not the answer. Asked by SVC-03 when a
 * piece's payout is agreed.
 */
export function makerRate(pool: Pool): MakerRateContract {
  return {
    async rateOn(artisan, craft, day) {
      if (!isDisplayId('artisan', artisan) || !isDisplayId('craft', craft) || !DAY.test(day)) {
        return null;
      }
      const { rows } = await pool.query<{ payout_rate_id: string; rate_minor: bigint }>(
        `SELECT payout_rate_id, rate_minor FROM (
           SELECT payout_rate_id, rate_minor, effective_to FROM app.payout_rate
            WHERE artisan_id = $1 AND craft_ref = $2 AND effective_from <= $3::date
            ORDER BY rate_seq DESC LIMIT 1) latest
          WHERE effective_to IS NULL OR effective_to > $3::date`,
        [fromDisplayId('artisan', artisan), fromDisplayId('craft', craft), day],
      );
      const [row] = rows;
      return row === undefined
        ? null
        : { rateVersion: row.payout_rate_id, rateMinor: row.rate_minor };
    },
  };
}
