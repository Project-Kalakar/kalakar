# Kalakar buyer site · design brief

For Claude Design. Every fact here comes from the build plan and the data models; anything marked
**your call** is the founder's to decide in the design. Decision 0051: the founder designs, Claude
Code builds to the design.

---

## Prompt

Design the public website of **Kalakar**, a shop for handmade objects from India's craft traditions.
Almost every piece is one of a kind. Each piece shows who made it, where, and its verified history from
the maker's hands to the buyer (its _provenance_), which anyone can check by scanning the tag on the
piece. Corporate gifting is a main channel.

Work in this order:

1. **The design system:** the Kalakar logo (supplied by the founder), colours, type, spacing, and the
   components listed in section 2.
2. **Every page in sections 4 and 5**, each at phone width (390 px) and desktop width (1440 px), with
   each state listed for it.

Follow the rules in section 3 on every page.

My brand direction: **[your call: mood, references, what Kalakar should feel like]**.

---

## 1 · Facts the design must fit

- **Two languages.** The catalogue stores craft names and text in English (`en-IN`) and Hindi
  (`hi-IN`). Choose type that sets English and Devanagari well together. Leave room in the header
  for a language switch; whether the site has one at launch is **your call**.
- **Photos** arrive in five sizes, up to 2,048 px on the long edge (decision 0031), cleaned of
  location data. Choose one frame shape for piece photos and say what it is: the photo check must
  match it.
- **Work-in-progress photos** carry the words "Work in progress", in English, small, in the
  bottom-right corner (decision 0047). Design that label.
- **Prices** are whole rupees, shown with ₹.
- **Sizes** are stored as length, width and height in millimetres, and weight in grams. Whether to show
  centimetres is **your call**.
- **Buyers sign in with Google only.** A buyer can browse and fill a cart without signing in. Placing
  an order needs a signed-in buyer.

## 2 · Components for the design system

- Header: logo, navigation (crafts, categories, collections, corporate gifting), search, "verify a
  tag", sign in or the signed-in buyer, cart (from stage 3), the language switch's place.
- Footer: links to corporate gifting, verify a tag, the privacy notice, and any pages you add.
- **Piece card:** photo, title, craft, maker's display name, price, and a "sold" state.
- **Maker chip:** small portrait, display name, village. It also needs a "maker not shown" state
  (rule 2 below).
- **Provenance timeline item:** date, what happened, an optional photo, an optional note.
- **GI badge** (Geographical Indication) and the GI registration block (section 4, craft page).
- **Verification code** display: 12 characters, letters and digits.
- The **"Work in progress"** photo label.
- Availability label (from stage 3), its wording to come.
- Buttons, links, text fields, selects, checkboxes, form errors, a success message, empty states,
  loading states, an error page, and "not found".

## 3 · Rules on every page

1. **A maker appears only through what they agreed to make public:** display name, village, story
   and portrait. Nothing else about any person ever appears: no phone, no exact location, no map pin.
2. **A maker can withdraw that consent.** Their name, story and portrait then vanish from every page,
   and the page must still read well. Design a "maker not shown" state wherever a maker appears.
3. **No stock counts** such as "only 2 left". A piece is one of a kind. Availability, from stage 3, is
   a word, and its wording is still to be decided.
4. **A sold piece's page stays up,** marked sold.
5. **Sample content must be clearly invented.** Use no real artisan names, no real GI registration
   numbers and no real prices.
6. **Legal text is a placeholder** until the lawyer writes it: the privacy notice, consent wording and
   any policy pages.

---

## 4 · Stage 1 pages (the showroom, built first)

In stage 1 buyers can browse but not buy. A product page has no buy button until stage 3. What it
offers instead (nothing, "coming soon", or "ask us") is **your call**.

### 4.1 Home

The plan does not specify a home page, so it is **your call**. Some blocks could come from what
exists: featured collections, crafts, newest pieces, one maker's story, a "verify a tag" entry, and a
corporate gifting invitation.

### 4.2 Craft page (one per craft, such as a style of embroidery or metalwork)

- Name of the craft, in the current language.
- Summary.
- History.
- Technique: how it is made.
- How to tell a genuine piece.
- GI section, for a craft with a Geographical Indication:
  - editorial context: what the GI means;
  - the registration block, shown exactly as registered: GI name, registration number, protected scope
    (a legal sentence, shown word for word), registered proprietor, territory, status (registered,
    lapsed or removed), and valid until.
- Care instructions.
- Pieces in this craft, newest first.
- Links to the clusters or villages where it is made, and to its makers (public profiles only).
- States: a craft with no GI, a craft with no pieces yet.

### 4.3 Category page

- Category name. Categories are flat: there are no sub-categories.
- Pieces in the category, newest first.
- State: empty.

### 4.4 Collection page (a set of pieces an editor chose)

- Title and description.
- Pieces, in the order the editor set.
- State: empty.

### 4.5 Product page (one piece)

- **Photos:** a gallery with zoom.
- **Title** and **description**. The description is formatted text: paragraphs and lists.
- **Price** in rupees.
- **Craft** (links to its page) and **category** (links to its page).
- **Size and weight:** length × width × height, and weight.
- **The maker:** portrait, display name, village, the opening of their story, and a link to their
  profile. Also design the "maker not shown" state.
