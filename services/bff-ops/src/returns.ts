import { ORDER_RETURNS, type ContractResolver, type ReturnQueueItem } from '@kalakar/contracts';
import { operation, staffCaller, type Route } from './operation.js';

// Returns at the hub (decision 0103; F-14, DM-12 §09): the approved ones on their way back, each
// received with the inspection's answer, the claim confirmed or not. Nothing of the buyer but the order.
export const returnBackOut = (one: ReturnQueueItem) => {
  if (one.claim !== 'RET.DAMAGED_IN_TRANSIT' && one.claim !== 'RET.MISDESCRIBED') {
    throw new Error('Only damage in transit and misdescription are ever approved (F-14)');
  }
  return {
    request: one.request,
    order: one.order,
    piece: one.piece,
    claim: one.claim,
    requestedAt: one.requestedAt.toISOString(),
    decidedAt: one.decidedAt?.toISOString() ?? null,
    deliveredAt: one.deliveredAt.toISOString(),
    isSynthetic: one.isSynthetic,
  };
};

export function returnRoutes(contracts: ContractResolver): Route[] {
  const returns = () => contracts.resolve(ORDER_RETURNS);
  return [
    operation('returns', async (_input, _request, caller) => ({
      body: (await returns().queue(staffCaller(caller), 'to_receive')).map(returnBackOut),
    })),
    operation('receiveReturn', async (input, _request, caller) => {
      await returns().receive(staffCaller(caller), input);
      return { body: null };
    }),
  ];
}
