import { z } from 'zod';
import type { Caller } from '@kalakar/permissions';
import { contract } from './registry.js';

/** Calendar dates in India. The end is exclusive. Never supplied by the browser. */
export interface BusinessMonth {
  start: string;
  end: string;
}
export interface OrderFigures {
  paid: number;
  totalMinor: bigint;
  delivered: number;
  returned: number;
  dispatched: number;
  days: string | null;
}
export interface SupplyFigures {
  observed: number;
  reliable: number;
}
export interface PipelineStage {
  kind: string;
  stage: string;
  count: number;
}
export interface StuckProcess {
  saga: string;
  step: string;
  deadline: Date | null;
  exception: boolean;
}
interface Monthly<T> {
  read(caller: Caller, month: BusinessMonth): Promise<T>;
}
interface Current<T> {
  read(caller: Caller): Promise<T>;
}
export const ORDER_FIGURES = contract<Monthly<OrderFigures>>('order.figures');
export const SUPPLY_FIGURES = contract<Monthly<SupplyFigures | null>>('artisan.supplyFigures');
export const PIPELINE = contract<Current<readonly PipelineStage[] | null>>('corporate.pipeline');
export const STUCK_ORDERS = contract<Current<readonly StuckProcess[]>>('eng-order.stuck');
export const STUCK_PAYOUTS = contract<Current<readonly StuckProcess[]>>('eng-payout.stuck');

export interface PaymentFailures {
  attempts: number;
  failed: number;
  signature: number;
  stale: number;
  unknown: number;
  duplicates: number;
}
export const PAYMENT_FAILURES = contract<{
  read(caller: Caller, at: Date): Promise<PaymentFailures>;
}>('payment.failures');

export interface RelayReport {
  service: string;
  counts: { unsent: number; parked: number; lagSeconds: number | null } | null;
}
export interface DeliveryReport {
  at: Date;
  observingSince: Date;
  sources: RelayReport[];
  hooks: { service: string; refused: number; errors: number }[];
}
export const DELIVERY_REPORT = contract<Current<DeliveryReport>>('host.deliveryReport');

/** Operations signs the exact bytes of one report. No locations, credentials or free text. */
const instant = z.iso.datetime({ precision: 3 });
export const recoveryRecord = z.strictObject({
  deployment: z.string().regex(/^[a-z0-9-]{1,64}$/),
  reportedAt: instant,
  backup: z
    .strictObject({
      completedAt: instant,
      postgres: z.literal(true),
      wal: z.literal(true),
      mongo: z.literal(true),
      eventArchive: z.literal(true),
      encrypted: z.literal(true),
      offsiteVerified: z.literal(true),
    })
    .nullable(),
  restore: z
    .strictObject({
      backupAt: instant,
      startedAt: instant,
      completedAt: instant,
      isolated: z.literal(true),
      fullRecoveryVerified: z.literal(true),
    })
    .nullable(),
});
export const signedRecovery = z.strictObject({ report: z.string(), signature: z.base64() });
export interface RecoveryEvidence {
  state: 'absent' | 'invalid' | 'verified';
  reportedAt: string | null;
  backupAt: string | null;
  restoredAt: string | null;
  restoreStartedAt: string | null;
}
export interface PartitionScan {
  checkedAt: string;
  tables: { database: string; table: string; lastMonth: string | null; short: boolean }[];
  unavailable: string[];
}
export const RECOVERY_REPORT =
  contract<Current<{ at: string; evidence: RecoveryEvidence; scan: PartitionScan | null }>>(
    'host.recoveryReport',
  );
export const PROVENANCE_SAMPLE =
  contract<Current<{ completedAt: Date; breaks: number } | null>>('provenance.latestSample');
