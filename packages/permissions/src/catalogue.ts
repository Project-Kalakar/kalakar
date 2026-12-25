import { createHash } from 'node:crypto';

export type Sensitivity = 'standard' | 'step_up' | 'dual_control';

export interface PermissionSpec {
  readonly sensitivity: Sensitivity;
  readonly description: string;
  /** Held by system principals only, never by a person. Always `standard` (DM-02 §06). */
  readonly machineOnly?: true;
}

/**
 * The permission catalogue (D-15): a constant, because each permission guards a real code path.
 * SVC-01 holds a mirror of it and refuses to start if the two differ (DM-02 §06).
 *
 * DM-02 §06's twelve groups, with what blueprint 1.2 §13 and DM-01 §14 add and the sensitivity the
 * blueprint gives where it is later (a batch discrepancy needs two people). Four keys are not in
 * those lists (decision 0021): `account.self.manage` (every audit record must cite a permission, and
 * people act on their own accounts), `system.super_admin.grant` (granting SUPER_ADMIN is dual
 * control, and DM-02's request row accepts only a dual-control key), and the two that machines act
 * under, `privacy.principal.register` and `account.erasure.apply`.
 *
 * Four things have no key and never will: editing or deleting an audit or provenance record,
 * altering a posted ledger entry, changing a QC result.
 *
 * A change here needs a new `CATALOGUE_VERSION` and its fixture in `catalogue/`; a key that is
 * removed is retired in the mirror, never deleted.
 */
export const CATALOGUE_VERSION = 20;

