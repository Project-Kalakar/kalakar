import { createHash } from 'node:crypto';
import { writeAudit } from '@kalakar/audit';
import type { ClientInfo, TokenPair } from '@kalakar/contracts';
import { transaction, type Tx } from '@kalakar/db';
import { StepUpPerformed } from '@kalakar/events';
import { newUuidV7, type Uuid } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import type { Authority, Caller, Permission } from '@kalakar/permissions';
import { Personal } from '@kalakar/privacy';
import { IdentityError } from '../domain/errors.js';
import {
  ACCESS_TOKEN_MS,
  BUYER_REFRESH_MS,
  LOCK_MS,
  STAFF_SESSION_MS,
  STEP_UP_MS,
  WRONG_TRIES,
} from '../domain/limits.js';
import { hashPassword, passwordIsWeak, verifyPassword } from '../domain/password.js';
import { hashToken, newSecretToken } from '../domain/tokens.js';
import { matchTotp, stepStart, totpStep } from '../domain/totp.js';
import { newAuthEvent, writeAuthEvent, type FailureReason } from './auth-log.js';
import { FORM, nowOf, SERVICE, TOPIC, type IdentityDeps } from './deps.js';
import { liveSession, type LiveSession } from './evaluate.js';
import { userRef } from './ids.js';

/** A staff account with what it signs in with. */
export interface StaffAccount {
  readonly userId: Uuid;
  readonly status: 'active' | 'suspended' | 'locked' | 'pending_activation' | 'closed';
  readonly lockedUntil: Date | null;
  readonly isSynthetic: boolean;
  readonly credentialId: string;
  readonly passwordHash: string;
  readonly mustChange: boolean;
  readonly enrolmentId: string | null;
  readonly secretRef: string | null;
  /** The last time step a code was accepted for. */
  readonly usedUpTo: number | null;
  /** A role to act under on their own account. */
  readonly roleId: string | null;
}

/**
 * Signs a member of staff in: password and authenticator code together (DM-02 §03). Whatever is
 * wrong, the answer is one answer, and the slow part, the password check, is done either way.
 */
export async function signIn(
  deps: IdentityDeps,
  input: { readonly email: Personal; readonly password: Personal; readonly code: string },
  client: ClientInfo,
): Promise<TokenPair> {
  const account = await findStaff(deps, input.email, 'active');
  const passwordRight = await verifyPassword(
    input.password.reveal(),
    account?.passwordHash ?? (await decoyHash(deps)),
  );
  if (account === null) {
    await logUnknown(deps, client);
    throw new IdentityError('AUTH.REFUSED');
  }
  const secret = account.secretRef === null ? null : await deps.secrets.get(account.secretRef);
  const from = await whereFrom(deps, account, client);

  const result = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const now = nowOf(deps);
    const checked = await checkFactors(tx, account, {
      now,
      passwordRight,
      secret,
      code: input.code,
      status: 'active',
    });
    const event = newAuthEvent(now);
    const base = {
      userId: account.userId,
      method: 'password_totp' as const,
      ipToken: from.ipToken,
      userAgentHash: from.userAgentHash,
      correlationId: client.correlationId,
      isSynthetic: account.isSynthetic,
    };
    if (checked !== null) {
      await writeAuthEvent(tx, event, { ...base, type: 'login', failure: checked.reason });
      if (checked.lockedNow) {
        await writeAuthEvent(tx, newAuthEvent(now), { ...base, type: 'account_lock' });
      }
      return null;
    }
    const { rows: known } = await tx.query(
      `SELECT 1 FROM app.session WHERE user_id = $1 AND user_agent_hash = $2 LIMIT 1`,
      [account.userId, from.userAgentHash],
    );
    const sessionId = newUuidV7(now);
    const expires = new Date(now.getTime() + STAFF_SESSION_MS);
    await tx.query(
      `INSERT INTO app.session
         (session_id, user_id, client_kind, auth_method, ip_token, user_agent_hash, started_at,
          last_seen_at, absolute_expiry, is_synthetic)
       VALUES ($1, $2, 'admin_console', 'password_totp', $3, $4, $5, $5, $6, $7)`,
      [
        sessionId,
        account.userId,
        from.ipToken,
        from.userAgentHash,
        now,
        expires,
        account.isSynthetic,
      ],
    );
    const refreshToken = await issueRefresh(tx, {
      familyId: newUuidV7(now),
      generation: 1,
      sessionId,
      now,
      expires,
    });
    await tx.query(
      `UPDATE app.user_account
          SET failed_attempt_count = 0, locked_until = NULL, last_login_at = $2
        WHERE user_id = $1`,
      [account.userId, now],
    );
    await writeAuthEvent(tx, event, {
      ...base,
      type: 'login',
      sessionId,
      isNewDevice: known.length === 0,
    });
    return { sessionId, refreshToken, expires, now };
  });
  if (result === null) throw new IdentityError('AUTH.REFUSED');
  return pair(deps, account.userId, result, from.userAgentToken);
}

