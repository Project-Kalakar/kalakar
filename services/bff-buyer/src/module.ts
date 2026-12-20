import {
  ARTISAN_PAGE,
  AVAILABILITY_CONFIDENCE,
  BUYER_AUTH,
  GIFTING,
  CATALOGUE_PAGE,
  MEDIA_PAGE,
  ORDER,
  PAYMENT_INTENTS,
  PIECE_PAGE,
  PROVENANCE_PAGE,
  SEARCH,
  buyerSiteOrigin,
  environment,
  type KalakarModule,
} from '@kalakar/contracts';
import { buyerBff } from './routes.js';

/**
 * The buyer site's BFF (task 1.52): public reads, a buyer's sign-in with Google (1.12, decision
 * 0091), and the shop: bag, pincode check, addresses, checkout and orders (decision 0096). Test accounts' pieces, crafts and makers are shown in development and tests, never in
 * production (decision 0070).
 */
export const BFF_BUYER: KalakarModule = {
  folder: 'services/bff-buyer',
  auditActions: [],
  start({ env, contracts }) {
    const includeSynthetic = environment(env) !== 'production';
    const sources = {
      confidence: () => contracts.resolve(AVAILABILITY_CONFIDENCE),
      catalogue: () => contracts.resolve(CATALOGUE_PAGE),
      pieces: () => contracts.resolve(PIECE_PAGE),
      artisans: () => contracts.resolve(ARTISAN_PAGE),
      media: () => contracts.resolve(MEDIA_PAGE),
      provenance: () => contracts.resolve(PROVENANCE_PAGE),
      search: () => contracts.resolve(SEARCH),
    };
    return Promise.resolve({
      bffs: [
        buyerBff(
          sources,
          { includeSynthetic },
          {
            ...(includeSynthetic ? { gifting: () => contracts.resolve(GIFTING) } : {}),
            auth: () => contracts.resolve(BUYER_AUTH),
            siteOrigin: buyerSiteOrigin(env),
            order: () => contracts.resolve(ORDER),
            payments: () => contracts.resolve(PAYMENT_INTENTS),
          },
        ),
      ],
      health: [
        {
          name: 'bff-buyer',
          check: () => {
            for (const source of Object.values(sources)) source();
            return Promise.resolve();
          },
        },
      ],
    });
  },
};
