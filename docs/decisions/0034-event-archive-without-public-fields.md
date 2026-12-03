# 0034 · The event archive keeps a public profile without its name, village and story

- **Date:** 4 December 2026
- **Decided by:** the founder
- **Asked for:** the verification of Codex's work (session 9), task 1.30

## Question

`PublicProfileChanged` carries what a maker agreed to show. The event archive (plan §B9) keeps every
event and is never deleted, so the three values stayed after the maker withdrew or was erased. What
should the archive keep?

## Answer

**The event is delivered whole, and archived without the three values** (they are null in the archived
copy).

## Consequences

- An event's definition names the fields the archive leaves out (`notArchived`). Each must be a field
  that may be null, so the archived copy is still an event its consumers can read.
- Replayed, an archived profile event shows nothing, which is the safe direction. **A service built
  later (1.43 provenance, 1.46 catalogue, 1.50 search) asks Artisan to publish the present profiles
  again**, and the command for it is built with the first of them.
- The outbox row still holds the values until it is purged, seven days after it was sent.
- This narrows plan §B9 ("append every delivered event"). Request R-0017 asks the data models to say it.
