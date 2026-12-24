import { expect, it } from '@jest/globals';
import { ContractRegistry, STAFF, type BffRequest, type StaffContract } from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import { adminBff } from '../../src/routes.js';

it('labels exactly the permissions each role holds with their catalogue sensitivity', async () => {
  const registry = new ContractRegistry();
  const user = mint('user');
  const request: BffRequest = {
    method: 'GET',
    path: '/roles',
    body: null,
    query: {},
    correlationId: 'sample',
    caller: { accountKind: 'staff', actor: user.displayId, onBehalfOf: null, sessionId: user.id },
    browser: {
      adminRequest: true,
      fetchSite: 'same-origin',
      host: 'localhost:4318',
      origin: 'http://localhost:4318',
      cookie: undefined,
      ip: null,
      userAgent: null,
    },
  };
  const role = {
    name: 'ADMIN',
    description: 'Synthetic role',
    invitable: false,
    assignable: true,
  };
  const staff: Pick<StaffContract, 'listRoles'> = {
    listRoles: () =>
      Promise.resolve([
        { ...role, permissions: ['system.role.view', 'system.role.assign'] },
        { ...role, name: 'SUPER_ADMIN', permissions: ['system.super_admin.grant'] },
      ]),
  };
  registry.bind(STAFF, staff as StaffContract);
  const response = await adminBff(registry).handle(request);
  expect(response.status).toBe(200);
  expect(response.body).toEqual([
    {
      ...role,
      permissions: ['system.role.view', 'system.role.assign'],
      sensitivity: {
        'system.role.view': 'standard',
        'system.role.assign': 'step_up',
      },
    },
    {
      ...role,
      name: 'SUPER_ADMIN',
      permissions: ['system.super_admin.grant'],
      sensitivity: {
        'system.super_admin.grant': 'dual_control',
      },
    },
  ]);
});
