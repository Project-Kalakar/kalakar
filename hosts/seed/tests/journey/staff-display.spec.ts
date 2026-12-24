/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('staff filters, permission labels and invitation privacy at 390 and 1440', async ({
  page,
}, info) => {
  const ref = (digit: string) => 'user_' + digit.repeat(26);
  const future = '2099-01-01T00:00:00.000Z';
  const entries = ['active', 'active', 'suspended', 'locked', 'closed', 'pending_activation'].map(
    (status, index) => ({
      userRef: ref(String(index)),
      status,
      roles: index === 0 ? ['SUPER_ADMIN', 'FOUNDER'] : ['ADMIN'],
    }),
  );
  const role = {
    name: 'ADMIN',
    description: 'Synthetic role',
    assignable: true,
    invitable: true,
    permissions: [
      'system.role.view',
      'system.role.assign',
      'system.super_admin.grant',
      'privacy.token.detokenize',
    ],
    sensitivity: {
      'system.role.view': 'standard',
      'system.role.assign': 'step_up',
      'system.super_admin.grant': 'dual_control',
    },
  };
  let full = true;
  let pending = true;
  const unexpected: string[] = [];
  // The response and clipboard are both local fakes. No invitation leaves this page.
  const token = 'a'.repeat(43);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
  });
  await page.route('**/api/admin/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const result = (json: unknown) => route.fulfill({ json });
    if (path === '/api/admin/session')
      return result({
        userRef: ref('0'),
        isSynthetic: true,
        mayApprove: false,
        sessionExpiresAt: future,
        elevatedUntil: null,
        permissions: full
          ? [
              'system.role.view',
              'system.role.assign',
              'system.user.suspend',
              'system.user.invite',
              'privacy.token.detokenize',
            ]
          : ['system.role.view'],
      });
    if (path === '/api/admin/overview') return result({ at: future, synthetic: true });
    if (path === '/api/admin/staff') return result(entries);
    if (path === '/api/admin/roles')
      return result([role, { ...role, name: 'SUPER_ADMIN', invitable: false }]);
    if (full && path === '/api/admin/invitations/create') {
      return result({
        invitationId: '019b1000-0000-7000-8000-000000000001',
        expiresAt: future,
        token,
      });
    }
    if (full && path === '/api/admin/invitations')
      return result(
        pending
          ? [
              {
                invitationId: '019b1000-0000-7000-8000-000000000001',
                roleName: 'ADMIN',
                expiresAt: future,
              },
            ]
          : [],
      );
    unexpected.push(path);
    return route.fulfill({ status: 403, json: { title: 'Unexpected request', status: 403 } });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const row = (id: string) => page.getByRole('row').filter({ hasText: ref(id) });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await button('Staff and roles').click();
  await expect(page.getByText('6 of 6 accounts')).toBeVisible();
  await expect(row('0')).toContainText('This is you');
  for (const id of ['0', '4'])
    await expect(row(id).getByRole('button', { name: 'Manage' })).toHaveCount(0);
  await expect(button('Show name')).toHaveCount(6);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await info.attach('staff', { body: await page.screenshot(), contentType: 'image/png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(button('Menu')).toBeVisible();
  const fits = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  };
  await fits();
  await info.attach('staff-phone', { body: await page.screenshot(), contentType: 'image/png' });
  const filter = page.getByLabel('Filter by account ID');
  const state = page.getByLabel('Filter by state');
  await state.selectOption('active');
  await expect(page.getByText('2 of 6 accounts')).toBeVisible();
  await filter.fill(' USER_111 ');
  await expect(page.getByText('1 of 6 accounts')).toBeVisible();
  await expect(row('1')).toBeVisible();
  await button('Manage').click();
  const manage = page.getByRole('heading', { name: 'Manage staff' });
  await expect(manage).toBeFocused();
  await expect(button('Suspend account')).toBeVisible();
  await expect(button('Grant role')).toHaveCount(0);
  await fits();
  await button('Close').click();
  await expect(button('Manage')).toBeFocused();
  await button('Manage').click();
  await state.selectOption('');
  await expect(manage).toHaveCount(0);
  await button('Manage').click();
  await state.selectOption('suspended');
  await expect(page.getByText('No accounts match.')).toBeVisible();
  await filter.clear();
  await expect(manage).toHaveCount(0);
  await expect(row('2')).toBeVisible();
  await button('Manage').click();
  await expect(button('Reinstate account')).toBeVisible();
  await expect(button('Suspend account')).toHaveCount(0);
  await button('Roles').click();
  await page
    .locator('summary')
    .filter({ hasText: /^ADMIN$/ })
    .click();
  const permission = (name: string) => page.getByRole('listitem').filter({ hasText: name });
  await expect(page.getByRole('heading', { name: 'system', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'privacy', exact: true })).toBeVisible();
  await expect(permission('system.role.view')).toContainText('Standard');
  await expect(permission('system.role.assign')).toContainText('Step-up');
  await expect(permission('system.super_admin.grant')).toContainText('Two-person');
  await expect(permission('privacy.token.detokenize')).toContainText('Level unavailable');
  await fits();
  await button('Invite staff').click();
  await expect(page.getByLabel('Invitee email')).toBeVisible();
  await expect(page.getByRole('option')).toHaveText(['Choose a role', 'ADMIN']);
  await expect(button('Create invitation')).toBeVisible();
  await page.getByLabel('Invitee email').fill('fictional@example.test');
  await page.getByLabel('Role', { exact: true }).selectOption('ADMIN');
  await button('Create invitation').click();
  const link = page.getByLabel('Invitation link');
  await expect(link).toHaveValue(new URL('/invite#token=' + token, page.url()).href);
  await button('Copy link').click();
  await expect(page.getByText('Select and copy the invitation link above.')).toBeVisible();
  await button('Done').click();
  await expect(link).toHaveCount(0);
  await expect(button('Your pending invitations')).toHaveAttribute('aria-pressed', 'true');
  await button('Staff').click();
  await button('Your pending invitations').click();
  await expect(button('Show email')).toBeVisible();
  await expect(page.locator('input[name=invitationId]')).toHaveValue(
    '019b1000-0000-7000-8000-000000000001',
  );
  pending = false;
  await button('Refresh invitations').click();
  await expect(page.getByText('No pending invitations.')).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  full = false;
  await page.reload();
  await button('Staff and roles').click();
  await expect(row('1')).toBeVisible();
  for (const name of ['Show name', 'Invite staff', 'Your pending invitations', 'Manage'])
    await expect(button(name)).toHaveCount(0);
  await button('Roles').click();
  await expect(page.locator('summary')).toHaveCount(2);
  expect(unexpected).toEqual([]);
});
