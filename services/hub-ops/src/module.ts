import { firstInspections } from './application/reliability.js';
import {
  ACCESS,
  CATALOGUE_PAGE,
  HUB_DESK,
  FIRST_INSPECTIONS,
  LOGISTICS_DESK,
  MANIFEST,
  MEDIA_DESK,
  PIECE_TRAVEL,
  PROVENANCE_PAGE,
  STAFF,
  environment,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import { DATABASE, FORM } from './application/deps.js';
import { exceptions } from './application/exceptions.js';
import { floor } from './application/floor.js';
import { quality } from './application/quality.js';
import { standards } from './application/standards.js';
import { storyCards } from './application/story-cards.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import { bookedIn } from './events/consumers.js';
import { seedHubs } from './infrastructure/seed.js';

/** The shop's public address, which every card's code points at: https, or nothing. */
function siteUrl(value: string | undefined): string | null {
  if (value === undefined || value.trim() === '') return null;
  if (!/^https:\/\/[a-z0-9.-]+[a-z]$/.test(value)) {
    throw new Error('PUBLIC_SITE_URL must be https:// and a domain, with nothing after it');
  }
  return value;
}

/** SVC-12, Hub Operations (DM-09): the floor, inspection, packing, dispatch and the queue. */
export const HUB_OPS: KalakarModule = {
  folder: 'services/hub-ops',
  auditActions: AUDIT_ACTIONS,
  seed: ({ env }) => seedHubs(env),
  start({ env, contracts, provide }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    const owner = createPool({ ...databaseSettings(env, DATABASE, 'migrator'), max: 1 });
    const deps = {
      pool,
      owner,
      access: () => contracts.resolve(ACCESS),
      staff: () => contracts.resolve(STAFF),
      pieces: () => contracts.resolve(PIECE_TRAVEL),
      manifest: () => contracts.resolve(MANIFEST),
      parcels: () => contracts.resolve(LOGISTICS_DESK),
      media: () => contracts.resolve(MEDIA_DESK),
      provenance: () => contracts.resolve(PROVENANCE_PAGE),
      catalogue: () => contracts.resolve(CATALOGUE_PAGE),
      siteUrl: siteUrl(env['PUBLIC_SITE_URL']),
      production: environment(env) === 'production',
    };
    if (environment(env) !== 'production') provide(FIRST_INSPECTIONS, firstInspections(pool));
    provide(HUB_DESK, {
      ...floor(deps),
      ...standards(deps),
      ...quality(deps),
      ...exceptions(deps),
      ...storyCards(deps),
    });
    return Promise.resolve({
      outboxes: [postgresSource({ service: 'hub-ops', pool, form: FORM })],
      consumers: [bookedIn(pool)],
      health: [
        {
          name: 'hub-ops',
          check: async () => {
            await pool.query('SELECT 1 FROM app.hub LIMIT 1');
          },
        },
      ],
      async stop() {
        await Promise.all([pool.end(), owner.end()]);
      },
    });
  },
};
