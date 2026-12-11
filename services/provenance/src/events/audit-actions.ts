import type { AuditAction } from '@kalakar/contracts';
import { SERVICE } from '../application/deps.js';

const UUID_V7 = '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
const displayOf = (prefix: string) => `^${prefix}_[0-7][0-9A-HJKMNP-TV-Z]{25}$`;

const action = (
  entityType: string,
  entityIdPattern: string,
  name: string,
  changeKind: AuditAction['changeKind'],
  description: string,
): AuditAction => ({
  entityType,
  serviceId: SERVICE,
  entityIdPattern,
  action: name,
  changeKind,
  retentionClass: 'standard',
  description,
});

export const AUDIT_ACTIONS: readonly AuditAction[] = [
  action(
    'provenance_chain',
    displayOf('prov'),
    'link_recorded',
    'create',
    "Append a link to a piece's provenance chain from another service's event",
  ),
  action(
    'maker_public_projection',
    displayOf('artisan'),
    'applied',
    'command',
    "Mirror a maker's consented public fields for the verification page",
  ),
  action(
    'withheld_asset',
    displayOf('asset'),
    'withheld',
    'create',
    'Withhold a work-in-progress picture Media withdrew, leaving the chain as it was',
  ),
  action('gi_registration', UUID_V7, 'recorded', 'create', "Record a GI registration's facts"),
  action(
    'gi_registration',
    UUID_V7,
    'changed',
    'update',
    "Record a GI registration's lapse, renewal or removal",
  ),
  action('piece_gi_claim', UUID_V7, 'claimed', 'create', 'Claim that a piece falls inside a GI'),
  action('piece_gi_claim', UUID_V7, 'verified', 'create', "Verify another person's GI claim"),
  action('piece_gi_claim', UUID_V7, 'refused', 'create', "Refuse another person's GI claim"),
  action('piece_gi_claim', UUID_V7, 'withdrawn', 'create', 'Withdraw a verified GI claim'),
];
