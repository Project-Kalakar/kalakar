import type { BffRequest, BffResponse } from '@kalakar/contracts';
import {
  adminOperations,
  type AdminInput,
  type AdminOperation,
  type AdminOutput,
} from '@kalakar/contracts/admin';
import type { Caller } from '@kalakar/permissions';
import { problem } from './problems.js';

export interface Route {
  readonly key: string;
  readonly isPublic: boolean;
  readonly run: (request: BffRequest, caller: Caller | null) => Promise<BffResponse>;
}

type Output<K extends AdminOperation> =
  { readonly body: AdminOutput<K> } | { readonly response: BffResponse };

export function operation<K extends AdminOperation>(
  id: K,
  handle: (input: AdminInput<K>, request: BffRequest, caller: Caller | null) => Promise<Output<K>>,
): Route {
  const definition = adminOperations[id];
  return {
    key: definition.method + ' ' + definition.path,
    isPublic: definition.public === true,
    async run(request, caller) {
      const result = definition.input.safeParse(
        definition.method === 'GET' ? null : (request.body ?? null),
      );
      if (!result.success)
        return problem(400, 'Check the request fields', { code: 'ADMIN.BAD_INPUT' });
      // The schema and handler both come from the operation key.
      const output = await handle(result.data as AdminInput<K>, request, caller);
      if ('response' in output) return output.response;
      const body = definition.output.parse(output.body);
      return body === null ? { status: 204 } : { status: 200, body };
    },
  };
}

export function staffCaller(caller: Caller | null): Caller {
  if (caller === null) throw new Error('Staff route called without a session');
  return caller;
}
