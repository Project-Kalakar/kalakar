import type { PaymentFailures } from '@kalakar/contracts';
import { guarded } from '@kalakar/permissions';
import type { PaymentDeps } from './deps.js';

/** Failed now among intents created in the window. A late capture can change that state.
 * Webhook outcomes count arrivals, including rejections answered with HTTP 200. */
export function paymentFailures(deps: Pick<PaymentDeps, 'access' | 'pool'>) {
  return guarded(deps.access, 'order.view', async ({ context }, at: Date) => {
    const { rows } = await deps.pool.query<PaymentFailures>(
      `SELECT * FROM (
          SELECT count(*)::int attempts, count(*) FILTER (WHERE state = 'failed')::int failed
          FROM app.payment_intent
          WHERE is_synthetic = $1 AND created_at >= $2 AND created_at < $3
        ) intents CROSS JOIN (
          SELECT count(*) FILTER (WHERE processing_outcome = 'rejected_signature')::int signature,
                 count(*) FILTER (WHERE processing_outcome = 'rejected_stale')::int stale,
                 count(*) FILTER (WHERE processing_outcome = 'rejected_unknown')::int unknown,
                 count(*) FILTER (WHERE processing_outcome = 'duplicate_ignored')::int duplicates
          FROM app.gateway_event
          WHERE is_synthetic = $1 AND recorded_at >= $2 AND recorded_at < $3
        ) hooks`,
      [context.isSynthetic, new Date(at.getTime() - 86_400_000), at],
    );
    const [counts] = rows;
    if (counts === undefined) throw new Error('missing payment totals');
    return counts;
  });
}
