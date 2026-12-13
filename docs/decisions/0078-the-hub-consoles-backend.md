# 0078 · The hub console's backend: its own session, the same rules as the admin console's

- **Date:** 13 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079)
- **Asked for:** task 2.17 (`bff-ops`; plan stage 2), the backend half. The screens (`apps/web-ops`) come next,
  from the founder's hub console design.

## Choices made

1. **One kit for both staff consoles** (`packages/staff-bff`): signing in, the session cookies, the check that a
   change comes from the console's own page, the typed routes and the refusals. The admin console's backend now
   uses it too, unchanged in what it does. A rule fixed once is fixed for both.
2. **The hub console has its own session.** Its cookies are its own (`__Secure-kalakar-ops-…`, under `/api/ops`),
   and a change needs its own header. Signing in to one console does not sign you in to the other, and one
   console's page cannot act through the other's door. The same staff accounts and permissions serve both.
3. **Its contract names no person** (`packages/contracts/src/ops.ts`): pieces, batches, makers and staff are IDs
   and codes, as the design's brief asks. A craft and a piece get the shop's words where it has them.
4. **A scan opens a piece** by its tag's twelve characters however they were typed, or by its ID; Provenance says
   which piece a tag is on. A piece not yet received says which arrived batch expects it.
5. **Every refusal has words a person at a bench can act on.** A test reads every code the hub and Logistics can
   refuse with and fails when one has none.
6. **The founders' checklists and packing specification are not in this console.** They belong to the admin
   console (the founders' place); its page is still to be built.

## Consequences

- `GET/POST /api/ops/…`: 55 operations, each tested to have a route and to need a staff session but signing in.
- The parcel labels (2.07) and the standards have words already, though no screen of this console reaches them.
