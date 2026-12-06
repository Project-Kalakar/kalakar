# 0045 · `ci` runs as two jobs side by side

- **Date:** 6 December 2026
- **Decided by:** the founder
- **Asked for:** `ci` runs 59 and 63 (sessions 10 and 11)

## Question

`ci` is one job with a 15-minute limit. Run 59 took 12 min 22 s and run 63 took 12 min 29 s, and
every new service adds tests. Should the limit be raised, or the job split?

## Answer

**Split it into two jobs that run side by side:**

- lint, format, typecheck, manifest, boundaries, build, contracts and the unit tests;
- build, the integration tests and the browser journey.

Each keeps the 15-minute limit.

## Consequences

- Results arrive sooner. Both jobs install and build, so a run uses slightly more of the account's
  GitHub Actions minutes.
- A task passes in CI only when both jobs are green.
