# Kalakar admin console · pages and content

For Claude Design. This lists every page of the admin console (`web-admin`) and what each page shows.
It says nothing about how pages look: the design is the founder's (decision 0051). Every fact comes from
the build plan, the data models and the screens already built.

---

## Prompt

Kalakar sells handmade objects from India's craft traditions. The admin console is the staff's
workplace: a desktop web app (it must also work on a phone for field visits), used by a few people, the
two founders first. Staff onboard artisans, record pieces, review photos, approve each other's
sensitive actions, and later run payouts, orders and the corporate desk.

Every action is recorded in an audit trail, and many need a second person or a fresh authenticator
code, so the console is mostly forms, lists, approvals and clear refusals.

### All pages

**Shared on every page:** the sign-in gate, the top bar, the navigation, the "verify with your
authenticator" panel, a "page not found" page and an error page.

**Built now (stage 1), already working in a plain look:**

1. Sign in
2. Accept an invitation (set up your account)
3. First administrator setup
4. Overview (home)
5. Staff and roles
6. Approvals
7. Audit trail
8. Rights requests (privacy)
9. Pictures
10. Artisans: applicants, makers, one maker
11. Capture with no signal (phone, offline)
12. Pieces

**Stage 1, still to be built:**

13. Provenance of a piece
14. GI registrations and claims
15. Catalogue: crafts, categories, listings, collections
16. Settings and switches

**Stage 2:** 17. Artisan payouts and ledger · 18. Message templates and delivery rules · 19. Pricing
bands
**Stage 3:** 20. Orders, refunds and returns
**Stage 4:** 21. Monitoring
**Stage 5:** 22. Corporate desk (accounts, quotes, orders, deliveries, impact reports)

---

## Facts every page follows

1. **Staff see nobody's personal details by default.** Lists show IDs (like `artisan_01J8…`), states and
   dates. A name, phone or email appears only when someone presses "Show", after verifying with their
   authenticator, and each showing is recorded. Design a "Show name and phone" button that becomes the
   value, and an "Erased" state.
2. **Elevated actions:** some actions need a fresh authenticator code (step-up). The console then shows
   a "Verify with your authenticator" panel and the person retries. The top bar shows "Identity verified
   until 14:32" while it lasts.
3. **Two-person actions:** some actions need another founder's approval: the first person asks, the
   other approves in Approvals, the first then completes it. Design "waiting for approval" and
   "approved: complete it now" states.
4. **Refusals are sentences**, with a code and a reference (for example "The person who visited cannot
   decide this applicant · ARTISAN.SAME_PERSON · req_01J…"). Every form needs an error message area and a
   success message area.
5. **Test accounts:** the console can run as a synthetic (test) session; the top bar then shows
   "Synthetic session". Test and real data never mix.
6. **Each section appears only to people allowed to use it.** Roles: SUPER_ADMIN, FOUNDER, ADMIN.
7. **Dates and times** are shown in India time (IST). **Money** is in rupees (₹), whole rupees for
   prices and rates.
8. **IDs are long** (26 characters after a prefix): design for wrapping or shortening them in tables.
9. **Every list has an empty state** and a loading state, and a "try again" on failure.

---

## Shared parts

- **Top bar:** Kalakar mark, "Admin", "Synthetic session" badge (test accounts), "Identity verified until
  …" or a "Verify identity" button, "Sign out".
- **Navigation:** Overview, Staff and roles, Audit trail, Approvals, Artisans, Pieces, Pictures, Rights
  requests (each shown only if allowed), and later sections as they are built.
- **Verify with your authenticator:** a 6-digit code field and a Verify button; shown when an action
  needs it.

---

## Stage 1 pages (built, plain look)

### 1 · Sign in

- Email, password, 6-digit authenticator code. "Sign in".
- A notice area: "Your session has ended. Sign in again", "Account activated…".
- A link to first administrator setup (only when no administrator exists yet).
- On a prepared phone with no signal: "Capture applicants with no signal".

### 2 · Accept an invitation

- Full name, choose a password, "Accept invitation".
- Then: a QR code and a written key to add to an authenticator app, and a code field to finish setup.
- States: invitation expired or already used; password too weak or found in a leak.

### 3 · First administrator setup

- The same enrolment steps as an invitation, for the very first person, with a one-time password.

### 4 · Overview

- Today: a heading and the signed-in account's ID. (The plan does not specify more; space for a summary
  of things waiting, e.g. approvals waiting for you, applicants waiting, pictures to review.)

