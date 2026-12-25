import type { AuditAction } from '@kalakar/contracts';
import { SERVICE } from '../application/deps.js';

const applicant = {
  entityType: 'applicant',
  serviceId: SERVICE,
  entityIdPattern: '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
  retentionClass: 'standard',
} as const;

export const ARTISAN_AUDIT = {
  entityType: 'artisan',
  serviceId: SERVICE,
  entityIdPattern: '^artisan_[0-7][0-9A-HJKMNP-TV-Z]{25}$',
  retentionClass: 'standard',
} as const;

export const AUDIT_ACTIONS: readonly AuditAction[] = [
  {
    entityType: 'artisan_switch',
    serviceId: SERVICE,
    entityIdPattern: '^artisan_self_registration$',
    retentionClass: 'standard',
    action: 'registration_changed',
    changeKind: 'update',
    description: 'Stop or allow artisan self-registration',
  },
  {
    ...applicant,
    action: 'captured',
    changeKind: 'create',
    description: 'Capture a field applicant',
  },
  {
    ...applicant,
    action: 'visited',
    changeKind: 'update',
    description: 'Record the in-person verification visit', // F-05's, which is idle
  },
  {
    ...applicant,
    action: 'not_kept',
    changeKind: 'command',
    description: 'Vault tokens were issued for an application that was not kept',
  },
  {
    ...applicant,
    action: 'approved',
    changeKind: 'update',
    description: 'Approve a field application',
  },
  {
    ...applicant,
    action: 'rejected',
    changeKind: 'update',
    description: 'Reject a field application',
  },
  {
    ...ARTISAN_AUDIT,
    action: 'verified',
    changeKind: 'create',
    description: 'Approve a visited application and create the artisan',
  },
  {
    ...ARTISAN_AUDIT,
    action: 'craft_set',
    changeKind: 'update',
    description: 'Record an artisan craft or move the primary designation',
  },
  {
    ...ARTISAN_AUDIT,
    action: 'agreement_signed',
    changeKind: 'update',
    description: 'Record the executed version of an artisan agreement',
  },
  {
    ...ARTISAN_AUDIT,
    action: 'consent_projected',
    changeKind: 'update',
    description: "Apply the Privacy Vault's consent decision to the artisan profile",
  },
  {
    ...ARTISAN_AUDIT,
    action: 'status_changed',
    changeKind: 'update',
    description: 'Change whether the artisan is active, paused, retired or suspended',
  },
  {
    ...ARTISAN_AUDIT,
    action: 'public_profile_set',
    changeKind: 'command',
    description: 'Set the fields the artisan agreed to display publicly',
  },
  {
    ...ARTISAN_AUDIT,
    action: 'erasure_applied',
    changeKind: 'command',
    description: 'Clear the profile and identity search code after vault erasure',
  },
  {
    ...applicant,
    action: 'erasure_applied',
    changeKind: 'command',
    description: 'Clear the application search code after vault erasure',
  },
  {
    ...applicant,
    action: 'contact_shown',
    changeKind: 'command',
    description: "Show a member of staff an applicant's name and phone (decision 0042)",
  },
  {
    ...ARTISAN_AUDIT,
    action: 'contact_shown',
    changeKind: 'command',
    description: "Show a member of staff an artisan's name and phone (decision 0042)",
  },
  {
    entityType: 'agreement',
    serviceId: SERVICE,
    entityIdPattern: applicant.entityIdPattern,
    action: 'scan_opened',
    changeKind: 'command',
    retentionClass: 'standard',
    description: "Open a signed agreement's scan (decision 0044)",
  },
  {
    entityType: 'artisan_payout_rate',
    serviceId: SERVICE,
    entityIdPattern: applicant.entityIdPattern,
    action: 'agreed',
    changeKind: 'create',
    retentionClass: 'financial',
    description: 'Record the terms, benchmark and authority for a payout rate',
  },
];
