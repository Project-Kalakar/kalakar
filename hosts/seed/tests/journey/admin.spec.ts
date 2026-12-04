/// <reference lib="dom" />

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
  ADMIN_PREFIX,
  ADMIN_REQUEST_HEADER,
  adminOperations,
  adminProblem,
} from '@kalakar/contracts/admin';
import { newUuidV7 } from '@kalakar/ids';
import {
  authenticator,
  secretOf,
  startAdminHost,
  syntheticPassword,
} from '../support/admin-host.js';
import { greyPng } from '../support/png.js';

// What the browser saw, for a failure on a machine nobody can look at. The people are invented.
const seen: string[] = [];
test.beforeEach(({ context }) => {
  seen.length = 0;
  const started = Date.now();
  const note = (what: string) => {
    seen.push(`${((Date.now() - started) / 1000).toFixed(1)}s ${what}`);
  };
  context.on('weberror', (error) => {
    note(`error ${error.error().message}`);
  });
  context.on('requestfailed', (request) => {
    note(`failed ${request.method()} ${request.url()} ${request.failure()?.errorText ?? ''}`);
  });
  context.on('response', (response) => {
    if (response.status() >= 400) {
      note(`${String(response.status())} ${response.request().method()} ${response.url()}`);
    }
  });
});
test.afterEach(async ({ page }, { status, expectedStatus }) => {
  if (status === expectedStatus) return;
  const shown = await page
    .locator('body')
    .innerText({ timeout: 5000 })
    .catch(() => 'no page');
  for (const line of ['The page showed: ' + shown.slice(0, 500), ...seen]) {
    process.stdout.write(line + '\n');
  }
});