### 5 · Staff and roles

- **Invite staff:** email, role (ADMIN or FOUNDER), "Create invitation". Then a one-time link to copy
  and give the person, with its expiry.
- **Your pending invitations:** role, expires at, "Show email", "Revoke invitation".
- **Staff list (table):** account ID, "Show name", roles, state (active, suspended, locked, pending
  activation, closed), actions: suspend with a reason code, reinstate, give or take a role.
- **Roles tab:** each role and every permission it holds, grouped (artisan, piece, hub, order, payout,
  catalogue, privacy, system…), each permission marked standard, step-up or two-person.

### 6 · Approvals

- **Ask for approval:** what is asked for (e.g. a staff account ID), a justification, "Request
  approval"; then the request's state.
- **Waiting for your decision:** each request: what permission, about whom/what, the justification, who
  asked, when, expiry; "Approve" and "Reject". The asker can never approve their own.
- **Your requests:** pending, approved, rejected, expired, used.
- Requests come from many places: a raised staff role, a lowered artisan payout rate, picture rules,
  hold rules, erasures.

### 7 · Audit trail

- **Filters:** entity type, entity ID, actor, action, date range.
- **Table:** when, who (actor ID, and on whose behalf), action (e.g. `applicant.approved`), entity,
  permission used, how it was elevated (none, step-up, two-person with the approver), what changed
  (before → after, as short fields), reference. A record can be found by the person who acted, on whose
  behalf, or who approved it.
- Read only; nothing can be edited or deleted.

### 8 · Rights requests (privacy)

- **Lodge a request:** subject type (staff, buyer, artisan, corporate contact), subject account ID,
  request type (a copy of their data, a correction, an erasure), received at, due at.
- **Requests list:** request ID, type, subject, received, due, state (received, scope assessed,
  awaiting approval, being carried out, completed, rejected, withdrawn, failed); a second person
  approves an erasure.
- States: an erasure already pending; the subject already erased.

### 9 · Pictures

- **Picture rules:** the version in force; propose and approve a new version (two people).
- **Upload a picture:** what it is for (piece photo, artisan portrait, work in progress…), the piece or
  artisan it belongs to, "shows a person" (then whose consent), the file. Then its progress: received,
  being checked, waiting for review, rejected with a reason.
- **To review:** the picture, its purpose and subject, "Approve and publish" or "Reject" with a reason.
  The uploader cannot review their own.
- **Your uploads:** each picture's state.
- **Withdraw** a published picture with a reason.

### 10 · Artisans

Choose a **cluster** (a group of villages) first.

- **Prepare this phone for visits with no signal:** a button, and "This phone can capture applicants in
  {cluster} with no signal until {date}".
- **Captured with no signal:** "{n} applicants captured on this phone are waiting to be sent", "Send
  them now", then "{n} sent" and any that were not kept, with the reason (no details of the person).
- **Capture an applicant at the visit:** full name, phone, craft, visited at, "I saw their work being
  made at this visit", "Capture applicant".
- **Applicants waiting for a decision:** applicant ID, state, craft, visited at, "Show name and phone";
  "Approve as artisan" with the village; "Reject applicant" with a reason code. The visitor cannot decide.
- **Verified artisans (table):** artisan ID, status (active, paused, retired, suspended) and reason,
  primary craft, verified at, "Open".
- **One artisan:**
  - status, verified, primary craft, "Show name and phone";
  - change status (with a reason; needs step-up);
  - public profile: name shown on the shop, village, story (only with their consent);
  - crafts: each craft, primary or not, years in the craft, retired; add a craft;
  - consents: public profile, press, pictures of them: granted or withdrawn, notice version, when;
    record a decision (channel: on paper, WhatsApp, told to staff);
  - agreements: each version, state, template version, language, paper or digital, signed at; "Open
    scan of version n" (founders only); **record a signed agreement:** agreement version, language,
    signed on paper or digitally, explained aloud, copies left, signed at, the printed PDF, the signed
    scan;
  - payout rates per craft: rate history (first rate, increase, decrease, correction), the rate,
    trader benchmark, from and to, reason, who approved; record a rate; a lower rate asks for another
    founder's approval first.

