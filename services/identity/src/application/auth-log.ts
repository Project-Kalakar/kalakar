import type { Tx } from '@kalakar/db';
import { newUuidV7, uuidV7Time } from '@kalakar/ids';

export type AuthEventType =
  | 'login'
  | 'logout'
  | 'token_refresh'
  | 'step_up'
  | 'mfa_enrol'
  | 'mfa_revoke'
  | 'password_change'
  | 'invitation_accept'
  | 'account_lock'
  | 'refresh_reuse_detected';

export type FailureReason =
  | 'AUTH.BAD_CREDENTIALS'
  | 'AUTH.UNKNOWN_ACCOUNT'
  | 'AUTH.LOCKED'
  | 'AUTH.NOT_ACTIVE'
  | 'AUTH.NO_ROLE'
  | 'AUTH.WRONG_CODE'
  | 'AUTH.TOO_MANY_TRIES'
  | 'AUTH.REFRESH_REUSE'
  | 'AUTH.REFRESH_UNUSABLE';

export interface AuthEvent {
  readonly id: string;
  readonly at: Date;
}

/**
 * One authentication outcome (DM-02 §12). Its ID is minted before the write and is its key, so a
 * retry meets its first copy. A failure against no known account names nobody: the log must not
 * become a list of addresses that were tried.
 */
export function newAuthEvent(now: Date): AuthEvent {
  const id = newUuidV7(now);
  return { id, at: uuidV7Time(id) };
}

export async function writeAuthEvent(
  tx: Tx,
  event: AuthEvent,
  row: {
    readonly type: AuthEventType;
    readonly userId: string | null;
    readonly failure?: FailureReason;
    readonly method?: 'password_totp' | 'google_oauth';
    readonly sessionId?: string | null;
    readonly ipToken?: string | null;
    readonly userAgentHash?: Buffer | null;
    readonly isNewDevice?: boolean;
    readonly correlationId: string;
    readonly isSynthetic: boolean;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO app.auth_event
       (recorded_at, auth_event_id, user_id, event_type, outcome, failure_reason_code, auth_method,
        session_id, ip_token, user_agent_hash, is_new_device, correlation_id, is_synthetic)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     ON CONFLICT (auth_event_id) DO NOTHING`,
    [
      event.at,
      event.id,
      row.userId,
      row.type,
      row.failure === undefined ? 'success' : 'failure',
      row.failure ?? null,
      row.method ?? null,
      row.sessionId ?? null,
      row.ipToken ?? null,
      row.userAgentHash ?? null,
      row.isNewDevice ?? false,
      row.correlationId,
      row.isSynthetic,
    ],
  );
}
