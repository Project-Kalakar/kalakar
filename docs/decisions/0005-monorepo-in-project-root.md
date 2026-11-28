# 0005 · The monorepo sits in the project root

- **Date:** 28 November 2026
- **Decided by:** the founder
- **Asked for:** stage 0, task 0.03 (plan §B3)

## Question

Should the monorepo sit directly in the project root? The plan's tree shows a `kalakar/` folder.

## Answer

Yes. `apps/`, `services/`, `engines/`, `packages/`, `hosts/`, `infra/` and `docs/` sit directly
in `D:\Project Kalakar E-commerce`, beside `kalakar-reference/`. The plan's `kalakar/` is the
repository itself.

## Consequences

- The git root, the pnpm workspace root and the CI working directory are the same folder.
- The folder name contains spaces, so every script quotes its paths.
