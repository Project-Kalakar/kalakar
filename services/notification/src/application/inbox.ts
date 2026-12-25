import type { InboxItem, InboxPage, NotificationInboxContract } from '@kalakar/contracts';
import { fromDisplayId, isDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import type { AccessContract, Caller } from '@kalakar/permissions';
import type { VaultContract } from '@kalakar/privacy';
import { NotificationError } from '../domain/errors.js';
import { render, templateVersion } from './rules.js';
import { collections, named, nowOf, type NotificationDeps } from './store.js';

export interface InboxDeps extends NotificationDeps {
  readonly access: () => AccessContract;
  readonly vault: () => VaultContract;
}

const PAGE = 20;
const PAGE_AT_MOST = 100;
/** Who a signed-in account can be. A maker has no account yet (request R-0015). */
const ACCOUNT_KINDS = ['staff', 'buyer', 'corporate_contact'] as const;

/**
 * The in-app centre (task 2.39; DM-16 §07): every notification is a record here, whatever became
 * of its chain. Its words are the in-app template version it was queued under, filled in when read.
 */
export function inbox(deps: InboxDeps): NotificationInboxContract {
  /** The signed-in person, by the vault's handle, after SVC-01 confirms the session is theirs. */
  async function principal(caller: Caller): Promise<string | null> {
    const decision = await deps.access().evaluate({ caller, permission: 'account.self.manage' });
    if (decision.kind !== 'permit') throw new NotificationError('NOTIFY.NOT_PERMITTED');
    if (!isDisplayId('user', caller.actor)) throw new NotificationError('NOTIFY.NOT_PERMITTED');
    const user = fromDisplayId('user', caller.actor);
    const found = await deps.vault().principalOf(ACCOUNT_KINDS, user);
    return found?.principalId ?? null;
  }

  return {
    async inbox(caller, page = {}) {
      const recipient = await principal(caller);
      if (recipient === null) return { items: [], unread: 0, next: null };
      const c = collections(deps.mongo.db);
      const limit = Math.min(Math.max(Math.trunc(page.limit ?? PAGE), 1), PAGE_AT_MOST);
      let before: { created: Date; id: string } | undefined;
      if (page.before !== undefined) {
        if (!isDisplayId('notif', page.before)) throw new NotificationError('NOTIFY.UNKNOWN');
        const mark = await c.notification.findOne({
          _id: fromDisplayId('notif', page.before),
          recipient_principal_id: recipient,
        });
        if (mark === null) throw new NotificationError('NOTIFY.UNKNOWN');
        before = { created: mark.created_at, id: mark._id };
      }
      const rows = await c.notification
        .find(
          {
            recipient_principal_id: recipient,
            // Messages can share a clock tick. The cursor uses the whole sort key.
            ...(before === undefined
              ? {}
              : {
                  $or: [
                    { created_at: { $lt: before.created } },
                    { created_at: before.created, _id: { $lt: before.id } },
                  ],
                }),
          },
          { hint: 'notification_inbox' },
        )
        .sort({ created_at: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      const shown = rows.slice(0, limit);
      const items: InboxItem[] = [];
      for (const row of shown) {
        const template = await templateVersion(
          deps.mongo.db,
          row.in_app.template_key,
          'in_app',
          row.in_app.locale,
          row.in_app.template_version,
        );
        const text = template?.body === undefined ? null : render(template.body, row.params);
        items.push({
          notification: toDisplayId('notif', row._id as Id<'notif'>),
          category: row.category,
          // The pinned version always has its words: a withdrawal is a later, bare version.
          text: text ?? row.in_app.template_key,
          locale: row.in_app.locale,
          createdAt: row.created_at,
          readAt: row.read_at ?? null,
          isSynthetic: row.is_synthetic,
        });
      }
      const unread = await c.notification.countDocuments({
        recipient_principal_id: recipient,
        read_at: { $exists: false },
      });
      const last = shown.at(-1);
      const next =
        rows.length > limit && last !== undefined
          ? toDisplayId('notif', last._id as Id<'notif'>)
          : null;
      return { items, unread, next } satisfies InboxPage;
    },

    async markRead(caller, notification) {
      const recipient = await principal(caller);
      if (recipient === null || !isDisplayId('notif', notification)) {
        throw new NotificationError('NOTIFY.UNKNOWN');
      }
      const c = collections(deps.mongo.db);
      const row = await c.notification.findOne({
        _id: fromDisplayId('notif', notification),
        recipient_principal_id: recipient,
      });
      if (row === null) throw new NotificationError('NOTIFY.UNKNOWN');
      if (row.read_at !== undefined) return;
      const now = nowOf(deps);
      // An edge like any other: on the version read, so a dispatcher's move in between wins and this
      // is asked again (DM-16 W07).
      const moved = await named('notification', () =>
        c.notification.updateOne(
          { _id: row._id, version: row.version, read_at: { $exists: false } },
          {
            $set: {
              read_at: now < row.created_at ? row.created_at : now,
              version: row.version + 1,
              updated_at: now < row.updated_at ? row.updated_at : now,
            },
          },
        ),
      );
      if (moved.matchedCount === 0) throw new NotificationError('NOTIFY.CHANGED');
    },
  };
}
