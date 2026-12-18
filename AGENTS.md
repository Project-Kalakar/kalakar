# AGENTS.md: Kalakar e-commerce, for Codex

This repository was built with Claude Code until 18 December 2026 (session 23); the founder continues it with
Codex. **`CLAUDE.md` is the project's working file: read it first, every session, and keep it up to date.** It
says where the build stands, what to do next, the decisions made, the open questions and the lessons learnt.
Everything in it applies to you as it did to Claude Code. Where this file and `CLAUDE.md` disagree, `CLAUDE.md`
wins, and the plan wins over both.

## Where things are

- The plan: `kalakar-reference/01_build-plan/KALAKAR_SEED_BUILD_PLAN_v2.md`, Part B, stage by stage.
- The data models' conventions: `kalakar-reference/02_data-models/DM-00/DM-00_DIGEST.md`.
- The checklist: `BUILD_CHECKLIST.md` (282 tasks, IDs like `3.05`). **While you work, this file is the list
  that counts** (decision 0102). Tick with `[x]` and update its Progress table. The online page cannot be
  written by Codex; the next Claude session copies the file's ticks to it.
- Decisions: `docs/decisions/NNNN-title.md`, numbered on from the last one. Build logs: `docs/build-log/`.
- Checkpoints: the tag `checkpoint/session-23-start` and the handover tag `handover/codex-2026-12-18` on
  GitHub.

## Rules never broken (plan §B0, §B1; CLAUDE.md "Rules that are never broken")

1. Never edit anything in `kalakar-reference/`. Decision 0094 allows a **new version** of a data model
   written beside the old one (a migration, its own behavioural tests, the copies byte for byte, their md5 in
   `docs/data-model/MANIFEST.md`, the count in `infra/tools/read-suite-results.mjs`, and a decision), never
   an overwritten file.
2. Never edit a delivered schema or test file (exceptions: decisions 0020 and 0094). Keep the copies
   byte-identical: line endings LF, checked by `pnpm manifest:check`.
3. Never invent a real-world figure (prices, GST rates, fees, weights, rule versions). Synthetic values are
   labelled, for tests and stand-ins only, and every stand-in refuses production.
4. Never commit secrets: `.env` stays out of git. The Atlas password and the Google client secret were once
   pasted into a chat and are due to be changed (CLAUDE.md, Open questions).
5. **Never act as a founder.** Anything two people approve (hold rules, QC checklists, the packing
   specification, pricing, payouts, notification rules) is the founder's own act in the console. Never
   create staff accounts or approve on any stack the founder uses. **In development Swayam alone makes the
   accounts and approves, holding two accounts** (their own SUPER_ADMIN and a second FOUNDER that approves;
   decision 0105, `docs/runbooks/accounts-on-the-laptop.md`). The co-founder takes no step: never plan one
   that needs her. Never weaken a two-person rule in code or schema to make one person enough.
6. Ask the founder only what truly needs them: accounts, money, legal matters and their own approvals. Make
   the building choices yourself and record each in a decision "to be confirmed".
7. After each finished task, run every check, then commit and push to `main` (decision 0012). Never
   force-push. A task counts as done only when `ci` on GitHub is green on both jobs.
8. Every piece of new logic gets a fault batch with a control: faults planted one at a time against a clone,
   each surviving fault answered by a test or shown equivalent (CLAUDE.md, Lessons).

## How to check

- Tools run through pnpm (`pnpm exec`, `pnpm run`): Node 26 applies there; a bare `node` may be older.
- The checks of rule 7: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm manifest:check`,
  `pnpm boundaries`, `pnpm build`, `pnpm contracts:check`, `pnpm test`, the integration suites that apply
  (`pnpm --filter <package> test:integration`) and the browser journey
  (`pnpm --filter @kalakar/host-seed test:journey`, after `pnpm build`). On this laptop,
  `bash /d/Kalakar-temp/full-check.sh <clean clone> <packages...>` runs them all in order. Run it alone:
  other integration suites beside it can leave a container unstarted.
- The data-model suites: `bash infra/scripts/run-suites.sh --out DIR --all`, then
  `pnpm suites:read DIR --all`.
- Docker Desktop on WSL 2 runs everything local. Never prune Docker data: most of it belongs to the
  founder's other projects. Scratch work goes to `D:\Kalakar-temp`, and D: is nearly full.

## Next

The "Next, in this order" list in `CLAUDE.md`'s "Current state" is the work to pick up.
