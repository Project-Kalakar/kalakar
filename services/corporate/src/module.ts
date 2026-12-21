import { authorise } from '@kalakar/permissions';
import { pipeline } from './pipeline.js';
import {
  ACCESS,
  PIPELINE,
  GIFTING,
  VAULT,
  environment,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import { vaultClient } from '@kalakar/privacy';
import { DATABASE, FORM, SERVICE, receive } from './receive.js';

export const CORPORATE: KalakarModule = {
  folder: 'services/corporate',
  auditActions: [
    {
      entityType: 'gifting_enquiry',
      serviceId: SERVICE,
      entityIdPattern: '^req_[0-7][0-9A-HJKMNP-TV-Z]{25}$',
      action: 'received',
      changeKind: 'create',
      retentionClass: 'standard',
      description: 'Record a website enquiry with permission to reply',
    },
  ],
  start({ env, contracts, provide }) {
    const pool =
      environment(env) === 'production' ? null : createPool(databaseSettings(env, DATABASE));
    provide(PIPELINE, {
      async read(caller) {
        const { context } = await authorise(contracts.resolve(ACCESS), {
          caller,
          permission: 'corporate.lead.manage',
        });
        return pool === null || !context.isSynthetic ? null : pipeline(pool, context.isSynthetic);
      },
    });
    if (pool === null) return Promise.resolve({});
    const vault = vaultClient(SERVICE, () => contracts.resolve(VAULT));
    provide(GIFTING, {
      receive: (form, correlationId) => receive(pool, vault, form, correlationId, new Date()),
    });
    return Promise.resolve({
      outboxes: [postgresSource({ service: 'corporate', pool, form: FORM })],
      health: [
        {
          name: 'corporate',
          check: async () => {
            await pool.query('SELECT request_id FROM app.gifting_enquiry LIMIT 0');
          },
        },
      ],
      stop: () => pool.end(),
    });
  },
};
