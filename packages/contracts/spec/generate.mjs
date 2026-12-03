import { readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import {
  ADMIN_ACCESS_COOKIE,
  ADMIN_PREFIX,
  ADMIN_REFRESH_COOKIE,
  ADMIN_REQUEST_HEADER,
  adminOperations,
  adminProblem,
} from '@kalakar/contracts/admin';
import { ALL_EVENTS, envelopeJsonSchema } from '@kalakar/events';

const json = /** @param {Record<string, unknown>} schema */ (schema) => ({
  'application/json': { schema },
});

const ref = /** @param {string} path */ (path) => ({ $ref: '#/' + path });

function openApi() {
  const correlation = { schema: { type: 'string' }, description: 'Request correlation ID.' };
  const cookies = {
    description: 'Session cookies set or expired in separate headers.',
    schema: { type: 'array', items: { type: 'string' } },
  };
  const problem = {
    description: 'Request refused',
    content: json(ref('components/schemas/Problem')),
  };
  const adminPaths = Object.fromEntries(
    Object.entries(adminOperations).map(([id, operation]) => {
      const input = z.toJSONSchema(operation.input, { io: 'input' });
      const output = z.toJSONSchema(operation.output);
      const post = operation.method === 'POST';
      const noOutput = output.type === 'null';
      const sessionCookie = ['signIn', 'refresh', 'signOut'].includes(id);
      const successful = {
        description: noOutput ? 'Completed' : 'Result',
        headers: {
          'X-Correlation-ID': correlation,
          ...(sessionCookie ? { 'Set-Cookie': cookies } : {}),
        },
        ...(noOutput ? {} : { content: json(output) }),
      };
      const security =
        id === 'refresh'
          ? [{ refreshCookie: [] }]
          : operation.public === true
            ? []
            : [{ accessCookie: [] }];
      return [
        ADMIN_PREFIX + operation.path,
        {
          [operation.method.toLowerCase()]: {
            operationId: id,
            security,
            ...(post
              ? {
                  parameters: [
                    {
                      in: 'header',
                      name: ADMIN_REQUEST_HEADER,
                      required: true,
                      schema: { const: '1', type: 'string' },
                    },
                  ],
                }
              : {}),
            ...(input.type === 'null'
              ? {}
              : { requestBody: { required: true, content: json(input) } }),
            responses: { [noOutput ? '204' : '200']: successful, default: problem },
          },
        },
      ];
    }),
  );
  const ready = {
    type: 'object',
    required: ['status', 'checks'],
    properties: {
      status: { enum: ['ok', 'failing'] },
      checks: { type: 'object', additionalProperties: { type: 'string' } },
    },
  };
  return {
    openapi: '3.1.2',
    info: { title: 'Kalakar HTTP API', version: '1.0.0' },
    paths: {
      '/health/live': {
        get: {
          operationId: 'liveness',
          responses: {
            200: {
              description: 'The host is up',
              content: json({
                type: 'object',
                required: ['status'],
                properties: { status: { const: 'ok' } },
              }),
            },
          },
        },
      },
      '/health/ready': {
        get: {
          operationId: 'readiness',
          responses: {
            200: { description: 'The host is ready', content: json(ready) },
            503: { description: 'A dependency is failing', content: json(ready) },
          },
        },
      },
      ...adminPaths,
    },
    components: {
      securitySchemes: {
        accessCookie: { type: 'apiKey', in: 'cookie', name: ADMIN_ACCESS_COOKIE },
        refreshCookie: { type: 'apiKey', in: 'cookie', name: ADMIN_REFRESH_COOKIE },
      },
      schemas: { Problem: z.toJSONSchema(adminProblem) },
    },
  };
}

function asyncApi() {
  const envelope = envelopeJsonSchema();
  const events = ALL_EVENTS.all();
  const topics = [...new Set(events.map(({ topic }) => topic))].sort();
  const channels = Object.fromEntries(
    topics.map((topic) => [
      topic,
      {
        address: topic,
        messages: Object.fromEntries(
          events
            .filter((event) => event.topic === topic)
            .map((event) => {
              const key = event.eventType + '_v' + String(event.eventVersion);
              return [key, ref('components/messages/' + key)];
            }),
        ),
      },
    ]),
  );
  const messages = Object.fromEntries(
    events.map((event) => {
      const key = event.eventType + '_v' + String(event.eventVersion);
      return [
        key,
        {
          name: key,
          contentType: 'application/json',
          correlationId: { location: '$message.payload#/correlation_id' },
          payload: {
            schemaFormat: 'application/schema+json;version=draft2020-12',
            schema: {
              ...envelope,
              properties: {
                ...envelope.properties,
                event_type: { const: event.eventType },
                event_version: { const: event.eventVersion },
                aggregate_type: { const: event.aggregateType },
                payload: event.jsonSchema(),
              },
            },
          },
        },
      ];
    }),
  );
  return {
    asyncapi: '3.0.0',
    info: { title: 'Kalakar published events', version: '1.0.0' },
    defaultContentType: 'application/json',
    channels,
    operations: Object.fromEntries(
      events.map((event) => {
        const key = event.eventType + '_v' + String(event.eventVersion);
        return [
          'publish' + key,
          {
            action: 'send',
            channel: ref('channels/' + event.topic),
            messages: [ref('channels/' + event.topic + '/messages/' + key)],
          },
        ];
      }),
    ),
    components: { messages },
  };
}

const documents = { 'openapi.json': openApi(), 'asyncapi.json': asyncApi() };
for (const [name, document] of Object.entries(documents)) {
  const path = new URL(name, import.meta.url);
  const generated = JSON.stringify(document, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (generated !== (await readFile(path, 'utf8'))) {
      process.stderr.write(
        name + ' differs from the implemented contract. Run pnpm contracts:generate.\n',
      );
      process.exitCode = 1;
    } else {
      process.stdout.write(name + ' matches the implemented contract.\n');
    }
  } else {
    await writeFile(path, generated);
  }
}
