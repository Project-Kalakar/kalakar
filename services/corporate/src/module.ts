import { GIFTING, VAULT, environment, type KalakarModule } from '@kalakar/contracts';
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
    if (environment(env) === 'production') return Promise.resolve({});
    const pool = createPool(databaseSettings(env, DATABASE));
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
