# 0012 · Pushing to GitHub

- **Date:** 3 December 2026
- **Decided by:** the founder
- **Changes:** decision 0001 (which said Claude Code never pushes)

## Question

The private remote now exists (`Project-Kalakar/kalakar`). May Claude Code push after each
finished task, and how: straight to `main`, or a branch per task with a pull request?

## Answer

**Straight to `main`, after each finished task.** Never force-push.

## Consequences

- Before each push: lint, format check, typecheck and `manifest:check` (and the tests that
  apply) pass locally.
- `ci` then runs on `main`. A failure there is fixed by a new commit.
- The rest of decision 0001 stands: the founder manages the repository, its settings, access
  and billing; the repository stays private (decision 0002).
