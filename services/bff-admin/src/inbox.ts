import { NOTIFICATION_INBOX, type ContractResolver, type InboxPage } from '@kalakar/contracts';
import { operation, staffCaller, type Route } from './operation.js';

// The in-app centre (task 2.39): what SVC-15 has told the signed-in member of staff.
const pageOut = (page: InboxPage) => ({
  ...page,
  items: page.items.map((item) => ({
    ...item,
    createdAt: item.createdAt.toISOString(),
    readAt: item.readAt === null ? null : item.readAt.toISOString(),
  })),
});

export function inboxRoutes(contracts: ContractResolver): Route[] {
  const centre = () => contracts.resolve(NOTIFICATION_INBOX);
  return [
    operation('inbox', async ({ before, limit }, _request, caller) => ({
      body: pageOut(
        await centre().inbox(staffCaller(caller), {
          ...(before === undefined ? {} : { before }),
          ...(limit === undefined ? {} : { limit }),
        }),
      ),
    })),
    operation('markRead', async ({ notification }, _request, caller) => {
      await centre().markRead(staffCaller(caller), notification);
      return { body: null };
    }),
  ];
}
