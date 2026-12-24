import type { StaffContract } from '@kalakar/contracts';
import { permissionSpec } from '@kalakar/permissions';
import { Personal } from '@kalakar/privacy';
import { operation, staffCaller, type Route } from './operation.js';

export function staffRoutes(staff: () => StaffContract): readonly Route[] {
  return [
    operation('staff', async (_input, _request, caller) => {
      const people = await staff().listStaff(staffCaller(caller));
      return {
        body: people.map(({ userRef, roles, status }) => ({ userRef, roles: [...roles], status })),
      };
    }),
    operation('roles', async (_input, _request, caller) => ({
      body: (await staff().listRoles(staffCaller(caller))).map(({ permissions, ...role }) => ({
        ...role,
        permissions: [...permissions],
        sensitivity: Object.fromEntries(
          permissions.map((key) => [key, permissionSpec(key).sensitivity]),
        ),
      })),
    })),
    operation('pendingInvitations', async (_input, _request, caller) => ({
      body: (await staff().pendingInvitations(staffCaller(caller))).map((invite) => ({
        ...invite,
        expiresAt: invite.expiresAt.toISOString(),
      })),
    })),
    // The two places a member of staff is shown somebody's value: one at a time, when they ask.
    operation('staffName', async ({ userRef }, _request, caller) => {
      const name = await staff().staffName(staffCaller(caller), userRef);
      return { body: { fullName: name?.reveal() ?? null } };
    }),
    operation('invitationEmail', async ({ invitationId }, _request, caller) => {
      const email = await staff().invitationEmail(staffCaller(caller), invitationId);
      return { body: { email: email?.reveal() ?? null } };
    }),
    operation('invite', async (input, _request, caller) => {
      const invite = await staff().invite(staffCaller(caller), {
        email: Personal.of(input.email),
        roleName: input.roleName,
      });
      return { body: { ...invite, expiresAt: invite.expiresAt.toISOString() } };
    }),
    operation('revokeInvitation', async ({ invitationId }, _request, caller) => {
      await staff().revokeInvitation(staffCaller(caller), invitationId);
      return { body: null };
    }),
    operation('suspend', async (input, _request, caller) => {
      await staff().suspend(staffCaller(caller), input);
      return { body: null };
    }),
    operation('reinstate', async ({ userRef }, _request, caller) => {
      await staff().reinstate(staffCaller(caller), userRef);
      return { body: null };
    }),
    operation('grantRole', async ({ approvalId, ...input }, _request, caller) => {
      await staff().grantRole(staffCaller(caller), {
        ...input,
        ...(approvalId === undefined ? {} : { approvalId }),
      });
      return { body: null };
    }),
    operation('revokeRole', async (input, _request, caller) => {
      await staff().revokeRole(staffCaller(caller), input);
      return { body: null };
    }),
  ];
}
