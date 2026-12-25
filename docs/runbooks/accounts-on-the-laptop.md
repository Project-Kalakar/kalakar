# Making the two staff accounts on the laptop's stack (decision 0105)

During development Swayam holds both accounts that the two-person rules need: their own (SUPER_ADMIN) and a
second one (FOUNDER) that only approves. Everything on this stack is a test account's, and nothing here reaches
production. About fifteen minutes, once.

You need the stack running (`docker ps` shows `kalakar-host-seed-1` healthy) and an authenticator app on your
phone (Google Authenticator or Microsoft Authenticator).

## 1 · Your own account, the first administrator

1. Open **PowerShell** and go to the project:

   ```powershell
   cd "D:\Project Kalakar E-commerce"
   ```

2. Paste these lines. They ask for your e-mail, your name and a one-time password (one you will change at once),
   and give them to the stack without leaving them on the screen or in the history:

   ```powershell
   $OutputEncoding = [System.Text.UTF8Encoding]::new($false)
   $email = Read-Host "Your e-mail"
   $name  = Read-Host "Your full name"
   $once  = [System.Net.NetworkCredential]::new('', (Read-Host "A one-time password" -AsSecureString)).Password
   "$email`n$name`n$once" | docker compose --env-file .env -f infra/compose/compose.yaml --profile host run --rm -T host-seed node dist/main.js --first-admin
   Remove-Variable once
   ```

   It works only once: there is one first administrator. It prints two lines: your account's ID (`user_…`), and
   a line starting `otpauth://totp/…`.

3. In the authenticator app, add an account: **"Enter a setup key"**. Name it "Kalakar dev – me", and as the key
   type the letters after `secret=` in that `otpauth` line, up to the next `&`. Time-based.
4. Open **http://127.0.0.1:3200** (the admin console), choose **Activate a first administrator account**, and
   give your e-mail, the one-time password, a new password of your own, and the app's 6-digit code. Then sign in
   with the e-mail, the new password and a fresh code.

## 2 · The second account, which approves

1. In the admin console, press **Verify identity** and give a fresh code. Some steps ask for this again later:
   just give the next code.
2. Open **Staff and roles** and select **Invite staff**. Enter `second-approver@example.test`
   for the invitee, choose **FOUNDER**, then press **Create invitation**. No email is sent.
   Copy the **Invitation link** before pressing **Done**. Leaving this view hides the link.
   **Your pending invitations** lists the expiry and lets you revoke an unused invitation.
3. Open a **private window** (Ctrl+Shift+N in Chrome or Edge) and paste the link there. The private window keeps
   the two accounts' sessions apart; the same window would mix them. Give the name "Second approver
   (development)" and a password of its own, then press **Accept invitation**.
4. Scan the QR code with the authenticator app, as a second entry named "Kalakar dev – approver". Give the e-mail,
   the password and the code to activate it, then sign in.

## 3 · Approving something

Use the normal window to request a change and the private window to review
it with your other login. Check the exact terms and any expiry in **Approvals**.
Some actions have their own queues. These include **Applicants waiting** in
**Artisans** and **To review** in **Pictures**.

- For hold rules, return to **Pieces** in the requesting window after approval
  and choose **Put hold rules in force**. The four rules are manual (0041).
- For the craft QC checklist and packing specification, see **Hub standards**
  and the drafts under `docs/proposals/`. Check the pricing rule in **Pricing**.
- For a lower or shorter rate, open the maker under **Artisans** →
  **Verified artisans** → **Payout rates**. After the other login approves
  the request, return to the same craft to **Record approved change**.
- For a simulated development payout, use **Payouts**.

If the browser warns it could not save a request, keep the original view
open. Check **Approvals** and the relevant history before trying again.

The hub console is at **http://127.0.0.1:3300** and the shop at **http://127.0.0.1:3100**. Then the two drills
can be run by hand: `docs/runbooks/drills.md`.

## 4 · Checking the registration setting

After the normal host seed refresh, open **Settings and switches**.
Check who last changed artisan self-registration and why. Off blocks
self-registration while keeping field visits available. If the row is
missing, the feature stays off. Check the migration before any change.

Only the SUPER_ADMIN of the two development logins can change it.
A change affects everyone on this stack. Use a short reason without
personal information and a fresh authenticator code. If the record has
changed, reload the switch and review the newer decision. A reason
for reopening may take time to reach **Audit trail**. See
[0153](../decisions/0153-registration-switch.md). This control does
not install the deferred custom builds service.

## If something goes wrong

- "Choose a different password": the password was found in a list of leaked ones. Choose another.
- A code is refused: wait for the app's next code. Codes last 30 seconds, and each is used once.
- The first-admin command says one exists already: your account is made. Sign in at step 1.4.