/** Which sessions a refresh serves: a staff console's, or the buyer site's (decision 0091). */
export type SessionKind = 'staff' | 'buyer';
const CLIENT_KIND = { staff: 'admin_console', buyer: 'web' } as const;

/**
 * Exchanges a refresh token for the next one (DM-02 §05). Each works once. One that was used already
 * means the family has leaked, so every token of it and its session end there. A staff console's
 * token never renews a buyer's session, nor the reverse; a buyer's next token lapses after 30 days
 * unused (decision 0050).
 */
export async function refresh(
  deps: IdentityDeps,
  token: string,
  client: ClientInfo,
  kind: SessionKind = 'staff',
): Promise<TokenPair> {
  const hash = hashToken(token);
  const { rows: owners } = await deps.pool.query<{ user_id: Uuid; is_synthetic: boolean }>(
    `SELECT s.user_id, u.is_synthetic FROM app.refresh_token t
       JOIN app.session s USING (session_id) JOIN app.user_account u USING (user_id)
      WHERE t.token_hash = $1`,
    [hash],
  );
  const [owner] = owners;
  if (owner === undefined) throw new IdentityError('AUTH.SESSION_OVER');
  const result = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const now = nowOf(deps);
    const { rows } = await tx.query<{
      refresh_token_id: string;
      family_id: string;
      generation: number;
      status: string;
      expires_at: Date;
      session_id: string;
      session_status: string;
      absolute_expiry: Date;
      user_status: string;
      ip_token: string | null;
      client_kind: string;
    }>(
      // The account, the session and the token, in the lock order of DM-02 §14.
      `SELECT t.refresh_token_id, t.family_id, t.generation, t.status, t.expires_at, t.session_id,
              s.status AS session_status, s.absolute_expiry, s.ip_token, s.client_kind,
              u.status AS user_status
         FROM app.refresh_token t
         JOIN app.session s USING (session_id)
         JOIN app.user_account u USING (user_id)
        WHERE t.token_hash = $1 FOR UPDATE OF t`,
      [hash],
    );
    const [row] = rows;
    if (row === undefined) return null;
    const base = {
      userId: owner.user_id,
      sessionId: row.session_id,
      ipToken: row.ip_token,
      correlationId: client.correlationId,
      isSynthetic: owner.is_synthetic,
    };
    if (row.status === 'consumed') {
      await endFamily(tx, row.family_id, row.session_id, now, 'AUTH.REFRESH_REUSE');
      await writeAuthEvent(tx, newAuthEvent(now), {
        ...base,
        type: 'refresh_reuse_detected',
        failure: 'AUTH.REFRESH_REUSE',
      });
      return null;
    }
    const usable =
      row.status === 'active' &&
      row.expires_at > now &&
      row.session_status === 'active' &&
      row.absolute_expiry > now &&
      row.user_status === 'active' &&
      row.client_kind === CLIENT_KIND[kind];
    if (!usable) {
      await writeAuthEvent(tx, newAuthEvent(now), {
        ...base,
        type: 'token_refresh',
        failure: 'AUTH.REFRESH_UNUSABLE',
      });
      return null;
    }
    await tx.query(
      `UPDATE app.refresh_token SET status = 'consumed', consumed_at = $2
        WHERE refresh_token_id = $1`,
      [row.refresh_token_id, now],
    );
    const refreshExpires = refreshLapse(kind, now, row.absolute_expiry);
    const refreshToken = await issueRefresh(tx, {
      familyId: row.family_id,
      generation: row.generation + 1,
      sessionId: row.session_id,
      now,
      expires: refreshExpires,
    });
    await tx.query(`UPDATE app.session SET last_seen_at = $2 WHERE session_id = $1`, [
      row.session_id,
      now,
    ]);
    await writeAuthEvent(tx, newAuthEvent(now), { ...base, type: 'token_refresh' });
    return {
      sessionId: row.session_id,
      refreshToken,
      expires: row.absolute_expiry,
      refreshExpires,
      now,
    };
  });
  if (result === null) throw new IdentityError('AUTH.SESSION_OVER');
  const roleId = await roleToActUnder(deps, owner.user_id);
  const userAgentToken = await tokeniseUserAgent(
    deps,
    { userId: owner.user_id, isSynthetic: owner.is_synthetic, roleId },
    client,
    kind === 'buyer' ? 'buyer' : 'staff',
  );
  return pair(deps, owner.user_id, result, userAgentToken);
}

