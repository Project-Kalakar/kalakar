/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
test.use({ serviceWorkers: 'block' });

// Isolated sample requests. The browser has no real note or account.
const sample = 'Synthetic note for review';
const id = (n: number) => '01920000-0000-7000-8000-' + String(n).padStart(12, '0');
const first = {
  request: id(1),
  order: 'order_' + '1'.repeat(26),
  piece: 'piece_' + '2'.repeat(26),
  claim: 'RET.DAMAGED_IN_TRANSIT',
  state: 'requested',
  deliveredAt: '2026-09-01T10:00:00.000Z',
  requestedAt: '2026-09-02T10:00:00.000Z',
  windowEndsAt: '2026-09-08T10:00:00.000Z',
  hasNote: true,
  isSynthetic: true,
  decidedAt: null,
  reasoning: null,
  approvable: true,
};
const next = {
  ...first,
  request: id(2),
  order: 'order_' + '3'.repeat(26),
  piece: 'piece_' + '4'.repeat(26),
  requestedAt: '2026-09-02T11:00:00.000Z',
  claim: 'RET.CHANGED_MIND',
  approvable: false,
  hasNote: false,
};
for (const width of [390, 1440]) {
  test('Return decisions and private explanations at ' + String(width), async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    let items = [first, next],
      fail = true;
    let hold = false;
    let releaseNote!: () => void;
    const firstRead = new Promise<void>((resolve) => {
      releaseNote = resolve;
    });
    let release!: () => void;
    const pending = new Promise<boolean>((resolve) => {
      release = () => {
        resolve(true);
      };
    });
    let rights = [
      'order.view',
      'order.return.approve',
      'order.return.reject',
      'privacy.token.detokenize',
    ];
    const unexpected: string[] = [],
      decisions: unknown[] = [],
      reads: unknown[] = [];
    await page.route('**/api/admin/**', async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.slice('/api/admin'.length);
      const reply = (json: unknown) => route.fulfill({ json });
      if (path === '/session')
        return reply({
          userRef: 'user_' + '2'.repeat(26),
          isSynthetic: true,
          elevatedUntil: null,
          sessionExpiresAt: '2099-01-01T10:00:00.000Z',
          mayApprove: false,
          permissions: rights,
        });
      if (path === '/overview') return reply({ at: first.requestedAt, synthetic: true });
      if (path === '/returns/list') {
        if (fail) return route.fulfill({ status: 503 });
        return reply(items);
      }
      if (path === '/returns/note') {
        reads.push(req.postDataJSON());
        if (reads.length === 1) await firstRead;
        return reply({ note: sample });
      }
      if (path === '/returns/decide') {
        const body = req.postDataJSON() as { request: string };
        if (hold) {
          await pending;
          return route.fulfill({ status: 503 });
        }
        decisions.push(body);
        items = items.filter((i) => i.request !== body.request);
        return route.fulfill({ status: 204 });
      }
      unexpected.push(path);
      return route.fulfill({ status: 404 });
    });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const go = async () => {
      await page.goto('/');
      if (width === 390) await button('Menu').click();
      await button('Returns').click();
    };
    const reveal = button('Read buyer’s note');
    const submit = button('Record the decision');
    const accept = page.getByRole('radio', { name: /Approve/ });
    const decline = page.getByRole('radio', { name: 'Decline' });
    const reason = page.getByLabel('Reasons the buyer will read');
    await go();
    const retry = button('Try again');
    await expect(retry).toBeVisible();
    fail = false;
    await retry.click();
    await expect(page.getByRole('heading', { name: 'Damaged in transit' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Return requests' })).toBeVisible();
    await expect(accept).not.toBeChecked();
    await expect(decline).not.toBeChecked();
    await expect(button('Review ' + first.request)).toHaveCSS('font-family', /DM Mono/);
    await expect(page.getByText(/2 Sep[t]? 2026, 15:30 IST/)).toBeVisible();
    await expect(submit).toBeDisabled();
    expect(reads).toEqual([]);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBe(0);
    await info.attach('returns-' + String(width), {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    // A late note must stay hidden even when the reviewer goes back to the original request.
    const second = button('Review ' + next.request);
    const response = page.waitForResponse('**/api/admin/returns/note');
    await reveal.click();
    await expect.poll(() => reads.length).toBe(1);
    await expect(reveal).toBeDisabled();
    await second.press('Enter');
    await expect(page.getByRole('heading', { name: 'Changed their mind' })).toBeVisible();
    releaseNote();
    await (await response).finished();
    await expect(page.getByText(sample)).toHaveCount(0);
    await button('Review ' + first.request).press('Enter');
    await expect(reveal).toBeEnabled();
    await expect(page.getByText(sample)).toHaveCount(0);
    await reveal.click();
    await expect(page.getByText(sample)).toBeVisible();
    await button('Hide note').click();
    await expect(page.getByText(sample)).toHaveCount(0);
    await reveal.click();
    await expect(page.getByText(sample)).toBeVisible();
    await accept.check();
    await reason.fill('Synthetic approval details');
    hold = true;
    await submit.click();
    await expect(button('Refresh requests')).toBeDisabled();
    await expect(second).toBeDisabled();
    await expect(page.getByText(sample)).toHaveCount(0);
    await expect(reveal).toBeDisabled();
    release();
    await expect(page.getByText(/The request could not be completed/)).toBeVisible();
    await expect(page.getByText(sample)).toHaveCount(0);
    await expect(reason).toHaveValue('Synthetic approval details');
    hold = false;
    await reveal.click();
    await expect(page.getByText(sample)).toBeVisible();
    await second.press('Enter');
    await expect(page.locator('#return-panel')).toBeFocused();
    await expect(page.getByText(sample)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Changed their mind' })).toBeVisible();
    await expect(page.getByText(sample)).toHaveCount(0);
    await expect(reveal).toHaveCount(0);
    await expect(accept).toHaveCount(0);
    await expect(reason).toHaveValue('');
    await expect(decline).not.toBeChecked();
    await decline.check();
    await reason.fill('   ');
    await submit.click();
    await expect(page.getByText(/Enter a reason before recording/)).toBeVisible();
    expect(decisions).toEqual([]);
    await reason.fill('  Synthetic decline  ');
    await submit.click();
    await expect(page.getByText('Decision recorded.')).toBeVisible();
    await expect(accept).not.toBeChecked();
    await expect(reason).toHaveValue('');
    await expect(page.getByText(sample)).toHaveCount(0);
    expect(decisions).toEqual([
      { request: next.request, approve: false, reasoning: 'Synthetic decline' },
    ]);
    rights = ['order.view'];
    await go();
    await expect(page.getByRole('heading', { name: 'Damaged in transit' })).toBeVisible();
    await expect(page.getByRole('radio')).toHaveCount(0);
    await expect(reveal).toHaveCount(0);
    await expect(submit).toHaveCount(0);
    rights = ['order.view', 'order.return.approve'];
    await go();
    await expect(accept).not.toBeChecked();
    await expect(decline).toHaveCount(0);
    await expect(reveal).toHaveCount(0);
    await accept.check();
    await reason.fill('Synthetic approval');
    await submit.click();
    await expect(page.getByText('No return is waiting for a decision.')).toBeVisible();
    expect(decisions[1]).toEqual({
      request: first.request,
      approve: true,
      reasoning: 'Synthetic approval',
    });
    expect(reads).toEqual(Array.from({ length: 4 }, () => ({ request: first.request })));
    const refresh = button('Refresh requests');
    items = [first, { ...next, isSynthetic: false }];
    await refresh.click();
    await expect(page.getByText(/Requests unavailable/)).toBeVisible();
    await expect(button('Review ' + first.request)).toHaveCount(0);
    items = [{ ...first, state: 'approved' }];
    await refresh.click();
    await expect(page.getByText(/Requests unavailable/)).toBeVisible();
    await expect(accept).toHaveCount(0);
    expect(unexpected).toEqual([]);
  });
}
