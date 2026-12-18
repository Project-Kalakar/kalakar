import { STAFF, type Bff, type ContractResolver } from '@kalakar/contracts';
import { OPS_ACCESS_COOKIE, OPS_PREFIX, OPS_REFRESH_COOKIE } from '@kalakar/contracts/ops';
import { sessionRoutes, staffBff } from '@kalakar/staff-bff';
import { batchRoutes } from './batches.js';
import { floorRoutes } from './floor.js';
import { opsProblem } from './problems.js';
import { returnRoutes } from './returns.js';

/** `bff-ops` (task 2.17): the hub console's one door, with the staff sign-in every console has. */
export function opsBff(contracts: ContractResolver): Bff {
  const cookies = {
    access: OPS_ACCESS_COOKIE,
    refresh: OPS_REFRESH_COOKIE,
    prefix: OPS_PREFIX,
  };
  return staffBff({
    name: 'ops',
    accessCookie: OPS_ACCESS_COOKIE,
    routes: [
      ...sessionRoutes(() => contracts.resolve(STAFF), cookies, 'OPS.BAD_INPUT'),
      ...floorRoutes(contracts),
      ...batchRoutes(contracts),
      ...returnRoutes(contracts),
    ],
    marked: (browser) => browser.opsRequest === true,
    codes: { origin: 'OPS.ORIGIN_REFUSED', staff: 'OPS.STAFF_REQUIRED' },
    problemOf: opsProblem,
  });
}
