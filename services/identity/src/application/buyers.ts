import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { writeAudit } from '@kalakar/audit';
import type {
  BuyerProfile,
  BuyerSession,
  ClientInfo,
  GoogleStart,
  TokenPair,
} from '@kalakar/contracts';
import { constraintOf, transaction, type Tx } from '@kalakar/db';
import { UserRegistered } from '@kalakar/events';
import { newUuidV7, type Uuid } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import type { Authority, Caller } from '@kalakar/permissions';
import type { Personal } from '@kalakar/privacy';
import { IdentityError } from '../domain/errors.js';
import { BUYER_SESSION_MS, GOOGLE_START_MS } from '../domain/limits.js';
import type { GoogleClaims, GoogleProvider } from '../infrastructure/google.js';
import { insertAssignment, roleGranted } from './accounts.js';
import { newAuthEvent, writeAuthEvent } from './auth-log.js';
import { FORM, nowOf, SERVICE, TOPIC, type IdentityDeps } from './deps.js';
import { liveSession } from './evaluate.js';
import { userRef } from './ids.js';
import { loadRole, rolePermissions } from './role-rows.js';
import {
  issueRefresh,
  ownAuthority,
  pair,
  refreshLapse,
  roleToActUnder,
  whereFrom,
} from './sign-in.js';

export interface BuyerDeps extends IdentityDeps {
  /** Null in production without a Google client: buyer sign-in is then refused by name. */
  readonly google: GoogleProvider | null;
}

/** What the browser keeps while it is away at Google. Only the browser holds it, HttpOnly. */
interface Pending {
  readonly state: string;
  readonly nonce: string;
  readonly verifier: string;
  readonly returnTo: string;
  readonly startedAt: number;
}

const random = () => randomBytes(32).toString('base64url');
const SECRET = /^[A-Za-z0-9_-]{43}$/;

/** A path on the buyer site, and nothing that a browser could read as another site. */
export function safeReturn(given: string): string {
  return /^\/(?![/\\])[A-Za-z0-9\-._~/?=&%]{0,300}$/.test(given) && !given.includes('/..')
    ? given
    : '/';
}

function providerOf(deps: BuyerDeps): GoogleProvider {
  if (deps.google === null) throw new IdentityError('AUTH.GOOGLE_NOT_CONFIGURED');
  return deps.google;
}

/** Begins a sign-in: a fresh state, nonce and PKCE verifier, kept by the browser alone. */
// Async so that a refusal, too, is a rejected promise.
// eslint-disable-next-line @typescript-eslint/require-await
export async function googleStart(deps: BuyerDeps, returnTo: string): Promise<GoogleStart> {
  const google = providerOf(deps);
  const now = nowOf(deps);
  const pending: Pending = {
    state: random(),
    nonce: random(),
    verifier: random(),
    returnTo: safeReturn(returnTo),
    startedAt: now.getTime(),
  };
  const challenge = createHash('sha256').update(pending.verifier, 'ascii').digest('base64url');
  return {
    url: google.authorizeUrl({ state: pending.state, nonce: pending.nonce, challenge }),
    cookie: Buffer.from(JSON.stringify(pending), 'utf8').toString('base64url'),
    cookieExpiresAt: new Date(now.getTime() + GOOGLE_START_MS),
  };
}

function readPending(cookie: string, state: string, now: Date): Pending {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cookie, 'base64url').toString('utf8'));
  } catch {
    throw new IdentityError('AUTH.GOOGLE_STATE');
  }
  const p = parsed as Partial<Record<keyof Pending, unknown>>;
  const fine =
    typeof parsed === 'object' &&
    parsed !== null &&
    typeof p.state === 'string' &&
    SECRET.test(p.state) &&
    typeof p.nonce === 'string' &&
    SECRET.test(p.nonce) &&
    typeof p.verifier === 'string' &&
    SECRET.test(p.verifier) &&
    typeof p.returnTo === 'string' &&
    typeof p.startedAt === 'number';
  if (!fine) throw new IdentityError('AUTH.GOOGLE_STATE');
  const pending = parsed as Pending;
  const age = now.getTime() - pending.startedAt;
  // The answer must be to this browser's own request (RFC 6749 §10.12), and recent.
  const given = Buffer.from(state, 'utf8');
  const kept = Buffer.from(pending.state, 'utf8');
  if (given.length !== kept.length || !timingSafeEqual(given, kept)) {
    throw new IdentityError('AUTH.GOOGLE_STATE');
  }
  if (age < 0 || age > GOOGLE_START_MS) throw new IdentityError('AUTH.GOOGLE_STATE');
  return { ...pending, returnTo: safeReturn(pending.returnTo) };
}

