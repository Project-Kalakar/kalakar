import type { BffRequest, BffResponse } from '@kalakar/contracts';
import type { Caller } from '@kalakar/permissions';
import type { z } from 'zod';
import { problem } from './problems.js';

/** One call a console can make, as its contract declares it. */
export interface OperationDefinition {
  readonly method: string;
  readonly path: string;
  readonly input: z.ZodType;
  readonly output: z.ZodType;
  readonly public?: boolean | undefined;
}

export interface Route {
  readonly key: string;
  readonly isPublic: boolean;
  readonly run: (request: BffRequest, caller: Caller | null) => Promise<BffResponse>;
}

type Output<O> = { readonly body: O } | { readonly response: BffResponse };

/**
 * Makes the routes of one console's contract: each reads exactly what the operation says it takes,
 * and sends exactly what it says it gives, whatever the handler returned beside it.
 */
export function operationsOf<M extends Readonly<Record<string, OperationDefinition>>>(
  operations: M,
  badInput: string,
) {
  return <K extends keyof M & string>(
    id: K,
    handle: (
      input: z.infer<M[K]['input']>,
      request: BffRequest,
      caller: Caller | null,
    ) => Promise<Output<z.infer<M[K]['output']>>>,
  ): Route => {
    const definition = operations[id];
    if (definition === undefined) throw new Error(`no operation ${id}`);
    return {
      key: definition.method + ' ' + definition.path,
      isPublic: definition.public === true,
      async run(request, caller) {
        const result = definition.input.safeParse(
          definition.method === 'GET' ? null : (request.body ?? null),
        );
        if (!result.success) return problem(400, 'Check the request fields', { code: badInput });
        // The schema and the handler both come from the operation's key.
        const output = await handle(result.data as z.infer<M[K]['input']>, request, caller);
        if ('response' in output) return output.response;
        const body: unknown = definition.output.parse(output.body);
        return body === null ? { status: 204 } : { status: 200, body };
      },
    };
  };
}

export function staffCaller(caller: Caller | null): Caller {
  if (caller === null) throw new Error('Staff route called without a session');
  return caller;
}
