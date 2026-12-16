# CLAUDE.md — Kalakar e-commerce

Claude Code reads this file at the start of every session. **Update it at the end of every
session** (see "End of session" below). It is the one place that says where the build stands.

## The project

Kalakar sells handmade objects from India's craft traditions, with each piece's maker and
provenance shown to the buyer. Corporate gifting is the channel that funds the business. The
founder is Swayam; the build follows a written plan on a fully specified data model.

- Repository: `D:\Project Kalakar E-commerce` (Windows laptop, Docker Desktop on WSL 2).
- Build materials: `kalakar-reference/` (read its `README.md` for the index and versions).
- **The plan:** `kalakar-reference/01_build-plan/KALAKAR_SEED_BUILD_PLAN_v2.md`, Part B. Follow it
  stage by stage. When this file and the plan disagree, the plan wins; note the disagreement in
  the session entry.
- Conventions: `kalakar-reference/02_data-models/DM-00/DM-00_DIGEST.md`.
- Business context: `kalakar-reference/04_business/`. The final business documents are the
  Startup Plan v2.0 FINAL and the Cost & Revenue Model v2.0 FINAL; Business Review v2 is what
  they are based on.
- **Checklist, in two places with the same 282 tasks and IDs (like `0.14`):**
  - `BUILD_CHECKLIST.md` in the repository root. Tick by changing `[ ]` to `[x]`.
  - https://claude.ai/artifact/U8rUmrDE5tV5NquhUE5qR8, a page with clickable boxes. Its ticks are
    saved in the page's database, collection `ticks`, one document per task ID; list it with the
    artifacts tools (see Lessons).
  - The founder ticks tasks. At the end of each session: tell the founder which task IDs were
    finished, make the two lists match (a task ticked in either is ticked in both), and update the
    Done column of the Progress table in `BUILD_CHECKLIST.md`.
  - To add or change a task, change both: the Markdown file, and the page's `STAGES` list (read the
    artifact, edit, republish to the same URL; see Lessons).
  - Never renumber a task: its ID is the key of its saved tick. A new task takes the next free
    number in its stage.

## Working with the founder

- **Do not make decisions on your own.** When the plan says to ask (§B14), or anything would
  change scope, cost, a data model or something visible to buyers or artisans, stop and ask one
  short question. Record the answer in `docs/decisions/NNNN-title.md`.
- Explain in plain language. Say what you are about to do before doing anything large.
- A stage is done only when its exit test passes in CI and the founder has seen it demonstrated.

## Rules that are never broken

These are in the plan (§B0, §B1). The ones most easily broken by accident:

1. **Never edit anything in `kalakar-reference/`.** It is the source of truth. Copies used by the
   code live in the services, with their md5 in `docs/data-model/MANIFEST.md`.
2. **Never edit a schema or test file** (one exception, made by the founder: decision 0020). If the code needs something a schema lacks, write it in
   `docs/data-model/REQUESTS.md`, tell the founder, and work on something else.
3. **Line endings.** Copies of the schema and test files must stay byte-identical to the
   reference, and their md5 is checked. The files are LF as delivered (checked by byte count on
   28 Nov 2026; see Lessons); never convert them. `.gitattributes` (in the repository since the first commit) contains these
   lines, plus five more approved in decision 0006 (DM-17's three extra files, the digest copy,
   and the renamed `0001_dm-*_schema.*` copies):
   ```
   * text=auto eol=lf
   kalakar-reference/** -text
   DM-*_schema.* -text
   DM-*_behavioural_tests.* -text
   DM-*_migration_*.sql -text
   DM-00_switch_primitive.sql -text
   *.pdf binary
   ```
   A new copied file whose name no line matches needs its own `-text` line before it is
   committed.
   Then confirm, after a fresh checkout, that every md5 in `MANIFEST.md` still matches.
4. If a test suite reports a different total from the plan's table, stop and report it. Don't
   change the count or the test.
5. Never invent a real-world figure (prices, GST rates, rule versions). Use labelled synthetic
   values in tests only (§B14).
6. Never commit secrets. `.env` files stay out of git.
7. **Commits and pushes** (decision 0012): after each finished task, when `pnpm lint`,
   `format:check`, `typecheck`, `manifest:check`, `boundaries`, `build` and the tests that apply
   pass, commit and push to `main`. Never force-push. Then look at `ci` on GitHub; a task counts as
   passing in CI only once GitHub has run it.

## Start of session

1. Read this file, then the plan's section for the current stage.
2. Read the last entry in "Session history" and its `docs/build-log/` file.
3. Tell the founder in two or three lines where things stand and what you will do in this
   session, and wait for a go-ahead if the work is large or a decision is pending.

## End of session

Before the session ends, always do both of these:

1. Write `docs/build-log/YYYY-MM-DD.md` (plan §B0.5): the full detail of what was built, the
   commands run, test results, and problems met.
2. Update this file:
   - Rewrite **Current state** so it is true now.
   - Add a new entry at the **top** of **Session history**, using the template below.
   - Move answered questions out of **Open questions** and add new ones.
   - Add anything a future session must know to **Lessons and gotchas**.
   - Keep the last ten session entries in full. Shorten older ones to one line each; their detail
     stays in `docs/build-log/`.

---

## Current state

