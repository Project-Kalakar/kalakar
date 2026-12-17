# 0096 · The buyer's shop: bag, pincode check, checkout and orders

- **Date:** 17 December 2026
- **Decided by:** Claude Code, under decision 0094 (the founder: make the building choices for a fully
  working site, and record them)
- **Asked for:** tasks 3.07, 3.25 to 3.28 (DM-12; the founder's design, `docs/design/buyers-console/`,
  screens 15 to 21)

## What exists now

1. **The buyer BFF's shop routes,** under `/api/buyer/shop`: the buyer's bag (add, remove, merge),
   a guest's bag (add, remove, read), the pincode check, addresses (list, add, remove), checkout and
   orders. A guest's routes and the pincode check are public; the rest need a buyer's session. Every
   change must come from the site's own pages (origin and fetch-site), as sign-in's do. Each refusal a
   buyer can cause has a code the page words (`SHOP_WORDS`); anything else is a fault of ours.
2. **The guest bag** is SVC-08's holds under a UUID the browser keeps in `localStorage`, with the
   listings it holds (decision 0093). The header merges it into the buyer's own bag once they sign in,
   then forgets it.
3. **The pincode check** is Order's new `quote`: ENG-04's lookup (DM-18 §09: not recorded, asked again
   at checkout), worded exactly as checkout words a promise. With no pincode list, or no departure, it
   says "We can't check delivery to … yet" rather than failing.
4. **The pages,** ported from the design's `.dc.html` files with their inline styles:
   - **Product:** "Add to bag", and "In your bag, held for you" with the countdown. A piece in one's own
     bag is reserved to everyone else, so the browser tells the two apart.
   - **Bag** (`/bag`): the hold's thread and countdown, "Hold it again", "No longer available", the
     total and the pincode check.
   - **Checkout** (`/checkout`): sign in with Google (and back), a saved address or a new one with
     inline validation, the promise for it, then "Place order". **Payment is the next step built**;
     until it exists, a placed order is cancelled when its pieces' hold ends (0093), and the order page
     says so.
   - **Account** (`/account`): orders and saved addresses. One order (`/account/orders/<order>`),
     with "Thank you. It's yours." straight after checkout, and its timeline in DM-12's own kinds.
5. **A stand-in pincode master** for development (`LOGISTICS_SERVICEABILITY=stand-in`, refused in
   production): courier `STANDIN`, nine test pincodes with **synthetic** transit days (190001 not
   served, as in the design's demonstration). Its courier row is reference data added by Logistics'
   seed; it syncs nightly (plan §B9) and once at start when there is no list yet. This replaces 0090's
   "no source in the host" for development, as 0094 asked for stand-ins on the laptop.

## Choices made

1. **Saved addresses show their state and pincode only.** Order cannot read an address back (0093),
   and showing the buyer's own words needs a vault read path for the buyer alone (0094 item 6): that
   is the next change to the account page, recorded here so it is not forgotten.
2. **The state list** is the GST state code list, written in `apps/web-buyer/src/lib/states.ts` from
   public reference data, **for the accountant to confirm** before the first real invoice (the code
   names an invoice's place of supply).
3. **A mobile number** is ten digits starting 6 to 9, for the courier.
4. **The bag's limit** is SVC-09's own (20 pieces), said in the bag's words.
5. Order numbers are shown as Order's display ID (`order_…`); the design's `KLK-26-4471` form needs a
   number DM-12 does not hold.
