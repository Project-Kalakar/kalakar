/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
test.use({ serviceWorkers: 'block' });

// Only synthetic text, dates, filters and sessions. No provider or contact point.
const actor = 'user_' + '2'.repeat(26);
const effectiveFrom = '2026-06-03T04:00:00.000Z';
const key = 'sample.piece';
const english = { body: 'Sample {{piece}}', parameters: ['piece'], sample: 'Sample ⟦piece⟧' };
const hindi = { body: 'नमूना {{piece}}', parameters: ['piece'], sample: 'नमूना ⟦piece⟧' };
const publication = { version: 2, isSynthetic: true, effectiveFrom };
const item = { ...publication, key, category: 'piece_news', latest: true, text: english };
const rule = {
  ...publication,
  quietHours: { start: 1265, end: 480 },
  categories: [
    {
      name: 'piece_news',
      purpose: 'transactional',
      urgent: true,
      allowsOptOut: false,
      throttleSeconds: null,
      chains: {
        buyer: [],
        artisan: ['whatsapp', 'sms'],
        staff: ['sms'],
        corporateContact: ['email'],
      },
    },
    {
      name: 'news',
      purpose: 'marketing',
      urgent: false,
      allowsOptOut: true,
      throttleSeconds: 60,
      chains: { buyer: ['email'], artisan: [], staff: [], corporateContact: [] },
    },
  ],
};
const subject = (i: number) => 'notification.delivery/v1/' + String(i).repeat(64);
const choices = [0, 1, 2, 3].map((i) => ({
  subjectRef: subject(i),
  isSynthetic: true,
  quietHours: i >= 2 ? { start: 1260, end: 480 } : null,
  categories: [
    {
      name: 'new_pieces',
      purpose: 'marketing',
      urgent: false,
      allowsOptOut: true,
      throttleSeconds: i % 2 === 1 ? 604800 : null,
      chains: { buyer: ['email'], staff: [], artisan: [], corporateContact: [] },
    },
  ],
}));
const ticket = {
  requestId: '01920000-0000-7000-8000-000000000001',
  permission: 'notification.rules.approve',
  subjectRef: subject(3),
  justification: 'Synthetic reason only',
  requestedBy: actor,
  requestedAt: effectiveFrom,
  expiresAt: '2099-01-01T00:00:00.000Z',
};
const denied = { status: 503, json: { status: 503, title: 'Synthetic register unavailable' } };
const templates = 'notification.template.approve';
const rules = 'notification.rules.approve';
for (const width of [390, 1440]) {
  test('template wording and rule history at ' + String(width), async ({ page }, info) => {
    let permissions = [templates, rules];
    let sample = true;
    let failFirst = true;
    let failNext = true;
    let noRules = false;
    let status = 'none';
    let reviewed = false;
    let approving = false;
    const commands: unknown[] = [];
    const own = () => [
      { ...ticket, state: 'approved', subjectRef: subject(5) },
      { ...ticket, state: 'approved', permission: 'notification.template.approve' },
      { ...ticket, state: 'approved', expiresAt: effectiveFrom },
      { ...ticket, state: 'rejected' },
      ...(status === 'none' ? [] : [{ ...ticket, state: status }]),
    ];

    const reads: unknown[] = [];
    const unexpected: string[] = [];
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/api/admin/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice('/api/admin'.length);
      const reply = (json: unknown) => route.fulfill({ json });
      if (path === '/session')
        return reply({
          userRef: approving ? 'user_' + '3'.repeat(26) : actor,
          isSynthetic: sample,
          elevatedUntil: null,
          sessionExpiresAt: '2099-01-01T00:00:00.000Z',
          mayApprove: true,
          permissions,
        });
      if (path === '/overview') return reply({ at: effectiveFrom, synthetic: true });
      if (path === '/notifications/first/options') return reply(choices);
      if (path === '/approvals/mine') return reply(approving ? [] : own());
      if (path === '/approvals/inbox')
        return reply(
          reviewed
            ? []
            : [
                {
                  ...ticket,
                  subjectRef: subject(5),
                  requestId: '01920000-0000-7000-8000-000000000002',
                },
                ticket,
              ],
        );
      if (path === '/approvals/decide') {
        commands.push(request.postDataJSON());
        reviewed = true;
        return route.fulfill({ status: 204 });
      }
      if (path === '/notifications/first/request') {
        commands.push(request.postDataJSON());
        if (commands.length === 1)
          return route.fulfill({
            status: 403,
            json: {
              status: 403,
              code: 'ACCESS.STEP_UP_REQUIRED',
              title: 'Synthetic verification required',
            },
          });
        status = 'pending';
        return reply({ requestId: ticket.requestId, expiresAt: ticket.expiresAt });
      }
      if (path === '/notifications/first/activate') {
        commands.push(request.postDataJSON());
        return route.fulfill({ status: 204 });
      }
      if (path === '/notifications/templates') {
        const input = request.postDataJSON() as {
          locale: string;
          channel: string;
          after?: unknown;
        };
        reads.push(input);
        if (failFirst) {
          failFirst = false;
          return route.fulfill(denied);
        }
        if (input.after) {
          if (failNext) {
            failNext = false;
            return route.fulfill(denied);
          }
          return reply({
            items: [{ ...item, version: 1, latest: false, text: hindi }],
            next: null,
          });
        }
        if (input.channel === 'sms')
          return reply({ items: [{ ...item, text: null }], next: { key, version: 2 } });
        if (input.channel === 'email') return reply({ items: [], next: null });
        if (input.channel === 'whatsapp')
          return reply({ items: [{ ...item, text: { ...english, sample: null } }], next: null });
        return reply({
          items: [{ ...item, text: input.locale === 'hi_IN' ? hindi : english }],
          next: null,
        });
      }
      if (path === '/notifications/rules') {
        const input = request.postDataJSON() as { before?: number };
        reads.push(input);
        if (noRules) return reply({ items: [], next: null });
        return reply(
          input.before === undefined
            ? { items: [rule], next: 2 }
            : { items: [{ ...rule, version: 1, quietHours: null }], next: null },
        );
      }
      unexpected.push(path);
      return route.fulfill(denied);
    });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const desk = button('Templates and delivery');
    const details = page.getByRole('article', { name: 'Version details' });
    const versions = page.getByRole('list', { name: 'Approved versions' }).getByRole('button');
    const open = async () => {
      await page.goto('/');
      if (width === 390) await button('Menu').click();
    };
    const shot = async (name: string) => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
        .toBe(0);
      await page.evaluate(() => {
        window.scrollTo(0, 0);
      });
      await info.attach(name + '-' + String(width), {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    };

    await open();
    await desk.click();
    await expect(page.getByText('Synthetic register unavailable')).toBeVisible();
    await button('Try again').click();
    await expect(details.getByText(english.sample)).toBeVisible();
    expect(reads).toEqual([
      { channel: 'in_app', locale: 'en_IN' },
      { channel: 'in_app', locale: 'en_IN' },
    ]);
    await button('Hindi').click();
    await expect(details.getByText(hindi.body)).toHaveAttribute('lang', 'hi');
    await expect(details.getByText(hindi.sample)).toHaveAttribute('lang', 'hi');
    await expect(details).toContainText('Sample values only');
    await shot('hindi');
    await button('SMS').click();
    await expect(details).toContainText('withdrew');
    await expect(details).not.toContainText(hindi.sample);
    await expect(versions).toHaveCount(1);
    await button('More versions').click();
    await expect(page.getByText('Synthetic register unavailable')).toBeVisible();
    await expect(details).toContainText('withdrew');
    await button('More versions').click();
    await expect(versions).toHaveCount(2);
    expect(reads.at(-1)).toEqual({ channel: 'sms', locale: 'hi_IN', after: { key, version: 2 } });
    await expect(button('More versions')).toHaveCount(0);
    await expect(versions.nth(1)).toContainText('Earlier');
    await versions.nth(1).click();
    await expect(details).toContainText('Version 1');
    await expect(details.getByText(hindi.sample)).toBeVisible();
    await expect(details).toContainText('SMS · Hindi');
    await shot('earlier');
    await button('WhatsApp').click();
    await expect(details).toContainText('could not be rendered');
    await button('Email').click();
    await expect(page.getByText('No approved versions for Email in Hindi.')).toBeVisible();
    await expect(details).toHaveCount(0);
    await button('Delivery rules').click();
    await expect(details).toContainText('21:05 to 08:00 in the recipient’s time zone');
    expect(reads.at(-1)).toEqual({});
    for (const expected of [
      'WhatsApp → SMS',
      'In app only',
      'transactional · Urgent · No opt-out',
      'No throttle',
      'marketing · Standard · Can opt out',
      'Throttle window of 60 seconds',
    ]) {
      await expect(details).toContainText(expected);
    }
    await expect(details.locator('dd')).toHaveText([
      'In app only',
      'WhatsApp → SMS',
      'SMS',
      'Email',
      'Email',
      'In app only',
      'In app only',
      'In app only',
    ]);
    await shot('policy');
    await button('More versions').click();
    await expect(versions).toHaveCount(2);
    expect(reads.at(-1)).toEqual({ before: 2 });
    await versions.nth(1).click();
    await expect(details).toContainText('No quiet hours');
    noRules = true;
    await button('Refresh versions').click();
    await expect(page.getByText(/No delivery rule is in force/)).toBeVisible();
    await expect(details).toHaveCount(0);
    permissions = [rules];
    await open();
    await desk.click();
    await expect(button('Templates')).toHaveCount(0);
    await expect(page.getByText(/No delivery rule is in force/)).toBeVisible();
    const review = button('Review the first delivery rule');
    await review.click();
    const ask = button('Request a second decision');
    const hours = page.getByRole('combobox', { name: 'Quiet hours', exact: true });
    await expect(hours).toBeVisible();
    await hours.selectOption('yes');
    await expect(ask).toHaveCount(0);
    await page.getByRole('combobox', { name: 'New pieces per buyer' }).selectOption('yes');
    await expect(page.getByText(subject(3))).toBeVisible();
    await expect(page.getByText('Throttle window of one week')).toBeVisible();
    await page.getByLabel('Reason for this proposal').fill(ticket.justification);
    await shot('proposal');
    await ask.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await button('Cancel').click();
    expect(commands).toEqual([{ subjectRef: subject(3), justification: ticket.justification }]);
    await ask.click();
    await expect(page.getByText(/sent for a second decision/)).toBeVisible();
    expect(commands[1]).toEqual(commands[0]);
    await button('Refresh versions').click();
    await review.click();
    await expect(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible();
    const activate = button('Activate version 1');
    await expect(activate).toHaveCount(0);
    approving = true;
    await open();
    await button('Approvals').click();
    const read = button('Read delivery proposal');
    await expect(read).toHaveCount(2);
    await expect(button('Approve')).toHaveCount(0);
    await read.first().click();
    await expect(page.getByText(/This proposal is unavailable/)).toBeVisible();
    const approve = button('Approve delivery rule');
    await expect(approve).toHaveCount(0);
    await read.click();
    await expect(approve).toBeVisible();
    await shot('decision');
    await approve.click();
    await expect(page.getByText('Approval recorded.')).toBeVisible();
    expect(commands[2]).toEqual({ requestId: ticket.requestId, decision: 'approved' });
    approving = false;
    status = 'approved';
    await open();
    await desk.click();
    await review.click();
    await expect(activate).toBeVisible();
    await activate.click();
    expect(commands).toHaveLength(3);
    await page.getByLabel(/Put this exact version/).check();
    await activate.click();
    await expect(page.getByText(/Version 1 was put in force/)).toBeVisible();
    expect(commands[3]).toEqual({ approvalId: ticket.requestId, subjectRef: subject(3) });
    expect(commands).toHaveLength(4);
    sample = false;
    await open();
    await desk.click();
    await expect(page.getByText(/Buyer SMS fallback awaits confirmation/)).toBeVisible();
    await expect(review).toHaveCount(0);
    sample = true;
    permissions = [templates];
    await open();
    await desk.click();
    await expect(button('Delivery rules')).toHaveCount(0);
    await expect(details.getByText(english.sample)).toBeVisible();
    permissions = [];
    await open();
    await expect(button('Messages')).toBeVisible();
    await expect(desk).toHaveCount(0);
    expect(unexpected).toEqual([]);
  });
}
