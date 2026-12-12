import type { Bff, ModuleContext } from '@kalakar/contracts';
import type { CourierFeed } from '../infrastructure/courier-feed.js';
import type { carrierScans } from './tracking.js';

const PATH = /^\/([a-z0-9-]{1,40})\/scans$/;

/**
 * `POST /api/courier/<provider>/scans` (task 2.04): a courier's, or its aggregator's, signed call.
 * Anyone can reach it, so nothing is believed before the signature over the exact bytes, and a
 * refused caller is told nothing about why. Sending the same call again changes nothing.
 *
 * A scan of a parcel or in words nobody here knows is not guessed at (DM-08 §11). It is answered
 * 422, so the sender still holds it, and it is put in the log for a person; the rest are kept.
 */
export function courierWebhook(deps: {
  readonly feeds: readonly CourierFeed[];
  readonly scans: ReturnType<typeof carrierScans>;
  /** Whether what arrives is development's. */
  readonly synthetic: boolean;
  readonly alarm: NonNullable<ModuleContext['alarm']>;
  readonly now?: () => Date;
}): Bff {
  const feeds = new Map(deps.feeds.map((feed) => [feed.provider, feed]));
  const now = deps.now ?? (() => new Date());
  return {
    name: 'courier',
    wantsRaw: true,
    isPublic: (method, path) => method === 'POST' && PATH.test(path),
    async handle({ path, raw, correlationId }) {
      const feed = feeds.get(PATH.exec(path)?.[1] ?? '');
      if (feed === undefined || raw === undefined) return { status: 404 };
      const read = feed.read(raw, now());
      if (read === 'unproven') return { status: 401 };
      if (read === 'unreadable') return { status: 400 };
      const outcomes = await deps.scans.record(read, {
        correlationId,
        isSynthetic: deps.synthetic,
      });
      const count = (outcome: (typeof outcomes)[number]) =>
        outcomes.filter((one) => one === outcome).length;
      const unknown = count('unknown_parcel') + count('unknown_status');
      if (unknown > 0) {
        deps.alarm('courier.scans_not_understood', {
          provider: feed.provider,
          unknown_parcels: count('unknown_parcel'),
          unknown_statuses: count('unknown_status'),
        });
      }
      return { status: unknown === 0 ? 200 : 422, body: { outcomes } };
    },
  };
}
