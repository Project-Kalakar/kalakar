import { HUB_DESK, LOGISTICS_DESK, STAFF, type KalakarModule } from '@kalakar/contracts';
import { opsBff } from './routes.js';

export const BFF_OPS: KalakarModule = {
  folder: 'services/bff-ops',
  auditActions: [],
  start({ contracts }) {
    return Promise.resolve({
      bffs: [opsBff(contracts)],
      health: [
        {
          name: 'bff-ops',
          check: () => {
            contracts.resolve(STAFF);
            contracts.resolve(HUB_DESK);
            contracts.resolve(LOGISTICS_DESK);
            return Promise.resolve();
          },
        },
      ],
    });
  },
};
