import { opsOperations } from '@kalakar/contracts/ops';
import { operationsOf } from '@kalakar/staff-bff';

export { staffCaller, type Route } from '@kalakar/staff-bff';

/** One operation of the hub console's contract. */
export const operation = operationsOf(opsOperations, 'OPS.BAD_INPUT');