/** A buyer's refresh token lapses 30 days after it is issued, never after the session ends. */
export function refreshLapse(kind: SessionKind, now: Date, sessionEnd: Date): Date {
  if (kind === 'staff') return sessionEnd;
  return new Date(Math.min(sessionEnd.getTime(), now.getTime() + BUYER_REFRESH_MS));
}

export async function signOut(deps: IdentityDeps, caller: Caller): Promise<void> {
  const session = await mustBeLive(deps, caller);
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const now = nowOf(deps);
    await tx.query(
      `UPDATE app.session SET status = 'ended', ended_at = $2
        WHERE session_id = $1 AND status = 'active'`,
      [session.sessionId, now],
    );
    await revokeTokens(tx, session.sessionId, 'AUTH.SIGNED_OUT');
    await writeAuthEvent(tx, newAuthEvent(now), {
      type: 'logout',
      userId: session.userId,
      sessionId: session.sessionId,
      ipToken: session.ipToken,
      correlationId: caller.correlationId,
      isSynthetic: session.isSynthetic,
    });
  });
}

/** Re-authenticates for fifteen minutes (DM-02 §05). Wrong codes count towards the lock. */
export async function stepUp(
  deps: IdentityDeps,
  caller: Caller,
  input: { readonly code: string; readonly permission?: Permission },
): Promise<{ readonly elevatedUntil: Date }> {
  const session = await mustBeLive(deps, caller);
  const account = await accountById(deps, session.userId);
  const secret =
    account?.secretRef === undefined || account.secretRef === null
      ? null
      : await deps.secrets.get(account.secretRef);
  if (account === null || secret === null) throw new IdentityError('AUTH.WRONG_CODE');
  const until = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const now = nowOf(deps);
    const event = newAuthEvent(now);
    const base = {
      userId: account.userId,
      sessionId: session.sessionId,
      ipToken: session.ipToken,
      correlationId: caller.correlationId,
      isSynthetic: account.isSynthetic,
    };
    const failed = await checkFactors(tx, account, {
      now,
      passwordRight: true,
      secret,
      code: input.code,
      status: 'active',
    });
    if (failed !== null) {
      await writeAuthEvent(tx, event, { ...base, type: 'step_up', failure: failed.reason });
      if (failed.lockedNow) {
        // Someone at an open session who cannot produce the code: the session ends with the lock.
        await tx.query(
          `UPDATE app.session SET status = 'revoked', ended_at = $2,
                  status_reason_code = 'AUTH.TOO_MANY_TRIES',
                  elevated_until = NULL, elevation_factor = NULL
            WHERE user_id = $1 AND status = 'active'`,
          [account.userId, now],
        );
        await revokeTokens(tx, session.sessionId, 'AUTH.TOO_MANY_TRIES');
        await writeAuthEvent(tx, newAuthEvent(now), { ...base, type: 'account_lock' });
      }
      return null;
    }
    const elevatedUntil = new Date(now.getTime() + STEP_UP_MS);
    await tx.query(
      `UPDATE app.session SET elevated_until = $2, elevation_factor = 'totp'
        WHERE session_id = $1`,
      [session.sessionId, elevatedUntil],
    );
    await tx.query(`UPDATE app.user_account SET failed_attempt_count = 0 WHERE user_id = $1`, [
      account.userId,
    ]);
    await writeAuthEvent(tx, event, { ...base, type: 'step_up' });
    await writeOutbox(
      tx,
      FORM,
      TOPIC,
      StepUpPerformed.create({
        aggregateId: userRef(account.userId),
        context: contextOf(session, caller),
        occurredAt: event.at,
        payload: {
          user_id: account.userId,
          session_id: session.sessionId,
          factor: 'totp',
          permission: input.permission ?? null,
          elevated_until: elevatedUntil.toISOString(),
        },
      }),
    );
    return elevatedUntil;
  });
  if (until === null) throw new IdentityError('AUTH.WRONG_CODE');
  return { elevatedUntil: until };
}

