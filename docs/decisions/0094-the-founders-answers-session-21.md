# 0094 · The founder's answers, session 21

- **Date:** 17 December 2026
- **Decided by:** the founder (Swayam), answering the session's questions one at a time
- **Asked for:** every question pending from earlier sessions (CLAUDE.md, Open questions)

## The founder's aim

"I just want a fully working website at the end." The founder asked Claude Code to make the building
choices "wisely and best for the website", and to test everything so that it works.

## Answers

1. **Atlas (development).** The founder's cluster is connected (`MONGODB_URI` in `.env`). Every MongoDB
   service uses the founder's one Atlas login in development; no per-service users are made on Atlas
   now. The separate logins the data models define come at deploy. Network access stays open
   (`0.0.0.0/0`) for now. *Claude Code's note:* the login holds `atlasAdmin`, so in development each
   service could reach another's database; the tests in the throwaway containers still run with the
   data models' own users, so the permissions themselves stay tested.
2. **Payment.** Real Razorpay keys come at the end. Until then the whole buying flow (pay, ship,
   deliver, return) is built and tested against a stand-in Razorpay that runs only outside production,
   as Google's stand-in does (0091).
3. **Google sign-in.** The founder will create the real Google OAuth client now.
4. **Decisions 0084 to 0093** are accepted as built. From now on Claude Code makes such building choices
   itself, for a fully working site, and records each one in a decision for the founder to read.
   This settles 0089's plan disagreement: stage 3 goes on while stage 2's exit test waits.
5. **Stage 2's exit test** waits for an order that is really paid and delivered (through the stand-in
   Razorpay and couriers), not a delivery typed by hand.
6. **A buyer sees their own name and saved addresses** on the account page, as the design shows: Google
   is asked for the profile too, and a buyer may read their own name and addresses from the vault.
7. **GST rates, the shipping aggregator, WhatsApp and SMS** come at the end. Stand-ins are used on the
   laptop; invoices stay refused until the accountant's rates exist (no rate is invented).
8. **Designs.** The bag, checkout, orders and account pages are built from `docs/design/buyers-console/`;
   the admin and hub consoles are restyled from theirs later. The founder's design files may be
   committed; `buyer-site-brief.md` was moved by the founder into `docs/design/buyers-console/`.
9. **Two-founder rules.** The founders read the drafts in `docs/proposals/` (QC checklists, packing
   specification, reason codes, `notification.delivery` v1) and approve them in the console now.
10. **The checklist page.** A new clickable page is published, its ticks matching `BUILD_CHECKLIST.md`.
11. **The lawyer's items** (privacy and consent notices in English and Hindi, the artisan agreement,
    retention, the HEVC licence) wait until before launch: clearly marked placeholder wording until then.
12. **The data model.** The founder allows Claude Code to change the data-model files to settle the open
    requests. This changes CLAUDE.md's rules 1 and 2 (and widens decision 0020's one exception). How it
    is done, so nothing is lost: each change is a **new version** of a data model, written beside the
    old (never overwriting a delivered file); each settles named requests in `REQUESTS.md`; its suite
    runs with the new count, reported against the old; its copies, md5s and `MANIFEST.md` are updated in
    the same commit; and each new version gets its own decision listing what changed.
