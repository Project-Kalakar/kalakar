import { writeAudit } from '@kalakar/audit';
import type { ClientInfo, Enrolment, PendingInvitation, StaffMember } from '@kalakar/contracts';
import { constraintOf, transaction, type Tx } from '@kalakar/db';
import { InvitationAccepted, MfaEnrolled, RoleGranted, UserRegistered } from '@kalakar/events';
import { newUuidV7, type Uuid } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { NotPermitted, type Authority, type Caller } from '@kalakar/permissions';
import type { Personal } from '@kalakar/privacy';
import { IdentityError } from '../domain/errors.js';
import { INVITATION_MS } from '../domain/limits.js';
import { hashPassword, verifyPassword } from '../domain/password.js';
import { beyond } from '../domain/roles.js';
import { hashToken, newSecretToken } from '../domain/tokens.js';
import { newTotpSecret, otpauthUri } from '../domain/totp.js';
import { newAuthEvent, writeAuthEvent } from './auth-log.js';
import { FORM, nowOf, SERVICE, TOPIC, type IdentityDeps } from './deps.js';
import { permissionsOf } from './evaluate.js';
import { toUserId, userRef, uuidOrNull } from './ids.js';
import { assignmentKey, loadRole, rolePermissions, type RoleRow } from './role-rows.js';
import {
  accountById,
  checkFactors,
  countFailure,
  findStaff,
  insertCredential,
  ownAuthority,
  refuseUnfitPassword,
  replaceCredential,
  revokeTokens,
  whereFrom,
} from './sign-in.js';

/**
 * Invites one named address to one role, for 48 hours, once (DM-02 §10). The role may hold nothing
 * the inviter does not. The link's secret is returned here and kept only as a hash.
 */