### 11 · Capture with no signal (phone, offline)

- The cluster's name; "{n} applicants are waiting to be sent".
- Full name, phone, craft, visited at, "I saw their work…", "Keep applicant on this phone".
- "Kept on this phone, sealed. It will be sent when you are online and signed in."
- States: phone not prepared, or its preparation expired.

### 12 · Pieces

- **Hold rules:** the version in force since when, and the four rules in order (corporate stock, high
  value, fragile, proven seller); or "No hold rules are in force…", "Ask another founder to approve
  version 1", "Put hold rules in force".
- **Create a piece:** artisan, craft, where it is kept (with the artisan in the village, or at the hub
  under a hold rule: tick the rules that apply), length, width, height (mm), weight (g), "Create piece".
- **A maker's pieces (table):** piece ID, state (draft, documented, listed, reserved, sold, in
  fulfilment, dispatched, delivered, returned, rejected, retired, written off), where it is (with the
  artisan, in transit, at the hub, with the courier, with the customer, returning, unknown), how it is
  kept and its hold rule, created at. State and place are two separate columns: never merge them.
- **To come in stage 1:** one piece's page with its tag (reprint, damaged), condition notes (intake,
  damage with a photo, natural variation, repair, return inspection; each with a severity and a code),
  ready reports from the village, its price, its photos, and listing.

---

## Stage 1 pages (to be built)

### 13 · Provenance of a piece

- The piece's 12-character verification code.
- Its chain of entries, oldest first: what happened (made, work in progress, arrived at hub, quality
  checked, dispatched, GI verified…), when, by whom (an ID). Append only.
- Whether the chain verifies.

### 14 · GI registrations and claims

- **Registrations:** GI name, registration number, protected scope, registered proprietor, territory,
  status (registered, lapsed, removed), valid until.
- **Claims:** a piece claimed under a GI, by whom, the evidence; approved by a second person; state.

### 15 · Catalogue

- **Crafts:** name and text in English and Hindi (summary, history, technique, how to tell a genuine
  piece, care), its GI; versions; publish.
- **Categories:** name; no sub-categories.
- **Listings:** one per piece: title and description (English and Hindi), craft, category, photos,
  price, state (draft, published, unpublished); a refused save names the rule that refused it.
- **Collections:** title, description, pieces in order.
- **Web addresses:** a listing's or craft's address never changes; old addresses redirect.

### 16 · Settings and switches

- The kill-switches (for example artisan self-registration, custom builds): on or off, who changed it,
  when and why. Turning one on or off needs step-up.

---

## Later stages (outline)

- **17 · Artisan payouts and ledger (stage 2):** each artisan's balance, payouts due (within 48 hours),
  record a manual payout, the daily trial balance.
- **18 · Messages (stage 2):** templates for WhatsApp, email and SMS, their versions and approval;
  delivery rules (two people approve).
- **19 · Pricing bands (stage 2):** versions of the bands, floor and rounding; two people approve.
- **20 · Orders (stage 3):** list and one order: pieces, buyer (ID, details on request), payment state,
  timeline, cancel, refund, approve or reject a return.
- **21 · Monitoring (stage 4):** average order value, return rate, days to dispatch, artisans supplying
  reliably; corporate pipeline by stage; payouts due within 48 hours; stuck processes; message backlog
  and parked events; failed payments and webhooks; last good backup and last tested restore; the daily
  trial balance; database partition horizon.
- **22 · Corporate desk (stage 5):** accounts and contacts, sample kits, hamper definitions, quotes and
  their versions, purchase orders, advance and balance, production plan, assembly, deliveries, impact
  reports.

The hub's own screens (intake, QC, packing, dispatch) are a separate app: see `../hub-console/`.