test('synthetic staff enrol, step up, invite and approve a privileged staff role', async ({
  page,
  context,
  browser,
}) => {
  const app = await startAdminHost(4317, { media: true });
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
      // Who an account belongs to is shown when asked for, after step-up (decision 0032).
      const founderRow = page.getByRole('row').filter({ hasText: 'FOUNDER' });
      await page.getByRole('button', { name: 'Overview' }).click();
      await page.getByRole('button', { name: 'Staff and roles' }).click();
      await founderRow.getByRole('button', { name: 'Show name' }).click();
      await expect(founderRow.getByText('Synthetic Founder')).toBeVisible();

      await invited.getByRole('button', { name: 'Roles', exact: true }).click();
      await expect(invited.getByText('Every permission a person can hold')).toHaveCount(1);

      const candidate = await enrolCandidate(page.request);
      await page.getByRole('button', { name: 'Approvals', exact: true }).click();
      await page.getByLabel('Staff account ID').fill(candidate);
      await page.getByLabel('Justification').fill('Synthetic approval journey for role management');
      await page.getByRole('button', { name: 'Request approval' }).click();
      await expect(page.getByText('State · pending')).toBeVisible();
      await expect(page.getByText('No requests awaiting your decision.')).toBeVisible();
      const ownResponse = await page.request.get(ADMIN_PREFIX + '/approvals/mine');
      const own = adminOperations.ownApprovals.output.parse(await ownResponse.json());
      const approval = own.find((entry) => entry.subjectRef === candidate);
      if (approval === undefined) throw new Error('Synthetic approval request missing');
      const selfDecision = await page.request.post(ADMIN_PREFIX + '/approvals/decide', {
        headers: adminHeaders,
        data: { requestId: approval.requestId, decision: 'approved' },
      });
      expect(selfDecision.status()).toBe(403);
      expect(adminProblem.parse(await selfDecision.json()).code).toBe('APPROVAL.SAME_PERSON');

      await invited.getByRole('button', { name: 'Approvals', exact: true }).click();
      await expect(
        invited.getByRole('heading', { name: 'Request SUPER_ADMIN access for staff' }),
      ).toHaveCount(0);
      await invited.getByRole('button', { name: 'Approve', exact: true }).click();
      await expect(
        invited.getByRole('heading', { name: 'Verify with your authenticator' }),
      ).toBeVisible();
      await invited.getByLabel('Authenticator code').fill(await invitedCode());
      await invited.getByRole('button', { name: 'Verify', exact: true }).click();
      await expect(invited.getByText('Identity verified until', { exact: false })).toBeVisible();
      await invited.getByRole('button', { name: 'Approve', exact: true }).click();
      await expect(invited.getByText('No requests awaiting your decision.')).toBeVisible();

      await page.getByRole('button', { name: 'Refresh requests' }).click();
      await page.getByRole('button', { name: 'Grant approved role' }).click();
      await expect(page.getByText('State · used')).toBeVisible();

      expect(await app.host.runJob('outbox-relay')).toBe(true);
      expect(await app.host.runJob('outbox-relay')).toBe(true);
      await page.getByRole('button', { name: 'Audit trail', exact: true }).click();
      await page.getByLabel('Search by').selectOption('entity');
      await page.getByLabel('Entity type').fill('user_account');
      await page.getByLabel('Entity ID').fill(admin.userRef);
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      await expect(page.getByText('user account · activated', { exact: true })).toBeVisible();
      await page.getByLabel('Search by').selectOption('person');
      await page.getByLabel('Person or system ID').fill(admin.userRef);
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      const used = page.getByText('dual control request · used', { exact: true });
      await expect(used).toBeVisible();
      await used.click();
      const record = page.getByRole('listitem').filter({ has: used });
      await expect(record.getByText('Correlation ID', { exact: true })).toBeVisible();

      await page.getByRole('button', { name: 'Rights requests', exact: true }).click();
      await lodgeRights(page, 'correction', admin.userRef);
      const correction = page.getByRole('listitem').filter({ hasText: 'correction' });
      await correction.locator('summary').click();
      await correction.getByRole('button', { name: 'Assess scope' }).click();
      await correction.getByRole('button', { name: 'Mark completed by hand' }).click();
      await expect(correction).toHaveCount(0);

      await lodgeRights(page, 'erasure', candidate);
      const erasure = page.getByRole('listitem').filter({ hasText: 'erasure' });
      await erasure.locator('summary').click();
      await erasure.getByRole('button', { name: 'Assess scope' }).click();
      await expect(erasure.getByText('erasure · awaiting approval')).toBeVisible();
      await expect(erasure.getByRole('button', { name: 'Approve erasure' })).toHaveCount(0);
      await expect(erasure.getByRole('button', { name: 'Execute erasure' })).toHaveCount(0);

      await invited.getByRole('button', { name: 'Rights requests', exact: true }).click();
      const otherRequest = invited.getByRole('listitem').filter({ hasText: 'erasure' });
      await otherRequest.locator('summary').click();
      await otherRequest.getByRole('button', { name: 'Approve erasure' }).click();
      await expect(otherRequest.getByText('Approved by user_', { exact: false })).toBeVisible();
      await page.getByRole('button', { name: 'Refresh rights requests' }).click();
      await erasure.getByRole('button', { name: 'Execute erasure' }).click();
      await expect(erasure.getByRole('alert')).toContainText('PRIVACY.SUPPRESSION_UNAVAILABLE');

      // Pictures (1.75): a rule made by two people, an upload, and review by the other founder.
      await page.getByRole('button', { name: 'Pictures', exact: true }).click();
      await expect(page.getByText('No rule is in force, so no upload can start.')).toBeVisible();
      await page.getByText('Propose the next version').click();
      await page.getByLabel('Why this version').fill('Synthetic picture rule for the journey');
      await page.getByRole('button', { name: 'Request approval' }).click();
      if (await verifyIfAsked(page, code)) {
        await page.getByRole('button', { name: 'Request approval' }).click();
      }
      await expect(
        page.getByText('is waiting for a second person', { exact: false }),
      ).toBeVisible();
      await invited.getByRole('button', { name: 'Approvals', exact: true }).click();
      await invited.getByRole('button', { name: 'Approve', exact: true }).click();
      if (await verifyIfAsked(invited, invitedCode)) {
        await invited.getByRole('button', { name: 'Approve', exact: true }).click();
      }
      await expect(invited.getByText('No requests awaiting your decision.')).toBeVisible();
      await page.getByRole('button', { name: 'Publish approved version' }).click();
      if (await verifyIfAsked(page, code)) {
        await page.getByRole('button', { name: 'Publish approved version' }).click();
      }
      await expect(page.getByText('Version 1 is in force.')).toBeVisible();
      await expect(page.getByText('1080 pixels', { exact: true })).toBeVisible();

      await page.getByLabel('Piece ID').fill(newUuidV7());
      await page.getByLabel('Picture', { exact: true }).setInputFiles({
        name: 'synthetic.png',
        mimeType: 'image/png',
        buffer: greyPng(1100, 1100),
      });
      await page.getByRole('button', { name: 'Upload', exact: true }).click();
      const sent = page.getByText(/^asset_[0-7][0-9A-HJKMNP-TV-Z]{25} · /);
      await expect(sent).toContainText('Received, being checked');
      const assetRef = (await sent.innerText()).split(' ')[0] ?? '';
      expect(await app.host.runJob('media-intake')).toBe(true);
      await expect(sent).toContainText('Waiting for review', { timeout: 15_000 });

      await invited.getByRole('button', { name: 'Pictures', exact: true }).click();
      const card = invited.getByRole('listitem').filter({ hasText: assetRef });
      const picture = card.getByRole('img');
      await expect(picture).toBeVisible();
      expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1100);
      await card.getByRole('button', { name: 'Approve and publish' }).click();
      await expect(card).toHaveCount(0);
      await page.getByRole('button', { name: 'Overview' }).click();
      await page.getByRole('button', { name: 'Pictures', exact: true }).click();
      await expect(
        page
          .getByRole('listitem')
          .filter({ hasText: assetRef })
          .getByText('Approved and published'),
      ).toBeVisible();

      // Suspended while their console is open: the next thing they do shows the sign-in page.
      await page.getByRole('button', { name: 'Staff and roles' }).click();
      const member = page.getByRole('row').filter({ hasText: 'FOUNDER' });
      await member.getByRole('button', { name: 'Manage' }).click();
      await page.getByLabel('Reason code').last().fill('STAFF.SYNTHETIC');
      await page.getByRole('button', { name: 'Suspend account' }).click();
      await expect(member.getByRole('cell', { name: 'suspended' })).toBeVisible();
      await invited.getByRole('button', { name: 'Audit trail', exact: true }).click();
      await invited.getByRole('button', { name: 'Staff and roles' }).click();
      await expect(invited.getByRole('heading', { name: 'Staff sign-in' })).toBeVisible();
      await expect(invited.getByText('Your session has ended. Sign in again.')).toBeVisible();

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

const adminHeaders = { [ADMIN_REQUEST_HEADER]: '1' };

async function lodgeRights(
  page: Page,
  kind: 'correction' | 'erasure',
  userRef: string,
): Promise<void> {
  const now = Date.now();
  const ist = (at: number) => new Date(at + (5 * 60 + 30) * 60_000).toISOString().slice(0, 16);
  await page.getByLabel('Subject type').selectOption('staff');
  await page.getByLabel('Subject account ID').fill(userRef);
  await page.getByLabel('Request type').selectOption(kind);
  await page.getByLabel('Received at (IST)').fill(ist(now - 60_000));
  await page.getByLabel('Due at (IST)').fill(ist(now + 86_400_000));
  await page.getByRole('button', { name: 'Lodge request' }).click();
  await expect(page.getByText(/Request dsar_.* lodged\./)).toBeVisible();
}

async function enrolCandidate(request: APIRequestContext): Promise<string> {
  const email = 'synthetic-candidate@example.test';
  const password = syntheticPassword();
  const invite = await request.post(ADMIN_PREFIX + '/invitations/create', {
    headers: adminHeaders,
    data: { email, roleName: 'ADMIN' },
  });
  expect(invite.status()).toBe(200);
  const { token } = adminOperations.invite.output.parse(await invite.json());
  const accepted = await request.post(ADMIN_PREFIX + '/auth/accept-invitation', {
    headers: adminHeaders,
    data: { token, password, fullName: 'Synthetic Candidate' },
  });
  expect(accepted.status()).toBe(200);
  const { userRef, otpauthUri } = adminOperations.acceptInvitation.output.parse(
    await accepted.json(),
  );
  const code = await authenticator(secretOf(otpauthUri))();
  const active = await request.post(ADMIN_PREFIX + '/auth/complete-enrolment', {
    headers: adminHeaders,
    data: { email, password, code },
  });
  expect(active.status()).toBe(204);
  return userRef;
}

/** Verifies with the authenticator if the console asks; true when it did. */
async function verifyIfAsked(page: Page, code: () => Promise<string>): Promise<boolean> {
  const asked = page.getByRole('heading', { name: 'Verify with your authenticator' });
  try {
    await asked.waitFor({ timeout: 2000 });
  } catch {
    return false;
  }
  await page.getByLabel('Authenticator code').fill(await code());
  await page.getByRole('button', { name: 'Verify', exact: true }).click();
  await expect(page.getByText('Identity verified until', { exact: false })).toBeVisible();
  return true;
}
