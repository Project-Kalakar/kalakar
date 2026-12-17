import type { AccessTokenVerifier, BuyerAuthContract, StaffContract } from '@kalakar/contracts';
import {
  authorise,
  guarded,
  isPermission,
  permissionSpec,
  type AccessContract,
} from '@kalakar/permissions';
import {
  acceptInvitation,
  actorId,
  completeEnrolment,
  invitationEmail,
  invite,
  listStaff,
  pendingInvitations,
  reinstate,
  revokeInvitation,
  staffName,
  suspend,
} from './accounts.js';
import { buyerProfile, buyerSession, googleFinish, googleStart, type BuyerDeps } from './buyers.js';
import { decideApproval, ownApprovals, pendingApprovals, requestApproval } from './approvals.js';
import { IdentityError } from '../domain/errors.js';
import { nowOf, type IdentityDeps } from './deps.js';
import { evaluate, liveSession, permissionsOf } from './evaluate.js';
import { staffRoles } from './role-rows.js';
import { grantRole, revokeRole } from './roles.js';
import { standInCode } from '../infrastructure/google.js';
import { changePassword, refresh, signIn, signOut, stepUp } from './sign-in.js';

export function accessContract(deps: IdentityDeps): AccessContract {
  return { evaluate: (request) => evaluate(deps, request) };
}

/** Everything staff do, each guarded by its permission or by what only the person knows. */
export function staffContract(deps: IdentityDeps): StaffContract {
  const contract = accessContract(deps);
  const access = () => contract;
  return {
    async consoleSession(caller) {
      const session = await liveSession(deps, caller);
      if (session === 'over' || session === 'not_active' || session.accountKind !== 'staff') {
        throw new IdentityError('AUTH.SESSION_OVER');
      }
      const held = [...(await permissionsOf(deps, session.userId))].filter(isPermission);
      const elevated = session.elevatedUntil;
      return {
        userRef: session.actor,
        isSynthetic: session.isSynthetic,
        elevatedUntil: elevated !== null && elevated > nowOf(deps) ? elevated : null,
        sessionExpiresAt: session.expiresAt,
        permissions: held.sort(),
        mayApprove: held.some((key) => permissionSpec(key).sensitivity === 'dual_control'),
      };
    },
    invite: guarded(access, 'system.user.invite', (authority, input) =>
      invite(deps, authority, input),
    ),
    revokeInvitation: guarded(access, 'system.user.invite', (authority, id) =>
      revokeInvitation(deps, authority, id),
    ),
    acceptInvitation: (input, client) => acceptInvitation(deps, input, client),
    completeEnrolment: (input, client) => completeEnrolment(deps, input, client),
    signIn: (input, client) => signIn(deps, input, client),
    refresh: (token, client) => refresh(deps, token, client),
    signOut: (caller) => signOut(deps, caller),
    stepUp: (caller, input) => stepUp(deps, caller, input),
    changePassword: (caller, input) => changePassword(deps, caller, input),
    async listStaff(caller) {
      await authorise(contract, { caller, permission: 'system.role.view' });
      return listStaff(deps);
    },
    async listRoles(caller) {
      const authority = await authorise(contract, { caller, permission: 'system.role.view' });
      return staffRoles(deps.pool, await permissionsOf(deps, actorId(authority)));
    },
    async pendingInvitations(caller) {
      const authority = await authorise(contract, { caller, permission: 'system.user.invite' });
      return pendingInvitations(deps, authority);
    },
    async staffName(caller, ref) {
      await authorise(contract, { caller, permission: 'system.role.view' });
      await authorise(contract, { caller, permission: 'privacy.token.detokenize' });
      return staffName(deps, caller, ref);
    },
    async invitationEmail(caller, invitationId) {
      const authority = await authorise(contract, { caller, permission: 'system.user.invite' });
      await authorise(contract, { caller, permission: 'privacy.token.detokenize' });
      return invitationEmail(deps, authority, caller, invitationId);
    },
    suspend: guarded(access, 'system.user.suspend', (authority, input) =>
      suspend(deps, authority, input),
    ),
    reinstate: guarded(access, 'system.user.suspend', (authority, ref) =>
      reinstate(deps, authority, ref),
    ),
    grantRole: (caller, input) => grantRole(deps, contract, caller, input),
    revokeRole: guarded(access, 'system.role.assign', (authority, input) =>
      revokeRole(deps, authority, input),
    ),
    requestApproval: (caller, input) => requestApproval(deps, contract, caller, input),
    pendingApprovals: (caller) => pendingApprovals(deps, caller),
    ownApprovals: (caller) => ownApprovals(deps, caller),
    decideApproval: (caller, input) => decideApproval(deps, contract, caller, input),
  };
}

/** The buyer site's sign-in, with Google (decision 0091). */
export function buyerAuthContract(deps: BuyerDeps): BuyerAuthContract {
  return {
    googleStart: (returnTo) => googleStart(deps, returnTo),
    googleFinish: (input, client) => googleFinish(deps, input, client),
    standInCode({ email, name }) {
      if (deps.google?.kind !== 'stand-in') throw new IdentityError('AUTH.STAND_IN_ONLY');
      return standInCode(email, name);
    },
    refresh: (token, client) => refresh(deps, token, client, 'buyer'),
    signOut: (caller) => signOut(deps, caller),
    session: (caller) => buyerSession(deps, caller),
    profile: (caller) => buyerProfile(deps, caller),
  };
}

/** A bearer token is a caller only while its session and account are live (DM-02 §02). */
export function tokenVerifier(deps: IdentityDeps): AccessTokenVerifier {
  return {
    async verify(token) {
      const claims = await deps.tokens.verify(token, nowOf(deps));
      if (claims === null) return null;
      const session = await liveSession(deps, claims);
      if (session === 'over' || session === 'not_active') return null;
      return {
        actor: claims.actor,
        onBehalfOf: claims.onBehalfOf,
        sessionId: claims.sessionId,
        userAgentToken: claims.userAgentToken,
        accountKind: session.accountKind,
      };
    },
  };
}
