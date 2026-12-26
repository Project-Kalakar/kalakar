import {
  FIRST_DELIVERY,
  TEMPLATE_WRITING,
  NOTIFICATION_REGISTER,
  NOTIFICATION_INBOX,
  type ContractResolver,
  type InboxPage,
} from '@kalakar/contracts';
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
  const register = () => contracts.resolve(NOTIFICATION_REGISTER);
  const first = () => contracts.resolve(FIRST_DELIVERY);
  const writing = () => contracts.resolve(TEMPLATE_WRITING);
  return [
    operation('templateOptions', async (input, _request, caller) => ({
      body: await writing().options(staffCaller(caller), input),
    })),
    operation('requestTemplate', async (input, _request, caller) => {
      const { requestId, expiresAt } = await writing().request(staffCaller(caller), input);
      return { body: { requestId, expiresAt: expiresAt.toISOString() } };
    }),
    operation('previewTemplate', async (input, _request, caller) => ({
      body: await writing().preview(staffCaller(caller), input),
    })),
    operation('approveTemplate', async (input, _request, caller) => {
      await writing().approve(staffCaller(caller), input);
      return { body: null };
    }),
    operation('activateTemplate', async (input, _request, caller) => {
      await writing().activate(staffCaller(caller), input);
      return { body: null };
    }),
    operation('firstDeliveryChoices', async (_input, _request, caller) => ({
      body: await first().choices(staffCaller(caller)),
    })),
    operation('requestFirstDelivery', async (input, _request, caller) => {
      const { requestId, expiresAt } = await first().request(staffCaller(caller), input);
      return { body: { requestId, expiresAt: expiresAt.toISOString() } };
    }),
    operation('activateFirstDelivery', async (input, _request, caller) => {
      await first().activate(staffCaller(caller), input);
      return { body: null };
    }),
    operation('notificationTemplates', async (input, _request, caller) => ({
      body: await register().templates(staffCaller(caller), input),
    })),
    operation('deliveryRules', async (input, _request, caller) => ({
      body: await register().rules(staffCaller(caller), input),
    })),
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
