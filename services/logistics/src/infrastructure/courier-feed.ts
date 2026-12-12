import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RawRequest } from '@kalakar/contracts';
import { z } from 'zod';
import type { CarrierScan } from '../application/tracking.js';

/** Why a request was not read: nothing proves who sent it, or what was sent cannot be read. */
export type Unread = 'unproven' | 'unreadable';

/**
 * One provider's way of telling us about scans (task 2.04). The real one is written when the
 * shipping aggregator is chosen (task 2.07); everything after this is the same for any of them.
 */
export interface CourierFeed {
  /** The path segment its calls arrive on. */
  readonly provider: string;
  readonly read: (request: RawRequest, at: Date) => readonly CarrierScan[] | Unread;
}

/**
 * How far from now a signature's own time may be, either way. A captured call cannot be played
 * again later than this, and within it the log's one row per carrier event refuses the repeat
 * (decision 0074).
 */
export const REPLAY_WINDOW_MS = 5 * 60 * 1000;

const SIGNATURE = /^t=([0-9]{10}),v1=([0-9a-f]{64})$/;
const CONTROL = /\p{Cc}/u;
const words = (most: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(most)
    .refine((text) => !CONTROL.test(text));
const scans = z.object({
  scans: z
    .array(
      z.object({
        courier: z.string().regex(/^[A-Z][A-Z0-9_]{1,15}$/),
        awb: z.string().regex(/^[A-Z0-9-]{6,24}$/),
        status: words(100),
        occurred_at: z.iso.datetime({ offset: true }),
        event_id: words(100),
        place: words(100).nullable(),
      }),
    )
    .min(1)
    .max(200),
});

/**
 * The labelled sample provider development and tests use (plan §B14): its calls are signed
 * HMAC-SHA-256 over `<seconds>.<body>`, sent as `t=<seconds>,v1=<hex>` in `x-sample-signature`.
 * Production refuses to start with it.
 */
export function sampleFeed(secret: string): CourierFeed {
  if (secret.length < 32) throw new Error('COURIER_SAMPLE_SECRET is shorter than 32 characters');
  return {
    provider: 'sample',
    read({ body, header }, at) {
      const [, seconds, given] = SIGNATURE.exec(header('x-sample-signature') ?? '') ?? [];
      if (seconds === undefined || given === undefined) return 'unproven';
      const expected = createHmac('sha256', secret).update(`${seconds}.`).update(body).digest();
      // The signature first, then its time: a stranger learns nothing about our clock.
      if (!timingSafeEqual(expected, Buffer.from(given, 'hex'))) return 'unproven';
      if (Math.abs(at.getTime() - Number(seconds) * 1000) > REPLAY_WINDOW_MS) return 'unproven';
      let read;
      try {
        read = scans.safeParse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)));
      } catch {
        return 'unreadable';
      }
      if (!read.success) return 'unreadable';
      return read.data.scans.map((scan) => ({
        courier: scan.courier,
        awb: scan.awb,
        status: scan.status,
        occurredAt: new Date(scan.occurred_at),
        eventId: scan.event_id,
        place: scan.place,
      }));
    },
  };
}