- **Provenance:**
  - the piece's verification code (12 characters), with a "verify" link;
  - a timeline of what has happened to it. The public kinds are:
    - work in progress, with photos (with the label) and dates;
    - arrived at the Kalakar hub, with a date;
    - quality checked, with a date;
    - dispatched to its buyer, with a date (after it is sold);
    - a GI claim verified for this piece (the GI badge);
    - "maker's identity withheld at their request" (rule 2).
- **Care instructions,** from the craft.
- **More:** other pieces by this maker, and others in the same craft.
- **From stage 3:**
  - the availability label;
  - "Add to cart";
  - where the piece is (at the hub, or still with the artisan in the village), which sets the delivery
    promise. The plan states it as "24–48 hours hub-held, 7 days village-held".
- **Later:** a video of the piece or its making.
- **States:** available, reserved by another buyer (from stage 3), sold.

### 4.6 Artisan profile (a maker)

- Portrait, display name, village, their story.
- Their crafts, each linking to its craft page.
- Their pieces, available and sold.
- **Later:** a video of the maker at work.
- **State:** "maker not shown". The profile is gone, and links to it must not break.

### 4.7 Verify a tag

Each piece carries a tag with a QR code that opens `/verify/<code>`. The same code is printed on the
story card that comes with the piece.

- **Entry page:** a field for the 12-character code. Codes use the digits and the letters except I,
  L, O and U. One line explains what verifying shows.
- **Result page:** the piece (photo, title, craft), its maker (rule 2), and its full public timeline
  (as in 4.5) with dates.
- **States:**
  - mistyped code: the code is checksummed, so most typing errors are caught and can be told apart
    from a code that does not exist;
  - code not found;
  - found;
  - found, with the maker withheld.

### 4.8 Corporate gifting

- The pitch: words and pictures, **your call**.
- **Enquiry form.** Its fields are not yet set by the data model, so this proposal needs your
  confirmation: company name, contact name, work email, phone (optional), occasion, approximate number
  of gifts, date needed, and a message.
  - The contact's name, email and phone are personal data. They are stored in the privacy vault, and
    the form carries a consent notice whose wording is the lawyer's (placeholder for now).
- **States:** errors on each field, sent (a thank-you message).

### 4.9 Search results

- A search box, and results showing pieces (as piece cards) and makers (as maker chips).
- The first search is plain text matching (task 1.50). Matching spelling variants of craft names (for
  example "rumaal" finding "rumal") comes with the fuller search engine after launch (DM-15).
- Filters: craft, category, maker. **No price filter** in the first version (DM-15).
- **States:** no results, a misspelled query.

### 4.10 Sign in

- "Continue with Google" is the only way a buyer signs in.
- Signed in, the header shows the buyer; signing out is in the account menu.
- A buyer stays signed in while they visit at least every 30 days, and signs in again within 90 days
  at most (decision 0050). This is not shown on the page.

### 4.11 Privacy notice

A text page. The lawyer's wording comes later; design the layout with placeholder text.

---

## 5 · Stage 3 pages (buying: design now, built later)

### 5.1 Cart

- Works without signing in, and is kept when the buyer signs in.
- Each line: photo, title, maker, price, and remove.
- The total.
- A piece in a cart is held for 15 minutes while the buyer browses. Whether to show a timer is
  **your call**.
- **States:** empty; a piece no longer available.

### 5.2 Pincode check

- A 6-digit pincode.
- **States:** delivered there, with the delivery promise; or not delivered there.

### 5.3 Checkout

- Sign in, if not yet signed in.
- **Delivery address:** name, phone, address lines and pincode (exact fields confirmed when it is
  built), or choose a saved address.
- The delivery promise for each piece.
- **Summary:** each piece and its price, the total, and the amount to pay. Discount codes come only
  after launch.
- **Payment:** the plan's checkout is prepaid, through Razorpay.
- **States:** paying; payment failed (try again); payment arrived too late after the piece was
  released (refunded automatically).

### 5.4 Order placed

The order reference, what was bought, and what happens next.

### 5.5 Your orders, and one order's timeline

- The list: order reference, date, pieces, state.
- **One order:** its pieces and a timeline. Possible steps:
  - order placed, payment confirmed, artisan confirmed;
  - left the village, arrived at the hub, quality checked, packed;
  - handed to the courier, in transit, out for delivery, delivery attempted, delivered;
  - expected arrival, expected delivery, date revised, substitution offered;
  - return requested, return received, refunded, cancelled.

### 5.6 Return request

- Possible within 7 days of delivery, per piece.
- Reasons: damaged in transit; not as described; natural variation of a handmade piece; changed my
  mind.
- **States:** sent, received, refunded.

### 5.7 Account

Orders, saved addresses, sign out.

---

## 6 · Later (not now)

- Video on artisan profiles, product pages and work in progress.
- Sibling sets (stage 5): near-identical pieces by one maker, sold under one listing at one price.
- Festival themes and banners (after launch).
- The printed story card in every parcel (stage 2): its own brief.
- The admin console and the hub console: their own briefs.

## 7 · Handing the design back

Export each page, phone and desktop, and the design system (logo files, colours, fonts) into
`docs/design/buyer/` in the project, or share the link. Claude Code builds `web-buyer` from it.
