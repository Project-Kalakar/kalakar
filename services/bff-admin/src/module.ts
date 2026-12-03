import { ACCESS_TOKENS, AUDIT_TRAIL, STAFF, type KalakarModule } from '@kalakar/contracts';
import { adminBff } from './routes.js';

export const BFF_ADMIN: KalakarModule = {
  folder: 'services/bff-admin',
  auditActions: [],
  start({ contracts }) {
    return Promise.resolve({
      bffs: [adminBff(contracts)],
      health: [
        {
          name: 'bff-admin',
          check: () => {
            contracts.resolve(STAFF);
            contracts.resolve(AUDIT_TRAIL);
            contracts.resolve(ACCESS_TOKENS);
            return Promise.resolve();
          },
        },
      ],
    });
  },
};
