# 0060 · PublicProfileChanged version 2: the consent sequence and why a maker is withheld

- **Date:** 11 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079)
- **Asked for:** tasks 1.43 and 1.44, Provenance's mirror of the maker's public fields (DM-07 §08)

## What was needed

DM-07's `maker_public_projection` keeps the fields a maker agreed to show, and two more things: the
vault sequence of the consent they are shown under (`vault_consent_seq`, which "may only increase", so a
redelivered withdrawal cannot undo a later re-consent), and, when the maker is withheld, why
(`withheld_reason`: `PRIVACY.CONSENT_WITHDRAWN` or `PRIVACY.ERASED`). Artisan's `PublicProfileChanged`
version 1 carried the three fields and neither of the other two. DM-05 says the event carries "the
consented fields, or their absence"; DM-07, the consumer, needs the sequence and the reason, and plan §B7
says the consumer's document decides.

## Design chosen

1. **Version 2 of the event** (a new schema file, version 1 untouched, as DM-00 §16 allows): two optional
   fields, `consent_seq` (the `platform_display` consent's vault sequence) and `withheld_reason`. Optional
   only because a version-1 message has neither; Artisan now always sends both. The event archive keeps
   them (they name no one) and still leaves out the three public fields (decision 0034).
2. **Artisan sends them** when a profile is published (the vault's sequence, already checked against
   Artisan's own mirror), when a consent withdrawal clears it (the withdrawal's sequence,
   `PRIVACY.CONSENT_WITHDRAWN`), and when an erasure clears it (the last display consent's sequence, read
   before the mirror is cleared, `PRIVACY.ERASED`).
3. **Emptying a shown profile while its consent stands is refused**, with words that say what to do
   instead: record the withdrawal of the maker's consent to be shown. Before this, staff could empty the
   profile and the maker's name would vanish from every page with no reason DM-07 recognises. Now every
   emptied profile is a withdrawal or an erasure, and the provenance chain records which (a
   `MakerIdentityWithheld` link on each of the maker's pieces).
4. **Provenance only moves forward:** a change made under an older consent than the one it holds changes
   nothing; a version-1 message counts as sequence 0. A maker it never showed is not withheld when emptied:
   DM-07's "never consented" page has no maker block, which is an absence, not a redaction.

## Consequences

- The console's "Save public profile" with an empty name, on a maker whose consent stands, now answers
  "To stop showing this maker's name, record the withdrawal of their consent to be shown"
  (`ARTISAN.WITHDRAW_DISPLAY_CONSENT`).
- Catalogue (DM-10) and Search also consume this event and get the same two fields.
- If the founder prefers that staff may empty a profile without a withdrawal, Provenance needs a third
  reason code, which DM-07 does not have: that would be a data-model request.
