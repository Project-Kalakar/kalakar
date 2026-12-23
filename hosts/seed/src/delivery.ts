import { ACCESS, type Bff, type ContractResolver, type DeliveryReport } from '@kalakar/contracts';
import type { OutboxSource } from '@kalakar/outbox';
import { authorise, type Caller } from '@kalakar/permissions';

const minute = 60_000;
const day = 24 * 60;
interface Bucket {
  minute: number;
  refused: number;
  errors: number;
}

/** Aggregate only the raw webhook handlers. Fixed space even under repeated invalid calls. */
export function deliveryMonitor(
  contracts: ContractResolver,
  sources: readonly Pick<OutboxSource, 'service' | 'counts'>[],
  now: () => Date,
) {
  const started = now();
  const handlers = new Map<string, Bucket[]>();
  function observe(bff: Bff): Bff {
    if (!bff.wantsRaw) return bff;
    const buckets: Bucket[] = [];
    handlers.set(bff.name, buckets);
    function record(kind: 'refused' | 'errors') {
      const current = Math.floor(now().getTime() / minute);
      const slot = current % day;
      const old = buckets[slot];
      const bucket = old?.minute === current ? old : { minute: current, refused: 0, errors: 0 };
      bucket[kind]++;
      buckets[slot] = bucket;
    }
    return {
      ...bff,
      async handle(request) {
        try {
          const answer = await bff.handle(request);
          if (answer.status >= 500) record('errors');
          else if (answer.status >= 400) record('refused');
          return answer;
        } catch (error) {
          record('errors');
          throw error;
        }
      },
    };
  }
  async function read(caller: Caller): Promise<DeliveryReport> {
    await authorise(contracts.resolve(ACCESS), { caller, permission: 'system.audit.view' });
    const at = now();
    const end = Math.floor(at.getTime() / minute);
    const first = end - day + 1;
    const hooks = Array.from(handlers, ([service, buckets]) => {
      const counts = { service, refused: 0, errors: 0 };
      buckets.forEach((bucket) => {
        if (bucket.minute >= first && bucket.minute <= end) {
          counts.refused += bucket.refused;
          counts.errors += bucket.errors;
        }
      });
      return counts;
    });
    return {
      at,
      observingSince: new Date(Math.max(started.getTime(), first * minute)),
      hooks,
      sources: await Promise.all(
        sources.map(async (source) => {
          const { service } = source;
          try {
            const { unsent, parked, oldestUnsent } = await source.counts();
            const lagSeconds =
              oldestUnsent === null
                ? null
                : Math.max(0, Math.floor((at.getTime() - oldestUnsent.getTime()) / 1000));
            return { service, counts: { unsent, parked, lagSeconds } };
          } catch {
            return { service, counts: null };
          }
        }),
      ),
    };
  }
  return { observe, read };
}
