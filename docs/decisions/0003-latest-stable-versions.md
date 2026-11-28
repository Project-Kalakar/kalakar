# 0003 · Latest stable versions, pinned

- **Date:** 28 November 2026
- **Decided by:** the founder
- **Asked for:** stage 0, tasks 0.08–0.10 (plan §B2)
- **Changed by:** decision 0011 (28 Nov 2026) for PostgreSQL only: 16.16 until a data-model
  revision lets the schemas pass on 18+. Everything else here stands.

## Question

The plan names Node.js 22 and PostgreSQL 16. The founder asked for the latest versions of
everything. Which, and how?

## Answer

Use the **latest stable release** of every runtime, server, tool and library, **pinned
exactly**, and upgrade only on purpose.

- Stable means a released, supported line: no betas, release candidates or odd-numbered
  "Current" Node lines.
- Pinned means exact versions in `package.json` and the lockfile, `.node-version`, and exact
  image tags in Docker Compose and CI, so nothing changes unless we change it.
- **At least one day old.** pnpm refuses a release less than a day old (`minimumReleaseAge:
  1440`, its default, written out in `pnpm-workspace.yaml`), a guard against hijacked package
  releases. No exceptions are added: when the newest release is under a day old, the one before
  it is used and the upgrade waits. First case: ESLint 10.16.0 (published 27 Nov 2026, 16:23
  UTC) was skipped for 10.15.0 (13 Nov 2026). Added by Claude Code on 28 Nov 2026, within the
  founder's "latest stable" answer.

As of 28 November 2026 this means:

| Component | Plan says | Use | Note |
|---|---|---|---|
| Node.js | 22 LTS | 26 LTS | LTS since October 2026, end of life April 2029. Node 22 ends 30 April 2027 |
| PostgreSQL | 16 | 19 | Released 19 November 2026. The data-model suites were executed on 16 |
| MongoDB | chosen at stage 0 | 8.0 | The latest Atlas Free/Flex runs; see decision 0004 |
| pnpm | — | 12 | Latest stable major |
| npm packages | — | latest stable at install | TypeScript, NestJS, Next.js, React, Vite, Tailwind, ESLint, Jest, Playwright, Testcontainers |

Exact version numbers are recorded where each is pinned, and in the build log of the session
that pins it.

## Consequences

- **Disagrees with the plan** (§B2: Node.js 22, PostgreSQL 16). The plan otherwise wins; this
  is the founder's explicit choice and is noted in the session history.
- The data-model suites were proven on PostgreSQL 16. They are run unchanged on 19. **If a suite
  fails on 19, Claude Code stops and reports** (rule 4), and runs it on 16 to show whether the
  version is the cause. No test or schema is changed.
- MongoDB is the one exception to "latest": Atlas Free and Flex clusters run 8.0; 9.0 needs a
  paid dedicated cluster (decision 0004).
