# 0070 · The buyer site as built in stage 1

- **Date:** 13 December 2026
- **Decided by:** Claude Code, while the founder was away; **confirmed by the founder** on 13
  December 2026 (0079)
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
11. **Where the design's words or sections had to change**, so that nothing on a page is untrue today (each
    returns as designed when its data or stage arrives):
    - home: the craft atlas band ("Browse by region") is left out until R-0019; "Found a home" shows only once
      something has sold; the gallery walk says how many pieces it holds ("Eight pieces" when there are eight);
      the craft story's title is "How to tell a genuine piece" (the design's is a sample's own words);
    - the Crafts menu's note says "Crafts are never shown by village or address."; the atlas page says how many
      traditions there are, without regions; a craft page has no region in its breadcrumb or eyebrow;
    - the shortlist drawer's note is "Saved on this device." (no signed-in copy until R-0024);
    - the error page mentions only the shortlist (no bag or hold in stage 1), and its reference is the error's
      own digest, not an invented one;
    - Sign in keeps only "You only need to sign in to place an order." and shows no sample maker's quote; the
      Google button cannot be pressed until 1.12;
    - the gifting form, once complete, says "Online enquiries are not open yet, so nothing has been sent."
      (R-0023); its "Budget per gift: ₹5,000 to ₹25,000" and the four promises are the designer's proposal
      (README §12) and need the founder's word;
    - a GI card on a test account's craft adds "This sample registration is invented, for testing.";
    - the footer has no Bag or Your orders, and no prototype note.
12. **The design's own files** stay in `docs/design/`, untouched. The tokens file is copied into the app byte
    for byte (and kept out of formatting); the favicon has no text, so it is used as it is; the logo and
    seal are inlined so the page's fonts set their text (README §3). Fonts come through `next/font`, so the
    site serves them itself.

13. **A headline's size on a phone:** the design's file sets the home headline at 54 px at 390 px wide, and is
    built so; the handoff's mobile screenshot shows it at about 71 px, over three lines (captured in a wider
    window). The handoff says the file wins. If the founder prefers the screenshot, the smallest size is one
    number.

## Consequences

- The founder should look at each page beside the prototype (README, "Checking that it matches") and say
  what differs.
- Each request (R-0019 to R-0024) needs a data-model session before its part of the design can be shown as
  drawn.