/** Changes a password from inside a session. Every other session of the person ends. */
export async function changePassword(
  deps: IdentityDeps,
  caller: Caller,
  input: { readonly current: Personal; readonly next: Personal },
): Promise<void> {
  const session = await mustBeLive(deps, caller);
  const account = await accountById(deps, session.userId);
  if (account === null) throw new IdentityError('AUTH.REFUSED');
  const right = await verifyPassword(input.current.reveal(), account.passwordHash);
  if (right) await refuseUnfitPassword(deps, account.userId, input.next);
  const hash = right ? await hashPassword(input.next.reveal(), deps.costs) : '';
  const changed = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const now = nowOf(deps);
    const base = {
      userId: account.userId,
      sessionId: session.sessionId,
      ipToken: session.ipToken,
      correlationId: caller.correlationId,
      isSynthetic: account.isSynthetic,
    };
    if (!right) {
      const locked = await countFailure(tx, account.userId, now);
      await writeAuthEvent(tx, newAuthEvent(now), {
        ...base,
        type: 'password_change',
        failure: 'AUTH.BAD_CREDENTIALS',
      });
      if (locked) await writeAuthEvent(tx, newAuthEvent(now), { ...base, type: 'account_lock' });
      return false;
    }
    await replaceCredential(tx, deps, account, hash, now);
    const { rows: ended } = await tx.query<{ session_id: string }>(
      `UPDATE app.session SET status = 'revoked', ended_at = $3,
              status_reason_code = 'AUTH.PASSWORD_CHANGED',
              elevated_until = NULL, elevation_factor = NULL
        WHERE user_id = $1 AND session_id <> $2 AND status = 'active'
        RETURNING session_id`,
      [account.userId, session.sessionId, now],
    );
    for (const row of ended) await revokeTokens(tx, row.session_id, 'AUTH.PASSWORD_CHANGED');
    await writeAuthEvent(tx, newAuthEvent(now), { ...base, type: 'password_change' });
    await writeAudit(tx, FORM, {
      ...ownAuthority(account, contextOf(session, caller)),
      serviceId: SERVICE,
      entityType: 'user_account',
      entityId: userRef(account.userId),
      action: 'password_changed',
      change: { kind: 'command' },
    });
    return true;
  });
  if (!changed) throw new IdentityError('AUTH.REFUSED');
}