export async function invite(
  deps: IdentityDeps,
  authority: Authority,
  input: { readonly email: Personal; readonly roleName: string },
): Promise<{ readonly invitationId: string; readonly token: string; readonly expiresAt: Date }> {
  const inviter = actorId(authority);
  const role = await loadRole(deps.pool, input.roleName);
  if (role?.invitable !== true) throw new IdentityError('INVITE.ROLE_NOT_INVITABLE');
  const held = await permissionsOf(deps, inviter);
  if (beyond(held, await rolePermissions(deps.pool, role.roleId)).length > 0) {
    throw new IdentityError('ROLE.BEYOND_OWN_AUTHORITY');
  }
  const now = nowOf(deps);
  const code = await emailCode(deps, input.email);
  await refuseIfUser(deps, code);

  // The address belongs to the account it may become: one person, however often they are invited.
  const invitationId = newUuidV7(now);
  const { rows: earlier } = await deps.pool.query<{ invitation_id: Uuid }>(
    `SELECT invitation_id FROM app.invitation WHERE email_bidx_v1 = $1
      ORDER BY issued_at, invitation_id LIMIT 1`,
    [code],
  );
  const { token: emailToken } = await deps.vault.tokenise({
    subject: { type: 'staff', ref: earlier[0]?.invitation_id ?? invitationId },
    tokenClass: 'email',
    value: input.email,
    authority,
  });
  const { token, hash } = newSecretToken();
  const expiresAt = new Date(now.getTime() + INVITATION_MS);
  try {
    await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      await tx.query(
        `UPDATE app.invitation SET status = 'expired'
          WHERE email_bidx_v1 = $1 AND status = 'pending' AND expires_at <= $2`,
        [code, now],
      );
      await tx.query(
        `INSERT INTO app.invitation
           (invitation_id, email_token, email_bidx_v1, role_id, token_hash, invited_by, issued_at,
            expires_at, is_synthetic)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          invitationId,
          emailToken,
          code,
          role.roleId,
          hash,
          inviter,
          now,
          expiresAt,
          authority.context.isSynthetic,
        ],
      );
      await writeAudit(tx, FORM, {
        ...authority,
        serviceId: SERVICE,
        entityType: 'invitation',
        entityId: invitationId,
        action: 'issued',
        change: {
          kind: 'create',
          after: {
            email_token: emailToken,
            role_name: role.name,
            expires_at: expiresAt.toISOString(),
          },
        },
      });
    });
  } catch (error) {
    if (constraintOf(error) === 'invitation_one_pending_uq') {
      throw new IdentityError('INVITE.NOT_USABLE', 'one is already pending');
    }
    throw error;
  }
  return { invitationId, token, expiresAt };
}

export async function pendingInvitations(
  deps: IdentityDeps,
  authority: Authority,
): Promise<readonly PendingInvitation[]> {
  const { rows } = await deps.pool.query<{
    invitation_id: string;
    role_name: string;
    expires_at: Date;
  }>(
    `SELECT i.invitation_id, r.role_name, i.expires_at
       FROM app.invitation i JOIN app.role r USING (role_id)
      WHERE i.invited_by = $1 AND i.status = 'pending' AND i.expires_at > $2
      ORDER BY i.expires_at, i.invitation_id`,
    [actorId(authority), nowOf(deps)],
  );
  return rows.map((row) => ({
    invitationId: row.invitation_id,
    roleName: row.role_name,
    expiresAt: row.expires_at,
  }));
}

/** Read one at a time, on purpose: the vault has no bulk read, and each is a row in its log. */
export async function staffName(
  deps: IdentityDeps,
  caller: Caller,
  ref: string,
): Promise<Personal | null> {
  const target = toUserId(ref);
  const { rows } =
    target === null
      ? { rows: [] }
      : await deps.pool.query<{ full_name_token: string | null }>(
          `SELECT full_name_token FROM app.user_account WHERE user_id = $1 AND user_kind = 'staff'`,
          [target],
        );
  const [row] = rows;
  if (row === undefined) throw new IdentityError('USER.UNKNOWN');
  return readBack(deps, caller, row.full_name_token, 'Tell staff accounts apart');
}

/** Whom one of the caller's own pending invitations is for. */
export async function invitationEmail(
  deps: IdentityDeps,
  authority: Authority,
  caller: Caller,
  invitationId: string,
): Promise<Personal | null> {
  const { rows } = await deps.pool.query<{ email_token: string | null }>(
    `SELECT email_token FROM app.invitation
      WHERE invitation_id = $1 AND invited_by = $2 AND status = 'pending' AND expires_at > $3`,
    [uuidOrNull(invitationId), actorId(authority), nowOf(deps)],
  );
  const [row] = rows;
  if (row === undefined) throw new IdentityError('INVITE.NOT_USABLE');
  return readBack(deps, caller, row.email_token, 'Tell pending invitations apart');
}

async function readBack(
  deps: IdentityDeps,
  caller: Caller,
  token: string | null,
  purpose: string,
): Promise<Personal | null> {
  if (token === null) return null;
  const read = await deps.vault.detokenise({ token, purpose, caller });
  if (read.kind === 'value') return read.value;
  if (read.kind === 'withheld_erased') return null;
  // The vault asks SVC-01 again and has the last word: the session may have ended in between.
  throw new NotPermitted(
    read.reason === 'PRIVACY.NO_STEP_UP'
      ? { kind: 'step_up_required', factor: 'totp' }
      : { kind: 'deny', reason: 'ACCESS.NOT_HELD' },
  );
}

export async function revokeInvitation(
  deps: IdentityDeps,
  authority: Authority,
  invitationId: string,
): Promise<void> {
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const { rowCount } = await tx.query(
      `UPDATE app.invitation
          SET status = 'revoked', revoked_at = $2, status_reason_code = 'INVITE.REVOKED'
        WHERE invitation_id = $1 AND status = 'pending'`,
      [uuidOrNull(invitationId), nowOf(deps)],
    );
    if (rowCount !== 1) throw new IdentityError('INVITE.NOT_USABLE');
    await writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType: 'invitation',
      entityId: invitationId,
      action: 'revoked',
      change: { kind: 'update', before: { status: 'pending' }, after: { status: 'revoked' } },
    });
  });
}

/**
 * Takes up an invitation: the account, its password, its role and its authenticator are made
 * together. The account is `pending_activation`, so the role grants nothing until the authenticator
 * has been shown to work (D-17). Opening the link again before that gives a new authenticator secret,
 * to the person who knows the password they set.
 */
export async function acceptInvitation(
  deps: IdentityDeps,
  input: { readonly token: string; readonly password: Personal; readonly fullName: Personal },
  client: ClientInfo,
): Promise<Enrolment> {
  const invitation = await readInvitation(deps, input.token);
  const now = nowOf(deps);
  if (invitation === null || invitation.expiresAt <= now) {
    throw new IdentityError('INVITE.NOT_USABLE');
  }
  if (invitation.status === 'accepted') return again(deps, invitation, input.password, client);
  if (invitation.status !== 'pending') throw new IdentityError('INVITE.NOT_USABLE');
  await refuseUnfitPassword(deps, null, input.password);
  const role = await loadRole(deps.pool, invitation.roleName);
  // The role may have been retired, or the inviter suspended, since.
  if (role === null || !role.invitable || !invitation.inviterActive) {
    throw new IdentityError('INVITE.NOT_USABLE');
  }
  const { userId } = invitation;
  const account = { userId, isSynthetic: invitation.isSynthetic, roleId: role.roleId };
  const authority = ownAuthority(account, contextFor(account, client));
  const { token: fullNameToken } = await deps.vault.tokenise({
    subject: { type: 'staff', ref: userId },
    tokenClass: 'full_name',
    value: input.fullName,
    authority,
  });
  const from = await whereFrom(deps, account, client);
  const hash = await hashPassword(input.password.reveal(), deps.costs);
  const enrolment = await newEnrolment(deps, now);
  const granted = await rolePermissions(deps.pool, role.roleId);
  try {
    await transaction(deps.pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
      const { rowCount } = await tx.query(
        `SELECT 1 FROM app.invitation
          WHERE invitation_id = $1 AND status = 'pending' FOR UPDATE`,
        [invitation.invitationId],
      );
      if (rowCount !== 1) throw new IdentityError('INVITE.NOT_USABLE');
      await insertStaff(tx, {
        userId,
        emailToken: invitation.emailToken,
        emailCode: invitation.emailCode,
        fullNameToken,
        isSynthetic: invitation.isSynthetic,
        now,
      });
      await insertCredential(tx, deps, userId, hash, now, false);
      await insertEnrolment(tx, userId, enrolment);
      await tx.query(
        `UPDATE app.invitation
            SET status = 'accepted', accepted_by = $2, accepted_at = $3, accepted_ip_token = $4
          WHERE invitation_id = $1`,
        [invitation.invitationId, userId, now, from.ipToken],
      );
      const assignmentId = await insertAssignment(tx, {
        userId,
        role,
        assignedBy: invitation.invitedBy,
        isSynthetic: invitation.isSynthetic,
        now,
      });
      await writeAuthEvent(tx, newAuthEvent(now), {
        type: 'invitation_accept',
        userId,
        ipToken: from.ipToken,
        userAgentHash: from.userAgentHash,
        correlationId: client.correlationId,
        isSynthetic: invitation.isSynthetic,
      });
      await registered(tx, authority, {
        userId,
        emailToken: invitation.emailToken,
        fullNameToken,
      });
      await writeOutbox(
        tx,
        FORM,
        TOPIC,
        InvitationAccepted.create({
          aggregateId: userRef(userId),
          context: authority.context,
          payload: {
            invitation_id: invitation.invitationId,
            invited_by: userRef(invitation.invitedBy),
            accepted_by: userRef(userId),
            role_id: role.roleId,
            role_name: role.name,
            ip_token: from.ipToken,
          },
        }),
      );
      await writeAudit(tx, FORM, {
        ...authority,
        serviceId: SERVICE,
        entityType: 'invitation',
        entityId: invitation.invitationId,
        action: 'accepted',
        change: {
          kind: 'update',
          before: { status: 'pending', accepted_by_id: null },
          after: { status: 'accepted', accepted_by_id: userRef(userId) },
        },
      });
      await roleGranted(tx, authority, {
        userId,
        role,
        assignmentId,
        assignedBy: invitation.invitedBy,
        before: [],
        after: granted,
      });
      await enrolmentStarted(tx, authority, enrolment.enrolmentId);
    });
  } catch (error) {
    await deps.secrets.remove(enrolment.reference);
    if (
      constraintOf(error) === 'user_account_pk' ||
      constraintOf(error) === 'user_account_email_bidx_uq'
    ) {
      throw new IdentityError('INVITE.ALREADY_A_USER');
    }
    throw error;
  }
  return { userRef: userRef(userId), otpauthUri: otpauthUri(enrolment.secret, userRef(userId)) };
}

/**
 * Proves the authenticator works, with the password, and makes the account active (D-17). Wrong tries
 * count and lock exactly as at sign-in.
 */
export async function completeEnrolment(
  deps: IdentityDeps,
  input: {
    readonly email: Personal;
    readonly password: Personal;
    readonly code: string;
    readonly newPassword?: Personal;
  },
  client: ClientInfo,
): Promise<void> {
  const account = await findStaff(deps, input.email, 'pending');
  if (account?.secretRef === undefined || account.secretRef === null) {
    throw new IdentityError('AUTH.REFUSED');
  }
  const passwordRight = await verifyPassword(input.password.reveal(), account.passwordHash);
  const secret = await deps.secrets.get(account.secretRef);
  let nextHash: string | null = null;
  if (account.mustChange) {
    // A password someone else has seen opens nothing: it is changed in the same step.
    if (input.newPassword === undefined) throw new IdentityError('AUTH.WEAK_PASSWORD', 'new one');
    await refuseUnfitPassword(deps, account.userId, input.newPassword);
    nextHash = await hashPassword(input.newPassword.reveal(), deps.costs);
  }
  const from = await whereFrom(deps, account, client);
  const done = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const now = nowOf(deps);
    const failed = await checkFactors(tx, account, {
      now,
      passwordRight,
      secret,
      code: input.code,
      status: 'pending_activation',
    });
    const event = newAuthEvent(now);
    const base = {
      userId: account.userId,
      ipToken: from.ipToken,
      userAgentHash: from.userAgentHash,
      correlationId: client.correlationId,
      isSynthetic: account.isSynthetic,
    };
    if (failed !== null) {
      await writeAuthEvent(tx, event, { ...base, type: 'mfa_enrol', failure: failed.reason });
      if (failed.lockedNow) {
        await writeAuthEvent(tx, newAuthEvent(now), { ...base, type: 'account_lock' });
      }
      return false;
    }
    const authority = ownAuthority(account, contextFor(account, client));
    await tx.query(
      `UPDATE app.mfa_enrolment SET status = 'active', enrolled_at = $2 WHERE enrolment_id = $1`,
      [account.enrolmentId, now],
    );
    await tx.query(
      `UPDATE app.user_account SET status = 'active', failed_attempt_count = 0, locked_until = NULL
        WHERE user_id = $1`,
      [account.userId],
    );
    if (nextHash !== null) await replaceCredential(tx, deps, account, nextHash, now);
    await writeAuthEvent(tx, event, { ...base, type: 'mfa_enrol' });
    await writeOutbox(
      tx,
      FORM,
      TOPIC,
      MfaEnrolled.create({
        aggregateId: userRef(account.userId),
        context: authority.context,
        payload: { user_id: account.userId, factor_kind: 'totp', label: ENROLMENT_LABEL },
      }),
    );
    await writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType: 'mfa_enrolment',
      entityId: account.enrolmentId ?? '',
      action: 'activated',
      change: { kind: 'update', before: { status: 'pending' }, after: { status: 'active' } },
    });
    await writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType: 'user_account',
      entityId: userRef(account.userId),
      action: 'activated',
      change: {
        kind: 'update',
        before: { status: 'pending_activation' },
        after: { status: 'active' },
      },
    });
    return true;
  });
  if (!done) throw new IdentityError('AUTH.REFUSED');
}

/**
 * Makes the first SUPER_ADMIN (DM-02 §15): nobody exists to invite them. Run once, on the server; it
 * refuses while there is one. The password given is changed when the authenticator is enrolled.
 */
export async function createFirstAdmin(
  deps: IdentityDeps,
  input: {
    readonly email: Personal;
    readonly fullName: Personal;
    readonly password: Personal;
  },
  correlationId: string,
): Promise<Enrolment> {
  const { rows } = await deps.pool.query(`SELECT 1 FROM app.super_admin_floor`);
  if (rows.length > 0) throw new IdentityError('BOOTSTRAP.ALREADY_DONE');
  const role = await loadRole(deps.pool, 'SUPER_ADMIN');
  if (role === null) throw new IdentityError('SEED.MISSING', 'SUPER_ADMIN');
  await refuseUnfitPassword(deps, null, input.password);
  const now = nowOf(deps);
  const code = await emailCode(deps, input.email);
  await refuseIfUser(deps, code);
  const userId = newUuidV7(now);
  const account = { userId, isSynthetic: deps.isSynthetic, roleId: role.roleId };
  const client: ClientInfo = { ip: null, userAgent: null, correlationId };
  const authority = ownAuthority(account, contextFor(account, client));
  const subject = { type: 'staff' as const, ref: userId };
  const { token: emailToken } = await deps.vault.tokenise({
    subject,
    tokenClass: 'email',
    value: input.email,
    authority,
  });
  const { token: fullNameToken } = await deps.vault.tokenise({
    subject,
    tokenClass: 'full_name',
    value: input.fullName,
    authority,
  });
  const hash = await hashPassword(input.password.reveal(), deps.costs);
  const enrolment = await newEnrolment(deps, now);
  const granted = await rolePermissions(deps.pool, role.roleId);
  try {
    await transaction(deps.pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
      const { rowCount } = await tx.query(`SELECT 1 FROM app.super_admin_floor`);
      if (rowCount !== 0) throw new IdentityError('BOOTSTRAP.ALREADY_DONE');
      await insertStaff(tx, {
        userId,
        emailToken,
        emailCode: code,
        fullNameToken,
        isSynthetic: deps.isSynthetic,
        now,
      });
      await insertCredential(tx, deps, userId, hash, now, true);
      await insertEnrolment(tx, userId, enrolment);
      const assignmentId = await insertAssignment(tx, {
        userId,
        role,
        assignedBy: null,
        isSynthetic: deps.isSynthetic,
        now,
      });
      await registered(tx, authority, { userId, emailToken, fullNameToken });
      await roleGranted(tx, authority, {
        userId,
        role,
        assignmentId,
        assignedBy: null,
        before: [],
        after: granted,
      });
      await enrolmentStarted(tx, authority, enrolment.enrolmentId);
    });
  } catch (error) {
    await deps.secrets.remove(enrolment.reference);
    throw error;
  }
  return { userRef: userRef(userId), otpauthUri: otpauthUri(enrolment.secret, userRef(userId)) };
}

export async function listStaff(deps: IdentityDeps): Promise<readonly StaffMember[]> {
  const { rows } = await deps.pool.query<{
    display_id: string;
    status: StaffMember['status'];
    email_token: string | null;
    full_name_token: string | null;
    registered_at: Date;
    last_login_at: Date | null;
    roles: string[];
  }>(
    `SELECT u.display_id, u.status, u.email_token, u.full_name_token, u.registered_at,
            u.last_login_at,
            coalesce(array_agg(r.role_name ORDER BY r.role_name)
                       FILTER (WHERE r.role_name IS NOT NULL), '{}') AS roles
       FROM app.user_account u
       LEFT JOIN app.role_assignment a ON a.user_id = u.user_id AND a.status = 'active'
       LEFT JOIN app.role r ON r.role_id = a.role_id
      WHERE u.user_kind = 'staff'
      GROUP BY u.user_id ORDER BY u.registered_at, u.user_id`,
  );
  return rows.map((row) => ({
    userRef: row.display_id,
    status: row.status,
    emailToken: row.email_token,
    fullNameToken: row.full_name_token,
    roles: row.roles,
    registeredAt: row.registered_at,
    lastLoginAt: row.last_login_at,
  }));
}

/**
 * Suspends an account and ends its sessions in the same transaction, so access stops at the next
 * call (DM-02 §02). Nobody suspends themselves, or an account that may do what they may not.
 */
export async function suspend(
  deps: IdentityDeps,
  authority: Authority,
  input: { readonly userRef: string; readonly reasonCode: string },
): Promise<void> {
  const target = toUserId(input.userRef);
  if (target === null) throw new IdentityError('USER.UNKNOWN');
  await refuseStronger(deps, authority, target);
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const now = nowOf(deps);
    await setStatus(tx, authority, target, ['active'], 'suspended', input.reasonCode, 'suspended');
    const { rows } = await tx.query<{ session_id: string }>(
      `UPDATE app.session SET status = 'revoked', status_reason_code = 'AUTH.SUSPENDED',
              ended_at = $2, elevated_until = NULL, elevation_factor = NULL
        WHERE user_id = $1 AND status = 'active' RETURNING session_id`,
      [target, now],
    );
    for (const row of rows) await revokeTokens(tx, row.session_id, 'AUTH.SUSPENDED');
  });
}

export async function reinstate(
  deps: IdentityDeps,
  authority: Authority,
  ref: string,
): Promise<void> {
  const target = toUserId(ref);
  if (target === null) throw new IdentityError('USER.UNKNOWN');
  await refuseStronger(deps, authority, target);
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, (tx) =>
    setStatus(tx, authority, target, ['suspended'], 'active', null, 'reinstated'),
  );
}

async function refuseStronger(
  deps: IdentityDeps,
  authority: Authority,
  target: string,
): Promise<void> {
  const actor = actorId(authority);
  if (actor === target) throw new IdentityError('USER.SELF');
  const [own, theirs] = await Promise.all([
    permissionsOf(deps, actor),
    permissionsOf(deps, target),
  ]);
  if (beyond(own, [...theirs]).length > 0) throw new IdentityError('ROLE.BEYOND_OWN_AUTHORITY');
}

async function setStatus(
  tx: Tx,
  authority: Authority,
  userId: string,
  from: readonly string[],
  to: string,
  reason: string | null,
  action: string,
): Promise<void> {
  const { rows } = await tx.query<{ status: string }>(
    `SELECT status FROM app.user_account
      WHERE user_id = $1 AND user_kind = 'staff' FOR UPDATE`,
    [userId],
  );
  const [row] = rows;
  if (row === undefined) throw new IdentityError('USER.UNKNOWN');
  if (!from.includes(row.status)) throw new IdentityError('USER.WRONG_STATE', row.status);
  await tx.query(
    `UPDATE app.user_account SET status = $2, status_reason_code = $3 WHERE user_id = $1`,
    [userId, to, reason],
  );
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'user_account',
    entityId: userRef(userId),
    action,
    change: { kind: 'update', before: { status: row.status }, after: { status: to } },
  });
}

const ENROLMENT_LABEL = 'Authenticator';

interface NewEnrolment {
  readonly enrolmentId: string;
  readonly reference: string;
  readonly secret: string;
}

/** The secret goes to the secret store before the row that names it: never the other way round. */
async function newEnrolment(deps: IdentityDeps, now: Date): Promise<NewEnrolment> {
  const enrolmentId = newUuidV7(now);
  const secret = newTotpSecret();
  return { enrolmentId, secret, reference: await deps.secrets.put(enrolmentId, secret) };
}

async function insertEnrolment(tx: Tx, userId: string, enrolment: NewEnrolment): Promise<void> {
  await tx.query(
    `INSERT INTO app.mfa_enrolment (enrolment_id, user_id, factor_kind, label, totp_secret_ref)
     VALUES ($1, $2, 'totp', $3, $4)`,
    [enrolment.enrolmentId, userId, ENROLMENT_LABEL, enrolment.reference],
  );
}

async function enrolmentStarted(tx: Tx, authority: Authority, enrolmentId: string): Promise<void> {
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'mfa_enrolment',
    entityId: enrolmentId,
    action: 'started',
    change: { kind: 'create', after: { factor_kind: 'totp', status: 'pending' } },
  });
}

/** A fresh authenticator secret for someone who opened their link again before finishing. */
async function again(
  deps: IdentityDeps,
  invitation: Invitation,
  password: Personal,
  client: ClientInfo,
): Promise<Enrolment> {
  const account = await accountById(deps, invitation.userId, 'pending');
  if (account?.status !== 'pending_activation') throw new IdentityError('INVITE.NOT_USABLE');
  const right = await verifyPassword(password.reveal(), account.passwordHash);
  const now = nowOf(deps);
  const enrolment = right ? await newEnrolment(deps, now) : null;
  const old = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const { rows } = await tx.query<{ locked_until: Date | null; status: string }>(
      `SELECT locked_until, status FROM app.user_account WHERE user_id = $1 FOR UPDATE`,
      [account.userId],
    );
    const locked = rows[0]?.locked_until ?? null;
    const open = rows[0]?.status === 'pending_activation' && (locked === null || locked <= now);
    if (!open || enrolment === null) {
      if (open) {
        await countFailure(tx, account.userId, now);
      }
      return null;
    }
    const authority = ownAuthority(account, contextFor(account, client));
    const { rows: revoked } = await tx.query<{ enrolment_id: string; totp_secret_ref: string }>(
      `UPDATE app.mfa_enrolment
          SET status = 'revoked', status_reason_code = 'AUTH.REPLACED', enrolled_at = $2
        WHERE user_id = $1 AND status = 'pending'
        RETURNING enrolment_id, totp_secret_ref`,
      [account.userId, now],
    );
    for (const row of revoked) {
      await writeAudit(tx, FORM, {
        ...authority,
        serviceId: SERVICE,
        entityType: 'mfa_enrolment',
        entityId: row.enrolment_id,
        action: 'revoked',
        change: { kind: 'update', before: { status: 'pending' }, after: { status: 'revoked' } },
      });
    }
    await insertEnrolment(tx, account.userId, enrolment);
    await enrolmentStarted(tx, authority, enrolment.enrolmentId);
    return revoked.map((row) => row.totp_secret_ref);
  });
  if (old === null || enrolment === null) {
    if (enrolment !== null) await deps.secrets.remove(enrolment.reference);
    throw new IdentityError('INVITE.NOT_USABLE');
  }
  for (const reference of old) await deps.secrets.remove(reference);
  const ref = userRef(account.userId);
  return { userRef: ref, otpauthUri: otpauthUri(enrolment.secret, ref) };
}

interface Invitation {
  readonly invitationId: string;
  /** The account it becomes: the first invitation this address ever had. */
  readonly userId: Uuid;
  readonly emailToken: string;
  readonly emailCode: Buffer;
  readonly roleName: string;
  readonly invitedBy: string;
  readonly inviterActive: boolean;
  readonly status: string;
  readonly expiresAt: Date;
  readonly isSynthetic: boolean;
}

async function readInvitation(deps: IdentityDeps, token: string): Promise<Invitation | null> {
  const { rows } = await deps.pool.query<{
    invitation_id: Uuid;
    email_token: string;
    email_bidx_v1: Buffer;
    role_name: string;
    invited_by: string;
    inviter_status: string;
    status: string;
    expires_at: Date;
    is_synthetic: boolean;
    first_id: Uuid;
  }>(
    `SELECT i.invitation_id, i.email_token, i.email_bidx_v1, r.role_name, i.invited_by,
            u.status AS inviter_status, i.status, i.expires_at, i.is_synthetic,
            (SELECT f.invitation_id FROM app.invitation f
              WHERE f.email_bidx_v1 = i.email_bidx_v1
              ORDER BY f.issued_at, f.invitation_id LIMIT 1) AS first_id
       FROM app.invitation i
       JOIN app.role r USING (role_id)
       JOIN app.user_account u ON u.user_id = i.invited_by
      WHERE i.token_hash = $1`,
    [hashToken(token)],
  );
  const [row] = rows;
  return row === undefined
    ? null
    : {
        invitationId: row.invitation_id,
        userId: row.first_id,
        emailToken: row.email_token,
        emailCode: row.email_bidx_v1,
        roleName: row.role_name,
        invitedBy: row.invited_by,
        inviterActive: row.inviter_status === 'active',
        status: row.status,
        expiresAt: row.expires_at,
        isSynthetic: row.is_synthetic,
      };
}

async function insertStaff(
  tx: Tx,
  given: {
    readonly userId: string;
    readonly emailToken: string;
    readonly emailCode: Buffer;
    readonly fullNameToken: string;
    readonly isSynthetic: boolean;
    readonly now: Date;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO app.user_account
       (user_id, display_id, user_kind, email_token, email_bidx_v1, full_name_token, status,
        registered_at, is_synthetic)
     VALUES ($1, $2, 'staff', $3, $4, $5, 'pending_activation', $6, $7)`,
    [
      given.userId,
      userRef(given.userId),
      given.emailToken,
      given.emailCode,
      given.fullNameToken,
      given.now,
      given.isSynthetic,
    ],
  );
}

export async function insertAssignment(
  tx: Tx,
  given: {
    readonly userId: string;
    readonly role: RoleRow;
    readonly assignedBy: string | null;
    readonly isSynthetic: boolean;
    readonly now: Date;
  },
): Promise<string> {
  const assignmentId = newUuidV7(given.now);
  await tx.query(
    `INSERT INTO app.role_assignment
       (assignment_id, user_id, role_id, is_system_principal, max_sensitivity, assigned_by,
        assigned_at, is_synthetic)
     SELECT $1, $2, r.role_id, false, r.max_sensitivity, $4, $5, $6
       FROM app.role r WHERE r.role_id = $3`,
    [assignmentId, given.userId, given.role.roleId, given.assignedBy, given.now, given.isSynthetic],
  );
  return assignmentId;
}

async function registered(
  tx: Tx,
  authority: Authority,
  given: {
    readonly userId: Uuid;
    readonly emailToken: string;
    readonly fullNameToken: string;
  },
): Promise<void> {
  await writeOutbox(
    tx,
    FORM,
    TOPIC,
    UserRegistered.create({
      aggregateId: userRef(given.userId),
      context: authority.context,
      payload: {
        user_id: given.userId,
        user_kind: 'staff',
        email_token: given.emailToken,
        phone_token: null,
        full_name_token: given.fullNameToken,
      },
    }),
  );
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'user_account',
    entityId: userRef(given.userId),
    action: 'registered',
    change: {
      kind: 'create',
      after: {
        user_kind: 'staff',
        status: 'pending_activation',
        email_token: given.emailToken,
        full_name_token: given.fullNameToken,
      },
    },
  });
}

