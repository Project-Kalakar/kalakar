import type { AuditAction } from '@kalakar/contracts';
import { SERVICE } from '../application/store.js';

const UUID_V7 = '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
const displayOf = (prefix: string) => `^${prefix}_[0-7][0-9A-HJKMNP-TV-Z]{25}$`;

const actions: readonly (readonly [string, string, string, AuditAction['changeKind'], string])[] = [
  [
    'craft',
    displayOf('craft'),
    'created',
    'command',
    'Create a craft with its name in the root locale',
  ],
  [
    'craft',
    displayOf('craft'),
    'slug_changed',
    'command',
    'Give a craft a new slug; the old one redirects',
  ],
  ['category', UUID_V7, 'created', 'command', 'Create a shop category with its name'],
  ['category', UUID_V7, 'retired', 'command', 'Retire a shop category for a reason'],
  [
    'category',
    UUID_V7,
    'slug_changed',
    'command',
    'Give a category a new slug; the old one redirects',
  ],
  [
    'localised_text',
    UUID_V7,
    'draft_saved',
    'command',
    "Save a draft of a subject's words in one locale",
  ],
  [
    'localised_text',
    UUID_V7,
    'published',
    'command',
    'Publish the words buyers read in one locale',
  ],
  ['listing', displayOf('listing'), 'created', 'command', 'Create a draft listing of a piece'],
  ['listing', displayOf('listing'), 'published', 'update', "Publish a listing's page"],
  [
    'listing',
    displayOf('listing'),
    'unpublished',
    'update',
    "Unpublish a listing's page, for a reason",
  ],
  [
    'listing',
    displayOf('listing'),
    'slug_changed',
    'command',
    'Give a listing a new slug; the old one redirects',
  ],
  [
    'listing',
    displayOf('listing'),
    'review_flagged',
    'update',
    'Flag a listing for editorial review',
  ],
  ['collection', displayOf('coll'), 'created', 'command', 'Create a collection'],
  [
    'collection',
    displayOf('coll'),
    'listings_set',
    'command',
    "Set a collection's listings, in order",
  ],
  ['collection', displayOf('coll'), 'published', 'command', "Publish a collection's page"],
  [
    'collection',
    displayOf('coll'),
    'unpublished',
    'command',
    "Unpublish a collection's page, for a reason",
  ],
  [
    'collection',
    displayOf('coll'),
    'slug_changed',
    'command',
    'Give a collection a new slug; the old one redirects',
  ],
];

export const AUDIT_ACTIONS: readonly AuditAction[] = actions.map(
  ([entityType, entityIdPattern, action, changeKind, description]) => ({
    entityType,
    serviceId: SERVICE,
    entityIdPattern,
    action,
    changeKind,
    retentionClass: 'standard',
    description,
  }),
);
