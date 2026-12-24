import {
  MEDIA_DESK,
  ORDER_RETURNS,
  PAYOUT_ENGINE,
  STAFF,
  type ContractResolver,
} from '@kalakar/contracts';
import { operation, staffCaller } from './operation.js';

// Omit unauthorised desks altogether. A source outage must never look like an empty queue.
async function read<T>(load: () => Promise<T>) {
  try {
    return await load();
  } catch {
    return null;
  }
}

export function overview(contracts: ContractResolver) {
  return operation('overview', async (_input, _request, person) => {
    const caller = staffCaller(person);
    const staff = contracts.resolve(STAFF);
    const session = await staff.consoleSession(caller);
    const { permissions, isSynthetic } = session;
    const at = new Date();
    const [approvals, media, payouts, returns] = await Promise.all([
      session.mayApprove
        ? read(async () => {
            const [inbox, own] = await Promise.all([
              staff.pendingApprovals(caller),
              staff.ownApprovals(caller),
            ]);
            return {
              waiting: inbox.length,
              ready: own.filter((item) => item.state === 'approved' && item.expiresAt > at).length,
            };
          })
        : undefined,
      permissions.includes('media.review')
        ? read(async () => {
            const { waiting, own } = await contracts.resolve(MEDIA_DESK).reviewCounts(caller);
            return { waiting, own };
          })
        : undefined,
      permissions.includes('payout.view')
        ? read(async () => {
            const due = await contracts.resolve(PAYOUT_ENGINE).dueSoon(caller);
            return { due: due.length, overdue: due.filter((item) => item.overdue).length };
          })
        : undefined,
      permissions.includes('order.view')
        ? read(async () => {
            const queue = await contracts.resolve(ORDER_RETURNS).queue(caller, 'to_decide');
            return queue.filter((item) => item.isSynthetic === isSynthetic).length;
          })
        : undefined,
    ]);
    return {
      body: {
        at: at.toISOString(),
        synthetic: isSynthetic,
        ...(approvals === undefined ? {} : { approvals }),
        ...(media === undefined ? {} : { media }),
        ...(payouts === undefined ? {} : { payouts }),
        ...(returns === undefined ? {} : { returns }),
      },
    };
  });
}
