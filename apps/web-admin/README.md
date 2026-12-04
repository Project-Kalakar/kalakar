
# Kalakar admin console

Start the seeded development host with `pnpm dev:host`, then run
`pnpm --filter @kalakar/web-admin dev` from the repository root and open the localhost
URL printed by Vite. The development proxy sends `/api/admin` to the seed host at
`http://127.0.0.1:3000` by default. Set `KALAKAR_ADMIN_API_TARGET` for a different
local host address.

Use the first-administrator command to create the first staff account. The console
activates that account with its one-time password and authenticator. An inviter
creates a staff invitation from **Staff and roles**, then hands the one-time link
to the intended staff member. [Seed host instructions](../../CLAUDE.md#lessons-and-gotchas)

The console uses same-origin requests with Secure, HttpOnly cookies for the
session. Invitation and authenticator setup values are held in page memory.
The staff list shows account IDs, roles, and states. A name, or the email of one's own
pending invitation, is read from the vault when asked for, after step-up (decision 0032).

The Chromium journey runs against disposable PostgreSQL and MinIO containers.
After `pnpm build` and browser installation, run
`pnpm --filter @kalakar/host-seed test:journey`.
