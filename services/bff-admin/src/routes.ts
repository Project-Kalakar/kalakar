import { STAFF, type Bff, type ContractResolver } from '@kalakar/contracts';
import { ADMIN_ACCESS_COOKIE } from '@kalakar/contracts/admin';
import { Personal } from '@kalakar/privacy';
import { clientOf, sessionRoutes, staffBff, type Route } from '@kalakar/staff-bff';
import { COOKIES } from './cookies.js';
import { domainProblem } from './problems.js';
import { operation } from './operation.js';
import { staffRoutes } from './staff.js';
import { rightsRoutes } from './rights.js';
import { auditRoutes } from './audit.js';
import { approvalRoutes } from './approvals.js';
import { mediaRoutes } from './media.js';
import { artisanRoutes } from './artisan.js';
import { hubRoutes } from './hub.js';
import { inboxRoutes } from './inbox.js';
import { invoiceRoutes } from './invoices.js';
import { ledgerRoutes } from './ledger.js';
import { pricingRoutes } from './pricing.js';
import { pieceRoutes } from './piece.js';
import { provenanceRoutes } from './provenance.js';
import { catalogueRoutes } from './catalogue.js';
import { monitoring, deliveryMonitor, recoveryMonitor } from './monitoring.js';
import { overview } from './overview.js';
import { returnRoutes } from './returns.js';
import { orderRoutes } from './orders.js';

export function adminBff(contracts: ContractResolver): Bff {
  const staff = () => contracts.resolve(STAFF);
  const routes: Route[] = [
    ...sessionRoutes(staff, COOKIES, 'ADMIN.BAD_INPUT'),
    ...staffRoutes(staff),
    ...rightsRoutes(contracts),
    ...auditRoutes(contracts),
    ...approvalRoutes(staff),
    ...mediaRoutes(contracts),
    ...artisanRoutes(contracts),
    ...pieceRoutes(contracts),
    ...hubRoutes(contracts),
    ...ledgerRoutes(contracts),
    ...pricingRoutes(contracts),
    ...inboxRoutes(contracts),
    ...invoiceRoutes(contracts),
    ...provenanceRoutes(contracts),
    ...catalogueRoutes(contracts),
    ...orderRoutes(contracts),
    ...returnRoutes(contracts),
    overview(contracts),
    monitoring(contracts),
    deliveryMonitor(contracts),
    recoveryMonitor(contracts),
    operation('acceptInvitation', async (input, request) => ({
      body: await staff().acceptInvitation(
        {
          token: input.token,
          password: Personal.of(input.password),
          fullName: Personal.of(input.fullName),
        },
        clientOf(request),
      ),
    })),
    operation('completeEnrolment', async (input, request) => {
      await staff().completeEnrolment(
        {
          email: Personal.of(input.email),
          password: Personal.of(input.password),
          code: input.code,
          ...(input.newPassword === undefined
            ? {}
            : { newPassword: Personal.of(input.newPassword) }),
        },
        clientOf(request),
      );
      return { body: null };
    }),
  ];
  return staffBff({
    name: 'admin',
    accessCookie: ADMIN_ACCESS_COOKIE,
    routes,
    marked: (browser) => browser.adminRequest,
    codes: { origin: 'ADMIN.ORIGIN_REFUSED', staff: 'ADMIN.STAFF_REQUIRED' },
    problemOf: domainProblem,
  });
}
