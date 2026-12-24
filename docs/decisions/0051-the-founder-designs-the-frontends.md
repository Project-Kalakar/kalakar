# 0051 · The founder designs every frontend

**Updated 25 December 2026 by [0143](0143-console-design-coverage.md).** Use Swayam's
designs first. For missing screens or states, follow the other designs for that console.
This replaces the earlier instruction to leave missing designs plain and wait.

- **Date:** 6 December 2026
- **Decided by:** the founder
- **Asked for:** the founder's own instruction (session 11)

## Decision

The founder designs each frontend: the buyer site (`web-buyer`), the admin console (`web-admin`) and
the hub console (`web-ops`). Claude Code builds what each screen does and applies the founder's
design. `web-artisan` and `web-corporate` are not in the seed build (§B3).

## Consequences

- No screen a buyer sees goes live in a look the founder has not designed.
- A screen built before its design arrives is plain, and is restyled when the design comes. The
  journey reads text and roles, not looks, so it checks that a restyled screen still works.
- When each design is needed is in the session 11 log, section 9.
