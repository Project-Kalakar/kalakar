import { z } from 'zod';
import { defineEvent } from './define.js';

/**
 * DM-16 §13: Notification's own topic, keyed by the notification (`notif_`). Not one of the three
 * names a person: no recipient, no parameter, no contact point and no words (DM-16 O16), because the
 * archive keeps them for good.
 */
export const NOTIFICATION_TOPIC = 'kalakar.platform.notification.v1';
const aggregateType = 'notification';

const category = z.string().regex(/^[a-z][a-z_]{1,39}$/);
const recipientKind = z.enum(['buyer', 'artisan', 'staff', 'corporate_contact']);
const channel = z.enum(['whatsapp', 'sms', 'email']);

/** A message exists, in the in-app centre, and its chain will be tried (DM-16 §07). */
export const NotificationQueued = defineEvent({
  topic: NOTIFICATION_TOPIC,
  eventType: 'NotificationQueued',
  eventVersion: 1,
  aggregateType,
  payload: {
    category,
    recipient_kind: recipientKind,
    /** The `notification.delivery` version it was queued under. */
    rule_version: z.int().min(1),
    /** Held for quiet hours or a throttle window, rather than queued to go at once. */
    held: z.boolean(),
  },
});

/** A channel delivered it (DM-16 W15). */
export const NotificationSent = defineEvent({
  topic: NOTIFICATION_TOPIC,
  eventType: 'NotificationSent',
  eventVersion: 1,
  aggregateType,
  payload: { category, recipient_kind: recipientKind, channel },
});

/** Blueprint §10's ops flag: an hour went by and no channel delivered it (DM-16 W22). */
export const NotificationFailed = defineEvent({
  topic: NOTIFICATION_TOPIC,
  eventType: 'NotificationFailed',
  eventVersion: 1,
  aggregateType,
  payload: {
    category,
    recipient_kind: recipientKind,
    /** The channels an attempt was made on, in order; empty when none could be tried. */
    channels_tried: z.array(channel),
    reason_code: z.literal('NOTIFY.CHAIN_EXHAUSTED'),
  },
});
