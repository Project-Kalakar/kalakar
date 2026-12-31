import { refusalOf, type Db, type ServiceMongo } from '@kalakar/mongo';
import { NotificationError } from '../domain/errors.js';
import { CLAUSES } from '../infrastructure/clauses.js';

export const SERVICE = 'SVC-15';

export type RecipientKind = 'buyer' | 'artisan' | 'staff' | 'corporate_contact';
export type Purpose = 'transactional' | 'lifecycle' | 'marketing';
export type Channel = 'whatsapp' | 'sms' | 'email';
export type Locale = 'en_IN' | 'hi_IN';
export type NotificationState =
  'held' | 'queued' | 'dispatching' | 'delivered' | 'escalated' | 'merged' | 'in_app_only';

export const RECIPIENT_KINDS: readonly RecipientKind[] = [
  'buyer',
  'artisan',
  'staff',
  'corporate_contact',
];
export const LOCALES: readonly Locale[] = ['en_IN', 'hi_IN'];

/** Blueprint §10's own figures, which DM-16 §07 holds in the validator: no rule version moves them. */
export const SMS_AFTER_MS = 600_000;
export const OPS_FLAG_AFTER_MS = 3_600_000;

export interface CategoryRule {
  name: string;
  purpose: Purpose;
  is_urgent: boolean;
  allows_opt_out: boolean;
  throttle_window_seconds?: number;
  chains: Partial<Record<RecipientKind, Channel[]>>;
}

/** T-16.01: one approved version of `notification.delivery`. */
export interface RuleVersionDocument {
  _id: string;
  rule_set: 'notification.delivery';
  version: number;
  effective_from: Date;
  categories: CategoryRule[];
  quiet_hours?: { start_minute: number; end_minute: number };
  requested_by: string;
  approved_by: string;
  approved_at: Date;
  is_synthetic: boolean;
}

/** T-16.02: the words, by template, channel and locale. */
export interface TemplateDocument {
  _id: string;
  template_key: string;
  category: string;
  channel: Channel | 'in_app';
  locale: Locale;
  version: number;
  effective_from: Date;
  is_withdrawn: boolean;
  body?: string;
  params?: string[];
  preview?: { previewed_by: string; previewed_at: Date; rendered_sha256: string };
  authored_by: string;
  approved_by: string;
  approved_at: Date;
  is_synthetic: boolean;
}

/** T-16.03: one per principal. */
export interface PreferenceDocument {
  _id: string;
  recipient_kind: RecipientKind;
  locale: Locale;
  timezone: string;
  opted_out_categories: string[];
  version: number;
  updated_at: Date;
}

/** T-16.04: the vault's decision for a refusable purpose, newest sequence wins. */
export interface ConsentMirrorDocument {
  _id: string;
  principal_id: string;
  purpose: 'lifecycle' | 'marketing';
  decision: 'granted' | 'withdrawn';
  vault_consent_seq: number;
  notice_version: number;
  source_event_id: string;
  updated_at: Date;
}

/** T-16.05: a digest beside nothing. */
export interface SuppressionDocument {
  _id: string;
  contact_kind: 'phone' | 'email';
  digest: string;
  pepper: 'suppression';
  reason_code: 'NOTIFY.PRINCIPAL_ERASED' | 'NOTIFY.SPAM_COMPLAINT';
  dsar_ref?: string;
  provider_ref?: string;
  recorded_by: string;
  recorded_at: Date;
}

/** T-16.06: one per thing a person is told; the in-app record and the fallback chain. */
export interface NotificationDocument {
  _id: string;
  dedup_key: string;
  source_event_id: string;
  source_event_type: string;
  recipient_principal_id: string;
  recipient_kind: RecipientKind;
  category: string;
  purpose: Purpose;
  is_urgent: boolean;
  rule_version: number;
  consent?: { vault_consent_seq: number };
  in_app: { template_key: string; template_version: number; locale: Locale };
  params: { name: string; value: string }[];
  state: NotificationState;
  hold?: { reason: 'quiet_hours' | 'throttle'; release_at: Date };
  chain?: Channel[];
  chain_started_at?: Date;
  sms_due_at?: Date;
  ops_flag_due_at?: Date;
  delivered_channel?: Channel;
  delivered_at?: Date;
  ops_flagged_at?: Date;
  merged_into?: string;
  reason_code?: string;
  read_at?: Date;
  version: number;
  created_at: Date;
  updated_at: Date;
  is_synthetic: boolean;
}

