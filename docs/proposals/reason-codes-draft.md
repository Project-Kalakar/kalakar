# Draft · reason codes

**For:** the founder, to approve or correct (decision 0079, answer 6). **Status:** draft, written by Claude Code on
13 December 2026. Until a list is approved, real accounts can't do the steps that need it; test accounts use
labelled synthetic codes.

A reason code is a short fixed label recorded with a decision, so that "why" can be counted later. Each says
what happened, never who. Once used, a code keeps its meaning for good: a new meaning needs a new code.

## Cluster calendar: why a cluster can't send (`CAL.`)

- `CAL.FESTIVAL` · a festival or local holiday
- `CAL.ROAD_CLOSED` · the road or bus route is closed (snow, landslide, flood)
- `CAL.WEATHER` · weather makes the trip unsafe
- `CAL.COORDINATOR_AWAY` · nobody can collect and sign the receipts
- `CAL.ELECTION_OR_CURFEW` · an election day, curfew or order stops travel

## Batches: why one was abandoned or closed (`BATCH.`)

- `BATCH.CLOSED_NORMAL` · everything arrived and was reconciled
- `BATCH.CLOSED_WITH_LOSS` · closed with a disagreement written off
- `BATCH.ABANDONED_NO_PIECES` · nothing was ready to send
- `BATCH.ABANDONED_TRANSPORT` · the transport did not run
- `BATCH.ABANDONED_DUPLICATE` · started twice by mistake

## Arrival disagreements (`DISC.`)

DM-08 asks that hub assistants write these beside the QC codes. Raised:

- `DISC.NOT_LOADED` · the piece was not put on the transport
- `DISC.LOST_IN_TRANSIT` · loaded, and did not arrive
- `DISC.TRANSIT_DAMAGE` · arrived damaged
- `DISC.WRONG_PIECE` · a different piece arrived on the line
- `DISC.NOT_ON_MANIFEST` · arrived with no line for it

Settled:

- `DISC.FOUND` · found and received
- `DISC.RETURNED_TO_MAKER` · sent back to the maker
- `DISC.WRITTEN_OFF` · accepted as lost, with the loss recorded
- `DISC.MANIFEST_ERROR` · the paperwork was wrong, the pieces were right

## Parcels: why one ended (`SHIP.`)

- `SHIP.LOST_BY_COURIER` · the courier confirmed it lost
- `SHIP.REFUSED_BY_BUYER` · returned, refused at the door
- `SHIP.UNDELIVERABLE` · returned, address could not be reached
- `SHIP.DAMAGED_RETURNED` · returned damaged

## The hub's queue: how an exception was settled (`HUB.`)

- `HUB.RESOLVED_RETAGGED` · a new tag was printed and put on
- `HUB.RESOLVED_RECEIVED` · the missing piece was found and received
- `HUB.RESOLVED_RETURNED` · the piece was returned to its maker
- `HUB.RESOLVED_WRITTEN_OFF` · written off
- `HUB.RESOLVED_CLOCK_SET` · the device's clock was set right
- `HUB.RESOLVED_NO_ACTION` · checked, nothing needed doing

## Pieces: why one was withdrawn (`PIECE.`)

- `PIECE.MAKER_WITHDREW` · the maker asked for it back
- `PIECE.SOLD_ELSEWHERE` · the maker sold it themselves
- `PIECE.DAMAGED_BEYOND_REPAIR` · damaged and cannot be sold
- `PIECE.NOT_GENUINE` · not what it was said to be

## Condition notes and readiness (`COND.`, `READY.`)

- `COND.TOOL_MARK`, `COND.COLOUR_VARIATION`, `COND.GRAIN_VARIATION` · natural variation, never a defect
- `COND.SMALL_CHIP`, `COND.SCRATCH`, `COND.STAIN` · damage, with a photograph
- `READY.STILL_MAKING` · not ready: still being made
- `READY.MAKER_UNWELL` · not ready: the maker is unwell or away
- `READY.MATERIALS_SHORT` · not ready: waiting for materials

## Catalogue (`LISTING.`, `CATEGORY.`, `COLLECTION.`)

- `LISTING.PIECE_SOLD`, `LISTING.PHOTOS_REDONE`, `LISTING.WORDS_WRONG`, `LISTING.MAKER_REQUEST`
- `CATEGORY.MERGED`, `CATEGORY.NO_LONGER_USED`
- `COLLECTION.SEASON_ENDED`, `COLLECTION.REPLACED`

## GI claims (`GI.`)

These need someone who visits the clusters (DM-07 §13); only a suggested shape:

- basis: `GI.REGISTERED_USER` (the maker is an authorised user under the registration), `GI.PRODUCER_GROUP`
  (made within a registered producer group)
- refused: `GI.NOT_AUTHORISED`, `GI.OUTSIDE_AREA`, `GI.NOT_THE_REGISTERED_GOOD`
- withdrawn: `GI.REGISTRATION_LAPSED`, `GI.CLAIMED_IN_ERROR`