/** Retires the active password and puts a new one in its place: there is never more than one. */
export async function replaceCredential(
  tx: Tx,
  deps: IdentityDeps,
  account: Pick<StaffAccount, 'userId'>,
  hash: string,
  now: Date,
): Promise<void> {
  await tx.query(
    `UPDATE app.credential SET status = 'retired', retired_at = $2,
            rotated_reason_code = 'AUTH.PASSWORD_CHANGED'
      WHERE user_id = $1 AND status = 'active'`,
    [account.userId, now],
  );
  await insertCredential(tx, deps, account.userId, hash, now, false);
}

export async function insertCredential(
  tx: Tx,
  deps: IdentityDeps,
  userId: string,
  hash: string,
  now: Date,
  mustChange: boolean,
): Promise<void> {
  await tx.query(
    `INSERT INTO app.credential
       (credential_id, user_id, password_hash, memory_kib, iterations, parallelism, must_change,
        created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      newUuidV7(now),
      userId,
      hash,
      deps.costs.memoryKib,
      deps.costs.iterations,
      deps.costs.parallelism,
      mustChange,
      now,
    ],
  );
}

/** Long enough, not in a known leak, not one they have used before. */
export async function refuseUnfitPassword(
  deps: IdentityDeps,
  userId: string | null,
  password: Personal,
): Promise<void> {
  if (passwordIsWeak(password.reveal())) throw new IdentityError('AUTH.WEAK_PASSWORD');
  let leaked: boolean;
  try {
    leaked = await deps.leaked.isLeaked(password.reveal());
  } catch {
    throw new IdentityError('AUTH.LEAK_CHECK_UNAVAILABLE');
  }
  if (leaked) throw new IdentityError('AUTH.LEAKED_PASSWORD');
  if (userId === null) return;
  const { rows } = await deps.pool.query<{ password_hash: string }>(
    `SELECT password_hash FROM app.credential WHERE user_id = $1
      ORDER BY created_at DESC LIMIT 5`,
    [userId],
  );
  for (const row of rows) {
    if (await verifyPassword(password.reveal(), row.password_hash)) {
      throw new IdentityError('AUTH.REUSED_PASSWORD');
    }
  }
}

export interface FailedCheck {
  readonly reason: FailureReason;
  readonly lockedNow: boolean;
}

/**
 * Checks the factors under the account's lock, and counts. Null is a pass, and spends the code: the
 * same one is refused a second time.
 */
export async function checkFactors(
  tx: Tx,
  account: StaffAccount,
  given: {
    readonly now: Date;
    readonly passwordRight: boolean;
    readonly secret: string | null;
    readonly code: string;
    readonly status: 'active' | 'pending_activation';
  },
): Promise<FailedCheck | null> {
  const { rows } = await tx.query<{ status: string; locked_until: Date | null }>(
    `SELECT status, locked_until FROM app.user_account WHERE user_id = $1 FOR UPDATE`,
    [account.userId],
  );
  const [row] = rows;
  const refuse = (reason: FailureReason): FailedCheck => ({ reason, lockedNow: false });
  if (row === undefined) return refuse('AUTH.UNKNOWN_ACCOUNT');
  // Locked first: while it lasts, not even the right password is tried.
  if (row.locked_until !== null && row.locked_until > given.now) return refuse('AUTH.LOCKED');
  if (row.status !== given.status) return refuse('AUTH.NOT_ACTIVE');
  if (account.roleId === null) return refuse('AUTH.NO_ROLE');
  const { rows: enrolments } = await tx.query<{ last_used_at: Date | null }>(
    `SELECT last_used_at FROM app.mfa_enrolment WHERE enrolment_id = $1 FOR UPDATE`,
    [account.enrolmentId],
  );
  const lastUsed = enrolments[0]?.last_used_at ?? null;
  const step =
    given.secret === null
      ? null
      : matchTotp(
          given.secret,
          given.code,
          given.now,
          lastUsed === null ? null : totpStep(lastUsed),
        );
  if (!given.passwordRight || step === null) {
    const lockedNow = await countFailure(tx, account.userId, given.now);
    return {
      reason: given.passwordRight ? 'AUTH.WRONG_CODE' : 'AUTH.BAD_CREDENTIALS',
      lockedNow,
    };
  }
  await tx.query(`UPDATE app.mfa_enrolment SET last_used_at = $2 WHERE enrolment_id = $1`, [
    account.enrolmentId,
    stepStart(step),
  ]);
  return null;
}

/** Counts a wrong try; locks at the fifth (decision 0024). Returns whether it locked now. */
export async function countFailure(tx: Tx, userId: string, now: Date): Promise<boolean> {
  const { rows } = await tx.query<{ locked: boolean }>(
    `UPDATE app.user_account
        SET failed_attempt_count =
              CASE WHEN failed_attempt_count + 1 >= $2 THEN 0 ELSE failed_attempt_count + 1 END,
            locked_until = CASE WHEN failed_attempt_count + 1 >= $2 THEN $3 ELSE locked_until END
      WHERE user_id = $1
      RETURNING locked_until = $3 AS locked`,
    [userId, WRONG_TRIES, new Date(now.getTime() + LOCK_MS)],
  );
  return rows[0]?.locked ?? false;
}

/** Finds a staff account by the email typed, without the email being stored or logged anywhere. */
export async function findStaff(
  deps: IdentityDeps,
  email: Personal,
  enrolment: 'active' | 'pending',
): Promise<StaffAccount | null> {
  let code: Buffer;
  try {
    code = await deps.vault.blindIndex('email', email);
  } catch (error) {
    // Something that is not an email is an account that does not exist. Anything else is a fault.
    if ((error as { code?: unknown }).code === 'PRIVACY.BAD_VALUE') return null;
    throw error;
  }
  const { rows } = await deps.pool.query<{ user_id: string }>(
    `SELECT user_id FROM app.user_account WHERE email_bidx_v1 = $1 AND user_kind = 'staff'`,
    [code],
  );
  const [row] = rows;
  return row === undefined ? null : accountById(deps, row.user_id, enrolment);
}

export async function accountById(
  deps: IdentityDeps,
  userId: string,
  enrolment: 'active' | 'pending' = 'active',
): Promise<StaffAccount | null> {
  const { rows } = await deps.pool.query<{
    user_id: Uuid;
    status: StaffAccount['status'];
    locked_until: Date | null;
    is_synthetic: boolean;
    credential_id: string;
    password_hash: string;
    must_change: boolean;
    enrolment_id: string | null;
    totp_secret_ref: string | null;
    last_used_at: Date | null;
  }>(
    `SELECT u.user_id, u.status, u.locked_until, u.is_synthetic, c.credential_id,
            c.password_hash, c.must_change, m.enrolment_id, m.totp_secret_ref, m.last_used_at
       FROM app.user_account u
       JOIN app.credential c ON c.user_id = u.user_id AND c.status = 'active'
       LEFT JOIN LATERAL (
         SELECT enrolment_id, totp_secret_ref, last_used_at FROM app.mfa_enrolment e
          WHERE e.user_id = u.user_id AND e.factor_kind = 'totp' AND e.status = $2
          ORDER BY e.recorded_at DESC LIMIT 1) m ON true
      WHERE u.user_id = $1 AND u.user_kind = 'staff'`,
    [userId, enrolment],
  );
  const [row] = rows;
  if (row === undefined) return null;
  return {
    userId: row.user_id,
    status: row.status,
    lockedUntil: row.locked_until,
    isSynthetic: row.is_synthetic,
    credentialId: row.credential_id,
    passwordHash: row.password_hash,
    mustChange: row.must_change,
    enrolmentId: row.enrolment_id,
    secretRef: row.totp_secret_ref,
    usedUpTo: row.last_used_at === null ? null : totpStep(row.last_used_at),
    roleId: await roleToActUnder(deps, row.user_id),
  };
}

/** A role through which the person may look after their own account. */
export async function roleToActUnder(deps: IdentityDeps, userId: string): Promise<string | null> {
  const { rows } = await deps.pool.query<{ role_id: string }>(
    `SELECT a.role_id FROM app.role_assignment a
       JOIN app.role r USING (role_id)
       JOIN app.role_permission p USING (role_id)
      WHERE a.user_id = $1 AND a.status = 'active' AND r.status = 'active'
        AND p.permission_key = 'account.self.manage'
      ORDER BY a.role_id LIMIT 1`,
    [userId],
  );
  return rows[0]?.role_id ?? null;
}

/** The authority of a person acting on their own account. */
export function ownAuthority(
  account: Pick<StaffAccount, 'userId' | 'isSynthetic' | 'roleId'>,
  context: Authority['context'],
): Authority {
  if (account.roleId === null) throw new IdentityError('AUTH.REFUSED');
  return {
    context,
    permissionUsed: 'account.self.manage',
    granted: { via: 'role', roleId: account.roleId },
    elevation: { kind: 'none' },
  };
}

export async function mustBeLive(deps: IdentityDeps, caller: Caller): Promise<LiveSession> {
  const session = await liveSession(deps, caller);
  if (session === 'over' || session === 'not_active') {
    throw new IdentityError('AUTH.SESSION_OVER');
  }
  return session;
}

const contextOf = (session: LiveSession, caller: Caller): Authority['context'] => ({
  actor: session.actor,
  ...(caller.onBehalfOf === null ? {} : { onBehalfOf: caller.onBehalfOf }),
  correlationId: caller.correlationId,
  isSynthetic: session.isSynthetic,
});

export async function pair(
  deps: IdentityDeps,
  userId: string,
  session: {
    readonly sessionId: string;
    readonly refreshToken: string;
    readonly expires: Date;
    readonly refreshExpires?: Date;
    readonly now: Date;
  },
  userAgentToken: string | null,
): Promise<TokenPair> {
  // Never longer than the session itself.
  const life = Math.min(ACCESS_TOKEN_MS, session.expires.getTime() - session.now.getTime());
  return {
    accessToken: await deps.tokens.sign(
      { actor: userRef(userId), onBehalfOf: null, sessionId: session.sessionId, userAgentToken },
      session.now,
      life,
    ),
    accessExpiresAt: new Date(session.now.getTime() + life),
    refreshToken: session.refreshToken,
    sessionExpiresAt: session.expires,
    ...(session.refreshExpires === undefined ? {} : { refreshExpiresAt: session.refreshExpires }),
  };
}

export async function issueRefresh(
  tx: Tx,
  given: {
    readonly familyId: string;
    readonly generation: number;
    readonly sessionId: string;
    readonly now: Date;
    readonly expires: Date;
  },
): Promise<string> {
  const { token, hash } = newSecretToken();
  await tx.query(
    `INSERT INTO app.refresh_token
       (refresh_token_id, family_id, session_id, token_hash, generation, issued_at, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      newUuidV7(given.now),
      given.familyId,
      given.sessionId,
      hash,
      given.generation,
      given.now,
      given.expires,
    ],
  );
  return token;
}

