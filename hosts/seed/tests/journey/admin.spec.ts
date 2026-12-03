/// <reference lib="dom" />

import { expect, test } from '@playwright/test';
import {
  authenticator,
  secretOf,
  startAdminHost,
  syntheticPassword,
} from '../support/admin-host.js';

test('a synthetic first administrator enrols, signs in, steps up and signs out', async ({
  page,
  context,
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
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Staff sign-in' })).toBeVisible();
    expect(await context.cookies()).toEqual([]);
  } finally {
    await app.close();
  }
});
