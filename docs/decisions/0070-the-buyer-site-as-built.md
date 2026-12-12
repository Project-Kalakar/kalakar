# 0070 · The buyer site as built in stage 1

- **Date:** 13 December 2026
- **Decided by:** Claude Code, while the founder was away; **to be confirmed by the founder**
- **Asked for:** tasks 1.52–1.57 (plan stage 1 item 11), under decisions 0046, 0051 and 0069

## Choices made

1. **What it reads.** Each service gives the buyer site a public read with no caller: Catalogue
   (`CATALOGUE_PAGE`: crafts, categories, collections, listings, slugs), Piece (`PIECE_PAGE`), Artisan
   (`ARTISAN_PAGE`), Media (`MEDIA_PAGE`), Provenance (`PROVENANCE_PAGE`: the tag page, GI registrations of a
   craft, and whether a typed code reads as one) and Search. Only what is published or consented is in
   them: no draft, review flag, reason code, payout, cluster or person. `bff-buyer` puts the pages
   together from these and checks each against its wire form (`@kalakar/contracts/buyer`); the site talks
   only to it (apps/README).
2. **Test accounts' content** (labelled samples, decision 0059) is shown in development and tests and never
   in production: `bff-buyer` asks every service with `includeSynthetic` set by `KALAKAR_ENV`.
3. **A piece's word, never a count:** listed is "available", reserved is "reserved", sold, in fulfilment,
   dispatched and delivered are "sold" (its page stays up); any other state is not shown. At the hub or with
   its maker comes from the piece's location.
4. **A maker** is shown only through the consented public fields (DM-05 §10), and is left out while
   suspended (their pieces are unlisted too, decision 0065). The village recorded at the visit is never
   shown. A maker not shown is `null` everywhere: no name, story, village or portrait.
5. **Pictures:** approved pictures only, by their public copies under `pub/`. Until there is a CDN (decision
   0040) the BFF serves those bytes at `/api/buyer/pictures/<asset>/<profile>`, and the HTTP edge now
   sends a body of bytes as it is. The site picks the narrowest copy at least as wide as it needs.
6. **Markdown** from the catalogue becomes paragraphs and list items only: no HTML, link or picture from
   the console can reach a page.
7. **Routes** (README §8's suggestion, by slug): `/`, `/crafts`, `/crafts/[slug]`, `/categories/[slug]`,
   `/collections/[slug]`, `/pieces/[slug]`, `/makers/[artisan]` (the maker's `artisan_…` ID: no data model
   gives a maker a slug), `/search?q=`, `/found-a-home`, `/verify`, `/verify/[code]`, `/gifting`,
   `/sign-in`, `/privacy`. An old slug redirects permanently (DM-10 §05).
8. **The home page's picks**, which the design makes by hand and no data model records: the hero is the
   newest available piece; the gallery walk is the eight newest available; the featured maker is the first
   shown maker with a story; the craft story is the first craft with "how to tell a genuine piece" text;
   the collection story is the newest published collection; the sample verify code is the hero's.
9. **Where the brief and the design differ, the brief wins for stage 1:** buyers browse but do not buy, so
   the product page has no "Add to bag" and the header and footer no Bag or Your orders until stage 3 (brief:
   "The product page gets its buy button in stage 3", "the cart from stage 3"). Sign-in shows its page; the
   Google button waits for the OAuth client (1.12).
10. **Fields the design needs that no data model has** are requests, not inventions (R-0019 to R-0024). Until
    they exist: crafts are listed without regions (the menu's note says only that crafts are never shown by
    village or address, and the atlas lists crafts, not regions); no maker quote; no caption on a
    work-in-progress photograph; a category has no line; the shortlist stays on the device (its note says
    only "Saved on this device."); the gifting enquiry form is shown but cannot be sent.
11. **The design's own files** stay in `docs/design/`, untouched. The tokens file is copied into the app byte
    for byte (and kept out of formatting); the favicon has no text, so it is used as it is; the logo and
    seal are inlined so the page's fonts set their text (README §3). Fonts come through `next/font`, so the
    site serves them itself.

## Consequences

- The founder should look at each page beside the prototype (README, "Checking that it matches") and say
  what differs.
- Each request (R-0019 to R-0024) needs a data-model session before its part of the design can be shown as
  drawn.
