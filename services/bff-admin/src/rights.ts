import { PRIVACY_DESK, type ContractResolver } from '@kalakar/contracts';
import { fromDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import type { RightsRequest, Subject } from '@kalakar/privacy';
import { operation, staffCaller, type Route } from './operation.js';
import { problem } from '@kalakar/staff-bff';

function subjectOf(subject: Subject) {
  switch (subject.type) {
    case 'artisan':
      return { type: subject.type, ref: toDisplayId('artisan', subject.ref as Id<'artisan'>) };
    case 'buyer':
    case 'staff':
      return { type: subject.type, ref: toDisplayId('user', subject.ref as Id<'user'>) };
    case 'corporate_contact':
      return subject;
  }
}

function rightsRow(rights: RightsRequest) {
  return {
    ...rights,
    subject: subjectOf(rights.subject),
    receivedAt: rights.receivedAt.toISOString(),
    dueAt: rights.dueAt.toISOString(),
    scope: rights.scope.map((line) => ({
      ...line,
      executedAt: line.executedAt?.toISOString() ?? null,
    })),
  };
}

export function rightsRoutes(contracts: ContractResolver): readonly Route[] {
  const desk = () => contracts.resolve(PRIVACY_DESK);
  return [
    operation('rightsRequests', async (_input, _request, caller) => ({
      body: (await desk().openRequests(staffCaller(caller))).map(rightsRow),
    })),
    operation('lodgeRights', async (input, _request, caller) => {
      const receivedAt = new Date(input.receivedAt);
      const dueAt = new Date(input.dueAt);
      if (dueAt <= receivedAt)
        return { response: problem(422, 'The due time must follow receipt') };
      const ref = fromDisplayId(
        input.subject.type === 'artisan' ? 'artisan' : 'user',
        input.subject.ref,
      );
      const result = await desk().lodge(staffCaller(caller), {
        subject: { type: input.subject.type, ref },
        type: input.type,
        receivedAt,
        dueAt,
      });
      return { body: { ...result, alsoHeldAs: result.alsoHeldAs.map(subjectOf) } };
    }),
    operation('actOnRights', async (input, _request, caller) => {
      const actor = staffCaller(caller);
      const { requestRef } = input;
      switch (input.action) {
        case 'scope':
          await desk().assessScope(actor, requestRef);
          break;
        case 'approve':
          await desk().approve(actor, requestRef);
          break;
        case 'execute':
          await desk().execute(actor, requestRef);
          break;
        case 'complete':
          await desk().complete(actor, requestRef);
          break;
        case 'close':
          await desk().close(actor, {
            requestRef,
            outcome: input.outcome,
            reasonCode: input.reasonCode,
          });
          break;
      }
      return { body: null };
    }),
  ];
}
