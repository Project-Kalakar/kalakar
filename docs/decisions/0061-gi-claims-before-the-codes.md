# 0061 · GI claims are built before their codes exist; only test accounts get synthetic ones

- **Date:** 11 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079)
- **Asked for:** task 1.42 (DM-07 §07, §13 item 2)

## What was needed

A GI claim's basis, a refusal and a withdrawal each carry a registered `GI.` code: "a registered code,
never free text", because after two years the distribution of bases is the answer to "how do you know
these claims are real". DM-07 §13 says none is registered, and that they should be written by the people
who visit the clusters, with DM-09's QC codes. This is the same position as the condition codes, where the
founder decided to build now with labelled synthetic codes in tests only (decision 0058).

## Design chosen

1. **The real lists are empty** (`GI_CLAIM_BASES`, `GI_REFUSAL_REASONS`, `GI_WITHDRAWAL_REASONS` in
   `packages/contracts/src/provenance.ts`). A code is added there when operations writes it, never invented.
2. **Three labelled synthetic codes** (`GI.SYNTHETIC_BASIS`, `GI.SYNTHETIC_REFUSAL`,
   `GI.SYNTHETIC_WITHDRAWAL`) are accepted **only from test accounts**: Provenance checks the authority's
   `is_synthetic`, not the environment. A real account is offered no code and every real claim is refused
   (`PROVENANCE.GI_CODE_UNKNOWN`), so no real claim can exist until the codes are written. The console
   shows the synthetic ones as "(synthetic, for testing)".
3. **Guards beyond the schema's**, because blueprint §27 says a claim is made only where the maker is
   genuinely entitled: the registration must be `registered` and valid today (an India calendar day), and
   for the craft the piece was recorded under. One verified claim per piece and registration, ever (the
   schema's own index): after a withdrawal the same registration cannot be claimed again for that piece.
4. **Who does what:** a claim and its withdrawal need `provenance.gi.claim` in the maker's cluster and
   craft; verifying or refusing needs `provenance.gi.verify`, as dual control on the row (the claimant can
   never be the verifier; the schema refuses it too), after step-up. A registration's facts need
   `provenance.gi.registry.edit` (step-up) and cannot be edited once recorded; only a lapse, a renewal or a
   removal moves, and removal is final.
5. **A verification writes a `GiClaimRecorded` link** on the piece's chain in the same transaction. A
   refusal or a withdrawal writes no link: the claim table is itself append-only, and DM-07 has no link type
   for either. The public page stops showing a withdrawn claim.

## Consequences

- No GI badge can appear on a real piece until operations writes the bases (DM-07 §13 item 2), and the
  registrations themselves are typed in by staff from the Registry: nothing here invents one.
- What happens to verified claims when a registration lapses is still an operational policy nobody has
  written (DM-07 §13 item 5): a lapse does not withdraw them by itself.
