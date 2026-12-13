# 0068 · Search in the seed: a MongoDB text index in a database of its own

- **Date:** 13 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079)
- **Asked for:** task 1.50 (plan stage 1 item 10, plan §B6's DM-15 entry, DM-15 §12)

## What the documents settle

The plan: DM-15's six OpenSearch index templates stay idle, and "in the seed, `search/` serves the Search
contract from a MongoDB text index". OpenSearch comes later, when the catalogue passes a few hundred
listings or Hindi search is wanted (plan, the "later" table, item 8). DM-15 §12 gives the listing
template SVC-06 owns: a projection of Catalogue's listings (and of Availability's confidence), rebuilt from
its owners at any time. No data model gives a MongoDB collection for it, so the seed's form is ours to
choose.

## Design chosen

1. **A database of its own, `kalakar_search`**, owned by SVC-06 (`services/search`), with one collection,
   `listing`, made by the service when it starts. Not in `kalakar_catalogue` (DM-10's validators and users
   are the catalogue's, and its suite counts its collections) and not in `kalakar_media` (DM-15's live
   collections are Media's).
2. **DM-15 §12's listing template as a closed document:** listing, kind, piece, craft, category, maker,
   slug, title and description in en-IN and hi-IN, every name of the craft, when it was published, the
   catalogue's version, whether it is a test account's, and the analysis release (`seed-text-1`). The
   validator refuses any other field, so nothing that could hold a price, a count or a person can get in.
   Left out until their sources exist: DM-11's `availability_confidence` and `confidence_seq` (stage 3)
   and `sibling_set_id` (stage 5).
3. **One text index, `listing_words`:** a title weighs 10, the craft's names 5, a description 1;
   `default_language: 'none'`, so English stemming never mangles a craft's name and Hindi and English
   share the index. No transliteration and no synonyms (DM-15's ICU analyzers): those come with
   OpenSearch.
4. **Fed by re-reading Catalogue:** on `ListingPublished`, `ListingUpdated`, `ListingUnpublished` and
   `CraftUpdated`, Search reads the listing (or the craft's published listings) again through
   `CATALOGUE_FEED`, a read Catalogue provides, so the order events arrive in never matters. It never
   goes back to an older version. `CollectionChanged` is not used yet: collections are not searched.
5. **Rebuilt every night** at 03:30 India time (`search-rebuild`), page by page from Catalogue (200 at a
   time), removing whatever is no longer published: DM-15 §12's "rebuilt from its owner". A listing the
   pages did not hold is asked about once more before it is removed, so one published while the rebuild
   runs is kept.
6. **A test account's listing is found only when asked for** (`includeSynthetic`); the buyer site will
   not ask for it in production.
7. **No query log:** DM-15's `search_event` (what was typed, redacted, kept 30 days) is not built; nothing
   records what anyone searched for.
8. **Off without its database:** `SEARCH_MONGODB_URI` unset turns search off (it finds nothing, and the
   health page says so); in production only on purpose (`SEARCH_OFF=true`), as Media and Catalogue.

## Consequences

- On Atlas, Search needs a user of its own with `readWrite` on `kalakar_search` only, made in Atlas's own
  screens (Atlas refuses `createUser` from a shell: R-0002). In the test host it uses the test MongoDB's
  root, because no data model creates its user.
- The buyer site (1.52) calls `SEARCH.searchListings`; the journey checks that the published listing is
  found by its words and its craft's name after the relay, and never for real buyers.
