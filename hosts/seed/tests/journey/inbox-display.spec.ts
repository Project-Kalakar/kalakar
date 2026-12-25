/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });
const at = '2026-12-25T09:30:00.000Z';
const readTime = '2026-12-25T09:35:00.000Z';

const actor = 'user_' + '1'.repeat(26);
const ref = (n: number) => 'notif_' + String(n).repeat(26);
const hindi = {
  notification: ref(1),
  text: 'नमूना संदेश।',
  category: 'desk',
  createdAt: at,
  isSynthetic: true,
  locale: 'hi_IN',
  readAt: null,
};
const english = {
  ...hindi,
  notification: ref(2),
  locale: 'en_IN',
  text: 'Sample review requested.',
};
const older = {
  ...english,
  notification: ref(3),
  createdAt: '2026-12-24T04:30:00Z',
  readAt: at,
  text: 'Sample received.',
};
const arrival = {
  ...english,
  notification: ref(4),
  createdAt: '2026-12-25T09:31:00.000Z',
  readAt: '2026-12-25T09:32:00.000Z',
  text: 'Sample read in another tab.',
};

for (const width of [390, 1440])
  test(
    'messages preserve language, paging, retries and read status at ' + String(width),
    async ({ page }, info) => {
      let failed = true;
      let read = false;
      let refreshFailed = false;
      const pending = Promise.withResolvers<boolean>();
      const loads: unknown[] = [];
      const writes: unknown[] = [];
      const unexpected: string[] = [];
      await page.setViewportSize({ width, height: 900 });
      await page.route('**/api/admin/**', async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname.slice('/api/admin'.length);
        const reply = (json: unknown) => route.fulfill({ json });
        if (path === '/session')
          return reply({
            userRef: actor,
            isSynthetic: true,
            mayApprove: false,
            elevatedUntil: null,
            sessionExpiresAt: '2099-01-01T00:00:00.000Z',
            permissions: [],
          });
        if (path === '/overview') return reply({ at, synthetic: true });
        if (path === '/inbox') {
          loads.push(request.postDataJSON());
          const unread = read ? 1 : 2;
          if (read && !refreshFailed) {
            refreshFailed = true;
            return route.fulfill({
              status: 503,
              json: { title: 'Refresh interrupted', status: 503 },
            });
          }
          if (read && request.postData()?.includes(ref(1)))
            return reply({ items: [english, older], unread, next: null });
          if (request.postData()?.includes(ref(2))) {
            if (failed) {
              await pending.promise;
              failed = false;
              return route.fulfill({
                status: 503,
                json: { title: 'Inbox unavailable', status: 503 },
              });
            }
            return reply({ items: [older], unread, next: null });
          }
          if (read)
            return reply({
              items: [arrival, { ...hindi, readAt: readTime }],
              unread,
              next: ref(1),
            });
          return reply({ items: [hindi, english], unread, next: ref(2) });
        }
        if (path === '/inbox/read') {
          writes.push(request.postDataJSON());
          if (writes.length === 1)
            return route.fulfill({
              status: 409,
              json: { status: 409, title: 'The message changed', code: 'NOTIFY.CHANGED' },
            });
          read = true;
          return route.fulfill({ status: 204 });
        }
        unexpected.push(path);
        return route.fulfill({ status: 403, json: { status: 403, title: 'Unexpected request' } });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const open = async (name: string) => {
        if (width === 390) await button('Menu').click();
        await button(name).click();
      };
      const fits = async () => {
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
          .toBe(0);
      };
      const shot = async (name: string) => {
        await fits();
        await info.attach(name + '-' + String(width), {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        });
      };

      await page.goto('/');
      await open('Messages');
      const count = page.getByLabel('Messages not read');
      await expect(count).toHaveText('2 unread');
      const inbox = page.getByRole('list', { name: 'Inbox' });
      const first = inbox.getByRole('listitem').first();
      await expect(first.getByText(hindi.text)).toHaveAttribute('lang', 'hi');
      await expect(first).toContainText('Test account');
      await expect(first).toContainText('Unread');
      await expect(first.locator('time')).toContainText('15:00 IST');
      await expect(first).toHaveAttribute('data-first', 'true');
      await expect(inbox.getByText(english.text)).toHaveAttribute('lang', 'en');
      await button('Older messages').click();
      try {
        await expect(button('Loading…')).toBeDisabled();
        await expect(first.getByRole('button')).toBeDisabled();
        await expect(inbox).toHaveAttribute('aria-busy', 'true');
      } finally {
        pending.resolve(true);
      }
      await expect(page.getByText(/Inbox unavailable/)).toBeVisible();
      await expect(first).toContainText(hindi.text);
      await button('Older messages').click();
      await expect(inbox.getByRole('listitem')).toHaveCount(3);
      await expect(button('Older messages')).toHaveCount(0);
      await expect(inbox.getByText(older.text)).toBeVisible();
      expect(loads).toEqual([{}, { before: ref(2) }, { before: ref(2) }]);
      await shot('messages');
      const mark = first.getByRole('button', { name: 'Mark read' });
      await mark.click();
      await expect(page.getByText(/The message changed/)).toBeVisible();
      await expect(count).toHaveText('2 unread');
      await mark.click();
      await expect(page.getByText(/Refresh interrupted/)).toBeVisible();
      await expect(mark).toBeDisabled();
      await expect(count).toHaveCount(0);
      await expect(inbox.getByText(older.text)).toBeVisible();
      await button('Refresh messages').click();
      await expect(count).toHaveText('1 unread');
      await expect(first).toContainText(arrival.text);
      const marked = inbox.getByRole('listitem').filter({ hasText: hindi.text });
      await expect(marked.getByRole('button')).toHaveCount(0);
      await expect(marked).toContainText('Read');
      await expect(marked.locator('time').last()).toHaveAttribute('datetime', readTime);
      await expect(inbox.getByRole('listitem').filter({ hasText: english.text })).toHaveAttribute(
        'data-first',
        'true',
      );
      await expect(inbox.getByText(older.text)).toBeVisible();
      await expect(inbox.getByRole('listitem')).toHaveCount(4);
      await expect(button('Mark read')).toHaveCount(1);
      await expect(page.getByRole('alert')).toHaveCount(0);
      expect(loads.slice(3)).toEqual([{}, {}, { before: ref(1) }]);
      await shot('read');
      expect(writes).toEqual([{ notification: ref(1) }, { notification: ref(1) }]);
      expect(unexpected).toEqual([]);
    },
  );
