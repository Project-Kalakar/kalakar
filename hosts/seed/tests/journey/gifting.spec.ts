import { expect, test } from '@playwright/test';
import { startAdminHost } from '../support/admin-host.js';

test('gifting validates, retries a lost receipt once and clears the sample', async ({
  page: shop,
}) => {
  const app = await startAdminHost(4317, { media: true });
  try {
    await shop.setViewportSize({ width: 390, height: 844 });
    await shop.goto('http://127.0.0.1:4320/gifting');
    const sendGift = shop.getByRole('button', { name: 'Send enquiry', exact: true });
    await sendGift.click();
    await expect(shop.getByText('Tell us the company name.')).toBeVisible();
    await shop.locator('#g-company').fill('Sample Loom');
    await shop.locator('#g-name').fill('Aditi Sample');
    await shop.locator('#g-email').fill('gift@example.org');
    await shop.locator('#g-phone').fill('111');
    await expect(shop.getByText('Use a sample address ending in @example.test.')).toBeVisible();
    await expect(shop.getByText(/Enter a 10-digit mobile number/)).toBeVisible();
    await shop.locator('#g-phone').fill('');
    await shop.locator('#g-email').fill('gift@example.test');
    await shop.locator('#g-occasion').selectOption('Diwali');
    await shop.locator('#g-count').fill('40');
    await shop
      .locator('#g-date')
      .fill(new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
    await shop.locator('#g-msg').fill('Synthetic gifting brief');
    await sendGift.click();
    await expect(
      shop.getByText('We need your go-ahead to use these details to reply.'),
    ).toBeVisible();
    await shop.locator('#enquiry input[type="checkbox"]').check();
    await shop.route(
      '**/api/buyer/gifting',
      async (route) => {
        const response = await route.fetch();
        expect(response.status()).toBe(200);
        await route.fulfill({ status: 503 });
      },
      { times: 1 },
    );
    await sendGift.click();
    await expect(shop.getByText(/confirm your enquiry/)).toBeVisible();
    await sendGift.click();
    await expect(shop.getByRole('heading', { name: 'Thank you, Aditi.' })).toBeVisible();
    await expect(shop.getByText(/^Enquiry req_[0-7][0-9A-HJKMNP-TV-Z]{25}$/)).toBeVisible();
    const enquiries = await app.database.asSuperuser(
      'kalakar_corporate',
      'SELECT * FROM app.gifting_enquiry',
    );
    expect(enquiries).toEqual([
      expect.objectContaining({
        estimated_gifts: 40,
        occasion: 'Diwali',
        reply_consent: true,
        is_synthetic: true,
        phone_token: null,
        name_token: expect.stringMatching(/^tok_/),
        email_token: expect.stringMatching(/^tok_/),
        company_token: expect.stringMatching(/^tok_/),
        message_token: expect.stringMatching(/^tok_/),
      }),
    ]);
    await shop.getByRole('button', { name: 'Send another enquiry' }).click();
    await expect(shop.locator('#g-email')).toHaveValue('');
    await expect(shop.locator('#enquiry input[type="checkbox"]')).not.toBeChecked();
  } finally {
    await app.close();
  }
});
