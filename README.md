# Kalakar

Kalakar sells handmade objects from India's craft traditions, with each piece's maker and
provenance shown to the buyer. This repository is the whole system: services, engines, shared
packages, apps and infrastructure. **Private.**

| Where | What |
|---|---|
| `CLAUDE.md` | Where the build stands, its rules, and lessons learned. Start here |
| `BUILD_CHECKLIST.md` | Every task, stage by stage |
| `kalakar-reference/` | The plan, the data models and the business documents. Never edited |
| `docs/` | Decisions, build log, data-model manifest and requests |
| `packages/` | Shared code; the only folder services, engines and apps may import from |
| `services/`, `engines/` | One folder and one database each |
| `hosts/seed/` | The one program that runs them |
| `infra/` | Docker Compose, database bootstraps, the data-model test suites |

## Commands

Node and pnpm are pinned in `package.json`; run everything through pnpm. Docker must be running.

| Command | What |
|---|---|
| `pnpm install` | Install |
| `pnpm lint`, `format:check`, `typecheck`, `boundaries`, `manifest:check` | Checks, as CI runs them |
| `pnpm build`, `pnpm test`, `pnpm test:integration` | Build; unit tests; tests on throwaway servers |
| `pnpm dev:up`, `dev:down`, `dev:ps` | PostgreSQL and MinIO for development (copy `.env.example` to `.env` first) |
| `pnpm dev:host` | Also build and start the seed host, on http://127.0.0.1:3000/health/ready. Seed first: `docker compose --env-file .env -f infra/compose/compose.yaml --profile host run --rm host-seed node dist/main.js --seed` |