export async function roleGranted(
  tx: Tx,
  authority: Authority,
  given: {
    readonly userId: Uuid;
    readonly role: RoleRow;
    readonly assignmentId: string;
    readonly assignedBy: string | null;
    readonly before: readonly string[];
    readonly after: readonly string[];
  },
): Promise<void> {
  await writeOutbox(
    tx,
    FORM,
    TOPIC,
    RoleGranted.create({
      aggregateId: userRef(given.userId),
      context: authority.context,
      payload: {
        user_id: given.userId,
        role_id: given.role.roleId,
        role_name: given.role.name,
        assignment_id: given.assignmentId,
        scopes: [],
        permissions_before: [...given.before].sort(),
        permissions_after: [...given.after].sort(),
      },
    }),
  );
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'role_assignment',
    entityId: assignmentKey(given.userId, given.role.name),
    action: 'granted',
    change: {
      kind: 'update',
      before: { status: 'none', permission_count: given.before.length.toString() },
      after: { status: 'active', permission_count: given.after.length.toString() },
    },
  });
}

async function emailCode(deps: IdentityDeps, email: Personal): Promise<Buffer> {
  try {
    return await deps.vault.blindIndex('email', email);
  } catch (error) {
    if ((error as { code?: unknown }).code === 'PRIVACY.BAD_VALUE') {
      throw new IdentityError('INVITE.BAD_EMAIL');
    }
    throw error;
  }
}

async function refuseIfUser(deps: IdentityDeps, code: Buffer): Promise<void> {
  const { rowCount } = await deps.pool.query(
    `SELECT 1 FROM app.user_account WHERE email_bidx_v1 = $1`,
    [code],
  );
  if (rowCount !== 0) throw new IdentityError('INVITE.ALREADY_A_USER');
}

export function actorId(authority: Authority): string {
  const id = toUserId(authority.context.actor);
  if (id === null) throw new IdentityError('USER.UNKNOWN');
  return id;
}

const contextFor = (
  account: { readonly userId: string; readonly isSynthetic: boolean },
  client: ClientInfo,
): Authority['context'] => ({
  actor: userRef(account.userId),
  correlationId: client.correlationId,
  isSynthetic: account.isSynthetic,
});
