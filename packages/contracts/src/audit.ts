import type { Caller } from '@kalakar/permissions';
import { contract } from './registry.js';

/** One line of the trail. It holds IDs and vault tokens, never a person's values. */
export interface AuditLine {
  /** `audit_…` */
  readonly auditRef: string;
  readonly occurredAt: Date;
  readonly recordedAt: Date;
  readonly service: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly action: string;
  readonly changeKind: 'create' | 'update' | 'delete' | 'command';
  readonly actor: string;
  readonly onBehalfOf: string | null;
  readonly permissionUsed: string;
  readonly grantedVia: 'role' | 'direct_grant';
  readonly roleId: string | null;
  readonly sessionId: string | null;
  readonly elevation: 'none' | 'step_up' | 'dual_control' | 'break_glass';
  readonly elevationId: string | null;
  readonly approvedBy: string | null;
  readonly ipToken: string | null;
  readonly userAgentToken: string | null;
  readonly before: Readonly<Record<string, string | null>> | null;
  readonly after: Readonly<Record<string, string | null>> | null;
  readonly correlationId: string;
  readonly causationId: string | null;
  readonly isSynthetic: boolean;
}

export interface AuditPage {
  /** Newest first. */
  readonly lines: readonly AuditLine[];
  /** Give it back for the next page; null at the end. */
  readonly next: string | null;
}

export interface PageRequest {
  readonly after?: string;
  /** At most 100; 50 unless given. */
  readonly limit?: number;
}

/** SVC-18's panel (DM-17 §04): what happened to a thing, and what a person did. */
export interface AuditTrail {
  readonly byEntity: (
    caller: Caller,
    input: PageRequest & { readonly entityType: string; readonly entityId: string },
  ) => Promise<AuditPage>;
  readonly byPerson: (
    caller: Caller,
    input: PageRequest & {
      /** `user_…`, `artisan_…` or a system principal. */
      readonly person: string;
      /** What they did, what was done for them, or what they approved. */
      readonly as: 'actor' | 'on_behalf_of' | 'approver';
    },
  ) => Promise<AuditPage>;
  /** Everything one request caused: the scope of an incident (blueprint §17). */
  readonly byCorrelation: (
    caller: Caller,
    input: PageRequest & { readonly correlationId: string },
  ) => Promise<AuditPage>;
}

export const AUDIT_TRAIL = contract<AuditTrail>('audit.trail');
