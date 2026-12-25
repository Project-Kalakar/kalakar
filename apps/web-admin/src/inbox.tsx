import type { AdminOutput } from '@kalakar/contracts/admin';
import { Button, Notice } from '@kalakar/ui';
import { useState } from 'react';
import './inbox.css';
import { call, errorMessage } from './api.js';
import { formatDateTime, labelOf, PanelResult, usePanel } from './panel.js';

// The in-app centre (task 2.39; DM-16 §07): what Kalakar told the signed-in member of staff, kept
// whether or not any other channel reached them.
type Item = AdminOutput<'inbox'>['items'][number];

type Page = AdminOutput<'inbox'>;

const readFirst = () => call('inbox', {});

export function InboxScreen() {
  const panel = usePanel(readFirst);
  return (
    <section aria-labelledby="inbox-heading" className="staff-inbox">
      {panel.result.kind !== 'ready' && <Heading />}
      <PanelResult
        data={panel.result}
        retry={panel.reload}
        render={(initial) => <Messages initial={initial} />}
      />
    </section>
  );
}

function Heading({ unread }: { unread?: number }) {
  return (
    <header>
      <div>
        <span className="kicker">Workspace &nbsp; / &nbsp; Inbox</span>
        <h1 id="inbox-heading">Messages</h1>
      </div>
      {unread !== undefined && (
        <span
          className="inbox-total"
          aria-live="polite"
          aria-label="Messages not read"
          data-clear={unread === 0}
        >
          {unread === 0 ? 'Nothing unread.' : String(unread) + ' unread'}
        </span>
      )}
    </header>
  );
}

function Messages({ initial }: { initial: Page }) {
  const [page, set] = useState(initial);
  const [pageCount, count] = useState(1);
  const [busy, working] = useState<string>();
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [error, fail] = useState<string>();
  const [status, report] = useState('');
  async function run(action: string, work: () => Promise<void>) {
    if (busy) return;
    working(action);
    fail(undefined);
    report('');
    try {
      await work();
    } catch (reason) {
      fail(errorMessage(reason));
    } finally {
      working(undefined);
    }
  }
  // Each additional page costs one request. Keep the last good list if it fails.
  async function more() {
    if (page.next === null) return;
    const next = await call('inbox', { before: page.next });
    set({ ...next, items: [...page.items, ...next.items] });
    count((n) => n + 1);
    report(
      next.items.length === 1
        ? 'One older message loaded.'
        : String(next.items.length) + ' older messages loaded.',
    );
  }
  async function read(item: Item) {
    await call('markRead', { notification: item.notification });
    // If a later read fails, retry only the refresh, never the confirmed write.
    try {
      await refresh();
    } catch (reason) {
      setNeedsRefresh(true);
      throw reason;
    }
  }
  async function refresh() {
    // The server owns the read clock and unread count. Keep the loaded row even
    // if a new message arrives during the refresh and moves the page boundary.
    let next = await readFirst();
    const oldest = page.items.at(-1)?.notification;
    const rows = [...next.items];
    // Re-read at most the previously loaded pages plus one for new arrivals.
    // If history was shortened, never walk the entire archive for a lost cursor.
    let remaining = pageCount;
    while (
      next.next !== null &&
      oldest &&
      !next.items.some((row) => row.notification === oldest) &&
      remaining > 0
    ) {
      next = await call('inbox', { before: next.next });
      rows.push(...next.items);
      remaining--;
    }
    count(pageCount - remaining + 1);
    set({ ...next, items: rows });
    setNeedsRefresh(false);
    report('Message marked read.');
  }
  const firstUnread = page.items.find((row) => row.readAt === null);
  return (
    <>
      {needsRefresh ? <Heading /> : <Heading unread={page.unread} />}
      {needsRefresh && (
        <Notice>Message marked read. Refresh to see the latest list and unread count.</Notice>
      )}
      {error && <Notice error>{error}</Notice>}
      {needsRefresh && (
        <div>
          <Button
            variant="secondary"
            disabled={busy !== undefined}
            onClick={() => {
              void run('refresh', refresh);
            }}
          >
            Refresh messages
          </Button>
        </div>
      )}
      <span role="status" className="sr-only">
        {status}
      </span>
      {page.items.length === 0 ? (
        <Notice>No messages yet.</Notice>
      ) : (
        <ul aria-label="Inbox" aria-busy={busy !== undefined}>
          {page.items.map((item) => {
            const unread = item.readAt === null;
            return (
              <li key={item.notification} data-first={item === firstUnread}>
                <div>
                  <span className="kicker">
                    {labelOf(item.category)}
                    {unread && ' · Unread'}
                    {item.isSynthetic && ' · Test account'}
                  </span>
                  <p lang={item.locale === 'hi_IN' ? 'hi' : 'en'} data-unread={unread}>
                    {item.text}
                  </p>
                  <time dateTime={item.createdAt}>{formatDateTime(item.createdAt)}</time>
                </div>
                {item.readAt === null ? (
                  <Button
                    variant="secondary"
                    disabled={needsRefresh || busy !== undefined}
                    onClick={() => {
                      void run(item.notification, () => read(item));
                    }}
                  >
                    {busy === item.notification ? 'Marking…' : 'Mark read'}
                  </Button>
                ) : (
                  <small>
                    Read <time dateTime={item.readAt}>{formatDateTime(item.readAt)}</time>
                  </small>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {page.next !== null && (
        <div>
          <Button
            variant="secondary"
            disabled={needsRefresh || busy !== undefined}
            onClick={() => {
              void run('older', more);
            }}
          >
            {busy === 'older' ? 'Loading…' : 'Older messages'}
          </Button>
        </div>
      )}
    </>
  );
}
