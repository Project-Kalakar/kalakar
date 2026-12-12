# 0069 · The buyer site is built from the founder's design, without stopping

- **Date:** 13 December 2026
- **Decided by:** the founder (session 15, in their own words while the session ran)
- **Asked for:** task 1.52 onward

## What the founder said

"I am sleeping so don't stop in between, continue building one by one; I want to finish this project and
start this startup. I already added design files for the buyers website in the design folder, so when you
reach the buyers website part, copy that exact same design and continue building; don't stop anywhere."

## What it changes

- Session 15's instructions had said to stop before 1.52 and wait. This replaces that: once 1.46–1.51 were
  done, Claude Code opened `docs/design/buyers-console/` and builds the buyer site from it.
- The design handoff's own prompt (`CLAUDE_CODE_PROMPT.md`) asks Claude Code to report and wait for a
  go-ahead before writing code. The founder's instruction overrides that wait; every choice it would have
  asked about is recorded in decision 0070, to be confirmed.
- `docs/design/` itself is still the founder's: Claude Code reads it, extracts the zip outside the
  repository (`D:\Kalakar-temp\design-buyers\`), and never changes, stages or commits anything in it. Files
  the app needs (the tokens file, the favicon) are copied into the app.
- The project's rules still hold: no invented figures, no schema edits, a data-model request where the
  design needs a field no model has, tests that fail first, faults planted, CI green before a task is done.
