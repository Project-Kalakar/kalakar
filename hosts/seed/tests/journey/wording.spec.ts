/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
test.use({ serviceWorkers: 'block' });

// Isolated transport fixtures only. No Identity accounts or provider connections.
const author = 'user_' + '2'.repeat(26);
const reader = 'user_' + '3'.repeat(26);
const subjectRef = 'notification.template/' + 'a'.repeat(64);
const requestId = '01920000-0000-7000-8000-000000000041';
const renderedSha256 = 'b'.repeat(64);
const request = {
  requestId,
  subjectRef,
  requestedBy: author,
  permission: 'notification.template.approve',
  requestedAt: '2026-01-02T10:00:00.000Z',
  expiresAt: '2099-01-01T10:00:00.000Z',
  justification: 'Review a sample notification template',
};
const option = {
  key: 'payout.scheduled',
  category: 'payouts',
  version: 2,
  ruleVersion: 1,
  parameters: ['piece', 'amount_minor', 'due_date'],
  previous: 'पहला नमूना',
};
const body = 'नमूना · वस्तु {{piece}}';
const preview = {
  requestId,
  subjectRef,
  renderedSha256,
  author,
  expiresAt: request.expiresAt,
  key: option.key,
  channel: 'in_app',
  locale: 'hi_IN',
  version: 2,
  ruleVersion: 1,
  category: option.category,
  body,
  parameters: ['piece'],
  rendered: 'नमूना · वस्तु ⟦piece⟧',
  emailSubject: null,
  isSynthetic: true,
};

for (const width of [390, 1440]) {
  test(
    'Sample wording, separate reading and publication at ' + String(width),
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      let reviewer = false;
      let state = 'pending';
      let wrong = true;
      let sample = true;
      let withdraw = false;
      const commands: unknown[] = [];
      const unexpected: string[] = [];
      await page.route('**/api/admin/**', async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname.slice('/api/admin'.length);
        const reply = (json: unknown) => route.fulfill({ json });
        if (path === '/session')
          return reply({
            userRef: reviewer ? reader : author,
            isSynthetic: sample,
            elevatedUntil: null,
            sessionExpiresAt: request.expiresAt,
            mayApprove: true,
            permissions: [request.permission],
          });
        if (path === '/overview') return reply({ at: request.requestedAt, synthetic: sample });
        if (path === '/approvals/mine') return reply(reviewer ? [] : [{ ...request, state }]);
        if (path === '/approvals/inbox')
          return reply(reviewer && state === 'pending' ? [request] : []);
        if (path === '/notifications/templates') return reply({ items: [], next: null });
        if (path === '/notifications/wording/options') {
          const scope = req.postDataJSON() as { locale: string; channel: string };
          return reply(scope.locale === 'hi_IN' && scope.channel === 'in_app' ? [option] : []);
        }
        if (path === '/notifications/wording/request') {
          commands.push(req.postDataJSON());
          return reply({ requestId, expiresAt: request.expiresAt });
        }
        if (path === '/notifications/wording/preview') {
          const ticket = req.postDataJSON() as { requestId: string; subjectRef: string };
          if (ticket.requestId !== requestId || ticket.subjectRef !== subjectRef)
            unexpected.push(path);
          if (wrong)
            return reply({ ...preview, subjectRef: 'notification.template/' + 'f'.repeat(64) });
          return reply(
            withdraw
              ? { ...preview, body: null, parameters: [], rendered: 'Withdraw sample' }
              : preview,
          );
        }
        if (
          path === '/notifications/wording/approve' ||
          path === '/notifications/wording/activate'
        ) {
          commands.push(req.postDataJSON());
          state = path.endsWith('approve') ? 'approved' : 'used';
          return route.fulfill({ status: 204 });
        }
        unexpected.push(path);
        return route.fulfill({ status: 404 });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const go = async (name: string) => {
        await page.goto('/');
        if (width === 390) await button('Menu').click();
        await button(name).click();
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
      const desk = 'Templates and delivery';
      await go(desk);
      const open = button('Write sample wording');
      await open.click();
      await expect(page.getByText(/No messages are available/)).toBeVisible();
      await button('Hindi').click();
      await expect(page.getByRole('heading', { name: 'Sample wording' })).toHaveCount(0);
      await open.click();
      await expect(page.getByRole('heading', { name: 'Sample wording' })).toHaveCount(1);
      await page.getByRole('combobox', { name: 'Message event' }).selectOption(option.key);
      const words = page.getByRole('textbox', { name: 'Message in Hindi' });
      await expect(words).toHaveValue(option.previous);
      const submit = button('Request template review');
      await expect(submit).toBeDisabled();
      const retiring = page.getByLabel(/Withdraw the current wording/);
      await retiring.check();
      await expect(words).toHaveCount(0);
      await expect(button('Request withdrawal')).toBeVisible();
      await retiring.uncheck();
      await words.fill('नमूना · वस्तु ');
      await button('{{piece}}').click();
      await expect(words).toHaveValue(body);
      await shot('write');
      await submit.click();
      await expect(page.getByText(/waiting for another reviewer/)).toBeVisible();
      expect(commands).toEqual([
        { key: option.key, version: 2, ruleVersion: 1, body, channel: 'in_app', locale: 'hi_IN' },
      ]);
      reviewer = true;
      await go('Approvals');
      const read = button('Read message preview');
      await expect(button('Approve')).toHaveCount(0);
      await expect(button('Reject')).toBeVisible();
      await read.click();
      await expect(page.getByText(/preview does not match/)).toBeVisible();
      const approve = button('Approve wording');
      await expect(approve).toHaveCount(0);
      wrong = false;
      await button('Reload preview').click();
      await expect(page.getByText(preview.rendered)).toBeVisible();
      await shot('review');
      await approve.click();
      expect(commands).toHaveLength(1);
      await page.getByLabel(/read the rendered wording/).check();
      await approve.click();
      await expect(page.getByText('Approval recorded.')).toBeVisible();
      expect(commands[1]).toEqual({ requestId, subjectRef, renderedSha256 });
      reviewer = false;
      await go('Approvals');
      await page.getByRole('tab', { name: /Your requests/ }).click();
      await read.click();
      await expect(approve).toHaveCount(0);
      await page.getByLabel(/read the rendered wording/).check();
      await button('Activate wording').click();
      await expect(page.getByText(/Template version put in force/)).toBeVisible();
      expect(commands).toHaveLength(3);
      expect(commands[2]).toEqual({ requestId, subjectRef });
      reviewer = true;
      withdraw = true;
      state = 'pending';
      await go('Approvals');
      await read.click();
      await expect(page.getByText(/Withdraw version 1/)).toBeVisible();
      await expect(button('Approve withdrawal')).toBeVisible();
      await expect(page.getByText(preview.rendered)).toHaveCount(0);
      sample = false;
      await go(desk);
      await expect(button('Hindi')).toBeVisible();
      await expect(open).toHaveCount(0);
      expect(unexpected).toEqual([]);
    },
  );
}
