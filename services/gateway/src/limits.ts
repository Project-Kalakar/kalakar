import { createHmac, randomBytes } from 'node:crypto';
import { environment } from '@kalakar/contracts';

export interface RateLimits {
  readonly perMinute: number;
  readonly sensitivePerMinute: number;
  readonly addresses: number;
}

export function rateLimits(env: Readonly<Record<string, string | undefined>>): RateLimits {
  const synthetic = environment(env) !== 'production';
  function value(name: string, sample: number): number {
    const given = env[name];
    if (given === undefined && synthetic) return sample;
    if (given === undefined || !/^[1-9][0-9]*$/.test(given) || !Number.isSafeInteger(Number(given)))
      throw new Error('Missing or invalid rate limit ' + name);
    return Number(given);
  }
  // Synthetic local budgets only. Never default a production limit.
  return {
    perMinute: value('GATEWAY_REQUESTS_PER_MINUTE', 3000),
    sensitivePerMinute: value('GATEWAY_SENSITIVE_PER_MINUTE', 300),
    addresses: value('GATEWAY_TRACKED_ADDRESSES', 10000),
  };
}
const minute = 60_000;
interface Bucket {
  at: number;
  remaining: number;
}
function spend(bucket: Bucket, now: number, limit: number): number {
  const elapsed = Math.max(0, now - bucket.at);
  bucket.at = Math.max(bucket.at, now);
  bucket.remaining = Math.min(limit, bucket.remaining + (elapsed * limit) / minute);
  if (bucket.remaining < 1) return Math.ceil(((1 - bucket.remaining) * 60) / limit);
  bucket.remaining -= 1;
  return 0;
}

/** Single seed host. Never keep a raw network address or use attacker-selected paths as map keys. */
export class Limiter {
  readonly #key = randomBytes(32);
  readonly #clients = new Map<string, { all: Bucket; sensitive: Bucket }>();
  constructor(private readonly limits: RateLimits) {}
  retryAfter(ip: string, path: string, now = performance.now()): number {
    const { addresses, perMinute, sensitivePerMinute } = this.limits;
    // In insertion order refreshed on every attempt. After a minute idle both budgets are full.
    for (const [key, client] of this.#clients) {
      if (now - client.all.at < minute) break;
      this.#clients.delete(key);
    }
    const key = createHmac('sha256', this.#key).update(ip).digest('hex');
    let client = this.#clients.get(key);
    if (client === undefined) {
      if (this.#clients.size >= addresses) return 60;
      client = {
        all: { at: now, remaining: perMinute },
        sensitive: { at: now, remaining: sensitivePerMinute },
      };
    }
    this.#clients.delete(key);
    this.#clients.set(key, client);
    const delay = spend(client.all, now, perMinute);
    if (delay > 0) return delay;
    return /^\/[^/]+\/(?:auth|gifting)(?:\/|$)/i.test(path)
      ? spend(client.sensitive, now, sensitivePerMinute)
      : 0;
  }
}
