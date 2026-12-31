import { ORDER_REGISTER, type ContractResolver } from '@kalakar/contracts';
import { operation, staffCaller, type Route } from './operation.js';

export function orderRoutes(contracts: ContractResolver): Route[] {
  const orders = () => contracts.resolve(ORDER_REGISTER);
  return [
    operation('orderRegister', async (input, _request, caller) => ({
      body: await orders().page(staffCaller(caller), input),
    })),
    operation('registeredOrder', async (input, _request, caller) => ({
      body: await orders().read(staffCaller(caller), input),
    })),
  ];
}