export const PERMISSIONS = {
  'account.self.manage': {
    sensitivity: 'standard',
    description:
      "Look after one's own account: password, second factor, own sessions, own consents",
  },
  'account.artisan.activate': {
    sensitivity: 'standard',
    description: 'Grant only the own-account role on verification of a linked artisan',
    machineOnly: true,
  },
  'account.erasure.apply': {
    sensitivity: 'standard',
    description: "Clear an erased person's account (system only)",
    machineOnly: true,
  },
  'artisan.view': { sensitivity: 'standard', description: 'See artisans and applicants' },
  'artisan.create': { sensitivity: 'standard', description: 'Add an applicant and record a visit' },
  'artisan.verify': {
    sensitivity: 'standard',
    description: 'Approve an applicant as a verified artisan (never the person who visited)',
  },
  'artisan.reject': { sensitivity: 'standard', description: 'Reject an applicant' },
  'artisan.status.edit': {
    sensitivity: 'step_up',
    description: 'Pause, suspend, retire or reactivate a verified artisan',
  },
  'artisan.bank_details.view': {
    sensitivity: 'step_up',
    description: "See an artisan's bank or UPI details",
  },
  'artisan.payout_rate.edit': {
    sensitivity: 'step_up',
    description: 'Set an agreed payout rate (lowering one needs a second person)',
  },
  'artisan.payout_rate.decrease': {
    sensitivity: 'dual_control',
    description: 'Approve and apply a decrease of an agreed artisan payout rate',
  },
  'artisan.agreement.manage': {
    sensitivity: 'standard',
    description: 'Record and replace an agreement',
  },
  'artisan.agreement.scan.view': {
    sensitivity: 'step_up',
    description: "Open a signed agreement's scan, one at a time",
  },
  'artisan.consent.manage': {
    sensitivity: 'standard',
    description: "Record an artisan's consent or its withdrawal",
  },
  'artisan.availability.confirm_on_behalf': {
    sensitivity: 'standard',
    description: 'Confirm availability for an artisan',
  },
  'piece.view': { sensitivity: 'standard', description: 'See pieces' },
  'piece.create': { sensitivity: 'standard', description: 'Add a piece' },
  'piece.edit': { sensitivity: 'standard', description: 'Edit a piece' },
  'piece.price.set': {
    sensitivity: 'standard',
    description: 'Set a shop price within the pricing rules (outside them needs step-up)',
  },
  'piece.list': { sensitivity: 'standard', description: 'Offer a piece for sale' },
  'piece.unlist': { sensitivity: 'standard', description: 'Stop offering a piece' },
  'piece.retire': { sensitivity: 'standard', description: 'Retire a piece' },
  'piece.sibling.manage': { sensitivity: 'standard', description: 'Group look-alike pieces' },
  'piece.record': {
    sensitivity: 'standard',
    description: "Apply other services' events to the piece record (system only)",
    machineOnly: true,
  },
  'hub.view': { sensitivity: 'standard', description: 'See the hub, its bins and its queue' },
  'hub.bin.manage': { sensitivity: 'standard', description: 'Add a bin, or take one out of use' },
  'hub.intake': { sensitivity: 'standard', description: 'Receive items at the hub' },
  'hub.qc.perform': { sensitivity: 'standard', description: 'Inspect an item' },
  'hub.qc.verdict.record': { sensitivity: 'standard', description: 'Record a quality verdict' },
  'hub.qc.approve': { sensitivity: 'standard', description: 'Approve a quality result' },
  'hub.qc.override': { sensitivity: 'step_up', description: 'Override a quality result' },
  'hub.pack': { sensitivity: 'standard', description: 'Pack an item' },
  'hub.dispatch': { sensitivity: 'standard', description: 'Hand an item to a courier' },
  'hub.damage.record': { sensitivity: 'standard', description: 'Record damage' },
  'hub.exception.resolve': { sensitivity: 'dual_control', description: 'Resolve a hub exception' },
  'hub.record': {
    sensitivity: 'standard',
    description: "Apply other services' events to the hub's queue (system only)",
    machineOnly: true,
  },
  'stock.receive': { sensitivity: 'standard', description: 'Receive supplies' },
  'stock.issue': { sensitivity: 'standard', description: 'Issue supplies' },
  'stock.adjust': { sensitivity: 'standard', description: 'Ask for a stock adjustment' },
  'stock.adjust.approve': {
    sensitivity: 'dual_control',
    description: 'Approve a stock adjustment',
  },
  'stock.count': { sensitivity: 'standard', description: 'Count stock' },
  'stock.reorder.manage': { sensitivity: 'standard', description: 'Set reorder points' },
  'batch.view': { sensitivity: 'standard', description: 'See batches' },
  'batch.create': { sensitivity: 'standard', description: 'Open a batch' },
  'batch.seal': { sensitivity: 'standard', description: 'Seal a batch' },
  'batch.dispatch': { sensitivity: 'standard', description: 'Dispatch a batch' },
  'batch.reconcile': { sensitivity: 'standard', description: 'Reconcile a batch' },
  'batch.discrepancy.resolve': {
    sensitivity: 'dual_control',
    description: 'Resolve a batch discrepancy',
  },
  'batch.discrepancy.write_off': {
    sensitivity: 'dual_control',
    description: "Write off a discrepancy's value",
  },
  'batch.calendar.edit': { sensitivity: 'standard', description: "Edit a cluster's calendar" },
  'batch.record': {
    sensitivity: 'standard',
    description: "Apply other services' events to batches (system only)",
    machineOnly: true,
  },
  'batch.track': {
    sensitivity: 'standard',
    description: "Record couriers' scans of parcels (system only)",
    machineOnly: true,
  },
  'order.view': { sensitivity: 'standard', description: 'See orders' },
  'order.edit': { sensitivity: 'standard', description: 'Edit an order' },
  'order.cancel': { sensitivity: 'standard', description: 'Cancel an order' },
  'order.refund': { sensitivity: 'standard', description: 'Refund an order' },
  'order.return.approve': { sensitivity: 'standard', description: 'Approve a return' },
  'order.return.reject': { sensitivity: 'standard', description: 'Reject a return' },
  'order.invoice.view': { sensitivity: 'standard', description: 'See invoices and credit notes' },
  'order.invoice.issue': { sensitivity: 'standard', description: 'Issue an invoice' },
  'order.invoice.credit': {
    sensitivity: 'step_up',
    description: 'Reverse an invoice with a credit note',
  },
  'payout.view': { sensitivity: 'standard', description: 'See payouts' },
  'payout.schedule': { sensitivity: 'standard', description: 'Schedule a payout' },
  'payout.release': {
    sensitivity: 'step_up',
    description:
      'Release a payout (every bulk release needs a second person until Finance sets a threshold)',
  },
  'payout.override': {
    sensitivity: 'step_up',
    description: 'Override a payout by hand (break-glass)',
  },
  'payout.reserve.view': { sensitivity: 'standard', description: 'See the payout reserve' },
  'payout.reserve.adjust': { sensitivity: 'standard', description: 'Adjust the payout reserve' },
  'payout.record': {
    sensitivity: 'standard',
    description: "Enter other services' events in the books (system only)",
    machineOnly: true,
  },
  'corporate.enquiry.receive': {
    sensitivity: 'standard',
    description: 'Record a website gifting enquiry (system only)',
    machineOnly: true,
  },
  'corporate.lead.manage': { sensitivity: 'standard', description: 'Work corporate leads' },
  'corporate.quote.create': { sensitivity: 'standard', description: 'Prepare a quote' },
  'corporate.quote.approve': { sensitivity: 'standard', description: 'Approve a quote' },
  'corporate.order.confirm': { sensitivity: 'standard', description: 'Confirm a corporate order' },
  'corporate.credit_terms.approve': {
    sensitivity: 'dual_control',
    description: 'Approve balance-on-dispatch credit terms',
  },
  'corporate.impact_report.issue': {
    sensitivity: 'standard',
    description: 'Issue an impact report',
  },
  'campaign.view': { sensitivity: 'standard', description: 'See campaigns' },
  'campaign.create': { sensitivity: 'standard', description: 'Prepare a campaign' },
  'campaign.publish': { sensitivity: 'standard', description: 'Publish a campaign' },
  'campaign.coupon.create': { sensitivity: 'standard', description: 'Prepare a coupon' },
  'campaign.coupon.publish': { sensitivity: 'standard', description: 'Publish a coupon' },
  'campaign.discount.rule.edit': { sensitivity: 'standard', description: 'Edit a discount rule' },
  'catalogue.view': { sensitivity: 'standard', description: 'See the catalogue' },
  'catalogue.edit': { sensitivity: 'standard', description: 'Edit listings' },
  'catalogue.publish': { sensitivity: 'standard', description: 'Publish listings' },
  'catalogue.content.edit': { sensitivity: 'standard', description: 'Edit content' },
  'catalogue.content.publish': { sensitivity: 'standard', description: 'Publish content' },
  'catalogue.translation.edit': { sensitivity: 'standard', description: 'Edit translations' },
  'catalogue.craft.manage': {
    sensitivity: 'standard',
    description: 'Manage crafts and categories',
  },
  'catalogue.record': {
    sensitivity: 'standard',
    description: "Apply other services' events to listings (system only)",
    machineOnly: true,
  },
  'catalogue.craft.restructure': {
    sensitivity: 'dual_control',
    description: 'Merge or split crafts',
  },
  'provenance.view': { sensitivity: 'standard', description: 'See provenance' },
  'provenance.gi.claim': {
    sensitivity: 'standard',
    description: 'Claim a GI registration for a piece',
  },
  'provenance.gi.verify': { sensitivity: 'dual_control', description: 'Verify a GI claim' },
  'provenance.gi.registry.edit': { sensitivity: 'step_up', description: 'Edit the GI registry' },
  'provenance.record': {
    sensitivity: 'standard',
    description: "Append to a piece's provenance from another service's event (system only)",
    machineOnly: true,
  },
  'availability.reservation.force_release': {
    sensitivity: 'step_up',
    description: 'Release a stuck reservation (break-glass)',
  },
  'availability.rules.approve': {
    sensitivity: 'dual_control',
    description: 'Approve an availability rule version',
  },
  'media.upload': {
    sensitivity: 'standard',
    description: 'Open and confirm image uploads and manage synthetic test video transfers',
  },
  'media.upload.expire': {
    sensitivity: 'standard',
    description: 'Reconcile and expire overdue upload sessions (system only)',
    machineOnly: true,
  },
  'media.intake.process': {
    sensitivity: 'standard',
    description: 'Sanitise and check pictures and synthetic test videos (system only)',
    machineOnly: true,
  },
  'media.likeness.apply': {
    sensitivity: 'standard',
    description:
      'Mirror likeness consent and withdraw pictures and test videos on revocation (system only)',
    machineOnly: true,
  },
  'media.review': {
    sensitivity: 'standard',
    description: 'Review pictures and synthetic test videos (never the uploader)',
  },
  'media.withdraw': {
    sensitivity: 'standard',
    description: 'Withdraw a picture or synthetic test video',
  },
  'media.intake.approve': {
    sensitivity: 'dual_control',
    description: 'Approve a media intake rule version',
  },
  'notification.rules.approve': {
    sensitivity: 'dual_control',
    description: 'Approve a notification rule version',
  },
  'notification.template.approve': {
    sensitivity: 'dual_control',
    description: 'Approve a message template',
  },
  'support.ticket.handle': { sensitivity: 'standard', description: 'Work support tickets' },
  'support.conversation.read': {
    sensitivity: 'standard',
    description: 'Read support conversations',
  },
  'support.grievance.handle': { sensitivity: 'standard', description: 'Work grievances' },
  'support.sla.approve': {
    sensitivity: 'dual_control',
    description: 'Approve a support SLA version',
  },
  'support.article.publish': { sensitivity: 'dual_control', description: 'Publish a help article' },
  'privacy.token.detokenize': {
    sensitivity: 'step_up',
    description: "Read a person's real value, one at a time, with the reason logged",
  },
  'privacy.export.run': {
    sensitivity: 'step_up',
    description: 'Export everything held about a person, at their request',
  },
  'privacy.rights.lodge': {
    sensitivity: 'standard',
    description: "Record a person's rights request",
  },
  'privacy.erasure.approve': {
    sensitivity: 'dual_control',
    description: "Approve a person's erasure (never the person who recorded the request)",
  },
  'privacy.erasure.execute': {
    sensitivity: 'dual_control',
    description: 'Carry out an approved erasure',
  },
  'privacy.consent.view': { sensitivity: 'standard', description: 'See consent records' },
  'privacy.retention.edit': { sensitivity: 'standard', description: 'Edit retention settings' },
  'privacy.budget.raise': {
    sensitivity: 'step_up',
    description: 'Raise how many values one person may read in a period',
  },
  'privacy.notice.publish': { sensitivity: 'step_up', description: 'Publish a consent notice' },
  'privacy.principal.register': {
    sensitivity: 'standard',
    description: 'Register a person the identity service announced (system only)',
    machineOnly: true,
  },
  'privacy.artisan.apply': {
    sensitivity: 'standard',
    description: 'Apply Privacy Vault events to artisan records (system only)',
    machineOnly: true,
  },
  'audit.disposal.request': {
    sensitivity: 'standard',
    description: 'Ask to dispose of an expired audit month',
  },
  'audit.disposal.approve': {
    sensitivity: 'dual_control',
    description: 'Approve the disposal of an expired audit month',
  },
  'audit.disposal.execute': {
    sensitivity: 'standard',
    description: 'Dispose of an approved month (system only)',
    machineOnly: true,
  },
  'audit.day.seal': {
    sensitivity: 'standard',
    description: 'Seal an audit day (system only)',
    machineOnly: true,
  },
  'audit.anchor.write': {
    sensitivity: 'standard',
    description: "Write an audit day's anchor (system only)",
    machineOnly: true,
  },
  'engine.rule_version.approve': {
    sensitivity: 'dual_control',
    description: "Approve an engine's rule version (never its author)",
  },
  'engine.exception.resolve': {
    sensitivity: 'standard',
    description: "Resolve an engine's exception",
  },
  'engine.production_run.decide': {
    sensitivity: 'standard',
    description: "Decide a production run on a corporate order's behalf",
  },
  'system.role.view': { sensitivity: 'standard', description: 'See roles' },
  'system.role.create': { sensitivity: 'standard', description: 'Create a role' },
  'system.role.edit': { sensitivity: 'standard', description: "Edit a role's permissions" },
  'system.role.assign': {
    sensitivity: 'step_up',
    description: 'Give a person a role, or take it away',
  },
  'system.super_admin.grant': {
    sensitivity: 'dual_control',
    description: 'Make a person a SUPER_ADMIN',
  },
  'system.user.invite': { sensitivity: 'standard', description: 'Invite a member of staff' },
  'system.user.suspend': { sensitivity: 'step_up', description: 'Suspend an account' },
  'system.audit.view': { sensitivity: 'standard', description: 'See the audit trail' },
  'system.settings.edit': { sensitivity: 'standard', description: 'Edit settings' },
  'system.flags.edit': { sensitivity: 'step_up', description: 'Turn a kill-switch on or off' },
  'system.dr.failover.execute': {
    sensitivity: 'dual_control',
    description: 'Fail over to the standby',
  },
} as const satisfies Readonly<Record<string, PermissionSpec>>;

