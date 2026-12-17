# Kalakar buyer site · pages and content

For Claude Design. This lists every page of the buyer site and what each page shows. It says nothing
about how pages look: the design is the founder's (decision 0051). Every fact comes from the build
plan and the data models.

---

## Prompt

Kalakar is a shop for handmade objects from India's craft traditions. Almost every piece is one of a
kind. Each piece shows who made it, where, and its verified history from the maker's hands to the
buyer (its _provenance_), which anyone can check by scanning the tag on the piece. Corporate gifting is
a main channel.

The buyer site has the pages listed below. For each page, this says what it shows and which
situations (states) it must handle.

### All pages

**Shared on every page:** header, footer, a "page not found" page and an error page.

**Stage 1, browsing (built first):**

1. Home
2. Craft page
3. Category page
4. Collection page
5. Product page (one piece)
6. Artisan profile (one maker)
7. Verify a tag: the page where a code is entered
8. Verify a tag: the result for one code
9. Corporate gifting, with an enquiry form
10. Search results
11. Sign in
12. Privacy notice

**Stage 3, buying (built later):**

13. Cart
14. Pincode check
15. Checkout
16. Order placed
17. Your orders
18. One order and its timeline
19. Return request
20. Account and saved addresses

**Not in the plan; add them if you want them:** about Kalakar, contact, and returns, shipping and terms
policy pages (their wording would be the lawyer's).

---

## Facts every page follows

1. **A maker appears only through what they agreed to make public:** display name, village, story
   and portrait. Nothing else about any person appears: no phone, no exact location, no map.
2. **A maker can withdraw that consent.** Their name, story and portrait then vanish from every page,
   and every page where a maker appears has a "maker not shown" state.
3. **No stock counts** such as "only 2 left". A piece is one of a kind. Availability, from stage 3, is
   a word, and its wording is still to be decided.
4. **A sold piece's page stays up,** marked sold.
5. **Sample content is invented:** no real artisan names, no real GI registration numbers, no real
   prices.
6. **Legal text is placeholder text** until the lawyer writes it: the privacy notice, consent wording
   and any policy pages.
7. **Two languages:** the catalogue holds its text in English and Hindi.
8. **Prices** are in whole rupees (₹).
9. **Sizes** are stored as length, width and height in millimetres, and weight in grams.
10. **Buyers sign in with Google only.** Anyone can browse and fill a cart. Placing an order needs a
    signed-in buyer.
11. **Work-in-progress photos** carry the words "Work in progress", small, in the bottom-right corner
    (the founder's decision 0047).

---

## Stage 1 pages

In stage 1 buyers can browse but not buy. The product page gets its buy button in stage 3.

### Header and footer

- **Header links:** crafts, categories, collections, corporate gifting, search, verify a tag, sign in
  (or the signed-in buyer), and the cart from stage 3.
- **Footer links:** corporate gifting, verify a tag, the privacy notice, and any added pages.

### 1 · Home

The plan does not specify it. Content that exists to draw from: featured collections, crafts, newest
pieces, a maker's story, verify a tag, and corporate gifting.

### 2 · Craft page

A craft is a tradition such as a style of embroidery or metalwork.

- Name.
- Summary.
- History.
- Technique: how it is made.
- How to tell a genuine piece.
- **GI (Geographical Indication),** for a craft that has one:
  - what the GI means (editorial text);
  - the registration, word for word: GI name, registration number, protected scope (a legal
    sentence), registered proprietor, territory, status (registered, lapsed or removed), and valid
    until.
- Care instructions.
- Pieces in this craft, newest first.
- The villages where it is made, and its makers (public profiles only).
- **States:** a craft with no GI; a craft with no pieces yet.

### 3 · Category page

- Category name. Categories have no sub-categories.
- Pieces in the category, newest first.
- **State:** no pieces.

### 4 · Collection page

A collection is a set of pieces chosen by an editor.

- Title and description.
- Pieces, in the editor's order.
- **State:** no pieces.

### 5 · Product page (one piece)

- **Photos** of the piece.
- **Title** and **description:** paragraphs and lists.
- **Price.**
- **Craft** (links to its page) and **category** (links to its page).
- **Size and weight.**
- **The maker:** portrait, display name, village, the start of their story, and a link to their profile.
- **Provenance:**
  - the piece's verification code (12 characters), with a link to verify it;
  - the timeline of what has happened to the piece. The public steps are:
    - work in progress: photos and dates;
    - arrived at the Kalakar hub, with a date;
    - quality checked, with a date;
    - dispatched to its buyer, with a date (once sold);
    - GI verified for this piece;
    - maker's identity withheld at their request.
- **Care instructions,** from the craft.
- **Other pieces** by this maker, and in the same craft.
- **From stage 3:**
  - the availability word;
  - add to cart;
  - where the piece is: at the hub, or still with the artisan. This sets the delivery promise, which
    the plan states as "24–48 hours hub-held, 7 days village-held".
- **Later:** a video of the piece or its making.
- **States:** available; reserved by another buyer (from stage 3); sold; maker not shown.

### 6 · Artisan profile (one maker)

- Portrait, display name, village, story.
- Their crafts, each linking to its craft page.
- Their pieces, available and sold.
- **Later:** a video of the maker at work.
- **State:** maker not shown. The profile is gone, and links to it still lead somewhere sensible.

### 7 · Verify a tag: entering a code

Each piece's tag has a QR code that opens `/verify/<code>`. The same code is printed on the story card
in the parcel.

- A field for the 12-character code. Codes use the digits and the letters except I, L, O and U.
- One line saying what verifying shows.
- **States:** a mistyped code (the code is checksummed, so most typing errors are caught); a code that
  does not exist.

### 8 · Verify a tag: the result

- The piece: photo, title and craft.
- Its maker.
- Its full public timeline (as on the product page), with dates.
- **States:** found; found, with the maker withheld.

### 9 · Corporate gifting

- What Kalakar offers companies.
- **Enquiry form.** The data model does not set these fields yet, so they need the founder's
  confirmation: company name, contact name, work email, phone (optional), occasion, approximate number
  of gifts, date needed, and a message.
  - The contact's name, email and phone are personal data. A consent notice goes with the form
    (placeholder wording until the lawyer's).
- **States:** a field with an error; sent, with a thank-you message.

### 10 · Search results

- The search words, and the results: pieces and makers.
- **Filters:** craft, category, maker. There is no price filter.
- The first search matches plain text. Matching spelling variants of craft names (for example "rumaal"
  finding "rumal") comes after launch.
- **States:** no results.

### 11 · Sign in

- Continue with Google.
- Signed in: the buyer's name in the header, and sign out.

### 12 · Privacy notice

A text page. Placeholder text until the lawyer's wording.

---

## Stage 3 pages

### 13 · Cart

- Works without signing in, and is kept when the buyer signs in.
- Each piece: photo, title, maker, price, and remove.
- The total.
- A piece in a cart is held for the buyer for 15 minutes while they browse.
- **States:** empty; a piece that is no longer available.

### 14 · Pincode check

- A 6-digit pincode.
- **States:** delivered there, with the delivery promise; not delivered there.

### 15 · Checkout

- Sign in, if the buyer has not.
- **Delivery address:** name, phone, address lines and pincode (exact fields confirmed when built), or
  a saved address.
- The delivery promise for each piece.
- **Summary:** each piece and its price, the total, and the amount to pay.
- **Payment:** prepaid, through Razorpay.
- **States:** paying; payment failed (try again); payment arrived after the piece was released
  (refunded automatically).

### 16 · Order placed

The order reference, the pieces bought, and what happens next.

### 17 · Your orders

Each order: its reference, date, pieces and state.

### 18 · One order and its timeline

The order's pieces, and its timeline. Possible steps:

- order placed, payment confirmed, artisan confirmed;
- left the village, arrived at the hub, quality checked, packed;
- handed to the courier, in transit, out for delivery, delivery attempted, delivered;
- expected arrival, expected delivery, date revised, substitution offered;
- return requested, return received, refunded, cancelled.

### 19 · Return request

- Possible within 7 days of delivery, for each piece.
- **Reasons:** damaged in transit; not as described; natural variation of a handmade piece; changed my
  mind.
- **States:** sent; received; refunded.

### 20 · Account and saved addresses

Your orders, saved addresses (add, remove), sign out.

---

## Later (not now)

- Video on artisan profiles, product pages and work in progress.
- Sibling sets (stage 5): near-identical pieces by one maker, sold under one listing at one price.
- Festival themes and banners (after launch).
- The printed story card in every parcel (stage 2).
- The admin console and the hub console have their own briefs.

## When the design is done

Put the exported pages and the design system (logo, colours, fonts) in `docs/design/buyer/`, or share
the link. Claude Code builds the buyer site from it.
