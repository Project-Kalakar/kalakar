import { availabilityMirror } from './events/availability.js';
import {
  ACCESS,
  ARTISAN_DESK,
  MAKER_RATE,
  MEDIA_DESK,
  PIECE_DESK,
  PIECE_PAGE,
  PIECE_TERMS,
  PIECE_TRAVEL,
  STAFF,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import { DATABASE, FORM } from './application/deps.js';
import { evidence } from './application/evidence.js';
import { lifecycle } from './application/lifecycle.js';
import { holdRules } from './application/hold-rules.js';
import { piecePage } from './application/page.js';
import { pieces } from './application/pieces.js';
import { tags } from './application/tags.js';
import { payouts, pieceTerms } from './application/payout.js';
import { pieceTravel } from './application/travel.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import { atTheHub, leftOnBatch } from './events/journey.js';
import { verificationReference } from './events/provenance.js';
import { listingState } from './events/listings.js';
import { makerSuspension, primaryPhoto } from './events/subjects.js';

/** SVC-03, Piece (DM-06). */
export const PIECE: KalakarModule = {
  folder: 'services/piece',
  auditActions: AUDIT_ACTIONS,
  start({ env, contracts, provide }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    // The owner writes one thing only: a rule version two founders approved (decision 0056).
    const owner = createPool({ ...databaseSettings(env, DATABASE, 'migrator'), max: 1 });
    const deps = {
      pool,
      owner,
      access: () => contracts.resolve(ACCESS),
      artisans: () => contracts.resolve(ARTISAN_DESK),
      rates: () => contracts.resolve(MAKER_RATE),
      staff: () => contracts.resolve(STAFF),
      media: () => contracts.resolve(MEDIA_DESK),
    };
    provide(PIECE_DESK, {
      ...holdRules(deps),
      ...pieces(deps),
      ...tags(deps),
      ...evidence(deps),
      ...lifecycle(deps),
      ...payouts(deps),
    });
    provide(PIECE_TERMS, pieceTerms(pool));
    provide(PIECE_PAGE, piecePage(pool));
    provide(PIECE_TRAVEL, pieceTravel(pool));
    return Promise.resolve({
      outboxes: [postgresSource({ service: 'piece', pool, form: FORM })],
      consumers: [
        verificationReference(pool),
        primaryPhoto(pool),
        makerSuspension(pool),
        listingState(pool),
        leftOnBatch(pool),
        atTheHub(pool),
        availabilityMirror(pool),
      ],
      health: [
        {
          name: 'piece',
          check: async () => {
            await pool.query('SELECT 1 FROM app.piece_state LIMIT 1');
          },
        },
      ],
      async stop() {
        await Promise.all([pool.end(), owner.end()]);
      },
    });
  },
};