/**
 * Google's answer: the code traded and its ID token checked, then the buyer found by their Google
 * ID, or by the address Google has verified, or made (DM-02 §03), and a session begun.
 */
export async function googleFinish(
  deps: BuyerDeps,
  input: { readonly code: string; readonly state: string; readonly cookie: string },
  client: ClientInfo,
): Promise<{ readonly pair: TokenPair; readonly returnTo: string }> {
  const google = providerOf(deps);
  const pending = readPending(input.cookie, input.state, nowOf(deps));
  const claims = await google.exchange({
    code: input.code,
    verifier: pending.verifier,
    nonce: pending.nonce,
  });
  if (!claims.emailVerified) throw new IdentityError('AUTH.EMAIL_NOT_VERIFIED');
  const isSynthetic = deps.isSynthetic || google.kind === 'stand-in';
  const userId = await buyerFor(deps, claims, client, isSynthetic);
  await recordName(deps, userId, claims.name, client);
  return { pair: await beginSession(deps, userId, client), returnTo: pending.returnTo };
}

/**
 * The name Google gives, kept for a buyer who has none yet (decision 0101): one who signed up
 * before the `profile` scope was asked, or whose Google account had no name then. A name already
 * kept is not replaced: a changed name at Google is not followed.
 */
async function recordName(
  deps: BuyerDeps,
  userId: Uuid,
  name: Personal | null,
  client: ClientInfo,
): Promise<void> {
  if (name === null) return;
  const { rows } = await deps.pool.query<{ is_synthetic: boolean }>(
    `SELECT is_synthetic FROM app.user_account
      WHERE user_id = $1 AND user_kind = 'buyer' AND status = 'active'
        AND full_name_token IS NULL`,
    [userId],
  );
  const [account] = rows;
  if (account === undefined) return;
  const authority = await buyerAuthority(deps, userId, account.is_synthetic, client);
  const { token } = await deps.vault.tokenise({
    subject: { type: 'buyer', ref: userId },
    tokenClass: 'full_name',
    value: name,
    authority,
  });
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const { rowCount } = await tx.query(
      `UPDATE app.user_account SET full_name_token = $2
        WHERE user_id = $1 AND full_name_token IS NULL`,
      [userId, token],
    );
    // A sign-in beside this one kept a name first: theirs stands.
    if (rowCount !== 1) return;
    await writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType: 'user_account',
      entityId: userRef(userId),
      action: 'name_recorded',
      change: {
        kind: 'update',
        before: { full_name_token: null },
        after: { full_name_token: token },
      },
    });
  });
}

/** The buyer this Google account is, made if there is none. A race with itself meets its result. */
async function buyerFor(
  deps: BuyerDeps,
  claims: GoogleClaims,
  client: ClientInfo,
  isSynthetic: boolean,
): Promise<Uuid> {
  for (let attempt = 0; ; attempt += 1) {
    const found = await findBuyer(deps, claims, client);
    if (found !== null) return found;
    try {
      return await registerBuyer(deps, claims, client, isSynthetic);
    } catch (error) {
      const constraint = constraintOf(error);
      const raced =
        constraint === 'oauth_identity_subject_uq' || constraint === 'user_account_email_bidx_uq';
      if (!raced || attempt > 0) throw error;
    }
  }
}

async function emailCodeOf(deps: IdentityDeps, email: Personal): Promise<Buffer> {
  try {
    return await deps.vault.blindIndex('email', email);
  } catch (error) {
    if ((error as { code?: unknown }).code === 'PRIVACY.BAD_VALUE') {
      throw new IdentityError('AUTH.GOOGLE_REFUSED');
    }
    throw error;
  }
}

async function findBuyer(
  deps: BuyerDeps,
  claims: GoogleClaims,
  client: ClientInfo,
): Promise<Uuid | null> {
  const { rows: linked } = await deps.pool.query<{ user_id: Uuid; user_kind: string }>(
    `SELECT u.user_id, u.user_kind FROM app.oauth_identity o JOIN app.user_account u USING (user_id)
      WHERE o.provider = 'google' AND o.subject = $1`,
    [claims.subject],
  );
  const [byGoogle] = linked;
  if (byGoogle !== undefined) {
    if (byGoogle.user_kind !== 'buyer') throw new IdentityError('AUTH.NOT_A_BUYER');
    return byGoogle.user_id;
  }
  const code = await emailCodeOf(deps, claims.email);
  const { rows } = await deps.pool.query<{
    user_id: Uuid;
    user_kind: string;
    is_synthetic: boolean;
    linked: boolean;
  }>(
    `SELECT u.user_id, u.user_kind, u.is_synthetic,
            EXISTS (SELECT 1 FROM app.oauth_identity o
                     WHERE o.user_id = u.user_id AND o.provider = 'google') AS linked
       FROM app.user_account u WHERE u.email_bidx_v1 = $1`,
    [code],
  );
  const [byEmail] = rows;
  if (byEmail === undefined) return null;
  // Google is for buyers only (D-19): a member of staff's address never opens a session this way.
  if (byEmail.user_kind !== 'buyer') throw new IdentityError('AUTH.NOT_A_BUYER');
  // Another Google account already holds this buyer: an address passed on is not a person.
  if (byEmail.linked) throw new IdentityError('AUTH.GOOGLE_ACCOUNT_DIFFERS');
  await link(deps, byEmail, claims, client);
  return byEmail.user_id;
}

