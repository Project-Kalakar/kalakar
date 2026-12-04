# 0037 · CI installs Chromium without Ubuntu's system packages

- **Date:** 4 December 2026
- **Decided by:** the founder
- **Asked for:** `ci` run 50, attempts 1 and 3 (session 9)

## Question

`ci` installed the journey's browser with `playwright install --with-deps chromium`. `--with-deps`
also installs fonts and system libraries from Ubuntu's mirror. Twice in run 50 the mirror sent them
at about 44 kB/s, and the job hit its 15-minute limit before the journey ran. The code was not at
fault: attempts 2, 4 and 5 were green. Should `ci` install Chromium alone?

## Answer

**Yes.** The step is now `playwright install chromium`. The job's time limit is unchanged, and so are
the tests.

## Consequences

- The journey reads the page's text and roles, not how it looks, so missing fonts cannot change what
  it checks.
- If GitHub's runner lacks a library Chromium needs, the journey fails at once with the browser's
  own error. Then `--with-deps` goes back, and this record says so.
