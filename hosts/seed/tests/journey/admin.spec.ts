/// <reference lib="dom" />

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import {
  ACCESS_TOKENS,
  MEDIA_DESK,
  STAFF,
  ARTISAN_DESK,
  CATALOGUE_DESK,
  PRIVACY_DESK,
  PROVENANCE_PAGE,
  SEARCH,
  type ContractResolver,
} from '@kalakar/contracts';
import {
  ADMIN_ACCESS_COOKIE,
  ADMIN_PREFIX,
  ADMIN_REQUEST_HEADER,
  adminOperations,
  adminProblem,
} from '@kalakar/contracts/admin';
import { newId, newUuidV7, parseDisplayId, toDisplayId } from '@kalakar/ids';
import type { Caller } from '@kalakar/permissions';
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
    note(
      `failed ${request.method()} ${new URL(request.url()).pathname} ${request.failure()?.errorText ?? ''}`,
    );
  });
  context.on('response', (response) => {
    if (response.status() >= 400) {
      note(
        `${String(response.status())} ${response.request().method()} ${new URL(response.url()).pathname}`,
      );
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
    // The isolated host has a seeded DM-05 switch. Stopping self-registration
    // must leave the field visit below unaffected. Recheck the cold read too.
    const settingsButton = page.getByRole('button', { name: 'Settings and switches', exact: true });
    await settingsButton.click();
    const registrationSwitch = page.getByRole('switch', { name: 'Artisan self-registration' });
    await expect(registrationSwitch).toBeChecked();
    await registrationSwitch.click();
    const turn = page.getByRole('form', { name: 'Change artisan self-registration' });
    await turn.getByLabel('Reason').fill('Synthetic field visits only');
    await turn.getByLabel('Authenticator code').fill(await code());
    await turn.getByRole('button', { name: 'Turn off' }).click();
    await expect(registrationSwitch).not.toBeChecked();
    await expect(page.getByText('Artisan self-registration turned off.')).toBeVisible();
    await page.reload();
    await settingsButton.click();
    await expect(registrationSwitch).not.toBeChecked();
    await expect(page.getByText(/Synthetic field visits only/)).toBeVisible();
    await page.getByRole('button', { name: 'Staff and roles' }).click();
    await page.getByRole('button', { name: 'Invite staff', exact: true }).click();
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
      await founderRow.getByRole('button', { name: 'Hide', exact: true }).click();
      await expect(founderRow.getByText('Synthetic Founder')).toHaveCount(0);

      await invited.getByRole('button', { name: 'Roles', exact: true }).click();
      await expect(invited.getByText('Every permission a person can hold')).toHaveCount(1);

      const candidate = await enrolCandidate(page.request);
      await page.getByRole('button', { name: 'Approvals', exact: true }).click();
      await expect(page.getByText('No requests awaiting your decision.')).toBeVisible();
      await page.getByRole('tab', { name: 'Ask for approval' }).click();
      await page.getByLabel('Staff account ID').fill(candidate);
      await page.getByLabel('Justification').fill('Synthetic approval journey for role management');
      await page.getByRole('button', { name: 'Request approval' }).click();
      await expect(page.getByText('State · pending')).toBeVisible();
      await expect(page.getByRole('tab', { name: /Your requests/ })).toHaveAttribute(
        'aria-selected',
        'true',
      );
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

      // The in-app centre (2.39): with no notification.delivery version, nobody is told anything.
      await page.getByRole('button', { name: 'Messages', exact: true }).click();
      await expect(page.getByText('No messages yet.')).toBeVisible();
      await expect(page.getByLabel('Messages not read')).toHaveText('Nothing unread.');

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
      // SVC-15 runs here: the suppression is recorded first, then the keys go (DM-16 §06).
      await erasure.getByRole('button', { name: 'Execute erasure' }).click();
      await expect(erasure).toHaveCount(0);

      // Pictures (1.75): a rule made by two people, an upload, and review by the other founder.
      await page.getByRole('button', { name: 'Pictures', exact: true }).click();
      await page.getByRole('button', { name: 'Picture rules', exact: true }).click();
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

      const pictureViews = page.getByRole('group', { name: 'Picture views' });
      await pictureViews.getByRole('button', { name: 'Upload', exact: true }).click();
      await page
        .getByRole('region', { name: 'Upload a picture' })
        .getByLabel('Piece ID')
        .fill(newUuidV7());
      await page.getByLabel('Picture', { exact: true }).setInputFiles({
        name: 'synthetic.png',
        mimeType: 'image/png',
        buffer: greyPng(1100, 1100),
      });
      await page
        .getByRole('region', { name: 'Upload a picture' })
        .getByRole('button', { name: 'Upload', exact: true })
        .click();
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
      await pictureViews.getByRole('button', { name: 'Your uploads' }).click();
      await expect(
        page
          .getByRole('listitem')
          .filter({ hasText: assetRef })
          .getByText('Approved and published'),
      ).toBeVisible();

      // Artisans (1.74). The admin captures an applicant at the visit, in the console (0043).
      const asAdmin = await callerOf(context, app.host.contracts());
      const desk = app.host.contracts().resolve(ARTISAN_DESK);
      const [cluster] = await desk.listClusters(asAdmin);
      if (cluster === undefined) throw new Error('Expected the synthetic cluster');
      await page.getByRole('button', { name: 'Artisans', exact: true }).click();
      await page.getByRole('button', { name: 'Capture at a visit' }).click();
      const captureForm = page.getByRole('form', { name: 'Capture an applicant' });
      await captureForm.getByLabel('Full name').fill(MAKER_NAME);
      await captureForm.getByLabel('Phone').fill(MAKER_PHONE);
      const makerCraft = toDisplayId('craft', newId('craft'));
      await captureForm.getByLabel('Craft').fill(makerCraft);
      await captureForm.getByLabel('I saw their work being made at this visit').check();
      // The first answer is lost on the way back, after Artisan has kept the applicant: sending the
      // form again must find that one, not make a second.
      const captures: string[] = [];
      await page.route('**/artisans/applicants/capture', async (route) => {
        captures.push(route.request().postData() ?? '');
        const response = await route.fetch();
        if (captures.length === 1) await route.abort('connectionreset');
        else await route.fulfill({ response });
      });
      await captureForm.getByRole('button', { name: 'Capture applicant' }).click();
      await expect(page.getByText('The console could not reach the server.')).toBeVisible();
      await captureForm.getByRole('button', { name: 'Capture applicant' }).click();
      const captured = page.getByText(
        /^Applicant \S+ is waiting for a second person's decision\.$/,
      );
      await expect(captured).toBeVisible();
      const applicantId = (await captured.innerText()).split(' ')[1] ?? '';
      expect(applicantId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
      await page.unroute('**/artisans/applicants/capture');
      expect(
        captures.map((body) => (JSON.parse(body) as { applicantId: string }).applicantId),
      ).toEqual([applicantId, applicantId]);
      await expect(page.getByRole('listitem').filter({ hasText: MAKER_PHONE })).toHaveCount(0);
      expect(
        (await desk.listApplicants(asAdmin, cluster.id)).filter(
          (waiting) => waiting.applicantId === applicantId,
        ),
      ).toHaveLength(1);
      // The form is empty again, for the next applicant.
      await expect(captureForm.getByLabel('Full name')).toHaveValue('');
      const privacy = app.host.contracts().resolve(PRIVACY_DESK);
      for (const [locale, text] of [
        ['en-IN', 'Synthetic profile consent notice for the journey.'],
        ['hi-IN', 'यात्रा परीक्षण के लिए सहमति सूचना।'],
      ] as const) {
        await privacy.draftNotice(asAdmin, {
          purpose: 'platform_display',
          version: 1,
          locale,
          text,
        });
      }
      await privacy.publishNotice(asAdmin, {
        purpose: 'platform_display',
        version: 1,
        effectiveFrom: new Date(),
      });

      // The visitor cannot decide; the other founder approves, then records consent and a profile.
      await page.getByRole('button', { name: 'Applicants waiting' }).click();
      await expect(page.getByText(applicantId, { exact: true })).toBeVisible();
      const ownApplicant = page.getByRole('listitem').filter({ hasText: applicantId });
      await expect(ownApplicant).toContainText('You visited.');
      await expect(ownApplicant).not.toContainText(MAKER_PHONE);
      await expect(
        ownApplicant.getByRole('button', { name: /Approve as artisan|Reject applicant/ }),
      ).toHaveCount(0);
      await invited.getByRole('button', { name: 'Artisans', exact: true }).click();
      const applicant = invited.getByRole('listitem').filter({ hasText: applicantId });
      // Who the applicant is, when asked for, after step-up (decision 0042).
      await applicant.getByRole('button', { name: 'Show name and phone' }).click();
      if (await verifyIfAsked(invited, invitedCode)) {
        await applicant.getByRole('button', { name: 'Show name and phone' }).click();
      }
      await expect(applicant.getByText(`${MAKER_NAME} · ${MAKER_PHONE}`)).toBeVisible();
      await applicant.getByLabel('Village').fill('Synthetic village');
      await applicant.getByRole('button', { name: 'Approve as artisan' }).click();
      const approved = invited.getByText(/^Approved: artisan_\S+ is a verified artisan\.$/);
      await expect(approved).toBeVisible();
      const artisan = (await approved.innerText()).split(' ')[1] ?? '';
      await expect(
        invited.getByText('No applicant in this cluster is waiting for a decision.'),
      ).toBeVisible();
      await invited.getByRole('button', { name: 'Verified artisans', exact: true }).click();
      await invited.getByRole('button', { name: `Open ${artisan}` }).click();
      await invited.getByRole('button', { name: 'Consents', exact: true }).click();
      await invited.getByLabel('Consent to').selectOption('platform_display');
      await invited.getByRole('button', { name: 'Record decision' }).click();
      await expect(invited.getByText('Public profile on the shop: granted.')).toBeVisible();
      // The vault's decision reaches the artisan's own record by the relay, as in production.
      for (let i = 0; i < 3; i += 1) expect(await app.host.runJob('outbox-relay')).toBe(true);
      await invited.getByRole('button', { name: 'Public profile', exact: true }).click();
      await invited.getByLabel('Name shown on the shop').fill('Synthetic Workshop');
      await invited.getByRole('button', { name: 'Save public profile' }).click();
      await expect(invited.getByText('The public profile is saved.')).toBeVisible();
      await expect(
        invited.getByRole('definition').filter({ hasText: 'Synthetic Workshop' }),
      ).toBeVisible();

      // The admin adds a craft, agrees a rate, and lowers it with the other founder's approval.
      await page.getByRole('button', { name: 'Overview' }).click();
      await page.getByRole('button', { name: 'Artisans', exact: true }).click();
      await page.getByRole('button', { name: 'Verified artisans', exact: true }).click();
      await page.getByRole('button', { name: `Open ${artisan}` }).click();
      await page.getByRole('button', { name: 'Show name and phone' }).click();
      if (await verifyIfAsked(page, code)) {
        await page.getByRole('button', { name: 'Show name and phone' }).click();
      }
      await expect(
        page.getByRole('definition').filter({ hasText: `${MAKER_NAME} · ${MAKER_PHONE}` }),
      ).toBeVisible();
      const second = toDisplayId('craft', newId('craft'));
      await page.getByRole('button', { name: 'Crafts', exact: true }).click();
      await page.getByLabel('Craft ID').fill(second);
      await page.getByLabel('Years in the craft').fill('5');
      await page.getByRole('button', { name: 'Save craft' }).click();
      await expect(page.getByText(`${second} is saved.`)).toBeVisible();
      await page.getByRole('button', { name: 'Payout rates', exact: true }).click();
      await page.getByText('Record a rate').click();
      await page.getByLabel('Rate (rupees)').fill('800');
      await page.getByLabel('Trader benchmark (rupees)').fill('600');
      await page.getByRole('button', { name: 'Record rate' }).click();
      if (await verifyIfAsked(page, code)) {
        await page.getByRole('button', { name: 'Record rate' }).click();
      }
      await expect(page.getByText(/^First rate recorded: ₹800 from /)).toBeVisible();
      await page.getByLabel('Rate (rupees)').fill('750');
      await page.getByLabel('Reason code for the rate').fill('RATE.SYNTHETIC');
      await page.getByRole('button', { name: 'Record rate' }).click();
      await expect(
        page.getByText('lowers the rate or ends it earlier', { exact: false }),
      ).toBeVisible();
      await page.getByLabel('Why the change').fill('Synthetic decrease for the journey');
      await page.getByRole('button', { name: 'Ask for approval' }).click();
      await expect(
        page.getByText('is waiting for a second person to approve it', { exact: false }),
      ).toBeVisible();
      await invited.getByRole('button', { name: 'Approvals', exact: true }).click();
      await invited.getByRole('button', { name: 'Approve', exact: true }).click();
      if (await verifyIfAsked(invited, invitedCode)) {
        await invited.getByRole('button', { name: 'Approve', exact: true }).click();
      }
      await expect(invited.getByText('No requests awaiting your decision.')).toBeVisible();
      await page.getByRole('button', { name: 'Record approved change' }).click();
      if (await verifyIfAsked(page, code)) {
        await page.getByRole('button', { name: 'Record approved change' }).click();
      }
      await expect(page.getByText(/^Decrease recorded: ₹750 from /)).toBeVisible();
      const decrease = page.getByRole('row').filter({ hasText: 'Decrease' });
      await expect(decrease.getByText('RATE.SYNTHETIC')).toBeVisible();
      await expect(decrease.getByText(/^user_/)).toBeVisible();

      // A signed agreement: the printed PDF's fingerprint, and its scan in Artisan's own bucket
      // (decision 0044). The other founder opens the scan, after step-up.
      const printed = Buffer.from('%PDF-1.4\n% Synthetic agreement for the journey\n%%EOF\n');
      const signedScan = greyPng(40, 60);
      await page.getByRole('button', { name: 'Agreements', exact: true }).click();
      await page.getByText('Record a signed agreement').click();
      const agreementForm = page.getByRole('form', { name: 'Record a signed agreement' });
      await agreementForm.getByLabel('Agreement version').fill('synthetic.v1');
      await agreementForm.getByLabel('Explained aloud to the artisan').check();
      await agreementForm.getByLabel('The agreement as printed (PDF)').setInputFiles({
        name: 'agreement.pdf',
        mimeType: 'application/pdf',
        buffer: printed,
      });
      await agreementForm.getByLabel('The signed scan').setInputFiles({
        name: 'signed.png',
        mimeType: 'image/png',
        buffer: signedScan,
      });
      // The first answer is lost after the agreement is kept: sending again finds the scan already
      // there and records the agreement once.
      let recordings = 0;
      await page.route('**/artisans/agreements/record', async (route) => {
        recordings += 1;
        const response = await route.fetch();
        if (recordings === 1) await route.abort('connectionreset');
        else await route.fulfill({ response });
      });
      await agreementForm.getByRole('button', { name: 'Record agreement' }).click();
      await expect(page.getByText('The console could not reach the server.')).toBeVisible();
      await agreementForm.getByRole('button', { name: 'Record agreement' }).click();
      await expect(page.getByText('Agreement version 1 is recorded.')).toBeVisible();
      await page.unroute('**/artisans/agreements/record');
      expect(recordings).toBe(2);
      await expect(page.getByText(/^Version 1 · active · synthetic\.v1/)).toBeVisible();
      const agreementsRead = await page.request.post(ADMIN_PREFIX + '/artisans/agreements', {
        headers: adminHeaders,
        data: { artisan },
      });
      const recorded = adminOperations.artisanAgreements.output.parse(await agreementsRead.json());
      expect(recorded.map(({ documentHash }) => documentHash)).toEqual([
        createHash('sha256').update(printed).digest('hex'),
      ]);
      expect(JSON.stringify(recorded)).not.toContain('s3://');
      await invited.getByRole('button', { name: 'Overview' }).click();
      await invited.getByRole('button', { name: 'Artisans', exact: true }).click();
      await invited.getByRole('button', { name: 'Verified artisans', exact: true }).click();
      await invited.getByRole('button', { name: `Open ${artisan}` }).click();
      await invited.getByRole('button', { name: 'Agreements', exact: true }).click();
      await invited.getByRole('button', { name: 'Open scan of version 1' }).click();
      if (await verifyIfAsked(invited, invitedCode)) {
        await invited.getByRole('button', { name: 'Open scan of version 1' }).click();
      }
      const scanLink = invited.getByRole('link', {
        name: /^Scan of version 1: open it within a minute$/,
      });
      await expect(scanLink).toBeVisible();
      const opened = await fetch((await scanLink.getAttribute('href')) ?? '');
      expect(opened.status).toBe(200);
      expect(Buffer.from(await opened.arrayBuffer()).equals(signedScan)).toBe(true);

      // Pieces (1.36): the hold rules by two founders (0041, 0056), then a piece held in the village.
      await page.getByRole('button', { name: 'Pieces', exact: true }).click();
      await expect(page.getByText(/^No hold rules are in force/)).toBeVisible();
      await page.getByLabel('Why version 1 now').fill('Synthetic hold rules for the journey');
      await page.getByRole('button', { name: 'Ask another founder to approve version 1' }).click();
      if (await verifyIfAsked(page, code)) {
        await page
          .getByRole('button', { name: 'Ask another founder to approve version 1' })
          .click();
      }
      await expect(page.getByRole('button', { name: 'Put hold rules in force' })).toBeVisible();
      await invited.getByRole('button', { name: 'Approvals', exact: true }).click();
      await invited.getByRole('button', { name: 'Approve', exact: true }).click();
      if (await verifyIfAsked(invited, invitedCode)) {
        await invited.getByRole('button', { name: 'Approve', exact: true }).click();
      }
      await expect(invited.getByText('No requests awaiting your decision.')).toBeVisible();
      await page.getByRole('button', { name: 'Put hold rules in force' }).click();
      if (await verifyIfAsked(page, code)) {
        await page.getByRole('button', { name: 'Put hold rules in force' }).click();
      }
      await expect(page.getByText(/^Version 1 in force since /)).toBeVisible();
      const pieceForm = page.getByRole('form', { name: 'Create a piece' });
      await page.getByRole('button', { name: 'Create a piece', exact: true }).click();
      await pieceForm.getByLabel('Artisan').fill(artisan);
      await pieceForm.getByLabel('Craft').fill(makerCraft);
      await pieceForm.getByLabel('Where it is kept').selectOption('village_held');
      await pieceForm.getByLabel('Weight (g)').fill('850');
      await pieceForm.getByRole('button', { name: 'Create piece' }).click();
      const pieceMade = page.getByText(/^piece_\S+ is created, in draft, with its maker\.$/);
      await expect(pieceMade).toBeVisible();
      const pieceRef = (await pieceMade.innerText()).split(' ')[0] ?? '';
      const pieceRow = page
        .getByRole('table', { name: `Pieces of ${artisan}` })
        .getByRole('row')
        .filter({ hasText: pieceRef });
      await expect(pieceRow.getByRole('cell', { name: 'draft', exact: true })).toBeVisible();
      await expect(pieceRow.getByRole('cell', { name: 'with artisan', exact: true })).toBeVisible();
      await expect(pieceRow.getByText('village held')).toBeVisible();

      // Provenance (1.40–1.44): the relay delivers PieceCreated and the piece's record begins with
      // a checksummed reference. A synthetic GI registration is recorded, the piece is claimed
      // under it with a labelled synthetic code (0061), and the other founder verifies the claim.
      expect(await app.host.runJob('outbox-relay')).toBe(true);
      await page.getByRole('button', { name: 'GI registrations', exact: true }).click();
      await page.getByText('Record a GI registration', { exact: true }).click();
      const registryForm = page.getByRole('form', { name: 'Record a GI registration' });
      for (const [label, text] of [
        ['Registration number', 'SYNTH-GI-1'],
        ['Application number', 'SYNTH-GI-APPLICATION'],
        ['Indication, as registered', 'Synthetic GI (test only)'],
        ['Class', '24'],
        ['Goods covered', 'Synthetic goods'],
        ['What it protects', 'Synthetic protected scope'],
        ['Registered proprietor', 'Synthetic proprietor'],
        ['Territory', 'Synthetic territory'],
        ['Journal', 'SYNTH-J1'],
        ['Craft', makerCraft],
        ['Registered on', '2020-01-01'],
        ['Valid until', '2099-12-31'],
      ] as const) {
        await registryForm.getByLabel(label, { exact: true }).fill(text);
      }
      await registryForm.getByRole('button', { name: 'Record registration' }).click();
      if (await verifyIfAsked(page, code)) {
        await registryForm.getByRole('button', { name: 'Record registration' }).click();
      }
      await expect(
        page
          .getByRole('table', { name: 'GI registrations' })
          .getByText('SYNTH-GI-1', { exact: true }),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Provenance', exact: true }).click();
      const lookupRecord = async (query: string) => {
        await page.getByLabel('Verification code or piece ID').fill(query);
        await page.getByRole('button', { name: 'Look up', exact: true }).click();
      };
      await lookupRecord(pieceRef);
      const reference = page.getByLabel('Verification reference');
      await expect(reference).toHaveText(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}$/);
      const groupedCode = await reference.innerText();
      const minted = groupedCode.replaceAll('-', '');
      const chainList = page.getByRole('list', { name: 'Record of ' + pieceRef });
      await expect(chainList.getByText('Piece registered')).toBeVisible();
      await expect(page.getByText('The chain verifies.')).toBeVisible();
      const claimForm = page.getByRole('form', { name: 'Claim a GI' });
      await claimForm.getByLabel('Basis').selectOption('GI.SYNTHETIC_BASIS');
      await claimForm.getByRole('button', { name: 'Claim this GI for the piece' }).click();
      await expect(
        page
          .getByRole('table', { name: 'GI claim history' })
          .getByRole('cell', { name: 'claimed', exact: true }),
      ).toBeVisible();
      await invited.getByRole('button', { name: 'GI registrations', exact: true }).click();
      await invited.getByRole('tab', { name: /Claims/ }).click();
      await invited.getByRole('button', { name: 'Review', exact: true }).click();
      const decideForm = invited.getByRole('form', { name: 'Decide a GI claim' });
      await decideForm.getByRole('button', { name: 'Verify the claim' }).click();
      if (await verifyIfAsked(invited, invitedCode)) {
        await decideForm.getByRole('button', { name: 'Verify the claim' }).click();
      }
      await expect(
        invited.getByRole('table', { name: 'GI claims' }).getByText('verified', { exact: true }),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Overview' }).click();
      await page.getByRole('button', { name: 'Provenance', exact: true }).click();
      await lookupRecord(groupedCode.toLowerCase());
      await expect(chainList.getByText('GI claim recorded')).toBeVisible();
      await expect(page.getByText('The chain verifies.')).toBeVisible();
      await expect(reference).toHaveText(groupedCode);
      // What the scan-a-tag page will show, whatever case the buyer types it in: the craft, the
      // maker as they agreed to be shown (mirrored from Artisan's PublicProfileChanged v2, 0060),
      // and the claim with what it protects.
      const shown = await app.host
        .contracts()
        .resolve(PROVENANCE_PAGE)
        .verify((await reference.innerText()).toLowerCase());
      expect(shown).toMatchObject({
        craft: makerCraft,
        maker: { kind: 'shown', displayName: 'Synthetic Workshop', village: null, story: null },
        gi: [{ giName: 'Synthetic GI (test only)', protectedScope: 'Synthetic protected scope' }],
        history: [{ type: 'GiClaimRecorded' }],
      });
      // Tags (1.37): Piece keeps the reference Provenance minted, and a tag carrying it is put on.
      expect(await app.host.runJob('outbox-relay')).toBe(true);
      await page.getByRole('button', { name: 'Pieces', exact: true }).click();
      const showPieces = page.getByRole('form', { name: "Show a maker's pieces" });
      await showPieces.getByLabel('Artisan').fill(artisan);
      await showPieces.getByRole('button', { name: 'Show pieces' }).click();
      await page.getByRole('button', { name: `Open ${pieceRef}` }).click();
      await expect(page.getByLabel(`Reference of ${pieceRef}`)).toHaveText(minted);
      await expect(page.getByText(`/verify/${minted}`)).toBeVisible();
      await page
        .getByRole('form', { name: `Print tag for ${pieceRef}` })
        .getByRole('button', { name: 'Record tag printed' })
        .click();
      await expect(page.getByText(/^Tag 1 put on /)).toBeVisible();
      // A reprint: the reason that says how the old tag ended is offered only with its own ending.
      await page.getByText('Reprint the tag').click();
      const reprint = page.getByRole('form', { name: `Reprint tag for ${pieceRef}` });
      await reprint.getByLabel('What happened to the old one').selectOption('replaced');
      await expect(reprint.getByLabel('Reason').locator('option')).toHaveText([
        'TAG.REPLACED',
        'TAG.SYNTHETIC_REASON (synthetic, for testing)',
      ]);
      await reprint.getByRole('button', { name: 'Record the reprint' }).click();
      await expect(page.getByText(/^Tag 2 put on /)).toBeVisible();

      // Evidence (1.38): a natural-variation note on that piece, under a labelled synthetic code
      // (0058), and a piece kept in the village reported ready for its maker.
      await page.getByRole('button', { name: 'Reports and notes', exact: true }).click();
      const noteForm = page.getByRole('form', { name: `Record a condition note on ${pieceRef}` });
      await noteForm.getByLabel('Kind of note').selectOption('natural_variation');
      await noteForm.getByLabel('How serious').selectOption('none');
      await noteForm.getByLabel('Code').selectOption('COND.SYNTHETIC_CODE');
      await noteForm.getByRole('button', { name: 'Record the note' }).click();
      await expect(
        page
          .getByRole('list', { name: 'Condition notes' })
          .getByText(/^1\. natural variation · none · COND\.SYNTHETIC_CODE/),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Create a piece', exact: true }).click();
      await pieceForm.getByLabel('Artisan').fill(artisan);
      await pieceForm.getByLabel('Craft').fill(makerCraft);
      await pieceForm.getByRole('button', { name: 'Create piece' }).click();
      const villageMade = page.getByText(/^piece_\S+ is created, in draft, with its maker\.$/);
      await expect(villageMade).toBeVisible();
      const villageRef = (await villageMade.innerText()).split(' ')[0] ?? '';
      await page.getByRole('button', { name: `Open ${villageRef}` }).click();
      await page.getByRole('button', { name: 'Reports and notes', exact: true }).click();
      await page
        .getByRole('form', { name: `Report ${villageRef} ready` })
        .getByRole('button', { name: 'Record the report' })
        .click();
      await expect(
        page.getByRole('list', { name: 'Ready reports' }).getByText(/^1\. Ready · .* · confirmed$/),
      ).toBeVisible();
      // The piece's own transitions (1.39): withdrawn for a labelled synthetic reason, and retired.
      const withdraw = page.getByRole('form', { name: `Withdraw ${villageRef}` });
      await withdraw.getByLabel('Why withdraw it').selectOption('PIECE.SYNTHETIC_WITHDRAWAL');
      await withdraw.getByRole('button', { name: 'Withdraw the piece' }).click();
      await expect(
        page
          .getByRole('table', { name: `Pieces of ${artisan}` })
          .getByRole('row')
          .filter({ hasText: villageRef })
          .getByRole('cell', { name: 'retired', exact: true }),
      ).toBeVisible();

      // Catalogue (1.45–1.51): the village piece's primary photograph, approved by the other
      // founder; its price, typed under step-up (0057, 0066); its documentation; then a craft, a
      // category and a listing with its words, published. The relay then lists the piece.
      await page.getByRole('button', { name: 'Pictures', exact: true }).click();
      await pictureViews.getByRole('button', { name: 'Upload', exact: true }).click();
      await page
        .getByRole('region', { name: 'Upload a picture' })
        .getByLabel('Piece ID')
        .fill(parseDisplayId(pieceRef).id);
      await page.getByLabel('Picture', { exact: true }).setInputFiles({
        name: 'primary.png',
        mimeType: 'image/png',
        buffer: greyPng(1100, 1100),
      });
      await page
        .getByRole('region', { name: 'Upload a picture' })
        .getByRole('button', { name: 'Upload', exact: true })
        .click();
      const primarySent = page.getByText(/^asset_\S+ · Received, being checked/);
      await expect(primarySent).toBeVisible();
      const primaryRef = (await primarySent.innerText()).split(' ')[0] ?? '';
      expect(await app.host.runJob('media-intake')).toBe(true);
      await invited.getByRole('button', { name: 'Overview' }).click();
      await invited.getByRole('button', { name: 'Pictures', exact: true }).click();
      await invited
        .getByRole('listitem')
        .filter({ hasText: primaryRef })
        .getByRole('button', { name: 'Approve and publish' })
        .click();
      await expect(invited.getByRole('listitem').filter({ hasText: primaryRef })).toHaveCount(0);
      expect(await app.host.runJob('outbox-relay')).toBe(true);
      await page.getByRole('button', { name: 'Pieces', exact: true }).click();
      await showPieces.getByLabel('Artisan').fill(artisan);
      await showPieces.getByRole('button', { name: 'Show pieces' }).click();
      await page.getByRole('button', { name: `Open ${pieceRef}` }).click();
      await page.getByRole('button', { name: 'Reports and notes', exact: true }).click();
      const priceForm = page.getByRole('form', { name: `Price ${pieceRef}` });
      await priceForm.getByLabel('Shop price (₹, whole rupees)').fill('2500');
      await priceForm.getByRole('button', { name: 'Set the price' }).click();
      if (await verifyIfAsked(page, code)) {
        await priceForm.getByRole('button', { name: 'Set the price' }).click();
      }
      await expect(page.getByText(/· price ₹2500 under pricing\.bands@1$/)).toBeVisible();
      // The maker's payout for the piece, at their rate for the craft today (decision 0083).
      await page
        .getByRole('form', { name: `Agree the payout of ${pieceRef}` })
        .getByRole('button')
        .click();
      await expect(page.getByText(/ · the maker is paid ₹[0-9]+$/)).toBeVisible();
      await page
        .getByRole('form', { name: `Complete documentation of ${pieceRef}` })
        .getByRole('button', { name: 'Documentation complete' })
        .click();
      const pieceRowNow = page
        .getByRole('table', { name: `Pieces of ${artisan}` })
        .getByRole('row')
        .filter({ hasText: pieceRef });
      await expect(
        pieceRowNow.getByRole('cell', { name: 'documented', exact: true }),
      ).toBeVisible();

      await page.getByRole('button', { name: 'Catalogue', exact: true }).click();
      const craftForm = page.getByRole('form', { name: 'Create a craft' });
      await craftForm.getByLabel('Craft ID').fill(makerCraft);
      await craftForm.getByLabel('Address').fill('sample-craft-journey');
      await craftForm.getByLabel('Name in English').fill('Sample craft (placeholder)');
      await craftForm.getByRole('button', { name: 'Create craft' }).click();
      await expect(
        page
          .getByRole('list', { name: 'Crafts' })
          .getByText('Sample craft (placeholder)', { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('region', { name: 'GI registrations for this craft' }),
      ).toContainText('SYNTH-GI-1');
      await page.getByRole('tab', { name: /Categories/ }).click();
      const categoryForm = page.getByRole('form', { name: 'Create a category' });
      await categoryForm.getByLabel('Category address').fill('sample-category-journey');
      await categoryForm.getByLabel('Category name').fill('Sample category (placeholder)');
      await categoryForm.getByRole('button', { name: 'Create category' }).click();
      await expect(
        page
          .getByRole('list', { name: 'Categories' })
          .getByText(/^Sample category \(placeholder\)/),
      ).toBeVisible();
      await page.getByRole('tab', { name: /Listings/ }).click();
      const listingForm = page.getByRole('form', { name: 'Create a listing' });
      await listingForm.getByLabel('Piece').fill(pieceRef);
      await listingForm
        .getByLabel('Category')
        .selectOption({ label: 'Sample category (placeholder)' });
      await listingForm.getByRole('button', { name: 'Create listing' }).click();
      const listingItem = page
        .getByRole('list', { name: 'Listings' })
        .getByRole('listitem')
        .filter({ hasText: pieceRef });
      await expect(listingItem.getByText('draft', { exact: true })).toBeVisible();
      const listingRef = ((await listingItem.getAttribute('aria-label')) ?? '').split(' ')[1] ?? '';
      // A listing is published only with its English title (DM-10 §09).
      const wordsForm = page.getByRole('form', { name: `Save words of ${listingRef}` });
      await wordsForm.getByLabel('Title', { exact: true }).fill('Sample piece (placeholder title)');
      await wordsForm.getByRole('button', { name: 'Save draft' }).click();
      await expect(
        page
          .getByRole('list', { name: `Texts of ${listingRef}` })
          .getByText('en-IN · draft · Sample piece (placeholder title)'),
      ).toBeVisible();
      await page
        .getByRole('form', { name: `Publish words of ${listingRef}` })
        .getByRole('button', { name: 'Publish the draft' })
        .click();
      await expect(
        page
          .getByRole('list', { name: `Texts of ${listingRef}` })
          .getByText('en-IN · published · Sample piece (placeholder title)'),
      ).toBeVisible();
      const publishForm = page.getByRole('form', { name: `Publish ${listingRef}` });
      await publishForm.getByLabel('Page address').fill('sample-piece-journey');
      await publishForm.getByRole('button', { name: 'Publish' }).click();
      await expect(listingItem.getByText('published', { exact: true })).toBeVisible();
      expect(await app.host.runJob('outbox-relay')).toBe(true);
      await page.getByRole('button', { name: 'Pieces', exact: true }).click();
      await showPieces.getByLabel('Artisan').fill(artisan);
      await showPieces.getByRole('button', { name: 'Show pieces' }).click();
      await expect(pieceRowNow.getByRole('cell', { name: 'listed', exact: true })).toBeVisible();
      // Search (1.50): the same relay gave the published listing to Search, which finds it by its
      // words and by its craft's name; a test account's listing is never found for real buyers.
      const finder = app.host.contracts().resolve(SEARCH);
      for (const words of ['placeholder title', 'sample craft']) {
        expect(await finder.searchListings(words, { limit: 10, includeSynthetic: true })).toEqual([
          expect.objectContaining({ listing: listingRef, slug: 'sample-piece-journey' }),
        ]);
      }
      expect(
        await finder.searchListings('placeholder title', { limit: 10, includeSynthetic: false }),
      ).toEqual([]);

      // A collection of that piece, made through the catalogue's contract with the admin's session.
      const curator = await callerOf(context, app.host.contracts());
      const shelf = app.host.contracts().resolve(CATALOGUE_DESK);
      const collection = toDisplayId('coll', newId('coll'));
      const setWords = { kind: 'collection', subject: collection, locale: 'en-IN' } as const;
      await shelf.createCollection(curator, { collection });
      await shelf.setCollectionListings(curator, { collection, listings: [listingRef] });
      await shelf.saveText(curator, {
        ...setWords,
        fields: {
          title: 'Sample collection (placeholder)',
          description_md: 'A sample line (placeholder).',
        },
      });
      await shelf.publishText(curator, setWords);
      await shelf.publishCollection(curator, { collection, slug: 'sample-collection-journey' });

      // The buyer site (1.52–1.56): the listed piece as a buyer finds it, with no account.
      // Reduced motion: nothing waits to be scrolled into view (README §4).
      const recording = await prepareRecording(
        page,
        invited,
        app.host.contracts(),
        curator,
        await callerOf(invited.context(), app.host.contracts()),
        parseDisplayId(pieceRef).id,
        (name) => app.host.runJob(name),
      );
      const shop = await browser.newPage({
        reducedMotion: 'reduce',
        viewport: { width: 1440, height: 900 },
      });
      const shot = async (name: string) => {
        const folder = process.env['KALAKAR_SHOTS'];
        if (folder === undefined) return;
        // Lazy pictures load as they come into view: pass over the page first.
        await shop.evaluate(async () => {
          for (let y = 0; y < document.body.scrollHeight; y += 500) {
            window.scrollTo(0, y);
            await new Promise((done) => setTimeout(done, 60));
          }
          window.scrollTo(0, 0);
        });
        await shop.waitForLoadState('networkidle');
        await shop.screenshot({ path: `${folder}/${name}.png`, fullPage: true });
      };
      const shopUrl = 'http://127.0.0.1:4320';
      await shop.goto(`${shopUrl}/`);
      await expect(
        shop.getByRole('heading', { level: 1, name: /Every piece has a/ }),
      ).toBeVisible();
      await expect(shop.getByText('Sample piece (placeholder title)').first()).toBeVisible();
      await shot('01-home');
      const movieRequests: string[] = [];
      shop.on('request', (req) => {
        if (/\/api\/buyer\/videos\/[^/]+\/(480p|720p)$/.test(req.url()))
          movieRequests.push(req.url());
      });
      await shop.goto(`${shopUrl}/pieces/sample-piece-journey`);
      await expect(
        shop.getByRole('heading', { level: 1, name: 'Sample piece (placeholder title)' }),
      ).toBeVisible();
      await expect(shop.getByText('₹2,500').first()).toBeVisible();
      await expect(shop.getByText('Verified piece')).toBeVisible();
      await expect(shop.getByText('Follow the thread')).toBeVisible();
      // The header stays at the top of every page (README §7).
      await shop.getByText('Follow the thread').scrollIntoViewIfNeeded();
      await shop.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
      });
      await expect(shop.getByRole('button', { name: 'Crafts', exact: true })).toBeInViewport();
      await shot('02-product');
      expect(movieRequests).toEqual([]);
      await checkRecording(shop, shopUrl, recording);
      // A guest holds the piece for fifteen minutes (decisions 0093, 0096): the hold's countdown on
      // the piece's page and in the bag, and the pincode check in the checkout's own words.
      // The piece is listed on Catalogue's event, and SVC-08 mirrors Piece's: two hops of the relay.
      for (let hop = 0; hop < 3; hop += 1) {
        expect(await app.host.runJob('outbox-relay')).toBe(true);
      }
      await shop.reload();
      await expect(
        shop.getByText('Availability confidence is high (sample estimate).'),
      ).toBeVisible();
      await shop.getByRole('button', { name: 'Add to bag' }).click();
      await expect(shop.getByText('In your bag, held for you')).toBeVisible();
      await expect(shop.locator('[data-bag-count="1"]').first()).toBeAttached();
      await shop.getByRole('link', { name: 'View bag' }).click();
      await shop.waitForURL(`${shopUrl}/bag`, { timeout: 30_000 });
      await expect(shop.getByRole('heading', { level: 1, name: 'Your bag' })).toBeVisible();
      await expect(shop.locator('[data-hold-left]')).toHaveText(/^1[45]:\d\d$/);
      await expect(shop.locator('[data-bag-total]')).toHaveText('₹2,500');
      // ENG-04 needs a planned departure before it can quote a village piece.
      expect(await app.host.runJob('logistics-calendar')).toBe(true);
      await shop.getByLabel('Pincode').fill('190001');
      await shop.getByRole('button', { name: 'Check' }).click();
      await expect(
        shop.getByText('We don’t deliver to 190001 yet.', { exact: false }),
      ).toBeVisible();
      await shop.getByLabel('Pincode').fill('560038');
      await shop.getByRole('button', { name: 'Check' }).click();
      await expect(shop.getByText('We deliver to 560038.')).toBeVisible();
      await expect(
        shop.getByText(/^Dispatched by [A-Z][a-z]+day \d+ [A-Z][a-z]+\./).first(),
      ).toBeVisible();
      await shot('15-bag');
      await shop.goto(`${shopUrl}/pieces/sample-piece-journey`);
      // The maker, by the name they agreed to show, and their pieces (1.54).
      await shop.getByRole('link', { name: 'by Synthetic Workshop' }).click();
      await expect(
        shop.getByRole('heading', { level: 1, name: 'Synthetic Workshop' }),
      ).toBeVisible();
      await expect(shop.getByText('Sample piece (placeholder title)').first()).toBeVisible();
      await shot('11-maker');
      await shop.goBack();
      await shop.getByRole('link', { name: /Check the tag/ }).click();
      await expect(shop.getByText('Certificate of provenance')).toBeVisible();
      await expect(
        shop.getByRole('heading', { level: 1, name: 'Sample piece (placeholder title)' }),
      ).toBeVisible();
      await shot('08-verify-result');
      await shop.goto(`${shopUrl}/verify/CQ31REXGRJ1A`);
      await expect(shop.getByText('That code doesn’t check out.')).toBeVisible();
      await shop.goto(`${shopUrl}/crafts/sample-craft-journey`);
      await expect(
        shop.getByRole('heading', { level: 1, name: 'Sample craft (placeholder)' }),
      ).toBeVisible();
      await expect(shop.getByText('The registration, word for word').first()).toBeVisible();
      await shot('09-craft');
      await shop.goto(`${shopUrl}/search?q=placeholder`);
      await expect(shop.getByText('Sample piece (placeholder title)').first()).toBeVisible();
      await shot('03-search');
      await shop.goto(`${shopUrl}/categories/sample-category-journey`);
      await expect(
        shop.getByRole('heading', { level: 1, name: 'Sample category (placeholder)' }),
      ).toBeVisible();
      await shot('04-category');
      await shop.goto(`${shopUrl}/collections/sample-collection-journey`);
      await expect(
        shop.getByRole('heading', { level: 1, name: 'Sample collection (placeholder)' }),
      ).toBeVisible();
      await expect(shop.getByText('A sample line (placeholder).')).toBeVisible();
      await expect(shop.getByText('Sample piece (placeholder title)').first()).toBeVisible();
      await shot('05-collection');
      await shop.goto(`${shopUrl}/gifting`);
      await expect(
        shop.getByText('Three tiers: near ₹800, ₹1,500 and ₹3,000 per gift, tax included'),
      ).toBeVisible();
      await expect(shop.getByText('From 25 gifts')).toBeVisible();
      await expect(shop.getByText('₹25,000')).toHaveCount(0);
      // A buyer signs in with Google, played by the stand-in (no client here; decision 0091), and
      // comes back to the page they began on, with the session's cookies on the site's own paths.
      await shop.goto(`${shopUrl}/sign-in?next=/gifting`);
      await expect(shop.locator('[data-buyer="signed-out"]').first()).toBeAttached();
      await shop.getByRole('link', { name: 'Continue with Google' }).click();
      await expect(
        shop.getByRole('heading', { name: 'Development stand-in for Google' }),
      ).toBeVisible();
      await shop.getByLabel('Email address').fill('journey.buyer@example.test');
      // Google's `profile` name, played (decision 0101): kept as the buyer's own.
      await shop.getByLabel('Name on the account (optional)').fill('Journey Buyer (synthetic)');
      await shop.getByRole('button', { name: 'Continue as this address' }).click();
      await shop.waitForURL(`${shopUrl}/gifting`);
      await expect(shop.locator('[data-buyer="signed-in"]').first()).toBeAttached();
      await expect(shop.getByRole('link', { name: 'Account' }).first()).toBeVisible();
      // The guest's bag joined the buyer's at sign-in (D-20), and the buyer checks out (3.25–3.28).
      await shop.goto(`${shopUrl}/bag`);
      await expect(shop.locator('[data-bag-line]')).toHaveCount(1);
      await expect(shop.locator('[data-hold-left]')).toHaveText(/^1[0-5]:\d\d$/);
      expect(await shop.evaluate(() => localStorage.getItem('klk.guest-bag'))).toBeNull();
      await shop.getByRole('link', { name: 'Checkout' }).click();
      await shop.waitForURL(`${shopUrl}/checkout`, { timeout: 30_000 });
      await expect(shop.getByText('You’re signed in with Google.')).toBeVisible();
      // A first address starts from the buyer's own name, read back through the vault as theirs.
      await expect(shop.getByLabel('Name')).toHaveValue('Journey Buyer (synthetic)', {
        timeout: 30_000,
      });
      await shop.getByRole('button', { name: 'Use this address' }).click();
      await expect(shop.getByText('Pincodes have 6 digits.')).toBeVisible();
      await shop.getByLabel('Address label (optional)').selectOption('Home');
      await shop.getByLabel('Name').fill('Journey Buyer (synthetic)');
      await shop.getByLabel('Phone').fill('9000000000');
      await shop.getByLabel('Address line 1').fill('1 Synthetic Lane');
      await shop.getByLabel('City').fill('Synthetic City');
      await shop.getByLabel('Pincode').fill('560038');
      await shop.getByLabel('State').selectOption({ label: 'Karnataka' });
      await shop.getByRole('button', { name: 'Use this address' }).click();
      await expect(shop.getByRole('radio', { name: /Karnataka/ })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(shop.getByRole('radio', { name: /Karnataka/ })).toContainText(
        '1 Synthetic Lane, Synthetic City, Karnataka 560038',
      );
      await expect(shop.locator('[data-promise]')).toHaveText(/^Dispatched by .+\. Delivered /);
      await expect(shop.getByRole('radio', { name: /Karnataka/ })).toContainText(
        'Home · Delivering here',
      );
      await shop.getByRole('button', { name: '+ Deliver somewhere else' }).click();
      await expect(shop.getByLabel('Address label (optional)')).toHaveValue('');
      await shop.getByRole('button', { name: 'Close the form' }).click();
      await shot('16-checkout');
      // Pay (3.27; decision 0097): the order placed and payment begun, so no hold runs out while
      // the buyer pays; Razorpay's window is played by the stand-in's page, whose answer reaches the
      // webhook signed as Razorpay signs it. Back at checkout the page waits for the capture.
      await shop.getByRole('button', { name: 'Pay ₹2,500' }).click();
      await expect(
        shop.getByRole('heading', { name: 'Development stand-in for Razorpay' }),
      ).toBeVisible({ timeout: 30_000 });
      await expect(shop.getByText('₹2,500')).toBeVisible();
      // The order was placed a moment ago: ENG-01 starts its saga before any capture can come, as it
      // does when the relay runs continuously.
      expect(await app.host.runJob('outbox-relay')).toBe(true);
      // The late-capture drill (3.31; decisions 0097, 0104): the bank declines, the pieces go back to
      // the bag and the order waits; then the bank takes the same payment after all, as Razorpay
      // documents, and the order is paid with the piece re-bound to it (F-16).
      const gatewayPage = shop.url();
      await shop.getByRole('button', { name: 'Pay: the bank declines' }).click();
      await shop.waitForURL(/\/checkout\?paying=order_[0-9A-Z]{26}$/, { timeout: 30_000 });
      const orderRef = new URL(shop.url()).searchParams.get('paying') ?? '';
      // Away from checkout before the failure is told, which would hold the piece again for this
      // buyer and so leave nothing to re-bind: the drill's other branch, a refund, is ENG-01's test.
      await shop.goto(gatewayPage);
      for (let i = 0; i < 4; i += 1) expect(await app.host.runJob('outbox-relay')).toBe(true);
      await shop.reload();
      await shop
        .getByRole('button', {
          name: 'The bank takes the failed payment after all (the late-capture drill)',
        })
        .click();
      await shop.waitForURL(`${shopUrl}/account/orders/${orderRef}`, { timeout: 30_000 });
      // The capture reaches ENG-01, which asks SVC-08 to re-bind the released piece; the new
      // reservation, born confirmed, reaches Order, which is then paid (DM-11 §09).
      for (let i = 0; i < 6; i += 1) expect(await app.host.runJob('outbox-relay')).toBe(true);
      await shop.reload();
      await expect(shop.getByText('Payment received')).toBeVisible({ timeout: 30_000 });
      await expect(shop.getByText('A test order: nothing here is real.')).toBeVisible();
      await expect(shop.getByText('Order placed', { exact: true }).first()).toBeVisible();
      await shot('17-order-placed');
      await shop.getByRole('link', { name: '← Your orders' }).click();
      await shop.waitForURL(`${shopUrl}/account`, { timeout: 30_000 });
      await expect(shop.locator('[data-order]')).toHaveCount(1);
      await expect(shop.locator('[data-order]').getByText('₹2,500')).toBeVisible();
      // The saved address in full, read back as the buyer's own (decision 0101).
      await expect(shop.locator('[data-saved-address]')).toContainText('Home');
      await expect(
        shop.getByText('1 Synthetic Lane, Synthetic City, Karnataka 560038', { exact: true }),
      ).toBeVisible({ timeout: 30_000 });
      await shot('18-your-orders');
      await expect(shop.locator('[data-bag-count="0"]').first()).toBeAttached();
      // Every cookie of the context: asked with the site's address, those on /api/buyer are left out.
      const kept = (await shop.context().cookies()).filter(({ domain }) => domain === '127.0.0.1');
      const named = (name: string) => kept.find((cookie) => cookie.name === name);
      expect(named('klk_buyer_access')).toMatchObject({
        path: '/api/buyer',
        httpOnly: true,
        secure: true,
        sameSite: 'Lax',
      });
      expect(named('klk_buyer_refresh')).toMatchObject({ path: '/api/buyer/auth', httpOnly: true });
      expect(named('klk_buyer_google')).toBeUndefined();
      await shop.goto(`${shopUrl}/sign-in`);
      await expect(shop.getByRole('heading', { name: 'Welcome.' })).toBeVisible();
      await shot('13-sign-in-signed-in');
      await shop.getByRole('button', { name: 'Sign out' }).click();
      await expect(shop.getByRole('link', { name: 'Continue with Google' })).toBeVisible();
      await expect(shop.locator('[data-buyer="signed-out"]').first()).toBeAttached();
      expect(
        (await shop.context().cookies()).filter(({ name }) => name.startsWith('klk_buyer')),
      ).toEqual([]);
      await shop.goto(`${shopUrl}/no-such-page`);
      await expect(shop.getByText('This thread')).toBeVisible();
      // At 390 px (README §6): the mobile header and its menu sheet, and no page scrolls sideways.
      await shop.setViewportSize({ width: 390, height: 844 });
      for (const [path, name] of [
        ['/', 'm-home'],
        ['/pieces/sample-piece-journey', 'm-product'],
        ['/crafts', 'm-atlas'],
        ['/crafts/sample-craft-journey', 'm-craft'],
        ['/search?q=placeholder', 'm-search'],
        ['/collections/sample-collection-journey', 'm-collection'],
        ['/verify', 'm-verify'],
        ['/gifting', 'm-gifting'],
        ['/sign-in', 'm-sign-in'],
        ['/privacy', 'm-privacy'],
      ] as const) {
        await shop.goto(`${shopUrl}${path}`);
        await expect(shop.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
        const wide = await shop.evaluate(() => document.documentElement.scrollWidth);
        expect(wide, `${path} at 390 px`).toBeLessThanOrEqual(390);
        if (path === '/') {
          const headline = shop.getByRole('heading', { level: 1 });
          expect(await headline.evaluate((one) => getComputedStyle(one).fontSize)).toBe('71px');
        }
        await shot(name);
      }
      await shop.getByRole('button', { name: 'Menu', exact: true }).click();
      const sheet = shop.getByRole('dialog', { name: 'Menu' });
      await expect(sheet.getByRole('link', { name: 'Corporate gifting' })).toBeVisible();
      await shop.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await shop.close();

      // Paying makers (decision 0083): nothing is owed before a delivery; money moved into the reserve
      // at the bank is recorded after step-up.
      await page.getByRole('button', { name: 'Payouts', exact: true }).click();
      await expect(page.getByText('Nothing is owed to any maker now.')).toBeVisible();
      // The payout engine's list (task 2.44), read from ENG-05's own database.
      await expect(
        page.getByText('No payout is due in the next 48 hours, and none is late.'),
      ).toBeVisible();
      await page.getByRole('tab', { name: 'Reserve', exact: true }).click();
      const reserveForm = page.getByRole('form', { name: 'Record money moved at the bank' });
      await reserveForm.getByLabel('Amount (₹)').fill('1500');
      await reserveForm.getByLabel('Because').selectOption('opening_balance');
      await reserveForm.getByRole('button', { name: 'Record it' }).click();
      if (await verifyIfAsked(page, code)) {
        await reserveForm.getByRole('button', { name: 'Record it' }).click();
      }
      await expect(page.getByLabel('Reserve balance')).toContainText(/Holds ₹1,?500/);
      await page.getByRole('tab', { name: 'Daily trial balance' }).click();
      await expect(page.getByText(/^The books have not been proved yet/)).toBeVisible();
      await expect(page.getByRole('list', { name: 'Chart of accounts' })).toContainText('1010');

      // The invoice register (decision 0082): no GST rate is confirmed (task 2.22), so an invoice is
      // refused by name, and nothing takes a number.
      await page.getByRole('button', { name: 'Invoices', exact: true }).click();
      await expect(page.getByLabel('GST rates in force')).toContainText('No GST rate is in force');
      await expect(page.getByText('None in this series and year.')).toBeVisible();
      await expect(page.getByText('Rates pending')).toBeVisible();
      await page.getByRole('button', { name: 'Issue an invoice', exact: true }).click();
      const issueForm = page.getByRole('form', { name: 'Issue an invoice' });
      await issueForm.getByLabel('Order (order_…)').fill(toDisplayId('order', newId('order')));
      await issueForm.getByLabel('Place of supply (state code)').fill('02');
      await issueForm.getByLabel('What it is').fill('Synthetic sample piece');
      await issueForm.getByLabel('HSN code').fill('9999');
      await issueForm.getByLabel('Charged, tax included (₹)').fill('1050');
      await issueForm.getByRole('button', { name: 'Issue it' }).click();
      if (await verifyIfAsked(page, code)) {
        await issueForm.getByRole('button', { name: 'Issue it' }).click();
      }
      await expect(issueForm.getByRole('alert')).toContainText(
        'No GST rate is in force for that HSN code today',
      );
      await expect(page.getByText('None in this series and year.')).toBeVisible();

      // The hub's standards (decision 0081): the admin writes a checklist for the maker's craft and
      // the packing specification, the other founder approves each, and the admin puts them in force.
      await page.getByRole('button', { name: 'Hub standards', exact: true }).click();
      await expect(page.getByText(/^No craft has a checklist in force/)).toBeVisible();
      const asks = page.getByRole('list', { name: 'Standard drafts' });
      const activateDraft = page.getByRole('button', { name: 'Put it in force' });
      const askApproval = async (form: ReturnType<Page['getByRole']>, label: string) => {
        await form.getByRole('button', { name: 'Ask the other founder to approve it' }).click();
        if (await verifyIfAsked(page, code)) {
          await form.getByRole('button', { name: 'Ask the other founder to approve it' }).click();
        }
        await expect(
          page.getByText(label + ' sent for approval ·', { exact: false }),
        ).toBeVisible();
        await expect(activateDraft).toHaveCount(0);
      };
      await page.getByText('Draft a checklist', { exact: true }).click();
      const checklistForm = page.getByRole('form', { name: 'Write a QC checklist' });
      await checklistForm.getByLabel('Craft', { exact: true }).selectOption(makerCraft);
      await checklistForm
        .getByLabel(/^What is checked/)
        .fill('sample_finish | Sample: the finish is even (placeholder)');
      await checklistForm
        .getByLabel(/^What can be found wrong/)
        .fill(
          'QC.SAMPLE_SCUFF | minor | Sample scuff (placeholder) | every craft\n' +
            'QC.SAMPLE_CRACK | major | Sample crack (placeholder) | this craft',
        );
      await checklistForm
        .getByLabel('Why this checklist')
        .fill('Synthetic checklist for the journey');
      await askApproval(checklistForm, 'QC checklist');
      await expect(asks.getByText('Awaiting approval')).toHaveCount(1);
      const specForm = page.getByRole('form', { name: 'Write a packing specification' });
      for (const [fragility, layers] of [
        ['robust', '1'],
        ['moderate', '2'],
        ['fragile', '3'],
        ['very fragile', '4'],
      ] as const) {
        await specForm.getByLabel(`Layers (${fragility})`).fill(layers);
      }
      await specForm.getByLabel('Void fill (fragile)').check();
      await specForm
        .getByLabel('Why this specification')
        .fill('Synthetic specification for the journey');
      await askApproval(specForm, 'Packing specification');
      await expect(asks.getByText('Awaiting approval')).toHaveCount(2);
      await invited.getByRole('button', { name: 'Hub standards', exact: true }).click();
      const review = invited.getByRole('list', { name: 'Standard drafts' });
      await expect(review.getByText('Awaiting approval')).toHaveCount(2);
      await expect(review.getByRole('button', { name: 'Put it in force' })).toHaveCount(0);
      for (const row of await review.getByText('Review the exact draft').all()) await row.click();
      await expect(review.getByText('QC.SAMPLE_SCUFF')).toBeVisible();
      await invited.getByRole('button', { name: 'Approvals', exact: true }).click();
      for (let n = 0; n < 2; n += 1) {
        await invited.getByRole('button', { name: 'Approve', exact: true }).first().click();
        if (await verifyIfAsked(invited, invitedCode)) {
          await invited.getByRole('button', { name: 'Approve', exact: true }).first().click();
        }
      }
      await expect(invited.getByText('No requests awaiting your decision.')).toBeVisible();
      await page.getByRole('button', { name: 'Overview' }).click();
      await page.getByRole('button', { name: 'Hub standards', exact: true }).click();
      await expect(asks.getByText('approved', { exact: true })).toHaveCount(2);
      for (let n = 0; n < 2; n += 1) {
        await expect(activateDraft).toHaveCount(2 - n);
        await activateDraft.first().click();
        if (await verifyIfAsked(page, code)) {
          await page.getByRole('button', { name: 'Put it in force' }).first().click();
        }
      }
      await expect(activateDraft).toHaveCount(0);
      const active = page.getByRole('list', { name: 'Checklists in force' });
      await active.getByText(/version 1$/).click();
      await expect(active.getByText(/^In force since /)).toBeVisible();
      await expect(active.getByText('sample_finish')).toBeVisible();
      await expect(active.getByText('QC.SAMPLE_SCUFF')).toBeVisible();
      await expect(page.getByText(/^Version 1 in force since /)).toBeVisible();

      // The pricing engine (2.42, decision 0087): DM-18's version 1 classes no craft; the admin gives
      // the maker's craft a class (a test account's choice, nothing real), the other founder approves
      // exactly that, and the admin puts it in force and reads a price's range.
      await page.getByRole('button', { name: 'Pricing', exact: true }).click();
      const pricing = page.getByRole('region', { name: 'Pricing bands' });
      const currentPriceVersion = async (version: number) => {
        await expect(
          pricing.getByRole('button', {
            name: new RegExp('^Version ' + String(version) + ' In force .*IST$'),
          }),
        ).toHaveAttribute('aria-pressed', 'true');
        await expect(
          pricing.getByRole('table', { name: 'Bands in version ' + String(version) }),
        ).toBeVisible();
        await expect(pricing.getByText(/^From .*IST$/)).toBeVisible();
      };
      await currentPriceVersion(1);
      await expect(pricing.getByText('No craft has a class in this version.')).toBeVisible();
      await expect(
        pricing.getByText('No craft with a maker payout band is available.'),
      ).toBeVisible();
      await pricing.getByRole('button', { name: 'Start a draft' }).click();
      const classes = pricing.getByRole('form', { name: 'Propose craft classes' });
      await classes.locator(`select[name="${makerCraft}"]`).selectOption('embroidery_painting');
      await classes.getByLabel('Reason for the change').fill('Synthetic classes for the journey');
      const askForMap = classes.getByRole('button', { name: 'Request approval' });
      await askForMap.click();
      if (await verifyIfAsked(page, code)) await askForMap.click();
      await expect(pricing.getByText(/^Map sent for approval/)).toBeVisible();
      const draftMap = pricing.getByRole('button', { name: /^Version 2 Draft/ });
      await draftMap.click();
      await expect(pricing.getByText(/^Pending ·/)).toBeVisible();
      const putInForce = pricing.getByRole('button', { name: 'Activate approved map' });
      await expect(putInForce).toHaveCount(0);
      await invited.getByRole('button', { name: 'Overview' }).click();
      await invited.getByRole('button', { name: 'Approvals', exact: true }).click();
      await invited.getByRole('button', { name: 'Review pricing map' }).click();
      await expect(invited.getByRole('heading', { name: 'Proposed version 2' })).toBeVisible();
      const proposedCraft = invited.getByRole('term').filter({ hasText: makerCraft });
      await expect(proposedCraft).toBeVisible();
      await expect(proposedCraft.locator('..').getByRole('definition')).toHaveText(
        'From No class to Embroidery painting',
      );
      const approveMap = invited.getByRole('button', { name: 'Approve pricing map' });
      await approveMap.click();
      if (await verifyIfAsked(invited, invitedCode)) await approveMap.click();
      await expect(invited.getByText('No requests awaiting your decision.')).toBeVisible();
      await page.getByRole('button', { name: 'Overview' }).click();
      await page.getByRole('button', { name: 'Pricing', exact: true }).click();
      await draftMap.click();
      await expect(pricing.getByText(/^Approved ·/)).toBeVisible();
      await pricing.getByLabel(/Put the approved map for version 2/).check();
      await putInForce.click();
      if (await verifyIfAsked(page, code)) await putInForce.click();
      await expect(pricing.getByText('Approved map put in force.')).toBeVisible();
      await currentPriceVersion(2);
      const range = pricing.getByRole('form', { name: 'Try a price range' });
      await range.getByLabel('Craft').selectOption(makerCraft);
      await range.getByLabel('Maker payout (₹)').fill('400');
      await range.getByRole('button', { name: 'Show the range' }).click();
      await expect(range.getByRole('status')).toContainText('Embroidery painting');
      await expect(range.getByRole('status')).toContainText('₹800 to ₹1,000 for a single piece.');

      // The hub console (2.17 to 2.21, decision 0078): the same staff account signs in to it on its
      // own, and the piece is booked in, refused inspection while its craft has no checklist, and
      // found again by scanning.
      const hub = await context.newPage();
      const hubUrl = 'http://localhost:4319';
      const hubShot = async (name: string) => {
        const folder = process.env['KALAKAR_SHOTS'];
        if (folder !== undefined) {
          await hub.screenshot({ path: `${folder}/hub-${name}.png`, fullPage: true });
        }
      };
      await hub.setViewportSize({ width: 1440, height: 900 });
      await hub.goto(`${hubUrl}/`);
      await expect(hub.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
      await hubShot('13-sign-in');
      await hub.getByLabel('Email').fill(email);
      await hub.getByLabel('Password').fill(password);
      await hub.getByLabel('Authenticator code').fill(await code());
      await hub.getByRole('button', { name: 'Sign in' }).click();
      await expect(hub.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
      await expect(hub.getByText('Synthetic session')).toBeVisible();
      const hubCookies = (await context.cookies()).filter(({ name }) =>
        name.startsWith('__Secure-kalakar-ops-'),
      );
      expect(hubCookies.map(({ path }) => path).sort()).toEqual(['/api/ops', '/api/ops/auth']);
      const rail = hub.getByRole('navigation', { name: 'Hub sections' });
      await rail.getByRole('link', { name: 'Bins' }).click();
      await hub.getByRole('button', { name: 'Add a bin' }).click();
      const binForm = hub.getByRole('form', { name: 'Add a bin' });
      await binForm.getByLabel('Bin code').fill('in-01-01');
      await binForm.getByRole('button', { name: 'Add bin' }).click();
      await expect(hub.getByText('Bin IN-01-01 added. Print its label next.')).toBeVisible();
      // 2.45. Only the paid order lets this village piece onto a manifest.
      await rail.getByRole('link', { name: 'Batches' }).click();
      await hub.getByTitle('Start a batch on this departure').first().click();
      await hub.getByRole('button', { name: 'Open batch' }).click();
      const manifest = hub.getByRole('form', { name: 'Add a piece to the manifest' });
      await manifest.getByLabel('Piece handed over').selectOption(pieceRef);
      await manifest.getByLabel('Declared (g)').fill('850');
      await manifest.getByLabel('Paper receipt').fill('SYNTHETIC-JOURNEY-01');
      await manifest.getByRole('button', { name: 'Add to the manifest' }).click();
      await expect(hub.getByText('SYNTHETIC-JOURNEY-01')).toBeVisible();
      for (const name of ['Seal manifest', 'Mark dispatched', 'Mark in transit', 'Mark arrived']) {
        await hub.getByRole('button', { name, exact: true }).click();
        await expect(hub.getByText(name + ': done.')).toBeVisible();
      }
      const batchRef = hub.url().split('/').at(-1) ?? '';
      expect(batchRef).toMatch(/^batch_/);
      for (let i = 0; i < 3; i += 1) expect(await app.host.runJob('outbox-relay')).toBe(true);
      const [line] = await app.database.asSuperuser(
        'kalakar_logistics',
        `SELECT m.line_kind,m.order_id FROM app.manifest_line m JOIN app.batch b USING(batch_id)
         WHERE m.piece_ref=$1 AND b.batch_ref=$2 AND b.state='arrived'`,
        [pieceRef, batchRef],
      );
      expect(line).toEqual({ line_kind: 'sold_piece', order_id: parseDisplayId(orderRef).id });
      await rail.getByRole('link', { name: 'Intake scan' }).click();
      await expect(hub.getByLabel('Batch', { exact: true })).toHaveValue(batchRef);
      const intakeScan = hub.getByLabel('Scan a tag or type the piece ID');
      await intakeScan.fill(pieceRef.toLowerCase());
      await intakeScan.press('Enter');
      await expect(hub.getByText('Matches its manifest line · line 1 of 1')).toBeVisible();
      await hub.getByRole('button', { name: 'Receive piece' }).click();
      await expect(hub.getByText(/ → IN-01-01$/)).toBeVisible();
      await expect(
        hub.getByRole('table', { name: 'This session' }).getByTitle(`${pieceRef} · click to copy`),
      ).toBeVisible();
      // Received exactly once.
      await intakeScan.fill(pieceRef);
      await intakeScan.press('Enter');
      await expect(hub.getByText('Already received', { exact: true })).toBeVisible();
      // A tag nobody has: it goes on the queue.
      await intakeScan.fill('K000-0000-0000');
      await intakeScan.press('Enter');
      await hub.getByRole('button', { name: 'Raise “unscannable tag”' }).click();
      await expect(hub.getByText(/^Unscannable tag · owner: you · due /)).toBeVisible();
      await hubShot('02-intake-scan');
      await rail.getByRole('link', { name: 'QC' }).click();
      const waitingQc = hub.getByRole('table', { name: 'Waiting for QC' });
      await expect(waitingQc.getByTitle(`${pieceRef} · click to copy`)).toBeVisible();
      // Bins for what follows inspection and packing.
      await rail.getByRole('link', { name: 'Bins' }).click();
      for (const [binCode, zone] of [
        ['RD-01-01', 'ready'],
        ['DS-01-01', 'dispatch'],
      ] as const) {
        await hub.getByRole('button', { name: 'Add a bin' }).click();
        const more = hub.getByRole('form', { name: 'Add a bin' });
        await more.getByLabel('Bin code').fill(binCode);
        await more.getByLabel('Zone').selectOption(zone);
        await more.getByRole('button', { name: 'Add bin' }).click();
        await expect(hub.getByText(`Bin ${binCode} added. Print its label next.`)).toBeVisible();
      }
      await rail.getByRole('link', { name: 'QC' }).click();
      await waitingQc.getByRole('button', { name: 'Inspect' }).click();
      await expect(
        hub.getByRole('heading', { name: 'Checklist v1 · Sample craft (placeholder)' }),
      ).toBeVisible();
      // A verdict softer than the findings is refused; then nothing found, a photo, a pass.
      await hub.getByRole('checkbox', { name: 'Sample: the finish is even (placeholder)' }).click();
      await hub.getByRole('button', { name: /^QC\.SAMPLE_CRACK/ }).click();
      await hub.getByRole('radio', { name: 'Passed' }).click();
      await hub.getByRole('button', { name: 'Record QC result' }).click();
      await expect(hub.getByText('The verdict doesn’t agree with the findings.')).toBeVisible();
      await hub.getByRole('button', { name: /^QC\.SAMPLE_CRACK/ }).click();
      await hub.getByLabel('Photo of the piece').setInputFiles({
        name: 'qc.png',
        mimeType: 'image/png',
        buffer: greyPng(1100, 1100),
      });
      await expect(hub.getByText('✓ Photo taken · retake')).toBeVisible();
      await hub.getByRole('radio', { name: 'Passed' }).click();
      await hub.getByRole('button', { name: 'Record QC result' }).click();
      await expect(hub.getByText(/ → ready bin RD-01-01$/)).toBeVisible();
      await hubShot('03-qc');
      await rail.getByRole('link', { name: 'Packing' }).click();
      await expect(hub.getByText('Floor · packing spec v1')).toBeVisible();
      await hub
        .getByRole('table', { name: 'Ready to pack' })
        .getByRole('button', { name: 'Pack' })
        .click();
      await hub.getByRole('radio', { name: 'fragile', exact: true }).click();
      await hub.getByRole('checkbox', { name: /^Wrap in 3 layers/ }).click();
      await hub.getByRole('checkbox', { name: /^Fill every gap in the box/ }).click();
      const cardTab = hub.waitForEvent('popup');
      await hub.getByRole('button', { name: 'Print story card (pdf)' }).click();
      await (await cardTab).close();
      await expect(hub.getByText('✓ Care instructions printed')).toBeVisible();
      for (const [field, typed] of [
        ['Length (mm)', '350'],
        ['Width (mm)', '250'],
        ['Height (mm)', '200'],
        ['Gross weight (g)', '1400'],
      ] as const) {
        await hub.getByLabel(field).fill(typed);
      }
      await hub.getByRole('button', { name: 'Packed · send to dispatch' }).click();
      await expect(hub.getByText(/ → dispatch cage DS-01-01$/)).toBeVisible();
      await hubShot('04-packing');
      await rail.getByRole('link', { name: 'Dispatch and labels' }).click();
      await hub
        .getByRole('table', { name: 'Waiting for the courier' })
        .getByRole('button', { name: 'Dispatch' })
        .click();
      await hub.getByLabel('Received by (courier staff ID on their app)').fill('SAMPLE-RIDER-1');
      await hub.getByRole('button', { name: 'Hand over to the courier' }).click();
      await expect(hub.getByText(/ is with the courier\.$/)).toBeVisible();
      await hubShot('05-dispatch-and-labels');
      // The stand-in courier (decision 0099) booked the parcel's label at packing and picked it up
      // at the handover; each of its runs carries it a step, and its delivery scan reaches Order,
      // which tells the buyer and the books (3.11, 3.13).
      for (let i = 0; i < 3; i += 1) expect(await app.host.runJob('outbox-relay')).toBe(true);
      for (let i = 0; i < 3; i += 1) {
        expect(await app.host.runJob('logistics.stand_in_courier')).toBe(true);
        expect(await app.host.runJob('outbox-relay')).toBe(true);
      }
      for (let i = 0; i < 3; i += 1) expect(await app.host.runJob('outbox-relay')).toBe(true);
      const again = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await again.goto(`${shopUrl}/sign-in?next=/account/orders/${orderRef}`);
      await again.getByRole('link', { name: 'Continue with Google' }).click();
      await again.getByLabel('Email address').fill('journey.buyer@example.test');
      await again.getByRole('button', { name: 'Continue as this address' }).click();
      await again.waitForURL(`${shopUrl}/account/orders/${orderRef}`, { timeout: 30_000 });
      await expect(again.locator('[data-order-headline]')).toHaveText(/^Delivered on /, {
        timeout: 30_000,
      });
      for (const step of ['Checked by hand', 'Packed, with its story card', 'With the courier']) {
        await expect(again.getByText(step, { exact: true }).first()).toBeVisible();
      }
      // A return within its seven days (3.12, 3.29): asked by the buyer, read by a person later.
      await again.getByRole('link', { name: 'Request a return' }).click();
      await again.waitForURL(`${shopUrl}/account/orders/${orderRef}/return`, { timeout: 30_000 });
      await expect(again.getByRole('heading', { name: 'Return a piece' })).toBeVisible();
      await again.getByRole('button', { name: 'Request a return' }).click();
      await expect(again.getByText('Choose the reason that fits best.')).toBeVisible();
      await again.getByText('Damaged in transit', { exact: true }).click();
      const sampleNote = 'Synthetic crack below the rim.';
      await again.getByLabel('Anything we should know? (optional)').fill(sampleNote);
      await again.getByRole('button', { name: 'Request a return' }).click();
      await expect(again.locator('[data-return-headline]')).toHaveText('Return requested.', {
        timeout: 30_000,
      });
      // A person decides it in the admin console, with reasons the buyer reads (decision 0103).
      await page.getByRole('button', { name: 'Overview' }).click();
      const queueCard = page.getByRole('button', { name: /Returns to decide/ });
      await expect(queueCard.locator('strong')).toHaveText('1');
      await expect(queueCard).not.toContainText(sampleNote);
      await expect(queueCard).not.toContainText(pieceRef);
      await queueCard.click();
      await expect(page.getByRole('button', { name: 'Returns', exact: true })).toHaveAttribute(
        'aria-current',
        'page',
      );
      const asked = page.getByRole('listitem', { name: `Return of ${pieceRef}` });
      await expect(asked).toContainText('Damaged in transit');
      await expect(asked).not.toContainText(sampleNote);
      const readNote = asked.getByRole('button', { name: 'Read buyer’s note' });
      await readNote.click();
      if (await verifyIfAsked(page, code)) await readNote.click();
      await expect(asked).toContainText(sampleNote);
      await asked.getByRole('radio', { name: 'Approve: the piece comes back to the hub' }).check();
      await asked
        .getByLabel('Reasons the buyer will read')
        .fill('Sample reasons: the photographs show a crack from the journey.');
      await asked.getByRole('button', { name: 'Record the decision' }).click();
      await expect(page.getByText('No return is waiting for a decision.')).toBeVisible();
      // The hub receives the piece back and says whether the claim held.
      await rail.getByRole('link', { name: 'Returns' }).click();
      await expect(
        hub
          .getByRole('table', { name: 'Returns to receive' })
          .getByTitle(`${pieceRef} · click to copy`),
      ).toBeVisible();
      await hub.getByRole('button', { name: 'Claim confirmed' }).click();
      await expect(hub.getByText(/ received: the claim held\.$/)).toBeVisible();
      await expect(hub.getByText('No approved return is on its way back.')).toBeVisible();
      await again.reload();
      await expect(again.locator('[data-return-headline]')).toHaveText('We have it back.', {
        timeout: 30_000,
      });

      // 0108. The confirmed return still pays the maker in full. Only disposable test identities.
      await invited.getByRole('button', { name: 'Payouts', exact: true }).click();
      await invited.getByRole('tab', { name: /Record a manual payout/ }).click();
      const payoutApproval = invited
        .getByRole('listitem')
        .filter({ hasText: pieceRef })
        .getByRole('button', { name: 'Approve', exact: true });
      await payoutApproval.click();
      if (await verifyIfAsked(invited, invitedCode)) await payoutApproval.click();
      await expect(
        invited.getByText('You approved this payout. A different founder must pay it.'),
      ).toBeVisible();
      await page.getByRole('button', { name: 'Payouts', exact: true }).click();
      await page.getByRole('tab', { name: /Balances/ }).click();
      await expect(page.getByRole('list', { name: 'Artisan balances' })).toContainText(artisan);
      await page.getByRole('tab', { name: /Record a manual payout/ }).click();
      const paying = page.getByRole('listitem').filter({ hasText: pieceRef });
      const begin = paying.getByRole('button', { name: 'I am paying this one now' });
      await begin.click();
      if (await verifyIfAsked(page, code)) await begin.click();
      await expect(page.getByText(/It is paid on its day, not before/)).toBeVisible();
      app.reachPayoutDay();
      await begin.click();
      const bankReference = paying.getByLabel('The bank’s reference');
      await bankReference.fill('SYNTHETIC-JOURNEY');
      await paying.getByRole('button', { name: 'Paid', exact: true }).click();
      await expect(page.getByText('Nothing is owed to any maker now.')).toBeVisible();
      const [paid] = await app.database.asSuperuser(
        'kalakar_ledger',
        `SELECT p.state,p.approved_by<>p.released_by AS distinct_people,
            p.released_at AT TIME ZONE 'Asia/Kolkata' >= p.scheduled_for AND
            p.scheduled_for=(p.delivery_confirmed_at AT TIME ZONE 'Asia/Kolkata')::date+7 AS due,
            p.net_amount_minor=l.agreed_rate_minor AND m.amount_minor=p.net_amount_minor
              AND m.direction='release' AND m.reason='payout_release' AS paid_in_full
         FROM app.payout p JOIN app.payout_line l USING(payout_id)
         JOIN app.reserve_movement m USING(payout_id) WHERE l.piece_ref=$1 AND l.order_ref=$2`,
        [parseDisplayId(pieceRef).id, parseDisplayId(orderRef).id],
      );
      expect(paid).toEqual({ state: 'paid', distinct_people: true, due: true, paid_in_full: true });
      expect(await app.host.runJob('ledger.trial_balance')).toBe(true);
      await page.getByRole('button', { name: 'Overview' }).click();
      await page.getByRole('button', { name: 'Payouts', exact: true }).click();
      await page.getByRole('tab', { name: 'Daily trial balance' }).click();
      const check = page.getByRole('list', { name: 'Daily checks' }).getByRole('listitem').first();
      await expect(check).toContainText('· Balanced');
      await expect(check).toContainText(/Debits ₹.+ · Credits ₹/);
      await expect(check).toContainText('Every posting is in its chain.');
      const [proof] = await app.database.asSuperuser(
        'kalakar_ledger',
        `SELECT total_debit_minor=total_credit_minor AND total_debit_minor>0 AND chain_verified AS balanced FROM app.trial_balance_run`,
      );
      expect(proof).toEqual({ balanced: true });

      // The QC-fail refund drill (3.32; F-03, decisions 0099, 0104): a second piece of the same
      // maker, made and listed as the first was, bought alone, fails its inspection outright. ENG-01
      // cancels the order (QC_FULL_REFUND) and the money goes back through the stand-in.
      await page.getByRole('button', { name: 'Pieces', exact: true }).click();
      await page.getByRole('button', { name: 'Create a piece', exact: true }).click();
      await pieceForm.getByLabel('Artisan').fill(artisan);
      await pieceForm.getByLabel('Craft').fill(makerCraft);
      await pieceForm.getByLabel('Where it is kept').selectOption('hub_held');
      await pieceForm.getByLabel('Proven seller').check();
      await pieceForm.getByLabel('Fragile').check();
      await pieceForm.getByLabel('Weight (g)').fill('600');
      await pieceForm.getByRole('button', { name: 'Create piece' }).click();
      const secondMade = page.getByText(/^piece_\S+ is created, in draft, with its maker\.$/);
      await expect(secondMade).toBeVisible();
      const secondRef = (await secondMade.innerText()).split(' ')[0] ?? '';
      await expect(
        page
          .getByRole('row')
          .filter({ hasText: secondRef })
          .getByText('hub held · fragile (hold rules v1)'),
      ).toBeVisible();
      expect(await app.host.runJob('outbox-relay')).toBe(true);
      await page.getByRole('button', { name: 'Pictures', exact: true }).click();
      await pictureViews.getByRole('button', { name: 'Upload', exact: true }).click();
      await page
        .getByRole('region', { name: 'Upload a picture' })
        .getByLabel('Piece ID')
        .fill(parseDisplayId(secondRef).id);
      await page.getByLabel('Picture', { exact: true }).setInputFiles({
        name: 'second.png',
        mimeType: 'image/png',
        buffer: greyPng(1100, 1100),
      });
      await page
        .getByRole('region', { name: 'Upload a picture' })
        .getByRole('button', { name: 'Upload', exact: true })
        .click();
      const secondSent = page
        .getByText(/^asset_\S+ · Received, being checked/)
        .filter({ hasNotText: primaryRef });
      await expect(secondSent).toBeVisible();
      const secondAsset = (await secondSent.innerText()).split(' ')[0] ?? '';
      expect(await app.host.runJob('media-intake')).toBe(true);
      await invited.getByRole('button', { name: 'Overview' }).click();
      await invited.getByRole('button', { name: 'Pictures', exact: true }).click();
      await invited
        .getByRole('listitem')
        .filter({ hasText: secondAsset })
        .getByRole('button', { name: 'Approve and publish' })
        .click();
      await expect(invited.getByRole('listitem').filter({ hasText: secondAsset })).toHaveCount(0);
      expect(await app.host.runJob('outbox-relay')).toBe(true);
      await page.getByRole('button', { name: 'Pieces', exact: true }).click();
      await showPieces.getByLabel('Artisan').fill(artisan);
      await showPieces.getByRole('button', { name: 'Show pieces' }).click();
      await page.getByRole('button', { name: `Open ${secondRef}` }).click();
      await page.getByRole('button', { name: 'Reports and notes', exact: true }).click();
      const secondPrice = page.getByRole('form', { name: `Price ${secondRef}` });
      await secondPrice.getByLabel('Shop price (₹, whole rupees)').fill('2500');
      await secondPrice.getByRole('button', { name: 'Set the price' }).click();
      if (await verifyIfAsked(page, code)) {
        await secondPrice.getByRole('button', { name: 'Set the price' }).click();
      }
      await page
        .getByRole('form', { name: `Agree the payout of ${secondRef}` })
        .getByRole('button')
        .click();
      await page
        .getByRole('form', { name: `Complete documentation of ${secondRef}` })
        .getByRole('button', { name: 'Documentation complete' })
        .click();
      const secondRow = page
        .getByRole('table', { name: `Pieces of ${artisan}` })
        .getByRole('row')
        .filter({ hasText: secondRef });
      await expect(secondRow.getByRole('cell', { name: 'documented', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Catalogue', exact: true }).click();
      await page.getByRole('tab', { name: /Listings/ }).click();
      await listingForm.getByLabel('Piece').fill(secondRef);
      await listingForm
        .getByLabel('Category')
        .selectOption({ label: 'Sample category (placeholder)' });
      await listingForm.getByRole('button', { name: 'Create listing' }).click();
      const secondItem = page
        .getByRole('list', { name: 'Listings' })
        .getByRole('listitem')
        .filter({ hasText: secondRef });
      await expect(secondItem.getByText('draft', { exact: true })).toBeVisible();
      const secondListing =
        ((await secondItem.getAttribute('aria-label')) ?? '').split(' ')[1] ?? '';
      const secondWords = page.getByRole('form', { name: `Save words of ${secondListing}` });
      await secondWords
        .getByLabel('Title', { exact: true })
        .fill('Second sample piece (placeholder title)');
      await secondWords.getByRole('button', { name: 'Save draft' }).click();
      await expect(
        page
          .getByRole('list', { name: `Texts of ${secondListing}` })
          .getByText('en-IN · draft · Second sample piece (placeholder title)'),
      ).toBeVisible();
      await page
        .getByRole('form', { name: `Publish words of ${secondListing}` })
        .getByRole('button', { name: 'Publish the draft' })
        .click();
      await expect(
        page
          .getByRole('list', { name: `Texts of ${secondListing}` })
          .getByText('en-IN · published · Second sample piece (placeholder title)'),
      ).toBeVisible();
      const secondPublish = page.getByRole('form', { name: `Publish ${secondListing}` });
      await secondPublish.getByLabel('Page address').fill('second-sample-piece-journey');
      await secondPublish.getByRole('button', { name: 'Publish' }).click();
      await expect(secondItem.getByText('published', { exact: true })).toBeVisible();
      for (let hop = 0; hop < 4; hop += 1) expect(await app.host.runJob('outbox-relay')).toBe(true);
      // The buyer buys it alone, paying at once.
      await again.goto(`${shopUrl}/pieces/second-sample-piece-journey`);
      await again.getByRole('button', { name: 'Add to bag' }).click();
      await expect(again.getByText('In your bag, held for you')).toBeVisible();
      await again.goto(`${shopUrl}/checkout`);
      await again.getByRole('radio', { name: /Karnataka/ }).click();
      await expect(again.locator('[data-promise]')).toHaveText(/^Dispatched by .+\. Delivered /, {
        timeout: 30_000,
      });
      await again.getByRole('button', { name: 'Pay ₹2,500' }).click();
      await expect(
        again.getByRole('heading', { name: 'Development stand-in for Razorpay' }),
      ).toBeVisible({ timeout: 30_000 });
      expect(await app.host.runJob('outbox-relay')).toBe(true);
      await again.getByRole('button', { name: 'Pay: the payment is taken' }).click();
      await again.waitForURL(/\/account\/orders\/order_[0-9A-Z]{26}\?placed=1$/, {
        timeout: 30_000,
      });
      const secondOrder = new URL(again.url()).pathname.split('/').pop() ?? '';
      for (let i = 0; i < 4; i += 1) expect(await app.host.runJob('outbox-relay')).toBe(true);
      // The hub receives it, and its inspection finds a major crack: quarantine.
      await rail.getByRole('link', { name: 'Bins' }).click();
      await hub.getByRole('button', { name: 'Add a bin' }).click();
      const quarantineForm = hub.getByRole('form', { name: 'Add a bin' });
      await quarantineForm.getByLabel('Bin code').fill('QR-01-01');
      await quarantineForm.getByLabel('Zone').selectOption('quarantine');
      await quarantineForm.getByRole('button', { name: 'Add bin' }).click();
      await expect(hub.getByText('Bin QR-01-01 added. Print its label next.')).toBeVisible();
      await rail.getByRole('link', { name: 'Intake scan' }).click();
      await hub.getByRole('radio', { name: 'Dropped directly' }).click();
      await intakeScan.fill(secondRef.toLowerCase());
      await intakeScan.press('Enter');
      await expect(hub.getByText('Not on a batch · Dropped directly')).toBeVisible();
      await hub.getByRole('button', { name: 'Receive piece' }).click();
      await expect(
        hub.getByRole('table', { name: 'This session' }).getByTitle(`${secondRef} · click to copy`),
      ).toBeVisible();
      for (let i = 0; i < 2; i += 1) expect(await app.host.runJob('outbox-relay')).toBe(true);
      await rail.getByRole('link', { name: 'QC' }).click();
      await waitingQc
        .getByRole('row')
        .filter({ has: hub.getByTitle(`${secondRef} · click to copy`) })
        .getByRole('button', { name: 'Inspect' })
        .click();
      await hub.getByRole('checkbox', { name: 'Sample: the finish is even (placeholder)' }).click();
      await hub.getByRole('button', { name: /^QC\.SAMPLE_CRACK/ }).click();
      await hub.getByLabel('Photo of the piece').setInputFiles({
        name: 'qc-failed.png',
        mimeType: 'image/png',
        buffer: greyPng(1100, 1100),
      });
      await expect(hub.getByText('✓ Photo taken · retake')).toBeVisible();
      await hub.getByRole('radio', { name: 'Failed (major)' }).click();
      await hub.getByRole('button', { name: 'Record QC result' }).click();
      await expect(hub.getByText(/ → quarantine QR-01-01$/)).toBeVisible();
      // ENG-01 cancels the one-piece order and refunds it whole; the stand-in tells the refund later,
      // as Razorpay would, and Order shows it to the buyer.
      for (let i = 0; i < 4; i += 1) expect(await app.host.runJob('outbox-relay')).toBe(true);
      expect(await app.host.runJob('payment.stand_in_webhooks')).toBe(true);
      for (let i = 0; i < 4; i += 1) expect(await app.host.runJob('outbox-relay')).toBe(true);
      await again.goto(`${shopUrl}/account/orders/${secondOrder}`);
      await expect(
        again.getByText('₹2,500 has been refunded to the account you paid from.'),
      ).toBeVisible({ timeout: 30_000 });
      // The account page: the buyer's own name and address, and the saved address in full (0101).
      await again.goto(`${shopUrl}/account`);
      await expect(again.locator('[data-account]')).toContainText('Journey Buyer (synthetic)', {
        timeout: 30_000,
      });
      await expect(again.locator('[data-account]')).toContainText(
        'journey.buyer@example.test · signed in with Google',
      );
      await expect(
        again.getByText('1 Synthetic Lane, Synthetic City, Karnataka 560038', { exact: true }),
      ).toBeVisible();
      await expect(again.getByText('9000000000', { exact: true })).toBeVisible();
      await again.close();
      await rail.getByRole('link', { name: 'Exceptions' }).click();
      await expect(
        hub.getByRole('table', { name: 'Exceptions' }).getByText('K00000000000').first(),
      ).toBeVisible();
      await rail.getByRole('link', { name: 'Today' }).click();
      await expect(hub.getByText('Waiting for QC', { exact: true })).toBeVisible();
      await hubShot('01-today');
      const todayScan = hub.getByLabel('Scan any tag to open the piece');
      await todayScan.fill(pieceRef);
      await todayScan.press('Enter');
      await expect(hub).toHaveURL(`${hubUrl}/pieces/${pieceRef}`);
      await expect(hub.getByText('Arrived on batch', { exact: true })).toBeVisible();
      await expect(hub.getByText('Handed over', { exact: true })).toBeVisible();
      await expect(hub.getByText('BIN DS-01-01')).toBeVisible();
      await hubShot('09-one-piece');
      await hub.goto(`${hubUrl}/no-such-page`);
      await expect(hub.getByRole('heading', { name: 'There’s no page here.' })).toBeVisible();
      // At 390 px (README §2): the tab bar and More, and no page scrolls sideways.
      await hub.setViewportSize({ width: 390, height: 844 });
      for (const [path, name] of [
        ['/', '01-today'],
        ['/intake', '02-intake-scan'],
        ['/qc', '03-qc-inspect'],
        ['/packing', '04-packing'],
        ['/dispatch', '05-dispatch-and-labels'],
        ['/batches', '06-batches-calendar'],
        ['/bins', '08-bins'],
        [`/pieces/${pieceRef}`, '09-one-piece'],
        ['/supplies', '10-supplies-and-stock'],
        ['/shipments', '11-shipments'],
        ['/exceptions', '12-exceptions'],
      ] as const) {
        await hub.goto(`${hubUrl}${path}`);
        const tabs = hub.getByRole('navigation', { name: 'Hub sections' });
        await expect(tabs.getByRole('link', { name: 'Intake' })).toBeVisible();
        // What sticks out is named, so that a failure says which element (ci run 110 gave 437 px once).
        const { wide, over } = await hub.evaluate(() => ({
          wide: document.documentElement.scrollWidth,
          over: [...document.querySelectorAll('body *')]
            .filter((element) => element.getBoundingClientRect().right > 390.5)
            .slice(-3)
            .map((element) => `${element.tagName} "${element.textContent.slice(0, 60)}"`),
        }));
        expect(wide, `${path} at 390 px: ${over.join(' | ')}`).toBeLessThanOrEqual(390);
        await hubShot(`m-${name}`);
      }
      await hub.getByRole('link', { name: 'More' }).click();
      const more = hub.getByRole('dialog', { name: 'More' });
      await expect(more.getByText('Supplies and stock')).toBeVisible();
      // Signing out of the hub ends its session only: the admin console's stays.
      await more.getByRole('link', { name: 'Sign out' }).click();
      await expect(hub.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
      await expect(hub.getByText('You’ve signed out.')).toBeVisible();
      const left = (await context.cookies()).map(({ name }) => name);
      expect(left.filter((name) => name.startsWith('__Secure-kalakar-ops-'))).toEqual([]);
      expect(left.filter((name) => name.startsWith('__Secure-kalakar-admin-'))).toHaveLength(2);
      await hub.close();
      await page.getByRole('button', { name: 'Artisans', exact: true }).click();
      await page.getByRole('button', { name: 'Verified artisans', exact: true }).click();
      await page.getByRole('button', { name: `Open ${artisan}` }).click();

      await page.getByText('Change status').click();
      await page.getByLabel('New status').selectOption('paused');
      await page.getByLabel('Reason code for the status').fill('ARTISAN.SYNTHETIC');
      await page.getByRole('button', { name: 'Save status' }).click();
      if (await verifyIfAsked(page, code)) {
        await page.getByRole('button', { name: 'Save status' }).click();
      }
      await expect(page.getByText('Status is now paused.')).toBeVisible();
      await expect(
        page.getByRole('row').filter({ hasText: artisan }).getByText('Paused · ARTISAN.SYNTHETIC'),
      ).toBeVisible();
      // Nothing the console reads names, reaches or places the maker (1.74 waits on that).
      for (const [path, data] of [
        ['/artisans/list', { clusterId: cluster.id }],
        ['/artisans/view', { artisan }],
        ['/artisans/applicants', { clusterId: cluster.id }],
      ] as const) {
        const read = await page.request.post(ADMIN_PREFIX + path, { headers: adminHeaders, data });
        expect(read.status()).toBe(200);
        const text = await read.text();
        for (const secret of [MAKER_NAME, MAKER_PHONE, 'Synthetic village', 'tok_']) {
          expect(text).not.toContain(secret);
        }
      }

      // With no signal (1.76): the admin prepares the phone, then captures an applicant offline. The
      // phone keeps it sealed; online again, the same person sends it, and it is an applicant.
      await page.getByRole('button', { name: 'Overview' }).click();
      await page.getByRole('button', { name: 'Artisans', exact: true }).click();
      await page
        .getByRole('button', { name: 'Prepare this phone for visits with no signal' })
        .click();
      await expect(
        page.getByText(/^This phone can capture applicants in Synthetic cluster with no signal/),
      ).toBeVisible();
      // The console's page and its scripts are kept by the service worker.
      expect(
        await page.evaluate(async () => {
          await navigator.serviceWorker.ready;
          const page = await caches.match('/', { ignoreVary: true });
          const scripts = [...document.querySelectorAll('script[src]')].map(
            (script) => (script as HTMLScriptElement).src,
          );
          const kept = await Promise.all(
            scripts.map((src) => caches.match(src, { ignoreVary: true })),
          );
          return page !== undefined && scripts.length > 0 && kept.every(Boolean);
        }),
      ).toBe(true);
      const waitingBefore = (await desk.listApplicants(asAdmin, cluster.id)).length;
      await context.setOffline(true);
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Capture with no signal' })).toBeVisible();
      const offlineForm = page.getByRole('form', { name: 'Capture an applicant with no signal' });
      await offlineForm.getByLabel('Full name').fill(OFFLINE_NAME);
      await offlineForm.getByLabel('Phone').fill(OFFLINE_PHONE);
      await offlineForm.getByLabel('Craft').fill(toDisplayId('craft', newId('craft')));
      await offlineForm.getByLabel('I saw their work being made at this visit').check();
      await offlineForm.getByRole('button', { name: 'Keep applicant on this phone' }).click();
      await expect(page.getByText('1 applicant is waiting to be sent.')).toBeVisible();
      // Nothing the phone keeps names or reaches the applicant.
      const onPhone = await page.evaluate(() =>
        JSON.stringify(
          Array.from({ length: localStorage.length }, (_, i) => {
            const key = localStorage.key(i) ?? '';
            return [key, localStorage.getItem(key)];
          }),
        ),
      );
      for (const secret of [OFFLINE_NAME, OFFLINE_PHONE, '98765010']) {
        expect(onPhone).not.toContain(secret);
      }
      await context.setOffline(false);
      await page.goto('/');
      await page.getByRole('button', { name: 'Artisans', exact: true }).click();
      await expect(
        page.getByText('1 applicant captured on this phone is waiting to be sent.'),
      ).toBeVisible();
      // Sent with no signal, it stays, to be sent again.
      await context.setOffline(true);
      await page.getByRole('button', { name: 'Send them now' }).click();
      await expect(
        page
          .getByRole('region', { name: 'Captured with no signal' })
          .getByText('The console could not reach the server.'),
      ).toBeVisible();
      await expect(
        page.getByText('1 applicant captured on this phone is waiting to be sent.'),
      ).toBeVisible();
      await context.setOffline(false);
      await page.getByRole('button', { name: 'Send them now' }).click();
      await expect(page.getByText('1 sent.')).toBeVisible();
      await expect(page.getByText('waiting to be sent.')).toHaveCount(0);
      // Nothing the API answered was kept on the phone.
      const keptUrls = await page.evaluate(async () => {
        const names = await caches.keys();
        const urls = await Promise.all(
          names.map(async (name) => (await (await caches.open(name)).keys()).map((r) => r.url)),
        );
        return urls.flat();
      });
      expect(keptUrls.length).toBeGreaterThan(0);
      expect(keptUrls.filter((url) => new URL(url).pathname.startsWith('/api/'))).toEqual([]);
      expect((await desk.listApplicants(asAdmin, cluster.id)).length).toBe(waitingBefore + 1);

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
// An invented maker: neither may appear in anything the console reads.
const MAKER_NAME = 'Synthetic Confidential Maker';
const MAKER_PHONE = '+919876501001';
// Captured with no signal: neither may be kept on the phone.
const OFFLINE_NAME = 'Synthetic Offline Maker';
const OFFLINE_PHONE = '+919876501002';

/** The admin's own signed-in session, as a caller of a service: what the gateway would make. */
async function callerOf(context: BrowserContext, contracts: ContractResolver): Promise<Caller> {
  const token = (await context.cookies()).find(({ name }) => name === ADMIN_ACCESS_COOKIE)?.value;
  const who = token === undefined ? null : await contracts.resolve(ACCESS_TOKENS).verify(token);
  const sessionId = who?.sessionId ?? null;
  if (who === null || sessionId === null) throw new Error('Expected a staff session');
  return {
    actor: who.actor,
    onBehalfOf: null,
    sessionId,
    correlationId: toDisplayId('req', newId('req')),
    userAgentToken: who.userAgentToken ?? null,
  };
}

async function lodgeRights(
  page: Page,
  kind: 'correction' | 'erasure',
  userRef: string,
): Promise<void> {
  const now = Date.now();
  const ist = (at: number) => new Date(at + (5 * 60 + 30) * 60_000).toISOString().slice(0, 16);
  await page.getByLabel('Subject type').selectOption('staff');
  await page.getByLabel('Subject account ID').fill(userRef);
  await page
    .getByRole('radio', { name: kind === 'correction' ? 'A correction' : 'An erasure' })
    .check();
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
// Only the authenticated synthetic test identities from startAdminHost are
// used here. The clip is invented, silent and carries no person's likeness.
async function prepareRecording(
  ownerPage: Page,
  reviewPage: Page,
  contracts: ContractResolver,
  uploader: Caller,
  reviewer: Caller,
  subjectId: string,
  runJob: (name: string) => Promise<boolean>,
) {
  const media = contracts.resolve(MEDIA_DESK);
  const current = await media.currentIntakeRule(uploader);
  if (!current) throw new Error('Synthetic image rule missing');
  const terms = {
    ...current.terms,
    version: current.terms.version + 1,
    video: {
      minShortEdgePx: 720,
      maxDurationMs: 5000,
      maxBytes: 8388608,
      detectorVersion: 'video.measurements.v1',
    },
  };
  const request = await media.requestIntakeRule(uploader, {
    terms,
    justification: 'Synthetic recording used by the disposable buyer journey',
  });
  await contracts
    .resolve(STAFF)
    .decideApproval(reviewer, { requestId: request.requestId, decision: 'approved' });
  await media.publishIntakeRule(uploader, { terms, approvalId: request.requestId });
  const clip = execFileSync(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=blue:size=1280x720:rate=10:duration=1',
      '-an',
      '-c:v',
      'libx264',
      '-threads',
      '1',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      'frag_keyframe+empty_moov',
      '-f',
      'mp4',
      'pipe:1',
    ],
    { windowsHide: true, timeout: 30000 },
  );
  const uploadId = newUuidV7();
  await media.videoUpload(uploader, {
    action: 'open',
    uploadId,
    subjectId,
    usage: 'piece_video',
    depictsPerson: false,
    contentType: 'video/mp4',
    bytes: clip.length,
  });
  const { part } = await media.videoUpload(uploader, { action: 'part', uploadId, partNumber: 1 });
  if (!part) throw new Error('Missing synthetic transfer URL');
  const sent = await fetch(part.url, { method: 'PUT', body: new Uint8Array(clip) });
  expect(sent.ok).toBe(true);
  const { assetRef } = await media.videoUpload(uploader, { action: 'complete', uploadId });
  expect(await runJob('media-video-intake')).toBe(true);
  expect(await runJob('media-video-intake')).toBe(true);
  await reviewPage.getByRole('button', { name: 'Overview', exact: true }).click();
  await reviewPage.getByRole('button', { name: 'Pictures', exact: true }).click();
  const card = reviewPage.getByRole('listitem').filter({ hasText: assetRef });
  const preview = card.locator('video');
  await expect(preview).toHaveAttribute('preload', 'none');
  const url = await preview.getAttribute('src');
  if (!url?.startsWith(ADMIN_PREFIX + '/media/review/video?ticket='))
    throw new Error('Missing private route');
  const get = (staff: Page, range: string) =>
    staff.request.get(new URL(url, staff.url()).href, { headers: { range } });
  expect((await get(ownerPage, 'bytes=4-7')).status()).toBe(404);
  const privatePart = await get(reviewPage, 'bytes=4-7');
  expect(privatePart.status()).toBe(206);
  expect(privatePart.headers()['cache-control']).toBe('private, no-store');
  expect(privatePart.headers()['cross-origin-resource-policy']).toBe('same-origin');
  expect(privatePart.headers()['content-range']).toMatch(/^bytes 4-7\/\d+$/);
  expect((await privatePart.body()).toString('ascii')).toBe('ftyp');
  expect((await get(reviewPage, 'bytes=0-1,4-5')).status()).toBe(416);
  if (
    await preview.evaluate(
      (v: HTMLVideoElement) => v.canPlayType('video/mp4; codecs="avc1.42E01E"') !== '',
    )
  ) {
    const played = reviewPage.waitForResponse(
      (res) =>
        res.request().resourceType() === 'media' &&
        res.url() === new URL(url, reviewPage.url()).href,
    );
    await preview.evaluate(async (v: HTMLVideoElement) => v.play());
    const response = await played;
    expect(response.ok()).toBe(true);
    expect((await response.request().headerValue('referer')) ?? '').toBe('');
    const confirm = card.getByRole('checkbox');
    await expect(confirm).toBeEnabled();
    await confirm.check();
    await card.getByRole('button', { name: 'Approve and publish' }).click();
    await expect(card).toHaveCount(0);
  } else {
    // The separate display checks use WebM if this browser lacks H.264.
    await media.decideAsset(reviewer, { assetRef, decision: 'approve', audioReviewed: true });
  }
  expect((await media.viewAsset(reviewer, assetRef)).state).toBe('approved');
  expect((await get(reviewPage, 'bytes=4-7')).status()).toBe(404);
  return {
    assetRef,
    withdraw: () => media.withdrawAsset(reviewer, { assetRef, reasonCode: 'MEDIA.TAKEDOWN' }),
  };
}

async function checkRecording(
  shop: Page,
  shopUrl: string,
  clip: Awaited<ReturnType<typeof prepareRecording>>,
) {
  const video = shop.getByRole('region', { name: 'A closer look' }).locator('video');
  await expect(video).toBeAttached();
  await expect(video).toHaveAttribute('preload', 'none');
  await expect(video).toHaveJSProperty('autoplay', false);
  await expect(video).toHaveJSProperty('controls', true);
  await expect(video).toHaveJSProperty('paused', true);
  const base = shopUrl + '/api/buyer/videos/' + clip.assetRef + '/';
  expect(await video.getAttribute('poster')).toBe(new URL(base + 'poster').pathname);
  const poster = await shop.request.get(base + 'poster');
  expect(poster.headers()['content-type']).toBe('image/jpeg');
  for (const profile of ['720p', '480p']) {
    const part = await shop.request.get(base + profile, { headers: { range: 'bytes=4-7' } });
    expect(part.status()).toBe(206);
    expect(part.headers()['content-range']).toMatch(/^bytes 4-7\/\d+$/);
    expect(part.headers()['cache-control']).toContain('no-store');
    expect((await part.body()).toString('ascii')).toBe('ftyp');
  }
  expect((await shop.request.get(base + 'master')).status()).toBe(404);
  const invalid = await shop.request.get(base + '480p', { headers: { range: 'bytes=999999999-' } });
  expect(invalid.status()).toBe(416);
  expect(invalid.headers()['content-range']).toMatch(/^bytes \*\/\d+$/);
  if (
    await video.evaluate(
      (v: HTMLVideoElement) => v.canPlayType('video/mp4; codecs="avc1.42E01E"') !== '',
    )
  ) {
    for (const width of [1440, 390]) {
      if (width === 390) {
        await shop.setViewportSize({ width, height: 844 });
        await shop.reload();
      }
      await video.scrollIntoViewIfNeeded();
      await test.info().attach('synthetic-product-' + String(width), {
        body: await shop.getByRole('region', { name: 'A closer look' }).screenshot(),
        contentType: 'image/png',
      });
      await video.evaluate(async (v: HTMLVideoElement) => v.play());
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.ended)).toBe(true);
      expect(await video.evaluate((v: HTMLVideoElement) => v.currentSrc)).toBe(
        base + (width === 390 ? '480p' : '720p'),
      );
      expect(
        await video.evaluate(
          (v: HTMLVideoElement) => v.getBoundingClientRect().width <= innerWidth,
        ),
      ).toBe(true);
    }
    await shop.setViewportSize({ width: 1440, height: 900 });
  }
  await clip.withdraw();
  expect((await shop.request.get(base + 'poster')).status()).toBe(404);
  expect((await shop.request.get(base + '720p', { headers: { range: 'bytes=0-' } })).status()).toBe(
    404,
  );
  await shop.reload();
  await expect(video).toHaveCount(0);
}