async function buyerAuthority(
  deps: IdentityDeps,
  userId: Uuid,
  isSynthetic: boolean,
  client: ClientInfo,
): Promise<Authority> {
  const roleId = await roleToActUnder(deps, userId);
  return ownAuthority(
    { userId, isSynthetic, roleId },
    { actor: userRef(userId), correlationId: client.correlationId, isSynthetic },
  );
}

/** A buyer who has an account without Google takes it up with the address Google verified. */
async function link(
  deps: BuyerDeps,
  buyer: { readonly user_id: Uuid; readonly is_synthetic: boolean },
  claims: GoogleClaims,
  client: ClientInfo,
): Promise<void> {
  const authority = await buyerAuthority(deps, buyer.user_id, buyer.is_synthetic, client);
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    await insertLink(tx, authority, buyer.user_id, claims.subject, nowOf(deps));
  });
}

async function insertLink(
  tx: Tx,
  authority: Authority,
  userId: Uuid,
  subject: string,
  now: Date,
): Promise<void> {
  const linkId = newUuidV7(now);
  await tx.query(
    `INSERT INTO app.oauth_identity (oauth_identity_id, user_id, provider, subject, linked_at)
     VALUES ($1, $2, 'google', $3, $4)`,
    [linkId, userId, subject, now],
  );
  // Google's ID for a person is not personal on its own, but it is not needed in the record either.
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'oauth_identity',
    entityId: linkId,
    action: 'linked',
    change: { kind: 'create', after: { provider: 'google', user_id: userId } },
  });
}

/** A new buyer: the address as a vault token, the BUYER role, and Google's link, in one go. */
async function registerBuyer(
  deps: BuyerDeps,
  claims: GoogleClaims,
  client: ClientInfo,
  isSynthetic: boolean,
): Promise<Uuid> {
  const role = await loadRole(deps.pool, 'BUYER');
  if (role === null) throw new IdentityError('SEED.MISSING', 'BUYER');
  const now = nowOf(deps);
  const userId = newUuidV7(now);
  const authority = ownAuthority(
    { userId, isSynthetic, roleId: role.roleId },
    { actor: userRef(userId), correlationId: client.correlationId, isSynthetic },
  );
  const bidx = await emailCodeOf(deps, claims.email);
  const { token: emailToken } = await deps.vault.tokenise({
    subject: { type: 'buyer', ref: userId },
    tokenClass: 'email',
    value: claims.email,
    authority,
  });
  const nameToken =
    claims.name === null
      ? null
      : (
          await deps.vault.tokenise({
            subject: { type: 'buyer', ref: userId },
            tokenClass: 'full_name',
            value: claims.name,
            authority,
          })
        ).token;
  const granted = await rolePermissions(deps.pool, role.roleId);
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    await tx.query(
      `INSERT INTO app.user_account
         (user_id, display_id, user_kind, email_token, email_bidx_v1, full_name_token, status,
          registered_at, is_synthetic)
       VALUES ($1, $2, 'buyer', $3, $4, $5, 'active', $6, $7)`,
      [userId, userRef(userId), emailToken, bidx, nameToken, now, isSynthetic],
    );
    const assignmentId = await insertAssignment(tx, {
      userId,
      role,
      assignedBy: null,
      isSynthetic,
      now,
    });
    await writeOutbox(
      tx,
      FORM,
      TOPIC,
      UserRegistered.create({
        aggregateId: userRef(userId),
        context: authority.context,
        payload: {
          user_id: userId,
          user_kind: 'buyer',
          email_token: emailToken,
          phone_token: null,
          full_name_token: nameToken,
        },
      }),
    );
    await writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType: 'user_account',
      entityId: userRef(userId),
      action: 'registered',
      change: {
        kind: 'create',
        after: {
          user_kind: 'buyer',
          status: 'active',
          email_token: emailToken,
          full_name_token: nameToken,
        },
      },
    });
    await roleGranted(tx, authority, {
      userId,
      role,
      assignmentId,
      assignedBy: null,
      before: [],
      after: granted,
    });
    await insertLink(tx, authority, userId, claims.subject, now);
  });
  return userId;
}

