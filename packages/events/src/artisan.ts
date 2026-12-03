import { isUuidV7 } from '@kalakar/ids';
import { z } from 'zod';
import { defineEvent } from './define.js';

export const ARTISAN_TOPIC = 'kalakar.supply.artisan.v1';

/** DM-05 §11. Account assignment waits for R-0015. */
export const ArtisanVerified = defineEvent({
  topic: ARTISAN_TOPIC,
  eventType: 'ArtisanVerified',
  eventVersion: 1,
  aggregateType: 'artisan',
  payload: {
    artisan_ref: z.string().regex(/^artisan_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
    cluster_ref: z.string().refine(isUuidV7),
    primary_craft: z.string().regex(/^craft_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
  },
});

export const AgreementSigned = defineEvent({
  topic: ARTISAN_TOPIC,
  eventType: 'AgreementSigned',
  eventVersion: 1,
  aggregateType: 'artisan',
  payload: {
    agreement_version: z.int().positive(),
    document_hash: z.string().regex(/^[0-9a-f]{64}$/),
  },
});

export const PublicProfileChanged = defineEvent({
  topic: ARTISAN_TOPIC,
  eventType: 'PublicProfileChanged',
  eventVersion: 1,
  aggregateType: 'artisan',
  payload: {
    public_display_name: z.string().nullable(),
    public_village: z.string().nullable(),
    public_story: z.string().nullable(),
  },
});

export const PayoutRateChanged = defineEvent({
  topic: ARTISAN_TOPIC,
  eventType: 'PayoutRateChanged',
  eventVersion: 1,
  aggregateType: 'artisan',
  payload: {
    craft_ref: z.string().regex(/^craft_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
    rate_version_ref: z.string().refine(isUuidV7),
    rate_minor: z.string().regex(/^[1-9][0-9]*00$/),
    currency_code: z.literal('INR'),
    change_kind: z.enum(['initial', 'increase', 'decrease', 'correction']),
    approved_by: z
      .string()
      .regex(/^user_[0-7][0-9A-HJKMNP-TV-Z]{25}$/)
      .nullable(),
  },
});
