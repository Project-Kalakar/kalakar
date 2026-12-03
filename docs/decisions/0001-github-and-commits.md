# 0001 · GitHub and commits

- **Date:** 28 November 2026
- **Decided by:** the founder
- **Asked for:** stage 0, tasks 0.02 and 0.22–0.28 (plan §B8 stage 0 step 1)
- **Changed by:** decision 0012 (3 Dec 2026): Claude Code now pushes to `main`

## Question

Add a GitHub remote for CI? Which account, repository name, private or public? How often to
commit, and whether to push.

## Answer

- The founder manages all GitHub work: creating the repository, adding the remote, pushing,
  and GitHub settings. Claude Code focuses on development.
- Claude Code commits **locally** after each finished checklist task, using the git name and
  email already in the founder's global git config. It never pushes.
- Claude Code writes the CI workflow files (`.github/workflows/`); they run once the founder
  pushes to GitHub.

## Consequences

- Task 0.02 (remote connected) is done by the founder.
- The CI tasks can be written and run locally, but count as passing **in CI** only after the
  founder has pushed and GitHub Actions has run them (plan §B0.6).
- **The repository must be private:** it holds the confidential business documents (decision
  0002).
- Cost facts given to the founder (docs.github.com, read 28 Nov 2026): on the Free plan a
  private repository gets $12 of Actions compute a month (about 2,000 standard Linux minutes);
  beyond that a standard Linux runner costs $0.006 a minute; each job is rounded up to a whole
  minute; with no payment method on file, runs stop when the allowance is used. Public
  repositories run free. Claude estimates a full stage-0 CI run at 10–15 minutes (an estimate,
  not measured) and will run the data-model suites only when their files or the
  infrastructure change.