export type Permission = keyof typeof PERMISSIONS;

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as readonly Permission[];

export function isPermission(key: string): key is Permission {
  return Object.hasOwn(PERMISSIONS, key);
}

export function permissionSpec(key: Permission): PermissionSpec {
  return PERMISSIONS[key];
}

/** The part of the key before the first dot, which the role editor groups by. */
export function permissionGroup(key: Permission): string {
  return key.slice(0, key.indexOf('.'));
}

export interface CatalogueRow {
  readonly key: Permission;
  readonly group: string;
  readonly sensitivity: Sensitivity;
  readonly machineEligible: boolean;
  readonly description: string;
}

/** The catalogue as the mirror holds it, in key order. */
export function catalogueRows(): readonly CatalogueRow[] {
  return ALL_PERMISSIONS.toSorted().map((key) => {
    const spec = permissionSpec(key);
    return {
      key,
      group: permissionGroup(key),
      sensitivity: spec.sensitivity,
      machineEligible: spec.machineOnly === true,
      description: spec.description,
    };
  });
}

/** SHA-256 of the catalogue, so that two copies can be compared cheaply. */
export function catalogueHash(): string {
  return createHash('sha256')
    .update(JSON.stringify([CATALOGUE_VERSION, catalogueRows()]))
    .digest('hex');
}
