import { ALL_PERMISSIONS, permissionSpec, type Permission } from '@kalakar/permissions';

export interface SeededRole {
  readonly roleId: string;
  readonly name: string;
  readonly description: string;
  /** Blueprint §13: the five bootstrap roles can never be retired. */
  readonly isSystem: boolean;
  /** Whether a person may be invited to it. */
  readonly invitable: boolean;
  readonly permissions: readonly Permission[];
}

/** Everything a person can hold: all but what is for machines only. */
const PEOPLE: readonly Permission[] = ALL_PERMISSIONS.filter(
  (key) => permissionSpec(key).machineOnly !== true,
);

const OWN_ACCOUNT: readonly Permission[] = ['account.self.manage'];

/** Not the other founder's: managing roles, settings, switches, retention (decision 0021). */
const NOT_FOUNDER: readonly Permission[] = [
  'system.role.create',
  'system.role.edit',
  'system.role.assign',
  'system.settings.edit',
  'system.flags.edit',
  'privacy.retention.edit',
  'privacy.budget.raise',
  'audit.disposal.request',
];

/** Daily work only. Everything here is `standard`, which a test holds. */
const DAILY_WORK: readonly Permission[] = [
  ...OWN_ACCOUNT,
  'artisan.view',
  'artisan.create',
  'artisan.verify',
  'artisan.reject',
  'artisan.agreement.manage',
  'artisan.consent.manage',
  'artisan.availability.confirm_on_behalf',
  'piece.view',
  'piece.create',
  'piece.edit',
  'piece.price.set',
  'piece.list',
  'piece.unlist',
  'piece.retire',
  'piece.sibling.manage',
  'hub.view',
  'hub.bin.manage',
  'hub.intake',
  'hub.qc.perform',
  'hub.qc.verdict.record',
  'hub.qc.approve',
  'hub.pack',
  'hub.dispatch',
  'hub.damage.record',
  'stock.receive',
  'stock.issue',
  'stock.adjust',
  'stock.count',
  'stock.reorder.manage',
  'batch.view',
  'batch.create',
  'batch.seal',
  'batch.dispatch',
  'batch.reconcile',
  'batch.calendar.edit',
  'order.view',
  'order.edit',
  'order.cancel',
  'order.refund',
  'order.return.approve',
  'order.return.reject',
  'order.invoice.view',
  'order.invoice.issue',
  'payout.view',
  'payout.reserve.view',
  'corporate.lead.manage',
  'corporate.quote.create',
  'corporate.quote.approve',
  'corporate.order.confirm',
  'corporate.impact_report.issue',
  'campaign.view',
  'campaign.create',
  'campaign.publish',
  'campaign.coupon.create',
  'campaign.coupon.publish',
  'campaign.discount.rule.edit',
  'catalogue.view',
  'catalogue.edit',
  'catalogue.publish',
  'catalogue.content.edit',
  'catalogue.content.publish',
  'catalogue.translation.edit',
  'catalogue.craft.manage',
  'provenance.view',
  'provenance.gi.claim',
  'media.upload',
  'media.review',
  'media.withdraw',
  'support.ticket.handle',
];

/**
 * The roles that are seeded (decision 0021): DM-02's five, and FOUNDER. The IDs are fixed so that a
 * test and an audit row mean the same role everywhere. Who holds one is never seeded.
 */
export const ROLES: readonly SeededRole[] = [
  {
    roleId: '019aa000-0000-7000-8000-000000000201',
    name: 'SUPER_ADMIN',
    description: 'Every permission a person can hold',
    isSystem: true,
    invitable: false,
    permissions: PEOPLE,
  },
  {
    roleId: '019aa000-0000-7000-8000-000000000202',
    name: 'ADMIN',
    description: 'Daily work; no roles, payout release, settings or personal data',
    isSystem: true,
    invitable: true,
    permissions: DAILY_WORK,
  },
  {
    roleId: '019aa000-0000-7000-8000-000000000203',
    name: 'ARTISAN',
    description: 'A verified artisan: their own profile, pieces and earnings',
    isSystem: true,
    invitable: false,
    permissions: OWN_ACCOUNT,
  },
  {
    roleId: '019aa000-0000-7000-8000-000000000204',
    name: 'BUYER',
    description: 'A buyer: their own account and orders',
    isSystem: true,
    invitable: false,
    permissions: OWN_ACCOUNT,
  },
  {
    roleId: '019aa000-0000-7000-8000-000000000205',
    name: 'CORPORATE_BUYER',
    description: "A company's contact: their own quotes and orders",
    isSystem: true,
    invitable: false,
    permissions: OWN_ACCOUNT,
  },
  {
    roleId: '019aa000-0000-7000-8000-000000000206',
    name: 'FOUNDER',
    description: 'All business work and second approval; no roles, settings, switches or retention',
    isSystem: false,
    invitable: true,
    permissions: PEOPLE.filter((key) => !NOT_FOUNDER.includes(key)),
  },
];

export function seededRole(name: string): SeededRole {
  const role = ROLES.find((r) => r.name === name);
  if (role === undefined) throw new Error(`no role ${name}`);
  return role;
}

/** A person may not give what they do not hold (blueprint §13). Returns what would be beyond them. */
export function beyond(held: ReadonlySet<string>, wanted: readonly string[]): readonly string[] {
  return wanted.filter((key) => !held.has(key));
}
