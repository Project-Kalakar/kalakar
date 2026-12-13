import { adminOperations } from '@kalakar/contracts/admin';
import { operationsOf } from '@kalakar/staff-bff';

export { staffCaller, type Route } from '@kalakar/staff-bff';

/** One operation of the admin console's contract. */
export const operation = operationsOf(adminOperations, 'ADMIN.BAD_INPUT');
