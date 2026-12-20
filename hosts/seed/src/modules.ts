import type { KalakarModule } from '@kalakar/contracts';
import { ARTISAN } from '@kalakar/svc-artisan';
import { AVAILABILITY_MODULE } from '@kalakar/svc-availability';
import { ENG_ORDER } from '@kalakar/eng-order';
import { ENG_PAYOUT } from '@kalakar/eng-payout';
import { ENG_PRICING } from '@kalakar/eng-pricing';
import { ENG_PROMISE } from '@kalakar/eng-promise';
import { BFF_ADMIN } from '@kalakar/svc-bff-admin';
import { BFF_BUYER } from '@kalakar/svc-bff-buyer';
import { BFF_OPS } from '@kalakar/svc-bff-ops';
import { CORPORATE } from '@kalakar/svc-corporate';
import { CATALOGUE } from '@kalakar/svc-catalogue';
import { AUDIT } from '@kalakar/svc-audit';
import { HUB_OPS } from '@kalakar/svc-hub-ops';
import { IDENTITY } from '@kalakar/svc-identity';
import { LEDGER } from '@kalakar/svc-ledger';
import { LOGISTICS } from '@kalakar/svc-logistics';
import { MEDIA } from '@kalakar/svc-media';
import { NOTIFICATION } from '@kalakar/svc-notification';
import { ORDER_MODULE } from '@kalakar/svc-order';
import { PAYMENT } from '@kalakar/svc-payment';
import { PIECE } from '@kalakar/svc-piece';
import { PRIVACY_VAULT } from '@kalakar/svc-privacy-vault';
import { PROVENANCE } from '@kalakar/svc-provenance';
import { SEARCH_MODULE } from '@kalakar/svc-search';

/**
 * Every built service and engine, in the order they start. A test checks that a service or engine
 * folder with code is listed here. The gateway is not a module: it is the host's HTTP edge.
 */
export const MODULES: readonly KalakarModule[] = [
  PRIVACY_VAULT,
  IDENTITY,
  AUDIT,
  ARTISAN,
  MEDIA,
  PIECE,
  PROVENANCE,
  CATALOGUE,
  CORPORATE,
  SEARCH_MODULE,
  LOGISTICS,
  HUB_OPS,
  AVAILABILITY_MODULE,
  ORDER_MODULE,
  PAYMENT,
  LEDGER,
  ENG_ORDER,
  ENG_PAYOUT,
  ENG_PRICING,
  ENG_PROMISE,
  NOTIFICATION,
  BFF_ADMIN,
  BFF_BUYER,
  BFF_OPS,
];
