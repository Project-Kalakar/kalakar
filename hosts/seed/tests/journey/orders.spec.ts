/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
test.use({ serviceWorkers: 'block' });
// Synthetic order only. No customer names, addresses, refunds or provider requests.
const ref = (kind: string, n: string) => kind + '_' + n.repeat(26);
const user = ref('user', '1'),
  buyer = ref('user', '2'),
  order = ref('order', '3'),
  piece = ref('piece', '4');
const placedAt = '2026-11-04T06:30:00.000Z';
const summary = {
  order,
  buyer,
  placedAt,
  pieces: 1,
  isSynthetic: true,
  payableMinor: '150000',
  hasPayment: true,
  state: 'delivered' as const,
};
const detail = {
  ...summary,
  payment: {
    kind: 'recorded' as const,
    intent: ref('pay', '5'),
    state: 'captured' as const,
    capturedMinor: '150000',
    refundedMinor: '0',
    gateway: 'stand_in' as const,
    capturedAt: placedAt,
  },
  cancelReason: null,
  lines: [{ piece, listing: ref('listing', '6'), unitPriceMinor: '150000', lineNo: 1 }],
  promise: {
    dispatchBy: '2026-11-05',
    deliveryEarliest: '2026-11-06',
    deliveryLatest: '2026-11-08',
  },
  timeline: [
    {
      kind: 'delivered',
      confidence: 'reported' as const,
      occurredAt: '2026-11-07T09:00:00.000Z',
      expectedOn: null,
    },
  ],
  returns: [
    {
      piece,
      state: 'requested' as const,
      requestedAt: '2026-11-07T10:00:00.000Z',
      claim: 'RET.MISDESCRIBED' as const,
    },
  ],
};

for (const width of [390, 1440]) {
  test('Staff order list and payment state at ' + String(width), async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const older = ref('order', '7');
    const unexpected: string[] = [];
    let fail = true,
      wrong: 'scope' | 'order' | undefined,
      bank = false;
    const reads: unknown[] = [];
    await page.route('**/api/admin/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice('/api/admin'.length);
      const reply = (json: unknown) => route.fulfill({ json });
      if (path === '/session')
        return reply({
          userRef: user,
          isSynthetic: true,
          elevatedUntil: null,
          sessionExpiresAt: '2099-01-01T10:00:00.000Z',
          mayApprove: false,
          permissions: ['order.view'],
        });
      if (path === '/overview') return reply({ at: placedAt, synthetic: true });
      if (path === '/orders/list') {
        if (fail) return route.fulfill({ status: 503 });
        const query = request.postDataJSON() as { state?: string; before?: string };
        if (query.state === 'closed') return reply({ items: [], next: null });
        if (query.before) {
          if (query.before !== order || query.state !== 'delivered') unexpected.push(path);
          return reply({ items: [{ ...summary, order: older, hasPayment: false }], next: null });
        }
        return reply({ items: [summary], next: order });
      }
      if (path === '/orders/read') {
        reads.push(request.postDataJSON());
        if (wrong === 'scope') return reply({ ...detail, isSynthetic: false });
        if (wrong === 'order') return reply({ ...detail, order: older });
        return reply(bank ? detail : { ...detail, payment: { kind: 'unavailable' } });
      }
      if (path === '/returns/list') return reply([]);
      unexpected.push(path);
      return route.fulfill({ status: 404 });
    });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const shot = async (name: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
        .toBe(0);
      await info.attach(name + '-' + String(width), {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    };
    await page.goto('/');
    if (width === 390) await button('Menu').click();
    await button('Orders').click();
    const retry = button('Try again');
    await expect(retry).toBeVisible();
    fail = false;
    await retry.click();
    await expect(button(order)).toBeVisible();
    await shot('orders');
    const filter = page.getByRole('combobox', { name: 'Fulfilment' });
    await filter.selectOption('closed');
    await expect(page.getByText('No orders on this page.')).toBeVisible();
    await filter.selectOption('delivered');
    await button('Older orders').click();
    await expect(button(older)).toBeVisible();
    await expect(button('View payment')).toHaveCount(0);
    await expect(page.getByText('None linked')).toBeVisible();
    await expect(page.locator('#orders-title')).toBeFocused();
    await expect(filter).toHaveValue('delivered');
    await expect(button('Older orders')).toHaveCount(0);
    await button('Newest orders').click();
    await expect(button(order)).toBeVisible();
    await page.getByLabel('Order ID').fill('invalid');
    await button('Find order').click();
    await expect(page.getByText('Enter the complete order ID.')).toBeVisible();
    expect(reads).toEqual([]);
    await button(order).press('Enter');
    await expect(page.getByRole('heading', { name: 'Order details' })).toBeFocused();
    await expect(page.getByText(/Payment status unavailable/)).toBeVisible();
    await expect(page.getByText('Reported')).toBeVisible();
    bank = true;
    await button('Refresh order').click();
    await expect(page.getByText('Test gateway')).toBeVisible();
    await expect(page.getByText(detail.payment.intent)).toBeVisible();
    await expect(page.getByRole('heading', { name: '₹1,500 total' })).toBeVisible();
    await shot('order');
    await button('Back to orders').click();
    await expect(page.locator('#orders-title')).toBeFocused();
    await expect(filter).toHaveValue('delivered');
    wrong = 'scope';
    await page.getByLabel('Order ID').fill(order);
    await button('Find order').click();
    await expect(page.getByText(/Order unavailable/)).toBeVisible();
    await expect(page.getByText(detail.payment.intent)).toHaveCount(0);
    wrong = 'order';
    await button('Back to orders').click();
    await expect(button(order)).toBeVisible();
    await button('View payment').click();
    await expect(page.getByText(/Order unavailable/)).toBeVisible();
    await expect(page.getByText(detail.payment.intent)).toHaveCount(0);
    wrong = undefined;
    await button('Refresh order').click();
    await button('Open returns queue').click();
    await expect(page.locator('#returns-heading')).toBeFocused();
    await expect(page.getByText('No return is waiting for a decision.')).toBeVisible();
    expect(reads).toEqual(Array.from({ length: 5 }, () => ({ order })));
    expect(unexpected).toEqual([]);
  });
}
