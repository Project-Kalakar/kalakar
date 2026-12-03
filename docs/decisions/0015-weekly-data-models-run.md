# 0015 · A weekly scheduled run of the data-model suites

- **Date:** 3 December 2026
- **Decided by:** the founder

## Question

Add a weekly scheduled `data-models` run, to catch date-bound fixtures like R-0005 early, or
keep runs only on changes and by hand?

## Answer

**Weekly.** Monday 02:00 India time (Sunday 20:30 UTC), both clocks, as on any other run.

## Consequences

- Measured on the first GitHub run (3 Dec 2026): 2 m 18 s and 3 m 16 s for the two jobs, about 7
  billed minutes a run (each job rounds up), so about 30 a month for the weekly run.
- GitHub runs a schedule only from the default branch (`main`).
