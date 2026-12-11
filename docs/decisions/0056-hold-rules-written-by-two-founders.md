# 0056 · How `hold.rules` v1 is written: two founders, then Piece writes it as its owner

- **Date:** 11 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 11 December
  2026, as built.
- **Asked for:** task 1.36, after decision 0041

## What was needed

Decision 0041: `hold.rules` v1 holds no figures, one founder proposes it and the other approves it. DM-06
gives the application role only `SELECT` on `app.rule_version` ("the state machine cannot be widened at
runtime by the service that has to obey it"), so the service cannot write the approved version with its
own login. Neither DM-06 nor DM-00 §19 says who does.

## Design chosen

1. **The body is in the code**, like Media's `media.intake` v1 (0031): DM-06 §09's four rules in their
   order of precedence (corporate stock, high value, fragile, proven seller), and no figure. A person
   ticks which apply when a piece is held at the hub; the first by precedence is recorded.
2. **Two people, through Identity's approvals**, as a payout decrease is (0029): a founder asks for
   approval of exactly that version (`engine.rule_version.approve`, dual control, subject
   `hold.rules@1` with the body's SHA-256); the other approves in Approvals; the first then activates it,
   and Identity spends the approval. Requester and approver are recorded in `created_by` and
   `approved_by`.
3. **Piece writes the one row as its owner** (`kalakar_piece_owner`, through the migrator login, the way
   the host's month jobs already run), inside the same request and only after Identity has said yes.
   Nothing else is written that way. The application role stays read-only on rule versions.

## Consequences

- Until both founders have done this, no piece can be held at the hub outside tests (0041).
- The host needs the piece migrator's password at runtime, as it already does for its month jobs.
- A v2 with figures goes the same way, and a piece keeps the version it was classified under.
