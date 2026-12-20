import type { Authority } from './authority.js';
import type { EventContext } from '@kalakar/events';
import type { Permission } from './catalogue.js';

/**
 * The machines that act without a person (DM-00 §20): real rows in SVC-01, each with one role of its
 * own that holds only what its job needs. They have no credentials and can hold no step-up or
 * dual-control permission. The IDs are fixed so that every service can cite them.
 */
export const SYSTEM_PRINCIPALS = {
  'system:privacy.principal_registrar': {
    userId: '019aa000-0000-7000-8000-000000000001',
    roleId: '019aa000-0000-7000-8000-000000000101',
    roleName: 'SYS_PRINCIPAL_REGISTRAR',
    description: 'Registers a person in the vault when SVC-01 announces their account',
    permissions: ['privacy.principal.register'],
  },
  'system:identity.artisan_activation': {
    userId: '019aa000-0000-7000-8000-000000000016',
    roleId: '019aa000-0000-7000-8000-000000000116',
    roleName: 'SYS_IDENTITY_ARTISAN_ACTIVATION',
    description: 'Gives verified artisans access to their own account',
    permissions: ['account.artisan.activate'],
  },
  'system:identity.erasure_applier': {
    userId: '019aa000-0000-7000-8000-000000000002',
    roleId: '019aa000-0000-7000-8000-000000000102',
    roleName: 'SYS_ERASURE_APPLIER',
    description: "Clears an erased person's account when the vault announces the erasure",
    permissions: ['account.erasure.apply'],
  },
  'system:artisan.privacy_projection': {
    userId: '019aa000-0000-7000-8000-000000000003',
    roleId: '019aa000-0000-7000-8000-000000000103',
    roleName: 'SYS_ARTISAN_PRIVACY',
    description: 'Projects vault decisions onto artisan records',
    permissions: ['privacy.artisan.apply'],
  },
  'system:media.upload_expiry': {
    userId: '019aa000-0000-7000-8000-000000000004',
    roleId: '019aa000-0000-7000-8000-000000000104',
    roleName: 'SYS_MEDIA_UPLOAD_EXPIRY',
    description: 'Reconciles and expires overdue image upload sessions',
    permissions: ['media.upload.expire'],
  },
  'system:media.pipeline': {
    userId: '019aa000-0000-7000-8000-000000000005',
    roleId: '019aa000-0000-7000-8000-000000000105',
    roleName: 'SYS_MEDIA_PIPELINE',
    description: 'Sanitises uploaded pictures, judges them by their intake rule and files them',
    permissions: ['media.intake.process'],
  },
  'system:media.likeness_consumer': {
    userId: '019aa000-0000-7000-8000-000000000006',
    roleId: '019aa000-0000-7000-8000-000000000106',
    roleName: 'SYS_MEDIA_LIKENESS',
    description:
      'Mirrors likeness consent, and withdraws the pictures of a person who takes it back',
    permissions: ['media.likeness.apply'],
  },
  'system:provenance.recorder': {
    userId: '019aa000-0000-7000-8000-000000000007',
    roleId: '019aa000-0000-7000-8000-000000000107',
    roleName: 'SYS_PROVENANCE_RECORDER',
    description:
      "Starts a piece's provenance chain and appends to it what other services report happened",
    permissions: ['provenance.record'],
  },
  'system:piece.recorder': {
    userId: '019aa000-0000-7000-8000-000000000008',
    roleId: '019aa000-0000-7000-8000-000000000108',
    roleName: 'SYS_PIECE_RECORDER',
    description: 'Applies what other services report about a piece to its record',
    permissions: ['piece.record'],
  },
  'system:catalogue.listing_lifecycle': {
    userId: '019aa000-0000-7000-8000-000000000009',
    roleId: '019aa000-0000-7000-8000-000000000109',
    roleName: 'SYS_CATALOGUE_LISTING_LIFECYCLE',
    description: 'Unpublishes the listing of a piece that was retired, rejected or written off',
    permissions: ['catalogue.record'],
  },
  'system:catalogue.maker_consent': {
    userId: '019aa000-0000-7000-8000-000000000010',
    roleId: '019aa000-0000-7000-8000-000000000110',
    roleName: 'SYS_CATALOGUE_MAKER_CONSENT',
    description: 'Flags for review every listing of a maker who withdrew consent to be shown',
    permissions: ['catalogue.record'],
  },
  'system:logistics.recorder': {
    userId: '019aa000-0000-7000-8000-000000000011',
    roleId: '019aa000-0000-7000-8000-000000000111',
    roleName: 'SYS_LOGISTICS_RECORDER',
    description: 'Takes a piece that may no longer travel off a batch not yet sealed',
    permissions: ['batch.record'],
  },
  'system:logistics.courier_feed': {
    userId: '019aa000-0000-7000-8000-000000000012',
    roleId: '019aa000-0000-7000-8000-000000000112',
    roleName: 'SYS_LOGISTICS_COURIER_FEED',
    description: "Records a courier's signed scans of a parcel and moves its status along",
    permissions: ['batch.track'],
  },
  'system:hub.recorder': {
    userId: '019aa000-0000-7000-8000-000000000013',
    roleId: '019aa000-0000-7000-8000-000000000113',
    roleName: 'SYS_HUB_RECORDER',
    description: 'Raises what a reconciled batch said arrived and the hub never booked in',
    permissions: ['hub.record'],
  },
  'system:corporate.enquiry_intake': {
    userId: '019aa000-0000-7000-8000-000000000015',
    roleId: '019aa000-0000-7000-8000-000000000115',
    roleName: 'SYS_CORPORATE_ENQUIRY_INTAKE',
    description: 'Records website enquiries and their reply consent',
    permissions: ['corporate.enquiry.receive'],
  },
  'system:ledger.recorder': {
    userId: '019aa000-0000-7000-8000-000000000014',
    roleId: '019aa000-0000-7000-8000-000000000114',
    roleName: 'SYS_LEDGER_RECORDER',
    description:
      'Enters invoices and deliveries in the books, schedules payouts and proves the trial balance',
    permissions: ['payout.record'],
  },
} as const satisfies Readonly<
  Record<
    `system:${string}.${string}`,
    {
      readonly userId: string;
      readonly roleId: string;
      readonly roleName: string;
      readonly description: string;
      readonly permissions: readonly Permission[];
    }
  >
>;

export type SystemPrincipal = keyof typeof SYSTEM_PRINCIPALS;

/** The authority a machine acts under: never elevated, no session. */
export function systemAuthority(
  actor: SystemPrincipal,
  permission: Permission,
  context: Omit<EventContext, 'actor' | 'onBehalfOf'>,
): Authority {
  const principal = SYSTEM_PRINCIPALS[actor];
  if (!(principal.permissions as readonly Permission[]).includes(permission)) {
    throw new Error(`${actor} does not hold ${permission}`);
  }
  return {
    context: { ...context, actor },
    permissionUsed: permission,
    granted: { via: 'role', roleId: principal.roleId },
    elevation: { kind: 'none' },
  };
}
