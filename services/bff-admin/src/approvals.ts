import type { ApprovalRequest, StaffContract } from '@kalakar/contracts';
import { operation, staffCaller, type Route } from './operation.js';

function row(approval: ApprovalRequest) {
  return {
    ...approval,
    requestedAt: approval.requestedAt.toISOString(),
    expiresAt: approval.expiresAt.toISOString(),
  };
}

export function approvalRoutes(staff: () => StaffContract): readonly Route[] {
  return [
    operation('pendingApprovals', async (_input, _request, caller) => ({
      body: (await staff().pendingApprovals(staffCaller(caller))).map(row),
    })),
    operation('ownApprovals', async (_input, _request, caller) => ({
      body: (await staff().ownApprovals(staffCaller(caller))).map((approval) => ({
        ...row(approval),
        state: approval.state,
      })),
    })),
    operation('requestSuperAdmin', async ({ userRef, justification }, _request, caller) => {
      const result = await staff().requestApproval(staffCaller(caller), {
        subjectRef: userRef,
        justification,
        permission: 'system.super_admin.grant',
      });
      return { body: { ...result, expiresAt: result.expiresAt.toISOString() } };
    }),
    operation('decideApproval', async ({ reasonCode, ...input }, _request, caller) => {
      await staff().decideApproval(staffCaller(caller), {
        ...input,
        ...(reasonCode === undefined ? {} : { reasonCode }),
      });
      return { body: null };
    }),
  ];
}
