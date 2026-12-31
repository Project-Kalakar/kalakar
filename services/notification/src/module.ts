import {
  ACCESS,
  NOTIFICATION_INBOX,
  NOTIFICATION_REGISTER,
  FIRST_DELIVERY,
  TEMPLATE_WRITING,
  STAFF,
  NOTIFICATION_SUPPRESSION,
  PIECE_TRAVEL,
  PAYMENT_RECIPIENT,
  VAULT,
  environment,
  type KalakarModule,
} from '@kalakar/contracts';
import { createMongo } from '@kalakar/mongo';
import { mongoSource } from '@kalakar/outbox';
import { hasNotificationV13 } from './application/store.js';
import { dispatch } from './application/dispatch.js';
import { templateWriting } from './application/template-writing.js';
import { firstRule } from './application/first-rule.js';
import { register } from './application/register.js';
import { inbox } from './application/inbox.js';
import { suppression } from './application/suppression.js';
import { NotificationError } from './domain/errors.js';
import { emailFrom } from './infrastructure/email.js';
import {
  artisanEvents,
  batchEvents,
  consentMirror,
  hubEvents,
  payoutEvents,
  paymentEvents,
  userEvents,
} from './events/consumers.js';

/**
 * SVC-15 · DM-16, on MongoDB. Without its database it is off, which its health says; in production
 * only on purpose (`NOTIFICATION_OFF=true`), as Catalogue is. Off, the vault cannot carry out an
 * erasure, because the suppression it must record first has nowhere to go.
 *
 * No provider and no reader of contact points exist yet (tasks 2.33 to 2.35, request R-0009), so the
 * dispatcher tries no channel: a chain that starts ends at its hour with an ops flag, and the in-app
 * record stands. With no `notification.delivery` version, nothing is queued at all.
 */
export const NOTIFICATION: KalakarModule = {
  folder: 'services/notification',
  async start({ env, contracts, provide, alarm }) {
    const uri = env['NOTIFICATION_MONGODB_URI']?.trim();
    if (!uri) {
      if (environment(env) === 'production' && env['NOTIFICATION_OFF'] !== 'true') {
        throw new NotificationError('NOTIFY.NOT_CONFIGURED');
      }
      const unavailable = () => Promise.reject(new NotificationError('NOTIFY.NOT_CONFIGURED'));
      provide(TEMPLATE_WRITING, {
        options: unavailable,
        request: unavailable,
        preview: unavailable,
        approve: unavailable,
        activate: unavailable,
      });
      provide(FIRST_DELIVERY, {
        choices: unavailable,
        request: unavailable,
        activate: unavailable,
      });
      provide(NOTIFICATION_REGISTER, { templates: unavailable, rules: unavailable });
      provide(NOTIFICATION_INBOX, {
        inbox: () => Promise.resolve({ items: [], unread: 0, next: null }),
        markRead: () => Promise.reject(new NotificationError('NOTIFY.NOT_CONFIGURED')),
      });
      return { health: [{ name: 'notification', off: true, check: () => Promise.resolve() }] };
    }
    const mongo = createMongo({ uri, database: 'kalakar_notification' });
    const check = async () => {
      const seeded = await mongo.db.collection('invariant').findOne({}, { projection: { _id: 1 } });
      if (seeded === null) throw new NotificationError('NOTIFY.SCHEMA_NOT_APPLIED');
    };
    let paymentReady: boolean;
    try {
      await check();
      paymentReady = await hasNotificationV13(mongo.db);
    } catch (error) {
      await mongo.close();
      throw error;
    }
    // Task 2.34: no message reaches it until a reader of contact points exists (R-0009).
    const email = emailFrom(env);
    const vault = () => contracts.resolve(VAULT);
    const deps = {
      mongo,
      vault,
      access: () => contracts.resolve(ACCESS),
      pieces: () => contracts.resolve(PIECE_TRAVEL),
      ...(alarm === undefined ? {} : { alarm }),
    };
    provide(
      TEMPLATE_WRITING,
      templateWriting({
        ...deps,
        staff: () => contracts.resolve(STAFF),
        production: environment(env) === 'production',
      }),
    );
    provide(
      FIRST_DELIVERY,
      firstRule({
        ...deps,
        staff: () => contracts.resolve(STAFF),
        production: environment(env) === 'production',
      }),
    );
    provide(
      NOTIFICATION_REGISTER,
      register({
        mongo,
        staff: () => contracts.resolve(STAFF),
        production: environment(env) === 'production',
      }),
    );
    provide(NOTIFICATION_INBOX, inbox(deps));
    provide(NOTIFICATION_SUPPRESSION, suppression(deps));
    return {
      outboxes: [mongoSource('notification', mongo.db)],
      consumers: [
        consentMirror(deps),
        userEvents(deps),
        artisanEvents(deps),
        batchEvents(deps),
        hubEvents(deps),
        payoutEvents(deps),
        // DM-16 1.2 rejects this topic. Start only after the 1.3 upgrade.
        ...(paymentReady
          ? [paymentEvents({ ...deps, orders: () => contracts.resolve(PAYMENT_RECIPIENT) })]
          : []),
      ],
      jobs: [
        {
          name: 'notification-dispatch',
          every: { kind: 'interval', ms: 30_000 },
          run: () => dispatch({ ...deps, providers: email === undefined ? {} : { email } }),
        },
      ],
      health: [{ name: 'notification', check }],
      async stop() {
        await mongo.close();
      },
    };
  },
};
