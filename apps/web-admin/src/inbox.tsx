import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button, Notice } from '@kalakar/ui';
import { useCallback, useState } from 'react';
import { call } from './api.js';
import { useForm } from './forms.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';

// The in-app centre (task 2.39; DM-16 §07): what Kalakar told the signed-in member of staff, kept
// whether or not any other channel reached them.
type Item = AdminOutput<'inbox'>['items'][number];

function Message({ item, onChanged }: { readonly item: Item; readonly onChanged: () => void }) {
  const read = useForm(async () => {
    await call('markRead', { notification: item.notification });
    onChanged();
  });
  return (
    <li className="grid gap-1 border-b pb-3 text-sm">
      <span
        lang={item.locale === 'hi_IN' ? 'hi' : 'en'}
        className={item.readAt === null ? 'font-semibold' : ''}
      >
        {item.text}
      </span>
      <span className="text-xs">
        {formatDateTime(item.createdAt)} · {labelOf(item.category)}
        {item.isSynthetic && ' · test account'}
        {item.readAt === null ? ' · not read' : ` · read ${formatDateTime(item.readAt)}`}
      </span>
      {read.feedback !== undefined && <Notice error>{read.feedback}</Notice>}
      {item.readAt === null && (
        <form onSubmit={read.submit} aria-label={`Mark ${item.notification} read`}>
          <Button type="submit" variant="secondary" disabled={read.busy}>
            Mark read
          </Button>
        </form>
      )}
    </li>
  );
}

/** The Messages section of the console. */
export function InboxScreen() {
  const [revision, setRevision] = useState(0);
  const [pages, setPages] = useState(1);
  const load = useCallback(async () => {
    let page = await call('inbox', {});
    const items = [...page.items];
    for (let n = 1; n < pages && page.next !== null; n++) {
      page = await call('inbox', { before: page.next });
      items.push(...page.items);
    }
    return { items, unread: page.unread, more: page.next !== null };
  }, [revision, pages]);
  const all = usePanel(load);
  const changed = () => {
    setRevision((n) => n + 1);
  };
  return (
    <section className="auth-panel grid gap-3 p-5" aria-labelledby="inbox-heading">
      <h2 id="inbox-heading" className="font-semibold">
        Messages
      </h2>
      <PanelResult
        data={all.result}
        retry={all.reload}
        render={({ items, unread, more }) => (
          <>
            <p className="text-sm" aria-label="Messages not read">
              {unread === 0 ? 'Nothing unread.' : `${unread.toString()} not read.`}
            </p>
            {items.length === 0 ? (
              <p className="text-sm">No messages yet.</p>
            ) : (
              <ul className="grid gap-3">
                {items.map((item) => (
                  <Message key={item.notification} item={item} onChanged={changed} />
                ))}
              </ul>
            )}
            {more && (
              <Button
                variant="secondary"
                onClick={() => {
                  setPages((n) => n + 1);
                }}
              >
                Older messages
              </Button>
            )}
          </>
        )}
      />
    </section>
  );
}
