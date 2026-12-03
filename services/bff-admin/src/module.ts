import {
  ACCESS_TOKENS,
  AUDIT_TRAIL,
  PRIVACY_DESK,
  STAFF,
  type KalakarModule,
} from '@kalakar/contracts';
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
            contracts.resolve(PRIVACY_DESK);
            contracts.resolve(ACCESS_TOKENS);
            return Promise.resolve();
          },
        },
      ],
    });
  },
};