async function endFamily(
  tx: Tx,
  familyId: string,
  sessionId: string,
  now: Date,
  reason: string,
): Promise<void> {
  await tx.query(
    `UPDATE app.refresh_token SET status = 'revoked', status_reason_code = $2
      WHERE family_id = $1 AND status = 'active'`,
    [familyId, reason],
  );
  await tx.query(
    `UPDATE app.session SET status = 'revoked', status_reason_code = $2, ended_at = $3,
            elevated_until = NULL, elevation_factor = NULL
      WHERE session_id = $1 AND status = 'active'`,
    [sessionId, reason, now],
  );
}

export async function revokeTokens(tx: Tx, sessionId: string, reason: string): Promise<void> {
  await tx.query(
    `UPDATE app.refresh_token SET status = 'revoked', status_reason_code = $2
      WHERE session_id = $1 AND status = 'active'`,
    [sessionId, reason],
  );
}

interface From {
  readonly ipToken: string | null;
  readonly userAgentToken: string | null;
  readonly userAgentHash: Buffer | null;
}

type SubjectType = 'staff' | 'buyer';

/** The address and browser as vault tokens, minted once per session (DM-17 §09). */
export async function whereFrom(
  deps: IdentityDeps,
  account: Pick<StaffAccount, 'userId' | 'isSynthetic' | 'roleId'>,
  client: ClientInfo,
  subjectType: SubjectType = 'staff',
): Promise<From> {
  const userAgent = client.userAgent?.reveal() ?? null;
  const userAgentHash =
    userAgent === null ? null : createHash('sha256').update(userAgent, 'utf8').digest();
  const none = { ipToken: null, userAgentToken: null, userAgentHash };
  if (account.roleId === null) return none;
  const authority = clientAuthority(account, client);
  const ip =
    client.ip === null
      ? null
      : await deps.vault.tokenise({
          subject: { type: subjectType, ref: account.userId },
          tokenClass: 'ip_address',
          value: client.ip,
          authority,
        });
  return {
    ipToken: ip?.token ?? null,
    userAgentToken: await tokeniseUserAgent(deps, account, client, subjectType),
    userAgentHash,
  };
}