_Updated 16 Dec 2026, end of session 20 (Claude Code, working without stopping at the founder's request; the Atlas
strings and the Google client's values the founder mentioned were not in `.env`)._

- **Stage:** 2 (Fulfilment spine), 38 of 51 tasks ticked: 2.01–2.05, 2.08–2.21, 2.23–2.32, 2.37–2.44 and 2.50.
  **Stage 3 begun** (0089, a plan disagreement: stage 2's exit test has not passed): SVC-08 availability, ENG-04 (0092)
  and Order's first part (0093) built; no stage 3 task ticked while 0089 waits (built: 3.01, 3.02, 3.04, 3.06, 3.07 to
  3.10, 3.21).
  Stage 1 is at 59 of 76: 1.01–1.04, 1.06–1.09, 1.11, 1.13–1.16, 1.18–1.56, 1.59, 1.68, 1.70, 1.73–1.76; the rest of it
  waits (below). Stage 0 is at 69 of 71: 0.10 and 0.21 wait for Atlas (R-0002). 282 tasks in all.
- **Stage 2, waiting:** 2.22 (the accountant's GST answers), 2.06–2.07 (rate cards, shipping aggregator), 2.33–2.35
  (WhatsApp, SES, SMS accounts), 2.36 (`notification.delivery` v1 and its templates, written by two founders),
  2.51 (DM-15's purge record needs both regions: deploy). **Built, waiting for deploy:** 2.34 (e-mail, 0088: SES at
  deploy, a local stand-in now). **Not started:** 2.45–2.49 the exit test (it needs a delivery, an invoice and a
  WhatsApp message: the founder's delivery question, 2.22, 2.33 and R-0009).
- **Stage 1, built and waiting:** 1.12 (Google sign-in, 0091: a stand-in until the client's values are in `.env`), 1.57 (the gifting page and its form; sending waits for R-0023), 1.58 (the privacy
  page's placeholder; the draft waits for the lawyer), 1.05 (real KMS, 0019), 1.10 (`OrderClosed`, stage 3), 1.17
  (R-0015), 1.71 (the search of every database; on the site it needs a server). **Waiting:** 1.60–1.64 (video: DM-15 v1.2), 1.65–1.67 and 1.69 (deploy, 0052), 1.72 (shown to the founder).
- **Local first (decision 0052):** everything is built and finished on this laptop before deployment; no paid
  service in development. MongoDB: Atlas free tier when the founder connects it; **not connected yet** (session 20:
  `.env` holds no connection string), so test containers, and in development Catalogue, Media, Search and Notification
  are off. When the strings are in: `pnpm --filter @kalakar/mongo exec node scripts/atlas-check.mjs`. No Google OAuth
  client's values yet (the stand-in plays Google in development and tests).
- **Repository:** private `Project-Kalakar/kalakar` on GitHub, branch `main`, direct pushes after the checks
  (decision 0012), never force.
- **Built:** shared packages for IDs, money, contracts, events, database and MongoDB access, outbox, rules,
  audit, flags, testing, privacy, permissions, UI and the staff consoles' backend kit (`packages/staff-bff`).
  Services: gateway, privacy-vault (SVC-20), identity (SVC-01), audit (SVC-18), artisan (SVC-02), media (SVC-07),
  piece (SVC-03), provenance (SVC-04), catalogue (SVC-05), search (SVC-06), availability (SVC-08, 0089), order (SVC-09,
  first part, 0093), payment (SVC-10, invoices only), logistics (SVC-11), hub-ops (SVC-12), ledger (SVC-13), notification (SVC-15, no support half),
  bff-admin, bff-buyer, bff-ops. Engines: `packages/sagas` (DM-18 §05), ENG-03 pricing (0087), ENG-04 promise (0092), ENG-05 payout (0086).
  Apps: `web-admin` (the staff console), `web-buyer` (the buyer site) and `web-ops` (the hub console). The seed host
  loads every service and keeps `--seed` and `--first-admin`.
- **Admin console (`apps/web-admin`):** staff, approvals, audit, rights, Messages (0084), Pictures, Artisans, Pieces,
  Provenance, Catalogue, Hub standards (0081), Pricing (0087), Payouts with "Due within 48 hours" (0083, 0086),
  Invoices (0085). Its service worker keeps capture with no signal.
- **Notifications (2.37–2.40; 0084):** `services/notification` on DM-16: six consumer groups, DM-16's two derived
  keys, consent mirrored and read again before every send, suppression checked, the chain (SMS at the tenth minute,
  the ops flag at the hour), receipts, the in-app centre. **Nothing is queued** until two founders approve
  `notification.delivery` v1, and **nothing is sent**: no provider exists (2.33–2.35) and no reader of contact points
  (R-0009). Recipients are DM-01's principals, found through the vault's new `principalOf` (R-0039). The vault's
  erasure records the digests in SVC-15 first; with SVC-15 off (development) an erasure still cannot be carried out.
- **Invoices (2.23–2.25; 0082, 0085):** `services/payment` and the console's Invoices section. No GST rate is in the
  database (2.22), so every invoice is refused by name. DM-04's number form runs out at 99 a year (R-0035).
- **The ledger (2.26–2.32; 0083):** as in session 17. `OrderDelivered` is defined; nothing publishes it until stage 3.
- **The engines (2.41–2.44):** ENG-05 watches the ledger (0086): a saga per (order, piece) from delivery to payment,
  failures to a person, the hourly run and `payout.overdue`. ENG-03 (0087): DM-18's `pricing.bands@1` classes no craft;
  one founder classes crafts under Pricing, the other approves, the writer puts it in force; a piece's price is not
  yet held to its band. Both audit in DM-17's own vocabulary.
- **Buyer sign-in (1.12; 0091):** SVC-01 does Google's whole exchange (PKCE, ID token checked); buyers by Google ID,
  else a verified address; 90-day sessions, 30-day refresh tokens; three Lax cookies on the buyer site's paths; a
  stand-in for Google outside production. The header says "Account" (no name is asked of Google).
- **ENG-04 (3.21; 0092):** the founder's formula; checkouts and revisions recorded in DM-18; reads SVC-03's
  `PIECE_TRAVEL` and SVC-11's `PROMISE_INPUTS`. With no serviceability sync (0090) it promises nothing, so no order can
  be placed in development.
- **Order (SVC-09; 0093):** addresses as tokens Order cannot read, a buyer's cart, a guest cart as SVC-08's holds
  merged once at sign-in (`mergeCarts`), checkout to placed, a placed order cancelled when its hold ends. Every placed
  order is cancelled after fifteen minutes until payment exists (3.14). Not yet: shipments, `OrderDelivered`, returns,
  the buyer site's bag, checkout and orders pages.
- **Availability (SVC-08; 0089):** the mirror of SVC-03's pieces, a cart's fifteen-minute hold on one piece under
  SERIALIZABLE, payment's revalidation, the hold sweep, the nightly sixty days; five events defined. Piece records them
  (`piece.availability`, DM-06's held queue). Not yet: Order's side, confirmation and late capture (3.03, with payments).
- **Artisan, Piece, Provenance, Catalogue, Media, Search, the buyer site, logistics, the hub, the hub console:** as in
  sessions 15 to 17. Nothing real can be inspected or packed until the founders put a checklist and the packing
  specification in force through Hub standards (drafts in `docs/proposals/`).
- **Containers (1.73, 2.50; 0071):** the host, the buyer site, the staff console and the hub console.
- **Versions:** Node 26.13.1, pnpm 12.23.0 (project only), TypeScript 6.0.3, ESLint 10.15.0, Jest 30.5.2
  (ts-jest 29.4.15), NestJS 12.6.3, pg 8.23.1, mongodb 7.9.1, zod 4.6.7, jose 6.2.19, AWS SDK 3.1183.0,
  testcontainers 12.2.2, React 19.3.1, Vite 8.4.1, Next.js 16.5.1, Tailwind 4.3.5, Playwright 1.65.2, sharp 0.35.6,
  libheif-js 1.23.5, Fontsource 5.3.1 (Bodoni Moda and Jost variable, DM Mono). PostgreSQL 16.16. MongoDB 8.0.38 in
  test containers.
- **Tests:** unit as `pnpm test`; integration, by suite, as last run: Order 32, ENG-04 21, Identity's buyers 24, Logistics'
  promise inputs 7, sagas 45, ENG-05 25, ENG-03 15,
  Availability 24, Piece 33, Notification 46 (+2 e-mail), the vault 85, Payment 23, Ledger 15, Piece 28, Artisan 51, Catalogue
  19, Media 53, Provenance 26, Search 18, Logistics 56, Hub 28, Identity 83, host 28; one Chromium journey through the
  admin console (now with Pricing and the 48-hour list), the shop (now a buyer's sign-in through the stand-in) and the
  hub console. Faults in session 20 (AC to AE): build log 2026-12-16, session 20.
- **CI on GitHub:** `ci` is two jobs (0045); the integration job may take 25 minutes (0077). Lint runs in four parts.
  Runs 122 (`bee406d`), 123 (`7c4ad49`) and 124 (`e53d97e`, sign-in, ENG-04, Order) are green; the test commits after
  it are in the session's last runs (build log).
- **Design system for Claude Design (session 12):** `@kalakar/ui` published to the artifact "Kalakar" by
  `/design-sync`; see `.design-sync/`.
- **The founder's design files:** `docs/design/` (zips and briefs; `buyer-site-brief.md` deleted in the working tree
  by the founder, and new admin-console, buyers-console and hub-console zips added by them). Never staged or
  committed by Claude. The admin console's restyle comes after stage 2 (0079).
- **The checklist page** was "not found" again in sessions 19 and 20 (from both its addresses, and by name). `BUILD_CHECKLIST.md`
  holds the ticks; the page still needs 1.52–1.56, 1.68, 1.70, 1.73, 2.01–2.05, 2.08–2.21, 2.23–2.32, 2.37–2.44 and
  2.50, compared ID by ID.
- **Laptop:** Docker and temporary files on D:, which had about 12 GB free at the end of session 19 (Docker's data
  is most of it; never prune it). Check clone `D:\Kalakar-temp\s18\repo`, fault clone `D:\Kalakar-temp\faults-s14\repo`.
  Chromium under `D:\Kalakar-temp\playwright`. The development server is stopped: run `--seed` before starting it.
- **Roles (decision 0021):** Swayam SUPER_ADMIN, the other founder FOUNDER, each approves the other's two-person
  actions; ADMIN is daily work, held by nobody.
- **Pending data-model work:** R-0001–R-0004, R-0006–R-0042 (new this session: R-0042, an e-mail's subject).
  No new request in session 20. R-0009 before any message is sent, R-0016 and R-0017 before any real artisan, R-0023 before the gifting form can be
  sent, R-0031 before real batches, R-0035 before the first real invoice, R-0039 before any message.
- **Next, in this order:**
  1. The founder's answers: 0084 to 0093, the exit test's delivery question, Atlas's strings in `.env` (then the
     check script, 0.10, 0.21), Google's client values (then 1.12's real check), the accountant, the accounts, the
     drafts in `docs/proposals/`.
  2. With `notification.delivery` v1 approved: task 2.36.
  3. Order's second part: the buyer BFF's routes and the site's bag, pincode check, checkout and orders pages (3.25
     to 3.28, from the design); SVC-08 consuming `OrderCancelled`; then, with Razorpay, payment (3.14 on), `OrderPaid`,
     shipments and `OrderDelivered` for real, returns. Stage 2's exit test once its delivery, invoice and message can
     happen.

---

## Open questions for the founder

| Raised | Question | Needed by |
|---|---|---|
| 28 Nov 2026 | Founder: create the Atlas cluster (Free or Flex, MongoDB 8.0, region) and give the connection details for `.env`; confirm multi-document transactions work on it. **6 Dec:** the free tier, connected by the founder during development (0052). **16 Dec (session 20):** the founder said the strings were in `.env`; none was there (`MONGODB_URI` empty, the four service URIs absent). Then run `scripts/atlas-check.mjs` | Stage 1, catalogue and media |
| 28 Nov 2026 | Data-model session: an Atlas form of DM-10/15/16's user and role setup (Atlas refuses `createUser`/`createRole`); request R-0002 in `REQUESTS.md` | Stage 1, before any MongoDB schema goes on Atlas |
| 3 Dec 2026 | Founder: the Google OAuth client (the session length is decided, 0050). **6 Dec:** soon. **16 Dec:** built against a stand-in (0091); put `GOOGLE_OAUTH_CLIENT_ID` and `_SECRET` in `.env`, its redirect URI `<site>/api/buyer/auth/google/callback`, scopes `openid email` | 1.12 |
| 3 Dec 2026 | Founder: the AWS account, to test KMS (1.05) and Secrets Manager (decision 0023). Five KMS keys a year (one per retention class), one pepper once and a second with SVC-15, and one secret per staff member, each a small monthly fee. Also the server, EC2 in Mumbai (0049), and the S3 buckets. **6 Dec:** at deploy, not before (0052) | Deploy (0052); before any real person's data or staff account |
| 3 Dec 2026 | Lawyer: the consent notices in English and Hindi, the privacy notice, and within how many days a rights request is answered (the form asks for the date until then) | Public launch of personal-data forms |
| 4 Dec 2026 | Data-model session: explicit account reference on `ArtisanVerified` (R-0015) | 1.17 role assignment |
| 4 Dec 2026 | Data-model session: tokens issued for an application that was not kept (R-0016), and what the event archive keeps of a public profile (R-0017) | Before any real artisan |
| 4 Dec 2026 | Counsel: retention for a rejected applicant with no account (DM-05 §13) | Applicant retention policy |
| 3 Dec 2026 | Data-model session: R-0009, how a message sent by the system may read its address. **15 Dec:** SVC-15 is built with a port for it (`ContactReader`); until it is settled nothing is sent | Before any message is sent |
| 3 Dec 2026 | Seven databases have no month function, and five more have none for `processed_event` (decision 0016): data-model revision before Oct 2027 (plan §B9) | 1 Sept 2027 |
| 4 Dec 2026 | Counsel: does decoding HEVC (HEIC photos, through libde265) on our own server need a patent licence? (decision 0038) | Before real HEIC uploads |
| 6 Dec 2026 | Founder, for 1.71: the search of every database (done in the host test) against the site needs the server (1.65), and something allowed to read every database there: each service's own role reads only its own. **6 Dec:** decide at deploy | 1.71, at deploy |
| 4 Dec 2026 | At deploy: the three S3 buckets (quarantine unversioned; media versioned and replicated; signed agreements, 0044), CORS for the console's PUT, CloudFront on `pub/` and its client (0040), a CSP that allows the storage address | 1.65 |
| 6 Dec 2026 | Lawyer: the artisan agreement's wording, in each language DM-05 allows (0044) | Before any real agreement |
| 6 Dec 2026 | Counsel: how long a signed agreement's scan is kept, and what an erasure does to it (0044) | Before any real agreement |
| 6 Dec 2026 | Founder: the domain name | 1.67 |
| 6 Dec 2026 | Founder: the designs (0051). **13 Dec:** the buyer site and the hub console are built from theirs (0069, 0080); the admin console takes its new design after stage 2 (0079) | After stage 2 |
| 11 Dec 2026 | Operations: the real condition-note reason codes (DM-06 §15 item 5). 1.38 is built without them (0058); no real note can be recorded until they exist | Before real condition notes |
| 11 Dec 2026 | Founder: the real craft texts (DM-10 §15 item 4); labelled samples until then (0059) | Before launch |
| 11 Dec 2026 | Founder: the pricing bands, floor and rounding (a later `pricing.bands` version, when ENG-03 is built, 0057). **13 Dec (0079):** the floor is to be a setting, confirmed once the revenue model is | Stage 2 |
| 13 Dec 2026 | Founder: look at the buyer site beside the prototype (`pnpm dev:web`, or ask for it to be shown) and say what differs; 0070 item 11 lists every wording or section that had to change for now (1.72) | Before stage 1 is called done |
| 14 Dec 2026 | Accountant: the printed form of the four invoice series (DM-04's runs out at 99 a year, R-0035), and whether an order with two GST rates is two invoices (R-0037) | Before the first real invoice |
| 14 Dec 2026 | Founder: the stage 2 exit test needs a delivered order, and Order (which publishes `OrderDelivered`) is stage 3. Should the test record the delivery by hand from the console (a stand-in, test accounts only), or wait for stage 3? | 2.45 |
| 15 Dec 2026 | Founder: confirm or change 0084 (notifications as built: who a recipient is, Hindi for makers until they choose, nothing queued without a rule version, nothing sent yet) and 0085 (the invoices screen). **16 Dec:** not answered (the slot was the template) | Session 20 |
| 16 Dec 2026 | Founder: confirm or change 0086 (ENG-05 watches the ledger, built in place of the engines answer), 0087 (the pricing engine; give each craft its class under Pricing and approve each other's map), 0088 (e-mail), 0089 (stage 3 begun before stage 2's exit test; availability as built) and 0090 (the serviceability sync, no source until the aggregator) | Session 20 |
| 16 Dec 2026 | Founder: `availability.confidence`'s weights (plan §B14, stage 3; task 3.05). Until then every piece's confidence is "not assessed" | 3.05 |
| 16 Dec 2026 | Data-model session: R-0042 (an e-mail template's subject) | Before the first e-mail |
| 16 Dec 2026 | Founder (session 20): confirm or change 0091 (Google sign-in: only `openid email`, so the header says "Account" and the signed-in page "Welcome." without the name and address the design shows; Lax cookies; the sign-in page's words), 0092 (ENG-04: the latest hours, a departure on the day counts, no staleness ceiling yet) and 0093 (Order: the guest cart without Redis, Order cannot read an address back, the promise's words, every placed order cancelled until payment exists) | Session 21 |
| 16 Dec 2026 | Founders: should a buyer see their own name and saved addresses (the design shows both)? It needs Google's profile asked for and a vault read grant for the buyer's own data, which only staff hold today (0091, 0093) | The account page |
| 16 Dec 2026 | Founders, with the aggregator: `logistics.serviceability`'s staleness ceiling (DM-08 §09: above it checkout re-confirms live), which DM-18 and DM-08 ship without a version (0092) | The aggregator (2.07) |
| 15 Dec 2026 | Founder: the engines (2.41–2.44). The ledger already schedules each maker's payout on day 7 itself (0083); DM-18's ENG-05 wants a saga per (order, piece) that commands SVC-13 to schedule and release, and an 11:00 IST release run. Should ENG-05 take the scheduling over from the ledger (the ledger then only records), or watch the ledger's payouts and keep the 48-hour list and its saga steps only? **16 Dec:** not answered; built watching (0086), which "take over" would extend | 0086's confirmation |
| 15 Dec 2026 | Data-model session: R-0039 (a notification's recipient: SVC-01's account or DM-01's principal), R-0040 (no locale at registration), R-0041 (payment events DM-18 sends to SVC-15; the scheduled payout's template key) | Before any message |
| 14 Dec 2026 | Data-model session: R-0035 to R-0038 (invoice number form, an invoice with no payment's key, two rates on one invoice, the chart's count) | Before the first real invoice |
| 13 Dec 2026 | Founder: look at the hub console beside the prototype at 390, 1024 and 1440 (`pnpm --filter @kalakar/web-ops dev`, or the screenshots the journey saves) and say what differs; 0080 lists what had to wait | Before stage 2 is called done |
| 13 Dec 2026 | Founders: correct and approve the drafts in `docs/proposals/`: the first QC checklists (Kangra painting, Chamba metal art, Kullu shawl, Kullu wood carving) and the packing specification (typed into Hub standards, approved by the other founder), the reason codes, and `notification.delivery` v1 | Before any real piece is inspected or packed; before any message |
| 13 Dec 2026 | Founder (said for session 17; not given in sessions 17, 18 or 19, the answers slot was the template): the Atlas cluster, the Google sign-in client, the accountant's GST answers, and the courier, WhatsApp and SMS accounts | Session 20 |
| 13 Dec 2026 | Data-model session: R-0033 (a damaged arrival's photograph) and R-0034 (overriding a QC result), from the hub design | Before real damaged arrivals |
| 13 Dec 2026 | Data-model session: R-0019 to R-0024, what the buyer site's design shows and no model holds (craft region, maker quote, work-in-progress caption, category line, website enquiry, shortlist) | R-0023 for 1.57; the rest before launch |
| 13 Dec 2026 | Data-model session: R-0025 to R-0032, found while building logistics and the hub. R-0031 first: the founder says a reworked piece may come back (0079), so DM-09 must say how it is received and inspected again | Before real batches |
| 13 Dec 2026 | Founder: a design for the printed story card, from the prompt given in session 16 (a plain one is built, 0076) | Before the first real parcel |
| 11 Dec 2026 | Data-model session: R-0018, a ready report no device timed cannot be a `ReadinessReported` link | Before village stock is reported from the console for real |

## Decisions made

| # | Date | Decision | Record |
|---|---|---|---|
| — | 27 Nov 2026 | Code lives in `D:\Project Kalakar E-commerce` | Plan §B14, stage 0 |
| — | 27 Nov 2026 | Video (artisans at work, pieces) is a launch feature; needs DM-15 v1.2 | Plan §A2 item 8, §B15 |
| — | 27 Nov 2026 | The printed story card goes in every parcel | Plan stage 2, packing |
| 0001 | 28 Nov 2026 | Founder manages GitHub (repo, remote, settings); repo private. **Pushing changed by 0012** | `docs/decisions/0001-github-and-commits.md` |
| 0002 | 28 Nov 2026 | `kalakar-reference/` committed in full, business documents included | `docs/decisions/0002-reference-folder-committed.md` |
| 0003 | 28 Nov 2026 | Latest stable versions, pinned: Node 26 LTS, PostgreSQL 19, pnpm 12, current npm packages (plan: Node 22, PostgreSQL 16). **PostgreSQL part replaced by 0011** | `docs/decisions/0003-latest-stable-versions.md` |
| 0004 | 28 Nov 2026 | MongoDB on Atlas (8.0) for the app, no local MongoDB; the three suites run unchanged in throwaway 8.0 containers (4.4 shell applies schemas, 3.6 shell runs suites) | `docs/decisions/0004-mongodb-atlas-and-test-containers.md` |
| 0005 | 28 Nov 2026 | Monorepo directly in the project root | `docs/decisions/0005-monorepo-in-project-root.md` |
| 0006 | 28 Nov 2026 | Five extra `-text` lines in `.gitattributes` | `docs/decisions/0006-gitattributes-extra-lines.md` |
| 0007 | 28 Nov 2026 | Log DM-09's missing `NOINHERIT` in `REQUESTS.md` | `docs/decisions/0007-dm-09-noinherit-request.md` |
| 0008 | 28 Nov 2026 | Chainguard's MinIO image as local S3; real AWS services at deploy | `docs/decisions/0008-local-s3-chainguard-minio.md` |
| 0009 | 28 Nov 2026 | TypeScript 6.0.3, not 7 (lint and test tools don't support 7 yet) | `docs/decisions/0009-typescript-6.md` |
| 0010 | 28 Nov 2026 | DM-18 once in `engines/_dm-18/`; upgrade-only migrations not copied; switch primitive in `packages/flags/tests/integration/` | `docs/decisions/0010-data-model-file-destinations.md` |
| 0011 | 28 Nov 2026 | PostgreSQL 16.16 now; 19 after a data-model revision (5 checks fail on 18+) | `docs/decisions/0011-postgresql-16-until-revision.md` |
| 0012 | 3 Dec 2026 | Claude Code pushes to `main` after each finished task; never force-push | `docs/decisions/0012-push-to-main.md` |
| 0013 | 3 Dec 2026 | DM-18 revised first (R-0005), R-0001/0003/0004 later. **R-0005 part replaced by 0020** | `docs/decisions/0013-dm-18-revision-and-red-ci.md` |
| 0014 | 3 Dec 2026 | MongoDB clock-ahead method accepted (only the shells are shifted) | `docs/decisions/0014-mongodb-clock-ahead-method.md` |
| 0015 | 3 Dec 2026 | Weekly `data-models` run, Monday 02:00 India time | `docs/decisions/0015-weekly-data-models-run.md` |
| 0016 | 3 Dec 2026 | The monthly partition job also calls the six engines' `app.add_month` | `docs/decisions/0016-engine-month-functions.md` |
| 0017 | 3 Dec 2026 | D-47, the seed profile, recorded from the plan | `docs/decisions/0017-d-47-seed-profile.md` |
| 0018 | 3 Dec 2026 | Task 0.67 does not include DM-17's ClickHouse schema | `docs/decisions/0018-schema-exit-test-excludes-clickhouse.md` |
| 0019 | 3 Dec 2026 | Keys in development: a local stand-in behind an adapter; real KMS tested before any real personal data | `docs/decisions/0019-development-keys-local-stand-in.md` |
| 0020 | 3 Dec 2026 | DM-18's T15 fixture fixed here, once, on the founder's instruction (closes R-0005; changes 0013) | `docs/decisions/0020-dm-18-t15-fixture-fixed-here.md` |
| 0021 | 3 Dec 2026 | Roles: Swayam SUPER_ADMIN (no bypass), other founder FOUNDER, each the other's second approver; ADMIN is daily work | `docs/decisions/0021-roles-of-the-founders.md` |
| 0022 | 3 Dec 2026 | The vault gives the search code of an email or phone to SVC-01. 0028 adds a phone-only caller | `docs/decisions/0022-vault-blind-index-lookup.md` |
| 0023 | 3 Dec 2026 | Authenticator secrets: AWS Secrets Manager, with a development stand-in | `docs/decisions/0023-totp-secrets.md` |
| 0024 | 3 Dec 2026 | Staff sign-in limits; leaked passwords refused (also when the check is unreachable) | `docs/decisions/0024-staff-sign-in-limits.md` |
| 0025 | 3 Dec 2026 | The admin access and refresh tokens both use Secure, HttpOnly, SameSite=Strict cookies | `docs/decisions/0025-admin-session-cookies.md` |
| 0026 | 3 Dec 2026 | Show the one-time staff invitation link to the inviter for manual handoff | `docs/decisions/0026-manual-staff-invitations.md` |
| 0027 | 4 Dec 2026 | Reserve the artisan's Vault subject ID from the field application | `docs/decisions/0027-field-applicant-vault-subject.md` |
| 0028 | 4 Dec 2026 | SVC-02 may request a phone search code to find duplicate applications | `docs/decisions/0028-artisan-phone-search-code.md` |
| 0029 | 4 Dec 2026 | A payout decrease has its own two-person permission | `docs/decisions/0029-payout-decrease-approval.md` |
| 0030 | 4 Dec 2026 | Both founders and explicitly granted roles can change artisan status after step-up | `docs/decisions/0030-artisan-status-permission.md` |
| 0031 | 4 Dec 2026 | Both founders approved the image upload, resolution and variant settings for `media.intake` v1 | `docs/decisions/0031-media-intake-v1.md` |
| 0032 | 4 Dec 2026 | The console shows a staff name, or the email of one's own pending invitation, on request: step-up, logged | `docs/decisions/0032-staff-names-in-the-console.md` |
| 0033 | 4 Dec 2026 | Field intake is one step at the visit, by the visitor; a visit is at most 30 days old | `docs/decisions/0033-field-intake-at-the-visit.md` |
| 0034 | 4 Dec 2026 | The event archive keeps a public profile without its name, village and story | `docs/decisions/0034-event-archive-without-public-fields.md` |
| 0035 | 4 Dec 2026 | Decisions 0025–0031 confirmed; three of Codex's choices recorded | `docs/decisions/0035-codex-choices-confirmed.md` |
| 0036 | 4 Dec 2026 | Ending a payout rate early takes two people | `docs/decisions/0036-ending-a-payout-rate.md` |
| 0037 | 4 Dec 2026 | CI installs Chromium without Ubuntu's system packages (`--with-deps`) | `docs/decisions/0037-ci-chromium-without-system-packages.md` |
| 0038 | 4 Dec 2026 | Image libraries: sharp 0.35.6, and libheif-js 1.23.5 for HEIC pixels | `docs/decisions/0038-image-libraries.md` |
| 0039 | 4 Dec 2026 | Master JPEG 95 (4:4:4) or PNG; variants 80/80/50; 50 MP at most; animation refused; WIP refused until a watermark | `docs/decisions/0039-image-intake-settings.md` |
| 0040 | 4 Dec 2026 | A stand-in CDN until hosting (production refuses it); erasing pictures is task 2.51, with SVC-15 | `docs/decisions/0040-cdn-stand-in-and-media-erasure.md` |
| 0041 | 6 Dec 2026 | `hold.rules` v1 holds no figures: DM-06 §09's four rules ticked by a person, one founder proposes, the other approves | `docs/decisions/0041-hold-rules-v1-by-hand.md` |
| 0042 | 6 Dec 2026 | An applicant's or verified artisan's name and phone on request: step-up, logged | `docs/decisions/0042-artisan-names-in-the-console.md` |
| 0043 | 6 Dec 2026 | Field intake in the console now, online; an offline form later | `docs/decisions/0043-field-intake-in-the-console.md` |
| 0044 | 6 Dec 2026 | Signed agreements in a private bucket of their own; only the founders open a scan | `docs/decisions/0044-signed-agreement-scans.md` |
| 0045 | 6 Dec 2026 | `ci` runs as two jobs side by side, 15 minutes each | `docs/decisions/0045-ci-in-two-jobs.md` |
| 0046 | 6 Dec 2026 | Next.js for the buyer site | `docs/decisions/0046-nextjs-for-the-buyer-site.md` |
| 0047 | 6 Dec 2026 | Work-in-progress watermark: "Work in progress", English, small, bottom-right | `docs/decisions/0047-work-in-progress-watermark.md` |
| 0048 | 6 Dec 2026 | Real people's pictures allowed before 2.51; their erasure is done by hand and logged | `docs/decisions/0048-real-pictures-before-task-2-51.md` |
| 0049 | 6 Dec 2026 | Hosting: AWS EC2 in Mumbai | `docs/decisions/0049-hosting-aws-ec2-mumbai.md` |
| 0050 | 6 Dec 2026 | A buyer signs in again after 30 days away, and always within 90 days | `docs/decisions/0050-buyer-session-length.md` |
| 0051 | 6 Dec 2026 | The founder designs every frontend; Claude Code builds what screens do and applies the design | `docs/decisions/0051-the-founder-designs-the-frontends.md` |
| 0052 | 6 Dec 2026 | The whole website is built locally first, deployment last; no paid service (AWS) in development; Atlas free tier | `docs/decisions/0052-build-everything-locally-first.md` |
| 0053 | 6 Dec 2026 | The offline field form is task 1.76, in stage 1 | `docs/decisions/0053-offline-field-form-in-stage-1.md` |
| 0054 | 11 Dec 2026 | Scans: the printed PDF is hashed (DM-05 §08); PDF/JPEG/PNG up to 20 MB, links 15 min and 60 s (confirmed) | `docs/decisions/0054-agreement-scan-settings.md` |
| 0055 | 11 Dec 2026 | Offline field form: each entry sealed on the phone to Artisan's key, kit 30 days, sent by the visitor (confirmed) | `docs/decisions/0055-offline-field-form-protection.md` |
| 0056 | 11 Dec 2026 | `hold.rules`: asked and approved through Identity, written by Piece as its owner (confirmed) | `docs/decisions/0056-hold-rules-written-by-two-founders.md` |
| 0057 | 11 Dec 2026 | Stage 1 prices set by hand under a `pricing.bands` v1 with no figures, two founders; never below the payout | `docs/decisions/0057-prices-set-by-hand-under-pricing-v1.md` |
| 0058 | 11 Dec 2026 | Condition notes built before the codes exist; synthetic codes in tests only | `docs/decisions/0058-condition-notes-before-the-codes.md` |
| 0059 | 11 Dec 2026 | Labelled sample craft text allowed in development | `docs/decisions/0059-labelled-sample-craft-text.md` |
| 0060 | 11 Dec 2026 | `PublicProfileChanged` v2: the consent sequence and why a profile was emptied; emptying a shown profile while consent stands is refused (confirmed) | `docs/decisions/0060-public-profile-changed-v2.md` |
| 0061 | 11 Dec 2026 | GI claims built before their codes; synthetic codes for test accounts only (confirmed) | `docs/decisions/0061-gi-claims-before-the-codes.md` |
| 0062 | 11 Dec 2026 | Provenance as built: its machine, what it consumes, the public page (confirmed) | `docs/decisions/0062-provenance-as-built.md` |
| 0063 | 11 Dec 2026 | Tags recorded now, retired only with written codes, the QR image later (confirmed) | `docs/decisions/0063-tags-before-their-codes.md` |
| 0064 | 11 Dec 2026 | Ready reports and condition notes as built (confirmed) | `docs/decisions/0064-ready-reports-and-condition-notes.md` |
| 0065 | 11 Dec 2026 | The piece's events, its own transitions, the consumers wired now (confirmed) | `docs/decisions/0065-piece-events-and-transitions.md` |
| 0066 | 11 Dec 2026 | Stage 1 prices typed by a person under DM-18's seeded `pricing.bands` v1, with a question (confirmed; 0079 answered it) | `docs/decisions/0066-hand-prices-under-pricing-bands-1.md` |
| 0067 | 11 Dec 2026 | The catalogue as built in stage 1: synthetic codes, consumers, refusals by name (confirmed) | `docs/decisions/0067-catalogue-as-built.md` |
| 0068 | 13 Dec 2026 | Search: a MongoDB text index in its own database `kalakar_search`, after DM-15 §12's listing template (confirmed) | `docs/decisions/0068-search-text-index-in-its-own-database.md` |
| 0069 | 13 Dec 2026 | The buyer site is built from the founder's design without stopping (the founder, session 15) | `docs/decisions/0069-buyer-site-from-the-founders-design-without-stopping.md` |
| 0070 | 13 Dec 2026 | The buyer site as built: public reads, routes, the home page's picks, and where the design had to wait for data (confirmed) | `docs/decisions/0070-the-buyer-site-as-built.md` |
| 0071 | 13 Dec 2026 | Containers for the buyer site and the staff console (confirmed) | `docs/decisions/0071-containers-for-the-two-apps.md` |
| 0072 | 13 Dec 2026 | The cluster calendar: 26 weeks ahead, closures, what cannot be published yet (confirmed) | `docs/decisions/0072-the-cluster-calendar.md` |
| 0073 | 13 Dec 2026 | Batches: what may travel, departures timed by the phone, disagreements settled by a second person (confirmed) | `docs/decisions/0073-batches-and-their-reconciliation.md` |
| 0074 | 13 Dec 2026 | Parcels, tracking, and couriers' signed calls: five minutes, nothing guessed, a sample provider (confirmed) | `docs/decisions/0074-parcels-tracking-and-courier-calls.md` |
| 0075 | 13 Dec 2026 | The hub: standards the two founders write, verdicts that follow from the findings, the queue (confirmed) | `docs/decisions/0075-the-hub-as-built.md` |
| 0076 | 13 Dec 2026 | The story card: plain A6 from words already public, until the founder designs one (confirmed) | `docs/decisions/0076-the-story-card.md` |
| 0077 | 13 Dec 2026 | `ci`'s integration job may take 25 minutes, changing 0045 (confirmed) | `docs/decisions/0077-ci-time-for-the-integration-job.md` |
| 0078 | 13 Dec 2026 | The hub console's backend: its own session, one kit shared with the admin console (confirmed) | `docs/decisions/0078-the-hub-consoles-backend.md` |
| 0079 | 13 Dec 2026 | The founder's answers: 0060–0068 and 0070–0078 confirmed; price floor a setting later; gifting tiers; three tag reasons; reworked pieces may come back; drafts by Claude Code; the 71 px headline | `docs/decisions/0079-the-founders-answers-session-16.md` |
| 0080 | 13 Dec 2026 | The hub console as built from the founder's design, and where it had to wait (confirmed) | `docs/decisions/0080-the-hub-console-as-built.md` |
| 0081 | 13 Dec 2026 | The hub's standards page in the admin console: one founder writes, the other approves, the writer puts it in force (confirmed) | `docs/decisions/0081-the-hub-standards-page.md` |
| 0082 | 14 Dec 2026 | The invoice register as built: DM-04's number form (full at 99, R-0035), whole-invoice credit notes, one rate a document, accountant-confirmed rates only (confirmed) | `docs/decisions/0082-the-invoice-register-as-built.md` |
| 0083 | 14 Dec 2026 | The ledger and the manual payout rail: 23 accounts, one payout a piece on day 7, two founders, the daily proof, Piece pins the payout (confirmed) | `docs/decisions/0083-the-ledger-and-the-manual-payout-rail.md` |
| 0084 | 15 Dec 2026 | Notifications as built: recipients by the vault's principal, nothing queued without a rule version, nothing sent without providers and R-0009, the chain, suppression at erasure, Messages (to be confirmed) | `docs/decisions/0084-notifications-as-built.md` |
| 0085 | 15 Dec 2026 | The invoices screen: a series by year, issue, credit after step-up; refused by name until a GST rate is confirmed (to be confirmed) | `docs/decisions/0085-the-invoices-screen.md` |
| 0086 | 16 Dec 2026 | ENG-05 watches the ledger's payouts (the engines question unanswered): a saga per (order, piece) from delivery to payment, the promise as deadline, failures to a person, the 48-hour list (to be confirmed) | `docs/decisions/0086-the-payout-engine-watches-the-ledger.md` |
| 0087 | 16 Dec 2026 | ENG-03: DM-18's `pricing.bands@1`, a price's range, the crafts' classes written by one founder and approved by the other; prices not yet held to their band (to be confirmed) | `docs/decisions/0087-the-pricing-engine-and-the-crafts-classes.md` |
| 0088 | 16 Dec 2026 | E-mail through SES at deploy, a local stand-in until then; the first line is the subject (R-0042) (to be confirmed) | `docs/decisions/0088-email-through-ses-and-a-local-stand-in.md` |
| 0089 | 16 Dec 2026 | Stage 3 begun while stage 2's exit test waits; availability (SVC-08) as built: one piece a hold, no Redis, a guest's hold by Order's principal (to be confirmed) | `docs/decisions/0089-stage-3-begun-availability-as-built.md` |
| 0090 | 16 Dec 2026 | The serviceability sync built before it has a source: no sample in the host (invented transit days); tests use a synthetic source (to be confirmed) | `docs/decisions/0090-the-serviceability-sync-without-a-source.md` |
| 0091 | 16 Dec 2026 | Buyer sign-in with Google as built: SVC-01 does the exchange, buyers by Google ID then verified address, 90/30 days, Lax cookies, a stand-in outside production; "Account", not the name (to be confirmed) | `docs/decisions/0091-buyer-sign-in-with-google.md` |
| 0092 | 16 Dec 2026 | ENG-04 as built: the founder's formula, the path a piece takes now, the latest hours, checkouts and revisions recorded; the sync's count fixed (to be confirmed) | `docs/decisions/0092-the-delivery-promise-engine.md` |
| 0093 | 16 Dec 2026 | Order's first part: addresses as tokens Order cannot read, the guest cart as SVC-08's holds (no Redis), checkout to placed, cancelled when a hold ends (to be confirmed) | `docs/decisions/0093-order-carts-addresses-checkout.md` |

## Lessons and gotchas

- **Media quarantine:** the direct PUT signs content length, content type and the condition
  that its key is absent. Media confirms receipt by reading storage metadata. The raw upload is
  purged by **overwriting it with an empty file** that records the verdict (never deleted while its
  link may live: deletion frees the key); the sweep deletes it five minutes after the link died.
- **Media pictures:** sharp decodes JPEG, PNG and WebP and reads a HEIC's header (size, EXIF, ICC) but
  not its pixels; libheif-js (`createRequire`, a fresh instance per picture) decodes those, without
  colour management, so Media attaches the HEIC's profile, or Display P3 from its nclx box, and lets
  sharp convert. `leftovers()` is Media's own check of every output; any change to what sharp writes
  shows up there first. HEIC fixtures are synthetic, made by `tests/fixtures/heic/make.sh`.
- **A test must not race real time on GitHub:** a 3-second upload link outran by slow processing failed
  `ci` run 54. Pass a clock (`clock`, `beforeRecord` in Media) and ask "as if later" instead.
- **Media's tests** share `services/media/tests/support/stage.ts` (containers, people with named
  permissions, real or test accounts, upload, events). The journey starts its host with
  `startAdminHost(4317, { media: true })`; a fault planted for the journey must rebuild everything.
- **The console re-renders every second** (its clock): an effect that depends on an object made anew
  each render restarts every second. Depend on state, and reach functions through a ref. A panel reads
  again after a change through a `revision` among its loader's `useCallback` keys (`artisans.tsx`). This
  lint has no `react-hooks` plugin: never write its disable comments.
- **A refusal a person can cause carries a `code`** (`ArtisanError`, `MediaError`, `VaultError`):
  bff-admin's `problems.ts` turns it into words and its unit tests list it. A code with no words goes to
  the log as a fault of ours, which is right only for one.
- **A step with no screen yet** is done in the journey through the service's contract, with the admin's
  own session (`callerOf`: the access cookie through `ACCESS_TOKENS`).
- **A test stub gives different values to fields that could be swapped** (session 11's one missed fault).
- **Docker Desktop may be stopped** when a session starts: start `C:\Program Files\Docker\Docker\Docker
  Desktop.exe` and wait until `docker info` answers.
- **`D:\Kalakar-temp\ci-watch.py <sha>`** waits for a commit's `ci` runs and prints each job's and step's
  time (Git Credential Manager's token, never printed).
- **DM-15's `processed_event` is insert-only** for the app role: claim with an insert, and a duplicate
  key on its own index means "already handled". An audit update names the same fields on both sides
  (null where there was nothing).
- **Reading `ci` without `gh`:** `git credential fill` gives the token (never print it); a job's log
  endpoint redirects to storage, which refuses the token: follow the redirect without it.
- **Check a file for NUL bytes** (`tr -cd '\000' < f | wc -c`) after a scripted edit through a
  here-document: Python then turns `\0` into one.
- **Field intake:** the offline submission ID reserves the Vault subject. The same ID on retry
  reuses the Vault tokens, and must carry the same visit time (0033). An application that is beaten to it
  leaves the audit record `applicant.not_kept`: its vault subject has no row (R-0016). Price a payout decrease against the latest rate version and request
  approval for those exact terms. If a concurrent change invalidates the terms after Identity
  consumes the approval, the new terms need their own approval.
- **Artisan consent:** the Vault requires both English and Hindi notices before publishing.
  The local projection can lag delivery. Publishing a profile waits for the current Vault
  grant and its matching local sequence.

- **Admin console:** run the Vite app on localhost with the seed host as its same-origin
  API proxy. The admin gateway checks the live account kind and access cookie. Browser
  mutations also require the admin request header and a matching origin.
- **Browser journey:** build the workspace before running the seed host's Playwright suite.
  It serves the built console (`vite preview`), not the development server. Synthetic TOTP codes start in the current window
  and advance monotonically so a boundary crossing does not replay or age out a code.
- **Wire descriptions:** `pnpm build` then `pnpm contracts:generate`. CI runs
  `pnpm contracts:check` after build. The event compatibility fixtures remain in
  `packages/events/schemas`.
- **CI access on Windows:** Git Credential Manager's existing GitHub authentication can
  read Actions via its API when `gh` is unavailable. Keep the credential out of terminal output.
  New pushes may cancel runs on lower commits, so check the latest run covering the tasks.

- The PostgreSQL test suites need the `dblink` extension.
- DM-18 runs against the `postgres` database and creates its own six `kalakar_eng_*` databases.
- Create databases with `TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'` (§B4).
- DM-02's and DM-09's `migration_v1_2.sql` files upgrade a 1.1 database only. Don't apply them
  to a fresh build.
- Hand-built month partitions end in December 2027. The §B9 alarm fires from 1 Sept 2027.
- `kalakar-reference/05_data-model-history/KALAKAR_REFERENCE_v33.md` is large. Grep it; never
  read it whole.
- **Every text file in `kalakar-reference/` is LF**, and so are the OneDrive originals (69 text
  files, zero CR bytes, 28 Nov 2026). The 27 Nov "all CRLF" finding was wrong: in this Git Bash,
  `grep -c $'\r$'` can count every line of a file with no CR at all. **Check line endings by
  byte count** (`tr -cd '\r' < f | wc -c`) or `git ls-files --eol`, never with grep. Git for
  Windows here has `core.autocrlf=true` system-wide; `.gitattributes` overrides it. Copy files
  byte for byte; never convert.
- **The suites need the sandbox's environment, exactly:** PostgreSQL at `host=/tmp port=5433` with
  password-less app logins (DM-14, DM-17, DM-18 use `dblink`); MongoDB at `127.0.0.1:27018` with
  admin `root`/`rootpw` (DM-15, DM-16); Linux only (`/dev/null`, `/tmp`).
- Each suite prints its total its own way (five formats). DM-18 prints six `RESULT` lines to add.
- The DM-00 switch-primitive test creates DM-14's role names. Run it only in its own container.
- DM-16 hard-codes its MongoDB users' passwords and DM-15 has defaults: reset them after
  bootstrap, like DM-08's and DM-09's PostgreSQL ones.
- DM-07's suite also needs `pgcrypto`; DM-17's also needs `dblink` (plan §B4.3 lists neither).
- The "clock one year ahead" test uses libfaketime, installed in `infra/test-images/` and
  switched on by `run-suites.sh --clock-ahead` (see the libfaketime lesson below).
- **MongoDB suites:** apply each schema with the **4.4** legacy shell and run each suite with the
  **3.6** legacy shell (decision 0004). The 3.6 shell's `createUser` helper hashes on the client
  and MongoDB 8+ then refuses the login; the 4.4/5.0 shells return grant refusals as a
  `WriteCommandError` that DM-16's `codeOf` reads as success (27 false failures). Never port to
  `mongosh` (int vs double).
- **Atlas** refuses `createUser`/`createRole` from a shell; Free/Flex clusters run MongoDB 8.0.
- **Run tools through pnpm** (`pnpm exec`, `pnpm run`): that is where Node 26 applies. A bare
  `node` in the shell is the laptop's Node 24. **`npm` refuses to run inside the repository**
  (`EBADDEVENGINES`); run `npm view` from another folder.
- **pnpm adds `minimumReleaseAgeExclude` entries by itself** when an exact version under a day
  old is requested. Check `pnpm-workspace.yaml` after every `pnpm add`; remove any and use the
  previous release (decision 0003).
- **Git Bash rewrites Linux paths** like `/tmp` in command arguments: set `MSYS_NO_PATHCONV=1`
  for `docker … exec psql -h /tmp` and similar.
- Inside the PostgreSQL container, socket connections are `trust` (what the suites need); from
  the laptop over TCP a password is required.
- dependency-cruiser maps TypeScript's `.js` imports to `.ts` itself; it rejects
  `extensionAlias` and does not export its `package.json`.
- typescript-eslint does not see JSDoc casts in `.mjs` files: parse JSON into `unknown` and check
  its shape. ESLint forbids `console`: write with `process.stdout.write`.
- **Running the suites:** `bash infra/scripts/build-test-images.sh` once, then
  `bash infra/scripts/run-suites.sh --out DIR --all [--clock-ahead]` and
  `pnpm suites:read DIR --all`. About 2 minutes for all 20. Raw outputs are the evidence; keep
  them in the build log's terms, never edit a count.
- **PostgreSQL 18+ renames foreign-key clones** (`_fkey1` became `_fkey_1`): DM-07 R20/R21, DM-13
  R26, DM-14 A15, DM-18 G5 fail there (R-0003). Stay on 16.16 (decision 0011) until revised.
- **Date-bound fixtures:** DM-18 T15 had one (R-0005, fixed by decision 0020). The weekly run and the
  clock-ahead run are there to catch the next. A red suite is reported, never edited away.
- **libfaketime:** works for PostgreSQL with `FAKETIME_DISABLE_SHM=1` (the entrypoint switches
  user). mongod 8.0 hangs under it, and so does the 4.4 shell during `rs.initiate`: only the
  shells' `apply`/`suite`/`clock` steps are shifted.
- DM-15's suite re-`load()`s its schema by name; pass `var SCHEMA_PATH='…'` (the runner does).
- DM-03's suite prints one `ERROR:` on purpose (a deferred check at COMMIT): never treat
  `ERROR:` lines as failures; read each suite's own summary.
- The postgres and mongo images briefly accept connections during first-run setup, then
  restart: wait until PID 1 is `postgres`/`mongod` (`/proc/1/comm`).
- **Docker from Git Bash** needs `D:/...` paths for `-v`, `--env-file` and `docker build`
  contexts (`pwd -W`); scripts fall back to the plain path on Linux.
- **On Windows the first `bash` on PATH is WSL's**, so never make a shell script a pnpm script;
  run it from Git Bash with `bash infra/scripts/...`.
- psql's `\getenv` reads a secret from the environment into a variable, so it never appears
  on a command line (used by `set-pg-passwords.sh`).
- **Use D:, not C:** scratch work goes to `D:\Kalakar-temp` (set `TMPDIR`/`TEMP` there for big
  installs). **Never prune Docker volumes or images:** most are the founder's other project, and
  `kalakar_pgdata`/`kalakar_minio-data` count as "dangling" whenever the dev containers are down.
- **A new package:** `pnpm exec node infra/tools/new-package.mjs [--integration] packages/<x> [deps]`.
  Workspace imports resolve to source through the `kalakar-source` condition (tests, lint,
  typecheck, boundaries); Node runs `dist/` after `pnpm build`. A new service or engine must also be
  added to `hosts/seed/src/modules.ts` (a test checks it).
- **Jest** needs `node --experimental-vm-modules` (in every package's scripts); its warning is
  normal. ts-jest only strips types: run `pnpm typecheck`.
- **pnpm 12 fails an install with an unapproved install script:** name it in `allowBuilds`
  (`pnpm-workspace.yaml`), false unless it is really needed.
- **Running the seed host:** seed first, or it refuses to start: `docker compose --env-file .env -f
  infra/compose/compose.yaml --profile host run --rm host-seed node dist/main.js --seed` (again after any
  change of seeds, permissions or audit actions). `--first-admin` reads the email, full name and a one-time
  password from standard input, a line each, once. `pnpm dev:host` builds its image and starts it with
  PostgreSQL and MinIO (`infra/compose/compose.yaml`, profile `host`), on http://127.0.0.1:3000/health/ready.
  `docker exec kalakar-host-seed-1 node dist/main.js --add-months` (or `--run-job <name>`) runs one
  thing. Outside the container, `.env` needs the `KLK_PG_*`, `HOST_HTTP_*`,
  `ARCHIVE_*`, `KALAKAR_ENV`, `VAULT_*` and `IDENTITY_*` settings of `.env.example`. It stops cleanly on SIGTERM (tested: exit 0, 1.3 s).
- Gateway rate limits are task 4.05, not forgotten.
- **Outbox forms:** vault, identity, ledger, payment and artisan have an earlier `outbox` and
  `processed_event` (`failed`, no `event_version`, `source_topic`); use `formOf(database)`. Partition
  names are `_2026m12` in vault, identity and artisan, `_2026_12` elsewhere: match constraints with
  `refusedBy`.
- **Month functions** can be run only as `_owner`: connect as `_migrator` and `SET LOCAL ROLE`.
- **A rule "in force"** is non-draft within its range, so a superseded version still answers for a
  past instant. `gst.hsn` is DM-04's `app.hsn_rate`.
- **MongoDB's `errInfo` and duplicate-key messages quote the document:** never log them; use
  `refusalOf`. An `_app` user cannot list clause names, so a service stores them.
- **Published event schemas** (`packages/events/schemas/<Event>.<version>.json`) are never edited: a
  change gets a new `event_version` and a new file.
- **Editing files by script:** never `String.replace` with text holding `$'`, `$&` or `$1`; use
  `split().join()`. A here-document in this Git Bash drops one of two backslashes, and very long
  commands are refused: use the Write tool.
- **GitHub results** can be read through the founder's Chrome when the extension is connected
  (`gh` is not installed); link clicks on the runs list miss, so open the run's address.
- **`KALAKAR_ENV`** is `development` or `test` by name; anything else, or nothing, is production. The
  development keys and secrets refuse production, and every person made outside it is synthetic.
- **A module's seed** (`--seed`) is a deployment step: the three services refuse to start unseeded, and a
  change of the permission catalogue needs a new `CATALOGUE_VERSION`, its fixture in
  `packages/permissions/catalogue/`, and a seed. Audit actions are registered for good: never reworded.
- **An authority is checked once and carried whole:** SVC-01's permit gives an `Authority`; it goes into
  the audit record as it is. A service takes a `Caller` and uses `guarded`/`authorise`.
- **Audit diffs:** a field holding an ID must end in `_id` (ten digits in a row read as a phone number,
  and a display ID can hold them). Every audit record needs a permission, a person's own acts included:
  `account.self.manage`.
- **Personal values** travel as `Personal`; only `reveal()` opens one. A log field is redacted by its
  name and by its shape.
- **A vault call is never made inside a transaction** (it would be nested, and it calls KMS).
- **Events at one frozen millisecond** have no order by UUIDv7: in tests move the clock between them, or
  order by `ctid`.
- **ESLint** runs with a 6 GB heap (`package.json`): it needs about 3 and grows with each service. Split
  it by folder when that is not enough.
- **`ci` installs Chromium without `--with-deps`** (0037): an Ubuntu mirror twice ran the job out of time on its
  fonts. If Chromium ever fails to start for a missing library, put `--with-deps` back and say so in 0037. If the
  journey fails, its log ends with what the page showed.
- **`data-models` can fail on an Ubuntu mirror** while building a test image, before any suite: read the
  step that failed before reading anything into it.
- **Python scripts here:** `export PYTHONUTF8=1` and always pass `encoding='utf-8'`.
- **The checklist page** (version 11, 6 Dec 2026, with task 1.76 and the deploy marks of 0052): its tool is now `mcp__claude-artifacts__*`
  (`db_list`, `db_write`, `read_artifact`, `edit_version`), slug
  `dbbf7150-7483-421c-bb9c-f497cdc88487`. **It comes and goes:** "not found" in session 14 and again
  late in session 15. Tick the Markdown list, record what the page needs, and sync it when it can be reached. For a
  small change use `edit_version` on the live version;
  no local copy is needed. Ticks are documents in collection `ticks`, id = task ID,
  `{ "done": true, "at": "<ISO time>" }`; list them first, in case the founder ticked some.
- **The fault harness** (session 14's: `D:\Kalakar-temp\faults-s14\`) must run commands
  through Git Bash (`C:/Program Files/Git/bin/bash.exe -c`), not `cmd`, which ran build-then-journey
  wrongly; start a batch with a control that changes nothing and must pass, and keep why each failed.
  `python faults_<x>.py <clone> faults-<x>.json` writes a batch (each fault `{id, file, old, new, run}`, `old`
  exactly once) and says which `old` texts are not found once; `python plant.py <clone> faults-<x>.json
  report-<x>.txt [ids...]` plants them one at a time and restores each. The clone is `faults-s14\repo`:
  move it to the commit under test first (`git fetch` from the repository, `git
  checkout`), and run `pnpm install` there if the lockfile changed. To plant some again, name their IDs and
  write a new report (`report-i2.txt`).
- **A test that passes proves little until a fault makes it fail.** Codex's tests passed and 37 of 65 planted
  faults had nothing behind them. Plant faults against a clone (`D:\Kalakar-temp`), one at a time, and treat a
  suite that fails whole (a container that did not start) as not a catch: run it again.
- **The Chromium journey and the host container run `dist/`, the other tests run the source:** `pnpm build`
  before the journey, or it tests old code.
- **A vault grant is per service and class, not per kind of person:** 0032 lets SVC-01 read any identity name or
  email, so what it may read is held by its own queries and their tests. `vault.test.ts` lists every grant that
  may read: a new one needs a decision.
- **Widening a seeded reference row** needs a named step in the vault's `WIDENED`; `--seed` is insert-if-absent
  otherwise, and a difference stops the host.
- **An event field a person may take back** goes in its definition's `notArchived` (0034). A service built later
  cannot learn it from the archive.
- **A test of two things at once** makes both wait for the same lock first (`whileHeld` in Artisan's tests), or it
  depends on the machine. A transaction may not start inside another, its async context included.
- **Do not wire a consumer that cannot act:** it marks the event done, and nothing delivers it again (R-0015).
- **Behind the reverse proxy** set `HOST_HTTP_TRUSTED_PROXIES`, or every sign-in is logged with the proxy's address.
- **An isolated real host:** copy `.env`'s names with fresh values into a clone, `docker compose -p <other name>`,
  and remove only that project's containers and volumes. The development volumes are never touched.
- **`/design-sync`:** read `.design-sync/NOTES.md` first. `@kalakar/ui` has no stylesheet of its own: the sync
  ships the admin console's compiled CSS (the `buildCmd` in `.design-sync/config.json`). A control added to
  `@kalakar/ui` is left out until it is named in `componentSrcMap` (with `dtsPropsFor` and a preview). Publishing
  means reading every sent file in full; React 19's 1.2 MB is sent only when it changes.
- **Python on Windows writes CRLF** in text mode: always `open(..., 'w', encoding='utf-8', newline='\n')`.
  `D:\Kalakar-temp\ed.py` (`edit(path, old, new)`) does it; check edited files for CR as well as NUL.
- **`useCallback(stableFunction, [revision])` returns the same function** whatever the revision, so a panel
  never reads again: write `useCallback(() => call(...), [revision])` (session 13's hold-rules panel).
- **The console's service worker:** a kept response may carry `Vary`, so match with `{ ignoreVary: true }`.
  Playwright's `context.setOffline` applies to the worker's own fetches too (the journey's log shows them
  failing), so an offline reload really comes from the cache. A stray `vite preview` blocks the journey's.
- **The fault harness copies nothing by hand:** a test file newer than the clone's code makes a false
  "caught" (session 13's first B03). Commit, move the clone to the commit, then plant.
- **A redundant layer gives faults no test can catch** (session 13: F09, the HKDF salt beside the associated
  data; S02, `content-length` that the SDK signs whatever the signed set says). Show it is equivalent (a
  probe, or the other layer) and say so; never call it caught.
- **A new service:** `new-package.mjs --integration`, then align its tsconfigs with Artisan's, add it to
  `hosts/seed/src/modules.ts`, the host's `package.json` and `tsconfig.build.json`, the admin test host's and
  `access.test.ts`'s `startPostgres` lists, and the searched-database list in `access.test.ts`.
- **A new event:** define it in `packages/events/src`, add it to `all.ts` and the list in `events.test.ts`,
  write its schema with `KALAKAR_WRITE_SCHEMAS=1 pnpm --filter @kalakar/events test`, then format that file.
- **`packages/db` gives an int8 column as a `bigint`:** type it `bigint | null` and write it with `?.toString()`;
  lint removes a `String()` it thinks redundant, and a price broke that way in session 14.
- **A MongoDB outbox's envelope keeps instants as RFC 3339 text**, as the envelope schema has them:
  `writeMongoOutbox(..., { instants: 'text' })` (Catalogue).
- **A service's test may not import another service** (dependency-cruiser): play the other with a stand-in
  contract, test the real one in its owner's suite, and the two together in the journey (Search, session 14).
- **Catalogue's `CLAUSES`** are the live DM-10 validators' clause names, in order, and a test compares them:
  read them again from the database (`readClauseNames`), never type them.
- **SERIALIZABLE's own retry can hide a path** (session 14, E10/E11): to test a recompute on a lost race, run
  the race at READ COMMITTED so the unique index is what refuses.
- **A journey fault that fails at an earlier, unrelated step** (a reset connection) is not a catch: plant it
  again (I33).
- **`D:\Kalakar-temp\ci-watch.py` needs the full commit hash** (a short one waits for ever);
  `ci-status.py <full hash>` prints the runs once and returns.
- **A journey fault is judged by the line the journey stopped at,** not by `ERR_CONNECTION_RESET` lines: those are
  the offline capture's own requests (session 14 misread I33 that way). `plant.py` now reports that line;
  `plant_keep.py <clone> <faults.json> <id> <out>` keeps the whole output of one fault.
- **The buyer site:** a server page cannot call a helper exported from a `'use client'` file (put it in
  `src/lib/`); Next.js fixes `rewrites()` when it builds, so an address from the environment is read in a route
  handler instead; `next-run.mjs` keeps its telemetry off; below-the-fold sections stay invisible in a full-page
  screenshot unless the page asks for reduced motion. With `KALAKAR_SHOTS=<folder>` the journey saves a
  screenshot of every page at 1440 and 390 px, to compare with the design's `screenshots/`.
- **The design handoffs** are zips in `docs/design/`: extract outside the repository
  (`D:\Kalakar-temp\design-scripts\unzip_safe.py`), and `dc2jsx.py` there turns a `.dc.html` into JSX with its
  inline styles unchanged. The source file wins over a screenshot.
- **A commit of part of the working tree with a new workspace package in it:** move the unfinished package out,
  `pnpm install`, commit the lockfile, move it back. To commit part of one file, build it from `git show
  HEAD:<file>` and `git update-index --cacheinfo`.
- **A whole stack to try:** clone, `.env` from `.env.example` with invented values, `docker compose -p <name>`,
  and change `NETWORK` in the clone's `dev-db-bootstrap.sh` to `<name>_default`; remove it with `down --volumes`.
- **`tar` in Git Bash reads `D:` as a remote host:** use `--force-local` or `/d/...`.
- **Push only after every check has passed:** `bash /d/Kalakar-temp/full-check.sh <clone> <integration packages...>`
  runs rule 7's checks, the suites named and the journey, and stops at the first failure. In the main tree `lint`
  and `format:check` also read an editor's git-ignored folder (`.github/modernize/.runtime/`) and fail on it alone.
- **`D:\Kalakar-temp\jest-short.sh <package>`** prints one suite's outcomes and the start of each failure.
- **A fault that survives may be the test's fault:** rows stored in the order that hides it (O03), a moment where
  two calendars agree (M03), or a second guard behind the first (O23). Say which, and plant one that tells.
- **Nest's HTTP app needs `HTTP_OPTIONS`** (the gateway exports it): without `rawBody` a signed webhook cannot be
  checked. A backend reads the exact bytes only when it declares `wantsRaw`.
- **A DM-08 or DM-09 reason code is shown to test accounts only** until operations writes it; the lists are in
  `packages/contracts/src/logistics.ts` and `hub.ts`.
- **The hub console (`apps/web-ops`)** is inline styles over the design's own tokens (copied byte for byte, kept out of
  formatting): port values from the `.dc.html` files, never restyle. Fontsource's variable faces are named
  `… Variable`, so `src/fonts.css` declares them under the design's names. The journey serves it with `vite preview`
  on 4319, beside the admin console on 4318.
- **Both staff consoles' cookies live on one host** (different names and paths): a check that "no cookie is left"
  needs both consoles signed out.
- **Package names:** the BFFs are `@kalakar/svc-bff-admin`, `@kalakar/svc-bff-ops`. The fault harness now reports
  `NOTHING RAN` when a fault's command ran no test (batch Q's first try named the wrong package and every fault
  "passed").
- **The journey is one long test** with a 7-minute limit; it took about 4 minutes before the hub's QC, packing and
  dispatch were added.
- **Lint runs in four parts** (`infra/tools/lint-in-parts.mjs`): the apps, the services in two halves, and the
  rest, each with its own 6 GB heap; whole, it ran out of memory in session 17. A folder with only ignored files is
  not an error (`--no-error-on-unmatched-pattern`). A new top-level folder is covered by the last part.
- **The permission catalogue's test holds DM-02's groups:** a new key goes inside an existing group
  (`order.invoice.*`, not `invoice.*`), and the group's list in `permissions.test.ts` names it.
- **A test that runs several transactions at once needs a pool that big:** `createPool` gives three connections
  unless told (`max`), and a fourth waits until it times out.
- **A very long shell command is refused on Windows:** write the file with the Write tool, or a script, and run
  that.
- **A long word on a phone page** (an ID, a rule version) needs `overflowWrap: 'anywhere'`: its width depends on its
  characters, so the journey's 390 px check passes on some runs and not others. The check now names what sticks out.
- **Moving the fault clone** with uncommitted copies in it fails: `git checkout -f --detach <commit>`.
- **A PDF is checked by where its words land,** not by its page count: pdfkit takes a numeric `baseline` in points,
  and one given in thousandths put every word off the page.
- **Typecheck the whole workspace** (`pnpm typecheck`) after changing a shared interface: a new method on
  `VaultContract` broke four test stand-ins in other packages, found only by the full check (session 18).
- **Notification (DM-16):** `startMongo(['DM-16'])` now gives each container its own passwords for DM-16's users,
  so `appUri('DM-16', 'kalakar_notification')` works. `CLAUSES` holds the notification database's 158 clause
  names. Its tests run DM-16's eleven stored invariants over everything they made: keep them empty (a preference
  claiming a transactional opt-out is one such defect).
- **A test with a sample `notification.delivery` and quiet hours** must keep its clock in the day: times spaced
  two hours apart reached 22:00 in India and every message was held. Space tests by 61 minutes from the morning
  (each chain's hour has passed) and move the clock between events at one instant.
- **The dispatcher's clock and a message's own:** nothing is started before it was made nor stepped before its
  last change, and one refusal is reported and left (`alone`), never stopping the others.
- **The saga engines (`packages/sagas`):** a check-then-act on a saga reads it with `SagaStore.lock` in the
  same transaction (two hourly runs at once both closed one window, batch W's W73). `move` refuses a saga
  read before its last change by `updated_at`, so pass the saga the last call returned. A saga engine's
  `started_at` is the instant its clock began (ENG-05: the delivery), so its rule version is the one in
  force then.
- **DM-17 seeds the six engines' audit vocabulary itself** (its migration: `pricing_bands`,
  `payout_saga`, `order_saga`, …, with `version_created`/`version_approved`/`version_superseded` on a
  `rule_…` display ID, and `exception_resolved`/`saga_abandoned` on a `saga_…`). An engine audits in those
  words exactly: the registry allows one owner and one ID form per entity type, and a second, different
  registration stops the host's seed (session 19's first ENG-03 used `activated` and failed the host suite).
- **`full-check.sh` names only packages with a `test:integration` script** (the admin backend has none);
  a name without one stops the check. Stopping a background check leaves its child running (lint, 6 GB):
  find it by its command line (`Kalakar-temp\s18`) and stop that process by its ID.
- **`NotPermitted` carries `decision.reason`, not `code`:** a test's `codeOf` reads both.
- **Every `LOGISTICS.` or `HUB.` code in the source needs words in `services/bff-ops/src/problems.ts`, as a 4xx:**
  its unit test walks the source (session 19's `LOGISTICS.BAD_MASTER`, found only by the full check).
- **A new package needs at least one unit test:** its `test` script runs `tests/unit`, and Jest fails when it
  finds none, which stops the full check's unit step (availability, session 19).
- **Run `pnpm typecheck` after a test-only commit too:** a test helper's default argument types the parameter
  (`cart = newUuidV7()` is a `Uuid`), and a test passing text failed only in the full check (session 19).
- **The e-mail stand-in** writes `mail/<send key>.eml` with `IfNoneMatch: '*'`; MinIO answers 412 to a
  second write, which is "already sent".
- **An erasure completes when SVC-15 runs:** the journey's host has MongoDB, so "Execute erasure" carries it out;
  the host's `access.test.ts` has no DM-16 and still expects `PRIVACY.SUPPRESSION_UNAVAILABLE`.

- **A BFF's string body leaves the gateway as JSON:** an HTML page sent as a string arrives quoted and escaped, and
  its form breaks (session 20's stand-in). Send a page, like a picture, as bytes (`Buffer.from(html, 'utf8')`).
- **Playwright's `context.cookies(url)` gives only the cookies whose path the URL is under:** the buyer's cookies live
  on `/api/buyer`, so ask `cookies()` whole and filter. **`waitForURL` has no timeout of its own:** a redirect that
  went elsewhere waits out the journey's seven minutes, and the journey prints only the admin console's page. Give it
  a timeout; to see the shop, print `shop.url()` and its text in a run in the clone (then reset the clone).
- **The buyer site's cookies** (0091) are on its own address, set by the BFF through the site's pass-through route
  handlers (`apps/web-buyer/src/lib/forward.ts`, redirects not followed); `BUYER_SITE_ORIGIN` must be the site's
  origin, as the journey's host sets it (`http://127.0.0.1:4320`).
- **SVC-08's `heldFor` is the live holds only** (a hold past its fifteen minutes is not, though the sweep may not have
  closed it): a stand-in of it in another suite must be the same, with a payment in flight counted.
- **Rows made in one millisecond order by their UUIDv7's random tail:** a test that adds two cart lines moves its clock
  between them, as two requests would.
- **Atlas:** `pnpm --filter @kalakar/mongo exec node scripts/atlas-check.mjs` reads `.env` itself, prints no address,
  and leaves nothing behind (its transaction is aborted).

---

## Session history

### 2026-12-16 · Stages 1 and 3 · Google sign-in, ENG-04, Order's first part (session 20)

- **Done:** CI runs 122 and 123 confirmed green. Atlas **not** connected: `.env` had no connection string (0.10, 0.21
  open; `packages/mongo/scripts/atlas-check.mjs` waits for them). 1.12 Google sign-in built against a stand-in (0091),
  not ticked. 3.21 ENG-04 (0092). Order's first part (0093): addresses, carts, the guest cart's merge (SVC-08's new
  `mergeCarts`), checkout to placed, cancellation when a hold ends; `OrderPlaced`, `OrderCancelled`. No task ticked
  (stage 3 waits for 0089, as in session 19).
- **Tests:** identity's buyers 24 and Google 24 unit; ENG-04 27 unit, 21 integration; SVC-11's inputs 7; Order 32
  integration, 4 unit; SVC-08 3 more; the journey signs a buyer in and out. Faults: AC (44; 36 first, 8 after tests),
  AD (33; all), AE (32; 26 first, 5 after tests, AE27 shown equivalent). `ci` run 124 green.
- **Decisions:** 0091 buyer sign-in · 0092 ENG-04 · 0093 Order's first part (all to be confirmed).
  **Plan disagreements:** none new (stage 3 still begun before stage 2's exit test, 0089).
- **Requests:** none.
- **Problems:** the journey timed out twice on my stand-in page (a string body sent as JSON; found by a diagnostic run
  in the clone), then on its own cookie check; session 19's sync refused a night that withdrew more than it listed
  (fixed); `heldFor` counted a lapsed hold (fixed); the checklist page "not found".
- **Next:** the founder's answers (0084–0093, Atlas strings, Google values); Order's pages and BFF routes; payment.
- **Log:** `docs/build-log/2026-12-16.md` (session 20)

<!-- Newest first. Copy this template for each session:

### YYYY-MM-DD · Stage N · one-line summary
- **Done:** what was built or changed, with the main files or folders.
- **Tests:** what ran and the result (suite totals, CI status).
- **Decisions:** asked and answered, with links to `docs/decisions/`.
- **Requests:** anything written to `docs/data-model/REQUESTS.md`.
- **Problems:** what went wrong and how it was fixed, or what is still broken.
- **Next:** the first thing the next session should do.
- **Log:** `docs/build-log/YYYY-MM-DD.md`
-->

### 2026-12-16 · Stages 2 and 3 · The engines, e-mail, availability (session 19)

- **Done:** 2.41 the `sagas` package (DM-18 §05), 2.43–2.44 ENG-05 watching the ledger (0086, built in place of the
  unanswered engines question), 2.42 ENG-03 and the console's Pricing (0087). 2.34 e-mail built (0088: SES at deploy,
  a local stand-in now; R-0042), not ticked. Stage 3 begun at the founder's "keep building" (0089): SVC-08
  availability, Piece recording its decisions, and SVC-11's serviceability sync with no source yet (0090). Stage 2 at 38 of 51. The founder's answers were not given (the slots held their template).
- **Tests:** new suites sagas 45, ENG-05 25, ENG-03 15, Availability 24 integration and 7 unit, e-mail 22 unit and 2
  integration, Piece 5 more (its side of availability); the
  journey now has Pricing (two founders) and the 48-hour list. Faults: W (79; 65 first, 13 after tests, W67 shown
  equivalent), X (30; 26 first, 4 after tests), Y (26; 24 first, 2 after tests), Z (35; 26 first, 5 after tests, 4 shown equivalent, the pairs caught), AA (10; 9 first, 1 after a test), AB (11; 10 first, 1 after a test). `ci`
  runs 116, 118, 119, 120, 122 green (117 cancelled by a push).
- **Decisions:** 0086 ENG-05 watches the ledger · 0087 the pricing engine · 0088 e-mail · 0089 stage 3 begun,
  availability as built · 0090 the serviceability sync without a source (all to be confirmed). **Plan disagreements:** stage 3 begun before stage 2's exit test;
  ENG-05 consumes `PayoutScheduled`, which plan §B6 does not list.
- **Requests:** R-0042 (an e-mail template's subject).
- **Problems:** ENG-03's first audit action was refused by DM-17's own vocabulary (found by the host suite in the full
  check; fixed in `eded125`); a full check named a suite that does not exist and its lint child had to be stopped by
  ID; two hourly runs could close one window twice (W73; now locked); a version put in force at the instant the last
  began met the database's own refusal (now refused by name); `moveState` published a reservation undone as a
  listing (fixed); three full checks stopped on my misses (the AsyncAPI description, a test's typing, a package with
  no unit tests); the checklist page "not found".
- **Next:** the founder's answers (0084–0089, the delivery question, accounts); then Order (SVC-09).
- **Log:** `docs/build-log/2026-12-16.md`

### 2026-12-15 · Stage 2 · Notifications, the vault's suppression, Messages, Invoices (session 18)

- **Done:** 2.37–2.40, notifications (`services/notification` on DM-16, 0084): six consumer groups, DM-16's two
  derived keys, consent and suppression before every send, the fallback chain and its ops flag, receipts, the
  in-app centre and the admin console's Messages. Nothing is queued without `notification.delivery` v1 and nothing
  is sent (no provider, R-0009). The vault's erasure records digests in SVC-15 first and finds a person's
  principal for it. The admin console's Invoices section (0085). Stage 2 at 34 of 51. The founder's answers were
  not given (the slots held their template), so nothing was connected, recorded or approved. Worked without
  stopping, at the founder's request.
- **Tests:** Notification 7 unit and 46 integration (DM-16's eleven invariants hold on all of it); the vault 85;
  the admin backend's inbox and invoice routes 8; the journey now opens Messages, carries out an erasure and is
  refused an invoice by name. Faults: batch V, 84 and a control: 60 caught first, 23 after tests, V40 shown
  equivalent. `ci` runs 114 (`cfda247`) and 115 (`804b860`, the last code commit) green.
- **Decisions:** 0084 notifications as built · 0085 the invoices screen (both to be confirmed).
  **Plan disagreements:** none new; the engines wait for a question (ENG-05 against 0083).
- **Requests:** R-0039 (a recipient's principal), R-0040 (no locale at registration), R-0041 (payment events and the
  scheduled payout's key); the request table's missing rows R-0027 to R-0038 added.
- **Problems:** one refused message stopped the dispatcher for all (fixed: each alone); the first full check failed
  at typecheck on four vault stand-ins in other packages (fixed, `cfda247`); tests with sample quiet hours spaced
  too far reached the night (respaced); the host suite once failed on the unreachable leaked-password check
  (passed on a re-run); the checklist page "not found".
- **Next:** the founder's answers (0084, 0085, the engines, the exit test's delivery, accounts); then 2.36 when v1
  is approved, the engines, the exit test.
- **Log:** `docs/build-log/2026-12-15.md`

### 2026-12-14 · Stage 2 · The standards page committed, faults R to U, invoices, the ledger, paying makers (session 17)

- **Done:** `ci` run 106 green on `eb7c713`; the hub's standards page committed (`a7a8451`, 0081); fault batches R,
  S, T and U; invoices, 2.23–2.25 (`services/payment`, 0082); the ledger, 2.26–2.32 (`services/ledger`, 0083), with
  Piece pinning a maker's agreed payout from Artisan's rate in force; the admin console's Payouts section and "agree
  the maker's payout" (2.29, `d75162b`). Lint split into four parts. The founder's answers were not given (the slot
  was the template), so nothing was connected or approved. Worked without stopping, at the founder's request.
- **Tests:** 1,242 unit (was 1,201); new suites Payment 23 and Ledger 15 integration; the journey now writes the hub's
  standards, agrees a maker's payout and records the reserve's opening balance. Faults: R 19 (16 first, 3 after tests), S 8 (all), T 43 (42; T30 shown
  equivalent), U 44 (37 first; U09, U20, U40, U45 and a new U46 after tests; U11, U23, U24 shown equivalent). A test
  written for U45 found a real bug in Artisan's rate lookup (fixed). `ci` 107 green; 108 green on re-run (its first
  attempt failed on MinIO's start-up, fixed); 109 green; 110 failed twice on the hub console's piece page at
  390 px (a checklist's version, one long word, since the journey inspects the piece), fixed in `268b1be`; 111 green.
- **Decisions:** 0082 the invoice register · 0083 the ledger and the manual payout rail. At the session's end the
  founder confirmed 0080 to 0083 ("confirm all for now"; changes, if any, to follow).
  **Plan disagreements:** the stage 2 exit test needs `OrderDelivered`, whose producer (Order) is stage 3 (Open
  questions).
- **Requests:** R-0035 (the invoice number form runs out at 99 a year), R-0036 (an invoice with no payment's event
  key), R-0037 (two GST rates on one invoice), R-0038 (the chart's count of accounts).
- **Problems:** ESLint out of memory (split); a command too long for the shell (Write tool); a test pool too small for
  its own test; the permission catalogue's groups; a fault clone with uncommitted copies (forced checkout); MinIO
  answering 503 after its health check in `ci`; D: under 3 GB free (my check clone removed); the checklist page
  "not found".
- **Next:** the founder's items and the exit test's question; then notifications (2.37–2.40), an invoices screen,
  the engines (2.41–2.44), the exit test.
- **Log:** `docs/build-log/2026-12-14.md`

### 2026-12-13 · Stage 2 · The founder's answers, faults P and Q, the hub console, the hub's standards (session 16)

- **Done:** the founder's answers recorded (0079: eighteen decisions confirmed, three tag reasons, the gifting
  tiers, the 71 px headline); fault batches P (the hub) and Q (`bff-ops` and the staff kit), every miss given a
  test; 2.09–2.16 ticked; the hub console `apps/web-ops` from the founder's design (2.17–2.21) and its container
  (2.50); the admin console's Hub standards page (0081) **built but not committed**; drafts for the founders in `docs/proposals/` (QC
  checklists for four crafts, the packing specification, reason codes, `notification.delivery` v1); a prompt for
  Claude Design for the story card. Stage 2 at 20 of 51. Worked without stopping while the founder slept.
- **Tests:** 1,201 unit committed (was 1,159); the committed journey runs the hub console: sign-in, bins, intake,
  inspection refused while the craft has no checklist, the queue, the piece by scanning, every page at 390 px, and
  its own sign-out. With the uncommitted standards page it goes on to a refused soft verdict, QC with a photograph,
  packing to the specification, the story card and the handover. Faults: P 54 (51 caught, 3 caught after tests), Q 62 (11
  caught, 50 after tests, Q15 shown equivalent). `ci` runs 103 and 104 green.
- **Decisions:** 0079 the founder's answers · 0080 the hub console as built (to be confirmed) · 0081 the hub's
  standards page (drafted, uncommitted, with the page). **Plan disagreements:** none.
- **Requests:** R-0033 (a damaged arrival's photograph), R-0034 (overriding a QC result); R-0031 updated with the
  founder's answer.
- **Problems:** D: full at the start (old fault clones removed); batch Q's first run named a missing package and
  "passed" (the harness now reports `NOTHING RAN`); the journey's end expected no cookie while the hub's session
  rightly remained; a strict-mode selector and the journey's 4-minute limit (now 7); the checklist page "not found".
- **Paused** at the founder's request, with the standards page's journey rerun still running.
- **Next:** finish and commit the standards page, faults R and S; the founder's session-17 items; then invoices,
  the ledger and payouts.
- **Log:** `docs/build-log/2026-12-13.md` (session 16)

### 2026-12-13 · Stages 1 and 2 · Search, the buyer site, logistics and the hub (session 15)

- **Done:** batch I's misses and 1.46–1.48, 1.51; 1.50 search; the buyer site from the founder's design (1.52–1.56,
  1.68, 1.70) and the containers (1.73); then stage 2: the calendar, batches, parcels, couriers' calls and tracking
  (2.01–2.05, 2.08). Built, not yet ticked: the hub and the story card (2.09–2.16), and the hub console's backend
  (half of 2.17). The founder asked for no stops (0069), so the session went on past 1.52; it ended at the
  founder's request before the hub's screens.
- **Tests:** 1,159 unit (was 1,106); new suites for Search, Logistics (56) and the hub (28); the journey goes on into
  the shop. Faults J to O: every miss has a test and was caught, or is shown equivalent (K29, O23). `ci` runs 91 to
  100 green.
- **Decisions:** 0068 search · 0069 the founder's word: build on from the design · 0070 the buyer site · 0071
  containers · 0072 the calendar · 0073 batches · 0074 parcels and couriers · 0075 the hub · 0076 the story card ·
  0077 `ci` time · 0078 the hub console's backend; all but 0069 to be confirmed. **Plan disagreements:** `ClusterCalendarChanged` cannot be published
  (R-0026); Piece is at the hub on its intake, not on `BatchArrived` (0073).
- **Requests:** R-0019 to R-0032.
- **Problems:** one push made with two local checks failing (an editor's ignored folder; both pass on the commit);
  the checklist page came and went; three faults survived through the test's own making.
- **Next:** fault batches P and Q, then the hub's screens (2.17–2.21) from the founder's design.
- **Log:** `docs/build-log/2026-12-13.md`

### 2026-12-11/12 · Stage 1 · Provenance, tags, notes, piece events, the catalogue; search begun (session 14)

- **Done:** 1.40–1.44 provenance (SVC-04), 1.37 tags, 1.38 ready reports and condition notes, 1.39 piece
  events, 1.45 and 1.49. Built and green in CI but not ticked until their missed faults have tests: 1.46–1.48,
  1.51 (the catalogue, SVC-05). 1.50 search begun, **not committed**. Stage 1 at 46 of 76. Worked without the
  founder at their request; paused at the founder's request.
- **Tests:** 1,106 unit (was 956); integration 50 more test cases (Provenance 22, Catalogue 14 new); the
  journey now runs through provenance and GI, a tag, a note, a ready report, a price and the catalogue.
  Faults: 160 planted in batches E–I; every miss in E–H got a test and was caught (E50 and G12 shown
  equivalent); batch I's I09, I18, I20, I21 and I33 wait. `ci` runs 80–84 and 87 green.
- **Decisions:** 0060 `PublicProfileChanged` v2 · 0061 GI codes · 0062 provenance as built · 0063 tags ·
  0064 ready reports and notes · 0065 piece events · 0066 hand prices under DM-18's `pricing.bands` v1 (with
  a question) · 0067 the catalogue; all to be confirmed. **Plan disagreements:** none.
- **Requests:** R-0018 (a ready report no device timed).
- **Problems:** the host's first step outran Jest's 5 s on a busy laptop (60 s now); SERIALIZABLE's retry hid
  DM-07's race path; Media's pictures of unknown pieces; a stale piece in the panel and a `bigint` price
  (found by the journey and a test); the checklist page "not found" after the account changed.
- **Next:** batch I's misses, then finish 1.50, then stop for the design (1.52).
- **Log:** `docs/build-log/2026-12-11.md` (session 14)

### 2026-12-11 · Stage 1 · `ci` in two jobs, 1.74 finished, 1.76 offline form, 1.36 pieces (session 13)

- **Done:** 1.74 (names on request 0042, field intake in the console 0043, signed agreements 0044), 1.76
  (the offline field form, 0055), 1.36 (pieces, `hold.rules` v1, 0041, 0056). `ci` split into two jobs
  (0045). Stage 1 at 36 of 76. Worked overnight without the founder, at their request; the three choices
  made then (0054–0056) were confirmed by the founder at the end.
- **Tests:** 956 unit (was 901), 403 integration (was 376). Faults: 91 planted, 84 caught at first, 5
  missed then caught after a test, 2 shown equivalent. The journey now captures online and with no signal, records an
  agreement and opens its scan, and creates a hub-held piece. `ci` runs 72, 73, 75, 76 green.
- **Decisions:** 0054 scan settings · 0055 offline form protection · 0056 how `hold.rules` is written
  (all three confirmed) · 0057 prices by hand under `pricing.bands` v1 · 0058 condition notes before the
  codes · 0059 labelled sample craft text. **Plan disagreements:** none.
- **Requests:** none new.
- **Problems:** Python wrote CRLF (fixed, helper writes LF); a stale-function `useCallback` (found by the
  journey); the service worker's cache needed `ignoreVary`; an editor tool's ignored folder fails local
  lint; one false "caught" in the harness (planted again properly).
- **Next:** provenance 1.40–1.44, then 1.37–1.39, then the catalogue and search 1.45–1.51; stop before 1.52.
- **Log:** `docs/build-log/2026-12-11.md` (session 13)

### 2026-12-07 · Stage 1 · The design system synced to Claude Design (session 12)

- **Done:** no checklist task (both lists hold the same 102 ticks). At the founder's request, `/design-sync`
  published `@kalakar/ui` (Button, Field, Select, Notice) with the admin console's compiled stylesheet to
  the private artifact "Kalakar"; 13 written examples graded good; the founder reviewed them.
- **Tests:** none changed. `lint`, `format:check`, `typecheck`, `manifest:check`, `boundaries`, `build`
  all pass with the sync's files; the artifact holds the build exactly (17 of 17 files).
- **Decisions:** none recorded (tool choices, in the log): sync now and again after the buyer site design;
  system font, not Inter; artifact page read-only.
- **Requests:** none.
- **Problems:** the converter found no components (types only under `exports`): named in the config.
  The previews would have failed lint and formatting: `.design-sync/**`, `.ds-sync/**` and `ds-bundle/**`
  added to ESLint's ignores, one line reformatted, three files resent.
- **Next:** unchanged: `ci` in two jobs (0045), then 1.74 and 1.36.
- **Log:** `docs/build-log/2026-12-07.md` (session 12)

### 2026-12-06 · Stage 1 · The artisan screens, in part (session 11)

- **Done:** no task finished. The founder's answers were all blank, so no decision was recorded; with
  the founder's go-ahead, built 1.74 without its three blocked parts: the console's Artisans section,
  two reads and coded refusals in Artisan, 16 bff-admin operations, the journey through it. 1.71 turned
  out to be begun already (session 9); the rest needs a server. Both checklists hold the same 102 ticks.
- **Tests:** 901 unit (was 841), 376 integration (was 375), the journey with Artisans; `ci` run 63 green
  on `1ccc3c3` (12 min 29 s of 15). Faults planted one at a time in a clone after a control: 39, 38
  caught at first; the miss got a test and was caught.
- **Decisions:** none during the work. Afterwards the founder answered the open questions: 0041
  `hold.rules` v1 by hand · 0042 names on request · 0043 field intake in the console · 0044 agreement
  scans · 0045 `ci` in two jobs · 0046 Next.js · 0047 watermark · 0048 real pictures before 2.51 · 0049
  AWS EC2 Mumbai · 0050 buyer session · 0051 the founder designs the frontends (log, section 9) · 0052
  everything locally first, deploy last · 0053 the offline form is 1.76 (log, section 10).
  **Plan disagreements:** 0052 moves the plan's deployment (1.65–1.67, 1.69, stage 4's launch) to the end.
- **Requests:** none new.
- **Problems:** Docker Desktop was stopped at the start; a script error that wrote nothing; disable
  comments for a lint plugin this repository does not have (removed before committing).
- **Next:** `ci` in two jobs (0045), then the rest of 1.74 and 1.36 pieces (0041–0044).
- **Log:** `docs/build-log/2026-12-06.md` (session 11)

- **2026-12-04 · Stage 1 · Media: intake, review, consent, events and screens:** 1.32–1.35, 1.75; decisions 0038–0040;
  109 faults planted (log `docs/build-log/2026-12-04.md`, session 10).
- **2026-12-04 · Stage 1 · Codex's work verified:** sessions 6–8 checked, sixteen findings fixed, faults planted;
  decisions 0032–0037 (log `docs/build-log/2026-12-04.md`, session 9).
- **2026-12-04 · Stage 1 · Media upload sessions built by Codex:** signed image upload URLs, receipt from quarantine,
  expiry (1.31; decision 0031) (log `docs/build-log/2026-12-04.md`, session 8).
- **2026-12-04 · Stage 1 · Artisan service built by Codex:** clusters, field intake, crafts, agreements, consent,
  payout rates, artisan events (1.24–1.30; decisions 0027–0030) (log `docs/build-log/2026-12-04.md`, session 7).
- **2026-12-04 · Stage 1 · Admin console built by Codex:** sign-in, staff and roles, approvals, audit, rights form
  (1.01, 1.04, 1.09, 1.20–1.23; decisions 0025, 0026) (log `docs/build-log/2026-12-04.md`, session 6).
- **2026-12-03 · Stage 1 started:** video request, privacy, permissions, vault, identity, audit (1.02, 1.03,
  1.06–1.08, 1.11, 1.13–1.16, 1.18, 1.19, 1.59; decisions 0021–0024; R-0006–R-0015) (log
  `docs/build-log/2026-12-03.md`, session 5).
- **2026-12-03 · Stage 0 finished:** GitHub connected, ten shared packages, gateway, seed host, exit
  tests, the DM-18 fix; 69 of 71 (decisions 0012–0020) (log `docs/build-log/2026-12-03.md`).
- **2026-11-28 · Stage 0:** data-model files copied byte for byte, bootstraps, every suite run, CI
  written (0.14–0.20, 0.26, 0.27; decisions 0010, 0011; R-0001–R-0005) (log `docs/build-log/2026-11-28.md`,
  session 3).
- **2026-11-28 · Stage 0:** questions answered (decisions 0001–0009), repository and tooling built
  (0.01, 0.03–0.09, 0.11, 0.13) (log `docs/build-log/2026-11-28.md`, session 2).
- **2026-11-28 · Before stage 0:** the two v2.0 FINAL business documents put in
  `kalakar-reference/04_business/`, the superseded ones removed, at the founder's request (log
  `docs/build-log/2026-11-28.md`).
- **2026-11-27 · Before stage 0:** reference analysed by script; the checklist made in both places, 276
  tasks (log `docs/build-log/2026-11-27.md`).
- **2026-11-27 · Before stage 0:** build materials set up: `kalakar-reference/`, this file, the plan updated
  for video and the story card.