export type AttemptState = 'sending' | 'accepted' | 'delivered' | 'failed';
export type AttemptFailure =
  | 'NOTIFY.PROVIDER_REJECTED'
  | 'NOTIFY.UNDELIVERABLE'
  | 'NOTIFY.CONTACT_WITHHELD'
  | 'NOTIFY.SUPPRESSED'
  | 'NOTIFY.WINDOW_CLOSED';

/** T-16.07: one send, under the provider's idempotency key. */
export interface AttemptDocument {
  _id: string;
  notification_id: string;
  channel: Channel;
  purpose: Purpose;
  template_key: string;
  template_version: number;
  locale: Locale;
  send_key: string;
  state: AttemptState;
  tries: number;
  suppression_checked: boolean;
  next_try_at?: Date;
  provider_message_id?: string;
  accepted_at?: Date;
  delivered_at?: Date;
  failed_at?: Date;
  reason_code?: AttemptFailure;
  version: number;
  created_at: Date;
  updated_at: Date;
}

export interface ProcessedDocument {
  _id: string;
  consumer_group: string;
  event_id: string;
  topic: string;
  processed_at: Date;
}

export const collections = (db: Db) => ({
  rule: db.collection<RuleVersionDocument>('delivery_rule_version'),
  template: db.collection<TemplateDocument>('template_version'),
  preference: db.collection<PreferenceDocument>('channel_preference'),
  consent: db.collection<ConsentMirrorDocument>('consent_mirror'),
  suppression: db.collection<SuppressionDocument>('suppression_entry'),
  notification: db.collection<NotificationDocument>('notification'),
  attempt: db.collection<AttemptDocument>('delivery_attempt'),
  processed: db.collection<ProcessedDocument>('processed_event'),
});

/** The derived keys of DM-16 §07 and §08, exactly as the validators recompute them. */
export const dedupKeyOf = (eventId: string, principal: string, category: string): string =>
  `${eventId}/${principal}/${category}`;

export const sendKeyOf = (
  notification: string,
  channel: Channel,
  templateKey: string,
  templateVersion: number,
): string => `${notification}/${channel}/${templateKey}@${templateVersion.toString()}`;

// Both invariants were installed alongside the new processed-event topic in 1.3.
export async function hasNotificationV13(db: Db): Promise<boolean> {
  const installed = await db
    .collection<{ _id: string; collection: string }>('invariant')
    .countDocuments({
      $or: [
        { _id: 'inv_draft_rule', collection: 'template_draft' },
        { _id: 'inv_review_matches_draft', collection: 'template_review' },
      ],
    });
  return installed === 2;
}

export interface NotificationDeps {
  readonly mongo: ServiceMongo;
  /** The time a test may set rather than wait for. */
  readonly now?: () => Date;
}

export const nowOf = (deps: NotificationDeps): Date => deps.now?.() ?? new Date();

/**
 * Runs one write to `collection`. A refusal by the database becomes the rule that refused it: the
 * clause's name, or the unique index's. Every other error passes as it is.
 */
export async function named<T>(
  collection: keyof typeof CLAUSES,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const refusal = refusalOf(error, collection, CLAUSES);
    if (refusal === undefined) throw error;
    if (refusal.kind === 'unique') throw new NotificationError('NOTIFY.REFUSED', [refusal.index]);
    if (refusal.kind === 'clause') throw new NotificationError('NOTIFY.REFUSED', refusal.clauses);
    throw new NotificationError('NOTIFY.REFUSED', [`${refusal.collection}: not permitted`]);
  }
}
