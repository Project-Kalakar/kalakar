# Kalakar hub console

The warehouse team's console (`web-ops`, tasks 2.17 to 2.21), built from the founder's hub design
(`docs/design/hub-console/`; decision 0080). Phone first: a tab bar below 720 px, a left rail above it.

Start the seeded development host with `pnpm dev:host`, then run
`pnpm --filter @kalakar/web-ops dev` from the repository root and open the address Vite prints
(http://localhost:5174). The development proxy sends `/api/ops` to the seed host at
`http://127.0.0.1:3000`; set `KALAKAR_OPS_API_TARGET` for another address.

Sign in with a staff account, as in the admin console. The hub console keeps its own session and
cookies (decision 0078): signing in to one console does not sign you in to the other.

`pnpm dev:web` also starts it in its container, at http://127.0.0.1:3300 (task 2.50).
