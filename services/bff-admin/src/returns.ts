import { ORDER_RETURNS, type ContractResolver, type ReturnQueueItem } from '@kalakar/contracts';
import { operation, staffCaller, type Route } from './operation.js';

// Returns in the console (decision 0103; F-14, DM-12 §09): the asked ones, oldest first, each decided by
// a person with their reasons, which the buyer reads as the answer. Only a separate, authorised read can disclose a pending note.
export const returnOut = (one: ReturnQueueItem) => ({
  request: one.request,
  hasNote: one.hasNote ?? false,
  order: one.order,
  piece: one.piece,
  claim: one.claim,
  state: one.state,
  requestedAt: one.requestedAt.toISOString(),
  deliveredAt: one.deliveredAt.toISOString(),
  windowEndsAt: one.windowEndsAt.toISOString(),
  decidedAt: one.decidedAt?.toISOString() ?? null,
  reasoning: one.reasoning,
  approvable: one.approvable,
  isSynthetic: one.isSynthetic,
});

export function returnRoutes(contracts: ContractResolver): Route[] {
  const returns = () => contracts.resolve(ORDER_RETURNS);
  return [
    operation('returns', async (_input, _request, caller) => ({
      body: (await returns().queue(staffCaller(caller), 'to_decide')).map(returnOut),
    })),
    operation('returnNote', async (input, _request, caller) => {
      const note = await returns().readNote(staffCaller(caller), input.request);
      return { body: { note: note?.reveal() ?? null } };
    }),
    operation('decideReturn', async (input, _request, caller) => {
      await returns().decide(staffCaller(caller), input);
      return { body: null };
    }),
  ];
}
