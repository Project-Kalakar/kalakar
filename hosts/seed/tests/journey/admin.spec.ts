/// <reference lib="dom" />

import { expect, test } from '@playwright/test';
import { ADMIN_PREFIX } from '@kalakar/contracts/admin';
import {
  authenticator,
  secretOf,
  startAdminHost,
  syntheticPassword,
} from '../support/admin-host.js';

test('synthetic staff enrol, step up, share an invitation and sign out', async ({
  page,
  context,
  browser,
}) => {
  const app = await startAdminHost(4317);
  try {
    const email = 'synthetic-admin@example.test';
    const temporary = syntheticPassword();
    const password = syntheticPassword();
    const admin = await app.firstAdmin({ email, password: temporary, fullName: 'Synthetic Admin' });
    const code = authenticator(secretOf(admin.otpauthUri));

    await page.goto('/');
    await page.getByRole('button', { name: 'Activate a first administrator account' }).click();
    await page.getByLabel('Staff email').fill(email);
    await page.getByLabel('One-time password').fill(temporary);
    await page.getByLabel('New password').fill(password);
    await page.getByLabel('Authenticator code').fill(await code());
    await page.getByRole('button', { name: 'Activate account' }).click();

    await expect(page.getByRole('heading', { name: 'Staff sign-in' })).toBeVisible();
    await page.getByLabel('Staff email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Authenticator code').fill(await code());
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Admin console' })).toBeVisible();
    await expect(page.getByText(admin.userRef)).toBeVisible();

    const cookies = (await context.cookies()).filter((cookie) =>
      cookie.name.startsWith('__Secure-kalakar-admin-'),
    );
    expect(cookies).toHaveLength(2);
    for (const cookie of cookies)
      expect(cookie).toMatchObject({
        httpOnly: true,
        secure: true,
        sameSite: 'Strict',
      });
    const visible = await page.evaluate(() => ({
      cookies: document.cookie,
      local: localStorage.length,
      session: sessionStorage.length,
    }));
    expect(visible).toEqual({ cookies: '', local: 0, session: 0 });

    await page.getByRole('button', { name: 'Verify identity' }).click();
    await page.getByLabel('Authenticator code').fill(await code());
    await page.getByRole('button', { name: 'Verify', exact: true }).click();
    await expect(page.getByText('Identity verified until', { exact: false })).toBeVisible();
    await page.reload();
    await expect(page.getByText('Identity verified until', { exact: false })).toBeVisible();
    await page.getByRole('button', { name: 'Staff and roles' }).click();
    const invitedEmail = 'synthetic-founder@example.test';
    await page.getByLabel('Invitee email').fill(invitedEmail);
    await page.getByLabel('Role', { exact: true }).selectOption('FOUNDER');
    await page.getByRole('button', { name: 'Create invitation' }).click();
    const linkField = page.getByLabel('Invitation link');
    await expect(linkField).toBeVisible();
    const link = await linkField.inputValue();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(linkField).toHaveCount(0);

    const invited = await browser.newPage();
    try {
      const invitePassword = syntheticPassword();
      await invited.goto(link);
      await expect(invited).toHaveURL(/\/invite$/);
      await invited.getByLabel('Full name').fill('Synthetic Founder');
      await invited.getByLabel('Choose a password').fill(invitePassword);
      await invited.getByRole('button', { name: 'Accept invitation' }).click();
      await expect(invited.getByAltText('Authenticator setup QR code')).toBeVisible();
      await invited.getByText('Enter the setup key manually').click();
      const key = await invited.locator('details code').innerText();
      const invitedCode = authenticator(key);
      await invited.getByLabel('Staff email').fill(invitedEmail);
      await invited.getByLabel('Password', { exact: true }).fill(invitePassword);
      await invited.getByLabel('Authenticator code').fill(await invitedCode());
      await invited.getByRole('button', { name: 'Activate account' }).click();
      await expect(invited.getByRole('heading', { name: 'Staff sign-in' })).toBeVisible();

      await invited.getByLabel('Staff email').fill(invitedEmail);
      await invited.getByLabel('Password', { exact: true }).fill(invitePassword);
      await invited.getByLabel('Authenticator code').fill(await invitedCode());
      await invited.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(invited.getByRole('heading', { name: 'Admin console' })).toBeVisible();
      await invited.getByRole('button', { name: 'Staff and roles' }).click();
      await expect(invited.getByRole('cell', { name: 'FOUNDER', exact: true })).toBeVisible();
      const roster = await invited.evaluate(
        async (url) => (await fetch(url)).text(),
        ADMIN_PREFIX + '/staff',
      );
      expect(roster).not.toContain(invitedEmail);
      expect(roster).not.toContain('Synthetic Founder');
      expect(roster).not.toContain('tok_');
      await invited.getByRole('button', { name: 'Roles', exact: true }).click();
      await expect(invited.getByText('Every permission a person can hold')).toHaveCount(1);

      await invited.goto(link);
      await invited.getByLabel('Full name').fill('Synthetic Founder');
      await invited.getByLabel('Choose a password').fill(invitePassword);
      await invited.getByRole('button', { name: 'Accept invitation' }).click();
      await expect(invited.getByRole('alert')).toContainText('INVITE.NOT_USABLE');
    } finally {
      await invited.close();
    }
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Staff sign-in' })).toBeVisible();
    expect(await context.cookies()).toEqual([]);
  } finally {
    await app.close();
  }
});