/** A session on the buyer site: 90 days at most, its refresh token 30 days unused (0050). */
async function beginSession(deps: BuyerDeps, userId: Uuid, client: ClientInfo): Promise<TokenPair> {
  const { rows } = await deps.pool.query<{ status: string; is_synthetic: boolean }>(
    `SELECT status, is_synthetic FROM app.user_account WHERE user_id = $1`,
    [userId],
  );
  const [account] = rows;
  // A buyer suspended or closed is refused here as at any other door.
  if (account?.status !== 'active') throw new IdentityError('AUTH.REFUSED');
  const roleId = await roleToActUnder(deps, userId);
  const from = await whereFrom(
    deps,
    { userId, isSynthetic: account.is_synthetic, roleId },
    client,
    'buyer',
  );
  const result = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const now = nowOf(deps);
    const { rows: known } = await tx.query(
      `SELECT 1 FROM app.session WHERE user_id = $1 AND user_agent_hash = $2 LIMIT 1`,
      [userId, from.userAgentHash],
    );
    const sessionId = newUuidV7(now);
    const expires = new Date(now.getTime() + BUYER_SESSION_MS);
    await tx.query(
      `INSERT INTO app.session
         (session_id, user_id, client_kind, auth_method, ip_token, user_agent_hash, started_at,
          last_seen_at, absolute_expiry, is_synthetic)
       VALUES ($1, $2, 'web', 'google_oauth', $3, $4, $5, $5, $6, $7)`,
      [sessionId, userId, from.ipToken, from.userAgentHash, now, expires, account.is_synthetic],
    );
    const refreshExpires = refreshLapse('buyer', now, expires);
    const refreshToken = await issueRefresh(tx, {
      familyId: newUuidV7(now),
      generation: 1,
      sessionId,
      now,
      expires: refreshExpires,
    });
    await tx.query(`UPDATE app.user_account SET last_login_at = $2 WHERE user_id = $1`, [
      userId,
      now,
    ]);
    await writeAuthEvent(tx, newAuthEvent(now), {
      type: 'login',
      userId,
      method: 'google_oauth',
      sessionId,
      ipToken: from.ipToken,
      userAgentHash: from.userAgentHash,
      isNewDevice: known.length === 0,
      correlationId: client.correlationId,
      isSynthetic: account.is_synthetic,
    });
    return { sessionId, refreshToken, expires, refreshExpires, now };
  });
  return pair(deps, userId, result, from.userAgentToken);
}

/** The signed-in buyer, or `AUTH.SESSION_OVER`. */
export async function buyerSession(deps: IdentityDeps, caller: Caller): Promise<BuyerSession> {
  const session = await liveSession(deps, caller);
  if (session === 'over' || session === 'not_active' || session.accountKind !== 'buyer') {
    throw new IdentityError('AUTH.SESSION_OVER');
  }
  return {
    userRef: session.actor,
    isSynthetic: session.isSynthetic,
    sessionExpiresAt: session.expiresAt,
  };
}

/** Why the buyer's own values are read: kept in the vault's log, so no personal value in it. */
const SHOWN_TO_THEMSELVES = 'shown to the buyer on their own pages';

/**
 * The buyer's own name and address, each read through the vault as their own (decision 0101): the
 * vault checks the caller is the person the token belongs to. Not a value, not shown.
 */
export async function buyerProfile(deps: IdentityDeps, caller: Caller): Promise<BuyerProfile> {
  const session = await liveSession(deps, caller);
  if (session === 'over' || session === 'not_active' || session.accountKind !== 'buyer') {
    throw new IdentityError('AUTH.SESSION_OVER');
  }
  const { rows } = await deps.pool.query<{
    email_token: string | null;
    full_name_token: string | null;
  }>(`SELECT email_token, full_name_token FROM app.user_account WHERE user_id = $1`, [
    session.userId,
  ]);
  const own = async (token: string | null | undefined): Promise<Personal | null> => {
    if (token === null || token === undefined) return null;
    const read = await deps.vault.readOwn({ token, purpose: SHOWN_TO_THEMSELVES, caller });
    return read.kind === 'value' ? read.value : null;
  };
  const [row] = rows;
  const [name, email] = await Promise.all([own(row?.full_name_token), own(row?.email_token)]);
  return { name, email };
}
