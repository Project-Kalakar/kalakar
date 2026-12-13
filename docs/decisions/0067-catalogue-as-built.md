# 0067 · The catalogue as built in stage 1

- **Date:** 11 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079)
- **Asked for:** tasks 1.45–1.49 and 1.51 (DM-10)

## Choices made

1. **A craft is created under the ID artisans and pieces already cite.** Pieces and artisans have carried
   `craft_…` references since 1.24; the taxonomy did not exist. The console's "Create a craft" takes that
   ID (or makes a new one), its address and its English name. A listing is refused for a piece whose craft
   is not in the taxonomy (`CATALOGUE.UNKNOWN_CRAFT`). Craft names and words are labelled samples until the
   real texts are written (0059).
2. **The name is written with the craft:** DM-10 §12 requires every craft to have a published name in the
   root locale, so creating a craft (`catalogue.craft.manage`) writes its English name as published text in
   the same transaction. Every later word goes through drafts: the root locale under
   `catalogue.content.edit`, others under `catalogue.translation.edit`, published under
   `catalogue.content.publish`; publishing discards the draft.
3. **A listing is published only when it can be offered:** its English title published, and Piece
   reporting the piece documented (or returned) with its verification reference, an approved primary
   photograph and a price. DM-10 asks only "documented or returned"; the rest is what DM-06 requires of a
   listed piece, checked before publishing so a page never exists for a piece Piece cannot list.
4. **Piece lists and unlists on Catalogue's events** (`ListingPublished`, `ListingUnpublished`), and leaves a
   piece as it is when it no longer can be; Catalogue unpublishes the listing of a piece retired, rejected
   or written off, and flags for review every listing of a maker no longer shown. Two new machines act for
   those two consumers (`system:catalogue.listing_lifecycle`, `system:catalogue.maker_consent`, under the
   machine-only `catalogue.record`, permission catalogue 11).
5. **Codes:** no `LISTING.`, `CATEGORY.` or `COLLECTION.` code for an editor's decision is written (DM-10
   §15 item 2), so as for every other namespace, real accounts get none and test accounts labelled synthetic
   ones. The five codes a consumer writes are DM-10 §09's own.
6. **A refused write names its rule (1.49):** the console shows the validator clause or the unique index
   that refused it, by its name in the database ("The catalogue refused this under its rule …"). The names
   are kept with the service and a test checks them against the live validators.
7. **Slugs (1.48):** every slug is issued once in `slug_history`; a subject may go back to a slug it once
   had, no other subject ever gets it, and an old slug resolves to the current one with a redirect
   (`CATALOGUE_PAGE.resolveSlug`, for the buyer site).
8. **What is not built:** merges and splits (idle, plan §B6), Hindi as a shown locale beyond drafts and
   publishing (idle), sibling-set listings (stage 5), `VerificationReferenceMinted` (DM-18 lists Catalogue
   as a consumer; DM-10, the consumer's document, does not, and plan §B7 says the consumer's document
   decides).
9. **Off without its database:** `CATALOGUE_MONGODB_URI` unset turns the catalogue off, shown on the health
   page; in production only on purpose (`CATALOGUE_OFF=true`), as Media.

## Consequences

- The journey now lists a piece end to end: its primary photograph, its price, its documentation, a craft,
  a category, a listing with its words, published, and the piece listed by the relay.