async function tokeniseUserAgent(
  deps: IdentityDeps,
  account: Pick<StaffAccount, 'userId' | 'isSynthetic' | 'roleId'>,
  client: ClientInfo,
  subjectType: SubjectType = 'staff',
): Promise<string | null> {
  if (client.userAgent === null || account.roleId === null) return null;
  const { token } = await deps.vault.tokenise({
    subject: { type: subjectType, ref: account.userId },
    tokenClass: 'user_agent',
    value: Personal.of(client.userAgent.reveal().slice(0, USER_AGENT_LENGTH)),
    authority: clientAuthority(account, client),
  });
  return token;
}

const clientAuthority = (
  account: Pick<StaffAccount, 'userId' | 'isSynthetic' | 'roleId'>,
  client: ClientInfo,
): Authority =>
  ownAuthority(account, {
    actor: userRef(account.userId),
    correlationId: client.correlationId,
    isSynthetic: account.isSynthetic,
  });

/**
 * A try at an account that does not exist. The address is not kept, in any form: it belongs to
 * nobody here, and the vault holds values only for someone (request R-0012).
 */
async function logUnknown(deps: IdentityDeps, client: ClientInfo): Promise<void> {
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, (tx) =>
    writeAuthEvent(tx, newAuthEvent(nowOf(deps)), {
      type: 'login',
      userId: null,
      failure: 'AUTH.UNKNOWN_ACCOUNT',
      method: 'password_totp',
      correlationId: client.correlationId,
      isSynthetic: deps.isSynthetic,
    }),
  );
}

/** A browser's name is a header, so a caller chooses its length. */
const USER_AGENT_LENGTH = 256;

const decoys = new WeakMap<object, Promise<string>>();

/** Checked against when there is no account, so that a missing one takes as long as a real one. */
function decoyHash(deps: IdentityDeps): Promise<string> {
  let hash = decoys.get(deps.costs);
  if (hash === undefined) {
    hash = hashPassword('no such account has this password', deps.costs);
    decoys.set(deps.costs, hash);
  }
  return hash;
}
