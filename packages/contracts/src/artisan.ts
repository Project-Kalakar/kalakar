import type { Caller } from '@kalakar/permissions';
import { contract } from './registry.js';

export interface Cluster {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly stateCode: string;
  readonly district: string;
  /** ISO weekday, Monday = 1. */
  readonly batchWeekday: number;
  readonly status: 'active' | 'paused' | 'closed';
  readonly statusReasonCode: string | null;
  readonly openedAt: string;
}

export interface ArtisanContract {
  readonly listClusters: (caller: Caller) => Promise<readonly Cluster[]>;
}

export const ARTISAN_DESK = contract<ArtisanContract>('artisan.desk');
