# CLAUDE.md — Kalakar e-commerce

**GitHub · 0150** · Swayam made the repository public for retries and
authorised normal 0012 pushes during this period. He alone controls
visibility. Check the active workflows before pushing or retrying.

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
  - https://claude.ai/artifact/6wHjXJnqHHRJAvuzx9wGrZ (made in session 21; the old page is gone), a page
    with clickable boxes. Its ticks are
    saved in the page's database, collection `ticks`, one document per task ID; list it with the
    artifacts tools (see Lessons).
  - **While Codex works (decision 0102), the Markdown file is the list that counts:** Codex cannot write
    the page. The next Claude session copies the file's ticks to the page.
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
2. **Never edit a schema or test file** (exceptions made by the founder: decision 0020, and decision
   0094, which lets Claude Code settle data-model requests by writing a **new version** of a data model
   beside the old, never overwriting a delivered file, each with its own decision). If the code needs
   something a schema lacks and no new version is being written, write it in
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
   DM-*_migration_*.js -text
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
7. **Commits and pushes** (0012 and 0150): after each finished task, when `pnpm lint`,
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

_Updated 25 December 2026 during session 30, Codex._

- **Founder review** · All 38 questions answered. Swayam chose B for offline artisan
  registration (question 37) and C for the other 37. See `docs/proposals/session-26-review.md`
  for the mapping, additions and remaining launch work. These answers do not activate policies
  or count as approvals in the console.

- **Checklist** · `BUILD_CHECKLIST.md` is authoritative (0102). The online page is unchanged. The handover tags
  `checkpoint/session-23-start` and `handover/codex-2026-12-18` remain on GitHub.
- **Stage 3** · 30 of 33. Stage 2 has 40 of 51, stage 1 has 64 of 76 and stage 0 has 69 of 71.
  Stage 4 has 7 of 20. **210 of 282** in all. The real Razorpay adapter (3.14) and real paid order (3.30) wait for deployment.
  Demonstrations remain open (1.72, 2.49, 3.33).
- **Gifting (1.57)** · Synthetic only. Use invented details with an `@example.test` address
  on /gifting. A successful submission has a receipt. No email, quote, staff owner or real
  notice. Swayam confirmed vault protection for contact details, company names and messages,
  a unique reference per enquiry and duplicate prevention on retries. Advertise a minimum of
  25 gifts and allow smaller enquiries for manual review without promising price or fulfilment.
  Real intake awaits legal review, retention, withdrawal and staff access rules (0113–0114).
- **Identity (1.17)** · ArtisanVerified v2 supplies the nullable user reference. Field intake
  still creates no login. Only a linked active artisan gets ARTISAN. A later verified link
  needs a fresh event (0115). R-0015 answered. Swayam confirmed this approach and requested
  email invitations for artisan-only account creation (0142). Pending under L.02. Resolve
  R-0045 to bind the invitation to the verified profile. Keep staff invitations separate.
- **Stage 4** · Swayam confirmed a general traffic limit and stricter limits for authentication
  and gifting enquiries. Set production limits before deployment (0116). Swayam confirmed browser
  protections tailored to the gateway, shop and staff consoles, including camera access for the
  hub scanner and HTTPS at deployment (0117). Swayam confirmed daily random checks of up to
  1,000 product histories and full checks on quarterly restores (0118). The daily check runs at 03:45 India time.
  Follow `docs/runbooks/provenance-verification.md` for each full restore. Swayam confirmed
  minute-by-minute traffic, timing and failure summaries with grouped errors and redacted logs
  (0119). Choose log retention and an alert destination at deployment. Swayam confirmed independent,
  read-only checks of the previous day's audit records with critical alerts on failure (0120).
  SVC-18 runs the check at 03:15 India time. Swayam confirmed separate, locked storage
  and regular checks for daily audit evidence. The 02:15 seal and
  weekly conditional-write check (0121) were exercised only with disposable MinIO.
  No permanent storage lock or retention period was configured on the laptop.
  Swayam confirmed encrypted nightly PostgreSQL backups with point-in-time recovery (0122).
  Swayam also confirmed automated nightly encryption and completeness checks for backups of
  all five MongoDB databases (0123).
  Follow `docs/runbooks/backups.md` at deployment. Timers are off on this machine. No
  off-site copy or deployment restore claimed. Swayam confirmed a read-only business dashboard
  for authorised staff (0124). It covers the previous India month's sales, orders, returns,
  dispatch times and artisan performance, plus current corporate enquiries, payouts due and
  active order and payout exceptions.
  Maker reliability and corporate intake remain sample only. No staff account is needed for
  the isolated tests. Swayam manages both development accounts (0105).
  Swayam confirmed read-only monitoring of failed payments, gateway errors, delayed or
  stuck updates and errors handling incoming courier notifications (0125).
  Swayam confirmed a read-only health dashboard covering website health, trial balance,
  product history, database checks, backups and recovery tests (0126). Development has
  no production evidence. Swayam confirmed isolated point-in-time recovery tests with
  synthetic PostgreSQL data (0128). The deployment recovery drill remains open.
- **Media** · DM-15 1.2 is in the repository (0144). 1.60 passed both CI 175
  jobs and both model clocks on run 19 at `2f7904e`.
  Existing 1.1 files and search templates are unchanged.
  The development Atlas database has not been upgraded. Read `docs/runbooks/media-1.2.md`
  before any upgrade. No real video rules are in force. 0145 adds a multipart
  path for synthetic data on the isolated test host. 0146 adds a private
  FFmpeg worker on that host. 0147 includes recordings in the private
  review queue and handles staff and vault withdrawal. 0148 adds buyer
  playback on the maker, product and verification pages in isolation.
  Seed catalogue 20 and
  the new audit actions before restarting a rebuilt stack. The development
  laptop is unchanged. No real uploads. Keep 1.61–1.64 and 4.17 open.
  Swayam authorised read-only inventories (0127). R-0044 now has a durable evidence
  model. Keep 2.51 disconnected until principal locking, writer draining, actual
  deletion, replication, CDN checks and recovery are verified. No event claim.
- **Console designs** · Swayam confirmed 0129 and updated 0051 with 0143. Check each brief
  and design ZIP under `docs/design`, including tabs and embedded states. Design missing
  views from the same console's patterns. See `docs/design/supplement/README.md` for the
  six static previews and the coverage review. Admin returns are under Orders. Hub returns
  follow Exceptions and Shipments. These layouts still need application integration.
- **Provenance** · 0149 adds staff lookup by verification code, the
  oldest-first chain, break position and a separate GI register. Reviewers
  can see the current decision per registration and piece. They still
  cannot verify or refuse their own claim. Missing and altered entries
  block new claims and verification. No real GI code was added.
- **Admin design** · 0129 covers access, navigation, device display choices, shared
  controls, Monitoring and Overview counts. Swayam confirmed separate test and real returns
  in both dashboards and backend checks for requests, decisions and hub receipts (0130).
  Swayam confirmed expiry warnings, mandatory rejection reasons and personal details
  hidden until an authorised person chooses to reveal them (0131). Two-person approval remains required.
  Swayam confirmed staff ID search, status filters, permission levels, invitations,
  suspension and protected personal details (0132). Swayam confirmed read-only audit
  searches, India date and action filters on loaded records, and before-and-after
  values where available (0133). Swayam confirmed a dedicated rights dashboard with
  deadline tracking, overdue warnings, recorded outcomes and second-person approval
  for deletion (0134). Swayam confirmed upload tracking, private expiring previews, consent
  checks, separate reviewers, rejection reasons and retries limited to status checks (0135).
  Swayam confirmed protected artisan contacts and agreements, consent and rate records,
  and a reviewer separate from the person who conducted the visit (0136). Swayam chose
  offline capture with manual upload later (0137, Option B). Existing safeguards under 0055
  remain in place. Swayam confirmed individual piece records with condition notes, separate
  sale and location fields, manual holds, verification tags and controlled reprints (0138).
  More work remains on other pages and Overview.
  Keep the design zip in `docs/design/admin-console` as the reference.
- **Availability and reliability** · Sample estimates on product pages (0106). SVC-08 pins each
  synthetic assessment to its rule. Production refuses the fixture. Swayam chose monthly scoring
  based on on-time dispatch, quality checks and response time. The sample DM-05 metric (0107)
  uses the previous complete India month, first QC, receipt versus promised dispatch, and maker
  confirmation since payment. These are synthetic proxies. The on-time measure includes transit.
  Swayam confirmed the confidence approach and wants artisans to mark their own pieces Available
  or Not available on the website (0141). The artisan website is still pending under L.02.
- **Stage 2 exit** · The browser journey follows paid village stock through a batch, intake, QC, packing,
  dispatch and delivery, then exercises two distinct test identities for payout and proves the books
  (0108). Only the test ledger advances seven days. 2.46 awaits the accountant and 2.48 a WhatsApp provider.
  The same journey runs the late capture and QC refund drills (0104). See `docs/runbooks/drills.md`.
- **Returns** · The buyer asks, admin decides with reasons, the hub inspects (0100, 0103). Confirmed
  damage still pays the maker. A returned piece's refund waits for its credit note. Swayam confirmed
  optional Home and Office labels for saved addresses, a required return reason and an optional
  explanation. Only synthetic orders may have notes pending legal review. A decision discards access to the note.
- **Privacy** · Swayam confirmed automatic extensions of the buyer’s operational retention deadline
  when an order closes and a later deadline applies (0110). The duration awaits legal review.
  Affected deletion requests need fresh assessment and approval. A later order cannot revive the per-return note key.
- **Data models** · DM-04 1.3 (0098), DM-01 1.3 (0101) and DM-12 1.3 (0109). The last has sources under
  `docs/data-model/versions/DM-12`, 239 original probes and 15 new ones. DM-13 1.2 (0113)
  adds 27 to the original 385. DM-15 1.2 (0144) adds 222 to 304 for 526.
  There are 52 manifest copies. See `docs/data-model/versions/DM-15` for the new originals.
  See the request register for R-0001–R-0004 and R-0006–R-0045, including answered requests. The partition work (0016)
  is due before 1 September 2027, including the five databases without a processed-event month function.
- **Checklist page** · https://claude.ai/artifact/6wHjXJnqHHRJAvuzx9wGrZ (slug
  `30122b46-be63-460a-b8ea-143f860a6be6`, public), made from `BUILD_CHECKLIST.md` by `D:\Kalakar-temp\checklist\gen.py`.
- **Versions** · as in session 20 (Node 26.13.1, pnpm 12.23.0, TypeScript 6.0.3, Next.js 16.5.1, PostgreSQL
  16.16, MongoDB 8.0.38 in containers, 8.0.40 on Atlas), zod 4.6.7 in Payment.
- **Repository** · `Project-Kalakar/kalakar`, branch `main`. Public at the last check (0150). Both GitHub jobs passed for
  3.05 (138, `ee91695`), 3.22 (139, `dc0f89f`) and 2.45/2.47 (140, `cb234f7`).
  Both jobs passed on 143 (`b79e501`), 144 (`45fcaa8`), 145 (`631c5db`), 146 (`4ab3bdb`),
  147 (`f617dc4`), 148 (`c2de751`), 149 (`c7e20a6`), 150 (`29a98e5`)
  and 151 (`0b6f26f`). Data models 13–15 passed both clocks. GitHub refused to start
  the first attempt of both jobs on CI 152–179 and both clocks on data models 16–19 for account billing
  or a spending limit. Both jobs on model retries 16–19 passed. CI 179 ran
  and exposed the FFmpeg discrepancy fixed under 0151. **1.61–1.64, 4.02, 4.12, 4.13 and 4.14 stay open.** Billing belongs to
  Swayam (0012). See the session 25–28 logs for local evidence.
- **Laptop** · Docker Desktop on WSL 2. Scratch belongs under `D:\Kalakar-temp`. 18.87 GiB free on D: at the start of session 27.
  Check clone `D:\Kalakar-temp\s18\repo` and
  fault clone `D:\Kalakar-temp\faults-s14\repo`. Never prune Docker data or delete historical volumes.
  Use standard builds by default. Only for local disk emergencies, reuse verified development images
  with unchanged dependencies and build configuration (0111). Releases always require clean builds.
  At the last refresh the host and admin console ran `bc7a8fd`, buyer and ops `29a98e5`.
  Swayam asked to stop servers during the review. Docker Desktop can restart
  the stack on startup. Check it and stop only Kalakar's services when idle.
  All 319 historical volume records matched. DM-13 1.2 applied and
  standard reference data seeded. 30 readiness checks passed. When running, the shop is at
  http://127.0.0.1:3100/gifting and the staff sites are on 3200 and 3300.
  No staff account or approval was made on this stack.
- **Access** · Swayam alone sets up the laptop accounts and approves with two distinct logins
  (0105, `docs/runbooks/accounts-on-the-laptop.md`). No staff setup or approval by an agent.
- **Next, in this order**
  1. Check D: free space first and confirm Docker Desktop’s actual data folder before builds.
     Verify repository visibility and check the existing retry queues (0150).
     Local main can be ahead of origin. Preserve every local commit and edit.
     Check both jobs of the latest `ci` on main and both clocks on the latest data-model run.
  2. Session 28 reached CI 179 at `c094577`, 178 at `36b77bf`, 177 at `75b17c5` and 176 at `14c916c`.
     Both jobs in each run were blocked before
     the first step. Session 27 at `2f7904e` was blocked on CI 175 and models 19. Check the
     application pushes as well. CI 175 and models 19 passed on retry for 1.60.
     CI 174 at `0ed55b9` and the handover at `ca00fe9` were blocked like earlier runs.
     Check the existing retry queues before retrying any more blocked runs.
     Both CI 152 jobs passed for 4.08 (`ecf86fd`).
     Both CI 154 jobs passed for 4.01 (`beda4dc`).
     CI 155 (`97bfd47`, 4.02) and
     156 (`ffd40ab`, 4.12), 158 (`9edd4d4`, 4.13) and 159 (`fc80f43`, 4.14) need
     both jobs green before ticking. Model retries 16–19 passed both clocks.
     Never change spending, access or repository settings.
  3. Read 0144–0148 and the Media runbook. CI 179 retried. Its first job
     passed. Ubuntu FFmpeg 6.1.1 emits an encoder tag on the synthetic
     master even after deleting the tag. See 0151 for the fix. Check
     its run on Ubuntu. Keep the metadata rejection.
     Session 28 covers admin multipart intake through buyer playback
     with disposable data. Keep production closed and 2.51 disconnected.
     No real rule, uploads or Atlas upgrade.
  4. Continue admin Catalogue, then Settings under 0129 and 0143. Use all
     three briefs, archives and the supplement as relevant. Continue independently
     while external checks wait. Preserve 0115, 0141, 0142, L.02 and R-0045.
     Swayam chose finished pieces and manually reviewed custom enquiries (0139).
     Defer ENG-06. Use manual bank verification first (0140). Stage 5 still needs
     the accountant's input on recording, reconciliation and tax treatment.
  5. The two laptop accounts, approval of draft standards and manual drills are Swayam's own steps.
     Continue independent work while these wait.

---

## Open questions for the founder

The remaining items need Swayam, operations, the accountant or the lawyer.

| Raised | Question | Needed by |
|---|---|---|
| 25 Dec 2026 | Real video resolution, duration, size and detector version require a two-person media rule. Counsel to confirm the scope of likeness and voice permissions and codec licensing (0144) | Before enabling video |
| 24 Dec 2026 | Swayam and the accountant to confirm how to book, reconcile and treat corporate advances for tax under the manual verification workflow (0140, 5.07) | Before stage 5 |
| 25 Dec 2026 | Swayam controls restoration of private visibility. Check the Actions allowance on returning to private (0150) | After GitHub verification |
| 21 Dec 2026 | Confirm custody of recovery keys, independent off-site destination, retention and restore evidence with operations. Confirm the business measures and maker criteria before using real data (0122–0124) | Before deployment |
| 21 Dec 2026 | Set retention for the locked audit evidence with counsel, including time for disposal. Choose durable log retention and an alarm destination | Before deployment |
| 21 Dec 2026 | Counsel and operations to settle English and Hindi gifting notices, retention including abandoned attempts, withdrawal and authorised reply access | Before accepting real enquiries |
| 18 Dec 2026 | Swayam, on the laptop's stack (0105): their own account and the second approver's (`docs/runbooks/accounts-on-the-laptop.md`), then **in the console** the drafts approved in words (QC checklists, packing specification, reason codes, `notification.delivery` v1): one account writes and the other approves. None is in force there yet (0102) | Before any piece is inspected or packed on the stack |
| 18 Dec 2026 | Founder: who holds the second founder account in **production**, where the two-person rules need two different real people (0105) | Before launch |
| 18 Dec 2026 | Founders: the real `availability.confidence` weights, including what a maker with no record yet scores (DM-11 §13 item 1); also confirm real measures of timeliness, QC and response before using reliability outside synthetic data (0106, 0107) | Before launch |
| 17 Dec 2026 | Founder: change the Atlas password and the Google client secret before launch (both were pasted into the chat; not yet changed, 0102); Atlas network access is open to anywhere (kept, 0094) | Before launch |
| 3 Dec 2026 | Accountant: GST rate per HSN code (2.22); the invoice number form (R-0035); two rates on one order (R-0037); the GST state code list in `apps/web-buyer/src/lib/states.ts` (0096); **whether `OrderDelivered` may carry tax `'0'` until then** (0099) | Before the first real invoice |
| 3 Dec 2026 | Lawyer: consent notices (English, Hindi), privacy notice, days to answer a rights request; the artisan agreement in each language; how long a scan is kept and what an erasure does to it; a rejected applicant's retention; the HEVC licence; whether a buyer's own read of their name and addresses needs anything more than their sign-in (0101); whether real return notes may be collected and the retention limits on pending notes, sealed messages and backups (0109) | Before launch (0094) |
| 17 Dec 2026 | At the end (0094): Razorpay (its account, keys, webhook secret; then 3.14), the shipping aggregator and its rate cards, WhatsApp, SMS; AWS (KMS, Secrets Manager, EC2, S3, SES) and the domain at deploy | Deploy |
| 13 Dec 2026 | Swayam to compare the buyer site and both consoles with the prototypes (1.72, stage 2). Missing screen designs follow 0143 | Before stages 1 and 2 are called done |
| 13 Dec 2026 | Founder: a design for the printed story card | Before the first real parcel |
| 11 Dec 2026 | Operations: the real condition-note reason codes; the founder: the real craft texts, the pricing bands' figures | Before launch |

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
| 0051 | 6 Dec 2026 | Follow Swayam's designs. Decision 0143 updates how to handle missing views | `docs/decisions/0051-the-founder-designs-the-frontends.md` |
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
| 0094 | 17 Dec 2026 | The founder's answers: a fully working site; Claude Code makes and records the building choices; stand-ins until the end; real Google now; 0084–0093 accepted; new data-model versions allowed | `docs/decisions/0094-the-founders-answers-session-21.md` |
| 0095 | 17 Dec 2026 | Atlas in development: the schemas applied unchanged through a preamble, one login; links a browser opens; local storage and e-mail on MinIO | `docs/decisions/0095-atlas-and-local-storage-in-development.md` |
| 0096 | 17 Dec 2026 | The buyer's shop: the BFF's shop routes, Order's quote, the bag, checkout and account pages, a stand-in pincode master | `docs/decisions/0096-the-buyers-shop-pages.md` |
| 0097 | 17 Dec 2026 | Payment against a Razorpay stand-in: one intent an order, the signed webhook and its dedup, refunds, settlements, SVC-08's late capture, ENG-01's saga (confirmed, 0102) | `docs/decisions/0097-payment-against-a-razorpay-stand-in.md` |
| 0098 | 17 Dec 2026 | DM-04 revision 1.3: a refund of money taken before any invoice (confirmed, 0102) | `docs/decisions/0098-dm-04-v1-3-refunds-before-an-invoice.md` |
| 0099 | 17 Dec 2026 | Shipments, delivery and closing, ENG-01 piece by piece and the QC refund, a stand-in courier, the ledger's postings (confirmed, 0102) | `docs/decisions/0099-shipments-delivery-and-the-stand-in-courier.md` |
| 0100 | 17 Dec 2026 | Returns: the buyer's request in seven days, a person's decision, the hub's inspection; the design's two claims worded as DM-12 decides them (confirmed, 0102) | `docs/decisions/0100-returns.md` |
| 0101 | 17 Dec 2026 | The buyer's own name and addresses: DM-01 revision 1.3 (`subject_self`), the vault's `readOwn`, Google's profile name, SVC-09's address grant widened (confirmed, 0102) | `docs/decisions/0101-the-buyers-own-name-and-addresses.md` |
| 0102 | 18 Dec 2026 | The founder's answers: 0097–0101 confirmed; returns as DM-12 decides; the apology credit a person's; labelled weights for 3.05; the handover to Codex (tags, `AGENTS.md`, the file's ticks count); the drafts approved in words, not yet in a console | `docs/decisions/0102-the-founders-answers-session-23.md` |
| 0103 | 18 Dec 2026 | Manual return decisions with reasons, followed by physical inspection at the hub. Workflow confirmed by Swayam on 24 Dec 2026 | `docs/decisions/0103-staff-screens-for-returns.md` |
| 0104 | 18 Dec 2026 | Automated and manual drills for late payments and refunds after failed quality checks. Confirmed by Swayam on 24 Dec 2026 | `docs/decisions/0104-the-drills-and-the-banks-later-word.md` |
| 0105 | 18 Dec 2026 | In development Swayam alone makes the accounts and approves, with two accounts (their own SUPER_ADMIN and a second FOUNDER); no two-person rule weakened; production's second approver an open question | `docs/decisions/0105-one-founder-approves-in-development.md` |
| 0106 | 19 Dec 2026 | Swayam confirmed the three availability factors and confidence levels. Live scoring remains open | `docs/decisions/0106-synthetic-availability-confidence.md` |
| 0107 | 19 Dec 2026 | Swayam confirmed automatic monthly scoring for on-time dispatch, quality checks and order response time. Live formula remains open | `docs/decisions/0107-synthetic-monthly-reliability.md` |
| 0108 | 19 Dec 2026 | Swayam confirmed simulated time for payout tests. The record also covers paid village manifests | `docs/decisions/0108-journey-business-time.md` |
| 0109 | 19 Dec 2026 | Swayam confirmed optional address labels and optional explanations alongside required return reasons. Real notes await legal review | `docs/decisions/0109-order-address-label-and-return-note.md` |
| 0110 | 19 Dec 2026 | Swayam confirmed automatic retention updates at order closure and fresh review of affected deletion requests | `docs/decisions/0110-order-closure-retention.md` |
| 0111 | 19 Dec 2026 | Swayam confirmed full builds by default and verified reuse only for local disk emergencies | `docs/decisions/0111-development-image-rebuild.md` |
| 0112 | 21 Dec 2026 | Swayam confirmed automatic cleanup of each run's own temporary test resources while preserving reports and logs | `docs/decisions/0112-disposable-test-storage.md` |
| 0113 | 21 Dec 2026 | Swayam confirmed protected enquiry storage, restricted access, unique references and duplicate prevention on retries | `docs/decisions/0113-gifting-enquiry-storage.md` |
| 0114 | 21 Dec 2026 | Swayam confirmed the advertised 25-gift minimum, manual review of smaller enquiries and a receipt without price or fulfilment commitments | `docs/decisions/0114-sample-gifting-form.md` |
| 0115 | 21 Dec 2026 | Swayam confirmed ARTISAN access for explicitly linked, verified accounts | `docs/decisions/0115-verified-artisan-account.md` |
| 0116 | 21 Dec 2026 | Swayam confirmed stricter traffic limits for authentication and gifting enquiries. Production values remain open | `docs/decisions/0116-gateway-rate-limits.md` |
| 0117 | 21 Dec 2026 | Swayam confirmed browser security tailored to the gateway, shop and staff consoles | `docs/decisions/0117-http-security-headers.md` |
| 0118 | 21 Dec 2026 | Swayam confirmed daily product history samples and full checks on quarterly backup restores | `docs/decisions/0118-provenance-verification.md` |
| 0119 | 21 Dec 2026 | Swayam confirmed minute-by-minute performance monitoring, redacted logs and grouped error tracking | `docs/decisions/0119-host-observability.md` |
| 0120 | 21 Dec 2026 | Swayam confirmed independent daily audit verification with read-only access and critical alerts on failure | `docs/decisions/0120-independent-audit-verification.md` |
| 0121 | 21 Dec 2026 | Swayam confirmed locked daily audit evidence and regular checks. Retention awaits legal review | `docs/decisions/0121-locked-audit-anchors.md` |
| 0122 | 21 Dec 2026 | Swayam confirmed automatic encrypted nightly PostgreSQL backups with point-in-time recovery | `docs/decisions/0122-nightly-postgres-backups.md` |
| 0123 | 21 Dec 2026 | Swayam confirmed automatic encrypted nightly backups of all five MongoDB databases with completeness checks | `docs/decisions/0123-nightly-mongo-backups.md` |
| 0124 | 21 Dec 2026 | Swayam confirmed the scope of the read-only business dashboard for authorised staff | `docs/decisions/0124-business-monitoring.md` |
| 0125 | 24 Dec 2026 | Swayam confirmed monitoring of payment failures, gateway errors, delayed or stuck updates and courier notification errors | `docs/decisions/0125-event-and-payment-monitoring.md` |
| 0126 | 24 Dec 2026 | Swayam confirmed daily health checks, backup status and recovery test records on the read-only dashboard | `docs/decisions/0126-recovery-and-daily-checks.md` |
| 0127 | 24 Dec 2026 | Swayam confirmed checking all image versions across both regions before erasure and stopping on uncertainty | `docs/decisions/0127-media-version-inventory.md` |
| 0128 | 24 Dec 2026 | Swayam confirmed isolated PostgreSQL backup restores with point-in-time verification | `docs/decisions/0128-synthetic-wal-replay.md` |
| 0129 | 24 Dec 2026 | Swayam confirmed responsive admin navigation, themes, density and personalised summaries | `docs/decisions/0129-admin-access-and-navigation.md` |
| 0130 | 24 Dec 2026 | Swayam confirmed separation of test and real returns in the dashboard and backend | `docs/decisions/0130-return-sample-boundary.md` |
| 0131 | 24 Dec 2026 | Swayam confirmed expiry warnings, required rejection reasons and controlled access to hidden personal details | `docs/decisions/0131-approval-desk-and-reveal.md` |
| 0132 | 24 Dec 2026 | Swayam confirmed staff account management, permission levels, invitations, suspension and privacy controls | `docs/decisions/0132-staff-and-roles.md` |
| 0133 | 24 Dec 2026 | Swayam confirmed read-only audit searches, date and action filters, and before-and-after details | `docs/decisions/0133-audit-record-filters.md` |
| 0134 | 24 Dec 2026 | Swayam confirmed the rights dashboard, deadline tracking, recorded outcomes and second-person approval for deletion | `docs/decisions/0134-rights-request-queue.md` |
| 0135 | 24 Dec 2026 | Swayam confirmed private picture review, consent checks, upload tracking and status retries | `docs/decisions/0135-picture-review-and-upload-progress.md` |
| 0136 | 24 Dec 2026 | Swayam confirmed protected artisan records and independent review after field visits | `docs/decisions/0136-artisan-visits-and-records.md` |
| 0137 | 24 Dec 2026 | Swayam chose Option B. Save artisan applications offline and upload manually when connected | `docs/decisions/0137-offline-visit-queue.md` |
| 0138 | 24 Dec 2026 | Swayam confirmed individual piece records, condition notes, sale status, location, manual holds and controlled tag reprints | `docs/decisions/0138-piece-register-and-tag-record.md` |
| 0139 | 24 Dec 2026 | Swayam chose ready-made pieces and manual review of custom corporate enquiries. Defer ENG-06 | `docs/decisions/0139-corporate-sourcing.md` |
| 0140 | 24 Dec 2026 | Swayam chose manual bank verification, complete transaction history and duplicate prevention. Automate later | `docs/decisions/0140-corporate-bank-transfer-advances.md` |
| 0141 | 24 Dec 2026 | Swayam wants artisans to mark their own pieces Available or Not available on the website (L.02). Implementation details to be confirmed | `docs/decisions/0141-artisan-availability-on-the-website.md` |
| 0142 | 24 Dec 2026 | Swayam requested email invitations for artisan account creation with ARTISAN permissions only. Implementation details to be confirmed (L.02, R-0045) | `docs/decisions/0142-artisan-email-invitations.md` |
| 0143 | 25 Dec 2026 | Swayam directed us to use all three design handoffs and fill missing screens from the corresponding console's patterns | `docs/decisions/0143-console-design-coverage.md` |
| 0144 | 25 Dec 2026 | DM-15 1.2 video evidence, event compatibility, fencing and resumable inventories (to be confirmed) | `docs/decisions/0144-dm-15-video-and-erasure.md` |
| 0145 | 25 Dec 2026 | Admin multipart video transfers on the isolated test host (to be confirmed) | `docs/decisions/0145-admin-video-transfer.md` |
| 0146 | 25 Dec 2026 | Private single-host video processing in tests (to be confirmed) | `docs/decisions/0146-video-processing.md` |
| 0147 | 25 Dec 2026 | Second-person video review and withdrawal in isolation (to be confirmed) | `docs/decisions/0147-video-review.md` |
| 0148 | 25 Dec 2026 | Buyer video playback and partial reads in isolation (to be confirmed) | `docs/decisions/0148-video-playback.md` |
| 0149 | 25 Dec 2026 | Staff provenance lookup, verification and GI decisions (to be confirmed) | `docs/decisions/0149-provenance-and-gi.md` |
| 0150 | 25 Dec 2026 | Swayam authorised normal pushes during temporary public visibility and requested GitHub retries | `docs/decisions/0150-github-retries.md` |
| 0151 | 25 Dec 2026 | Strip FFmpeg encoder labels without changing the video packets (to be confirmed) | `docs/decisions/0151-video-encoder-tags.md` |

## Lessons and gotchas

- **Buyer playback** · The Media intake integration suite inventories all
  storage methods, including range. Keep its version and private path
  checks. A test policy can put picture and video upload forms together.
  Scope repeated labels such as Piece ID to the intended form.
- **Multipart video** · A restart can find a completed quarantine object
  without a Mongo receipt. Check the exact size and type, expiry, owner,
  fence and current consent again. Check the receipt on retry. Never
  create a fresh asset for that transfer. Test the signed length with
  a wrong-sized PUT. Never log an upload URL.

- **DM-15** · Use `apply` for an empty database. For disposable behavioural checks,
  run `base` then `suite`. The 3.6 shell reloads 0001 for Search before the 4.4 shell
  upgrades the populated model. Keep both summaries distinct. The legacy shell reads
  int32 as JS numbers. Reapply NumberInt when reinserting BSON fixtures.
- **Inventory tests** · Omit a required file in both regions as well as one. Alter a
  delete marker alone to prove the comparison detects it without help from duplicates.

- **Switching records.** Unmount a previous person's details immediately on changing
  the record or cluster. Ignore late responses. Exercise an interrupted read and
  an out-of-order response, including after opening another contact (0136).
- **Offline visits.** Preserve an unreadable queue. Check for a change in preparation
  during sealing as well as before it. If a send stops midway, the entries already
  acknowledged and the ones waiting to retry must be visible separately (0137).
- **Print retries.** Keep an ID until the operation's outcome is known. Block another
  submission while the next live tag is loading. Test both a lost response and a
  delayed refresh (0138).

- When two totals could be swapped, give them different counts in the fixture.
  To test a dialog staying closed on resize, watch for focus returning to it.
  A final visibility check misses a brief reopening (BN).

- **The clock can stand still.** A scheduled run can finish at the timestamp of a
  preceding success. Share the actual run's outcome with every caller joining it.
  Test failure immediately after success on a frozen clock. Keep the success time
  for reporting only (0126).
- **Recovery evidence.** Never use a local test's success as the deployment date in
  Monitoring. The recovery record comes from independent operations. Keep the key off
  the application host and watch for rollback separately (0126).

- **A local test restore is not a deployment drill.** Run `bash infra/scripts/test-backups.sh`
  on disposable servers. Keep real backup material off this stack. To run one Jest file, use
  the package's Jest invocation with `--runTestsByPath`. Adding a pattern to a script already
  selecting a test folder can match the whole folder.

- **The Actions runner can refuse a job before checkout.** Check both jobs’ annotations.
  A payment or spending-limit refusal needs Swayam. Do not change billing, make this
  repository public or tick a task based only on local tests.
- **Disposable setup can fail before returning a handle.** Track the resources actually
  opened. Close them even on partial setup and keep the first error visible. When changing
  the Python verifier, test it against a day with records and a day without records, in
  addition to the delivered data-model checks. The host image needs its Python pin.
- **No Docker sweeps.** The old suite servers could leave image-declared anonymous volumes.
  Mask those paths with tmpfs, use automatic removal, verify random run ownership and remove
  by full ID with `docker rm -fv`. Check image volume declarations on upgrades. Testcontainers
  needs its session reaper. For manual MongoDB commands see 0112. Keep each live run's output
  directory separate. Never reuse a test owner across runs. The Docker data disk is on D:.
  The session 25 inventories matched all 319 pre-existing volumes after both clocks and
  repeated intentional failures. The evidence is in `docs/build-log/2026-12-21.md`.

- **A village quote needs a departure** before even an unsupported pincode can be distinguished
  from a failed computation. Run `logistics-calendar` before the journey's first delivery check.
  Keep the second, hub-held piece as the direct-drop path.
- **The disposable payout clock** is injected only into Ledger. The scheduler clock cannot change
  eligibility there. Leave wall time alone for sessions, TOTP, links and the browser.
- **DM-12 checks its own metadata**. A new constraint name ending in `_key` looks generated.
  N08 counts exactly eight always-on guards. Extend the return guard in the new migration, retaining
  every previous check. A fresh bootstrap already applies the migration. On an existing volume
  check for the columns first and apply the upgrade once before starting the new host.
- **Shared test fixtures** can affect earlier invariants. Keep the Artisan verification that expects
  a single event first. Isolate the Availability sequence overflow before any more outbox writes.
- **DM-07 assertion 56** uses two separately generated references to form one invalid example.
  An occasional valid result is possible. Keep the failing report, rerun unchanged and see R-0043.
- **Note redaction** removes a whole field. Test embedded email masking on a separate diagnostic.
  Order’s new message grant is seeded once. A changed grant must be refused on reseeding.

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
- **Rate limits (4.05)** are per seed host. All three gateway settings must be explicit for
  production. The shop may share one proxy address for multiple visitors. Do not trust arbitrary
  forwarding headers. See 0116 before configuring the public proxy.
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
- **The checklist page** (session 21): tools `mcp__claude-artifacts__*` (`db_list`, `db_write`,
  `publish_files`), slug `30122b46-be63-460a-b8ea-143f860a6be6`. Ticks are documents in collection `ticks`,
  id = task ID, `{ "done": true, "at": "<ISO time>" }`; list them first (`db_list`, up to 1000 a page), in
  case the founder ticked or unticked some (`done: false`). A new task: add it to `BUILD_CHECKLIST.md`,
  regenerate with `D:\Kalakar-temp\checklist\gen.py`, copy the page to the session's scratchpad, and
  `publish_files` it to the same slug. If the page is ever "not found", tick the Markdown list and sync later.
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

- **Atlas:** `bash infra/scripts/atlas-apply.sh check` counts each database's collections; `apply DM-nn` runs a
  schema unchanged after `infra/atlas/schema-preamble.js` and refuses a database that is not empty. The
  4.4 shell reaches Atlas by `mongodb+srv` with TLS. Every MongoDB service's URI in `.env` is the founder's
  login (0094); the containers still test the data models' own users.
- **Signed links and compose:** the host reaches MinIO as `minio:9000`, a browser as `127.0.0.1:9000`;
  `MEDIA_S3_LINK_ENDPOINT` and `ARTISAN_S3_LINK_ENDPOINT` sign links with the second (development only).
- **`publish_files` attaches only the session's own folders** (the scratchpad, the working folder): copy a
  page from `D:\Kalakar-temp` to the scratchpad first.
- **The checklist page is public** (its read mode was `public` in session 22): every `db_write` to it needs
  `shared_live: "public"`.
- **The checklist page's ticks** are written with `db_write` (50 ops a call); regenerate the page with
  `gen.py <BUILD_CHECKLIST.md> <out.html> template.html` when a task is added, then publish to the same slug.
- **A package without zod** types a wire form by what it does (`safeParse`), as `bff-buyer/src/shop.ts`.
- **The journey delivers events itself** (`app.host.runJob('outbox-relay')`): a piece reaches SVC-08 in two
  hops (Catalogue's `ListingPublished` → Piece lists it → `PieceListed` → the mirror), so run the relay
  before a step that needs the mirror, or the hold is refused as "not available".
- **A piece in one's own bag is "reserved" to the public page:** only the browser (the bag) tells the two
  apart (`components/buy-area.tsx`).
- **The development stack after a code change:** `docker compose --env-file .env -f infra/compose/compose.yaml
  --profile host --profile web build`, then `run --rm host-seed node dist/main.js --seed`, then `up -d --wait`.

- **A new data-model version (0094):** write `DM-nn_migration_vX_Y.sql` and `DM-nn_vX_Y_behavioural_tests.sql`
  beside the delivered files, copy them byte for byte as `000N_dm-nn_migration_vX_Y.sql` (migrations) and
  into the tests folder, add both to `MANIFEST.md` and raise the total in `read-suite-results.mjs`. Bootstrap
  applies the schema then each `000N_dm-nn_migration_*.sql`; `run-suites.sh` runs the delivered suite, then
  each later version's. The laptop's development databases get the migration by hand (`docker exec -i
  kalakar-postgres-1 psql -h /tmp -p 5433 -U postgres -d <db> < file`, `MSYS_NO_PATHCONV=1`).
- **BEFORE row triggers fire before CHECK constraints:** a guard trigger that should leave a null to a
  named check must skip nulls itself, or it refuses first under the wrong name.
- **The outbox relay runs its sources in parallel,** with a one-second backoff: a consumer that meets an
  event before the one that makes its saga (ENG-01's capture before `OrderPlaced`) fails, and the journey's
  single relay run will not retry it. The journey runs the relay while the stand-in's page is open.
- **The saga store:** `begin` resumes the pending attempt of a step of the same name; `move` needs the saga
  as last returned; a compensating saga stays at a compensation step; `completed` only from `running`;
  `dueWithin(from, to)` is `[from, to)` (ask up to `now + 1 ms`).
- **A system principal is from a closed list** (`packages/permissions/src/system.ts`): the stand-in courier
  acts as `system:logistics.courier_feed`, not a name of its own.
- **Jest's `toEqual` sees every `Personal` as equal** (its value is a private field): reveal the values to
  compare words.
- **A vault grant widened** goes in the seed's reference row (`true`) *and* in `WIDENED`, and in the list of
  reading grants in `services/privacy-vault/tests/unit/vault.test.ts`; the seed check compares against
  the reference rows.
- **A page that changes its words breaks the journey's expectations of the old ones:** grep
  `hosts/seed/tests/journey/admin.spec.ts` for the words a change removes (session 22's "Pincode 560038").
- **Several integration suites at once beside a full check** can leave a container unstarted ("Cannot
  read properties of undefined (reading 'destroy')" in `afterAll`): run the full check alone.
- **DM-12 is the second guard for Order:** one live allocation a line (`KLK.ALLOCATION_COUNT`), no close
  inside seven days, nothing after `closed` or `cancelled`, no parcel backwards; faults that only remove
  Order's own check of these are equivalent (AG33, AH05, AH06), unless the check spares a swallowed error.

- **A journey fault that leaves a function or an import unused breaks the build**, and the harness then
  reports "CAUGHT" with no failing line (session 23's AI70 to AI72): a false catch. Write a journey fault that
  still compiles (a condition that is never true, `name === '\u0000'`), and read the reason of every catch.
- **The site's pay route passes named stand-in paths only** (`apps/web-buyer/src/app/api/buyer/pay/[...path]/route.ts`,
  `ROUTES`): a new stand-in path needs its line there, or the browser meets the site's own 404.
- **SVC-08 counts any live hold as taken** when a late capture asks to re-bind, the same buyer's included, and
  checkout holds the pieces again after a failed payment. A late-capture drill re-binds only if checkout was
  left before the failure was told; otherwise it is refunded (decision 0104).
- **A BFF route answering `null` gives 204**, with no body: a test expects `{ status: 204 }`.
- **Docker Desktop uses D: here.** Check `CustomWslDistroDir` in the Docker Desktop settings store.
  On 19 Dec it was `D:\files\Docker files\DockerDesktopWSL`. The empty default directory on C: is
  misleading. A full image build exhausted D: and stopped the engine. See 0111 before rebuilding.
- The scheduler clock and service clocks differ. Decision 0108 lets only Ledger use the test offset.
- **Check the reader's input** · After a model run verify the resolved
  directory in the reader log against the runner's output. A previous
  session can have the same subdirectory names. Never reuse a directory.
- **Count survivors from the report** (`awk -F'\t' '$2 ~ /not caught/'`), not from memory: session 22 wrote 24
  where the reports held 26.

---

## Session history

### 2026-12-25 · Session 30 · Video on the Ubuntu runner

- **Built** · Remove encoder metadata in a final stream copy for the
  master and both renditions. Keep strict output verification.
- **Tests** · 1,577 unit, 1,084 integration and 27 Chromium journeys
  passed locally. The ten-test CR control passed and all nine mutations
  were caught. Verified unchanged packets on Ubuntu with FFmpeg 6.1.1.
  Both model clocks passed 4,429 assertions. All 319 volume records matched.
  CI retries cleared 1.60, 4.08 and 4.01. The total is 210 of 282.
- **Decision** · 0151 to be confirmed. No change to activation.
- **Next** · Check the Ubuntu jobs, then Catalogue and Settings.
- **Log** · `docs/build-log/2026-12-25.md`.

### 2026-12-25 · Session 29 · Provenance and GI registrations

- **Built** · Staff can use a piece ID or a code, see the first broken
  entry, check registration information and review the latest claim.
  A pending claim is checked again against the current registration.
  The daily walk and staff lookup share the sequence and entry checks.
- **Tests** · 1,577 unit, 1,083 integration and 27 browser journeys.
  Batches CN–CQ caught all 37 faults. All six controls passed.
  Both clocks passed 4,429 checks after one repeat of the ahead clock
  for R-0043. All 319 historical volume records matched.
- **Decision** · 0150 confirmed. Continue checked pushes and GitHub retries
  during temporary public visibility. 0149 to be confirmed. No live approval, permission
  change, new GI code or change to existing verified claims.
- **Next** · Fix CI 179 on Ubuntu, then Catalogue and Settings under 0143.
  Keep 1.72 open.
- **Log** · `docs/build-log/2026-12-25.md`.

### 2026-12-25 · Session 28 continued · Buyer playback

- **Built** · 1.64 in isolation. Posters and two MP4 profiles, partial reads,
  visibility checks and withdrawal on maker, product and verification pages.
- **Tests** · 1,574 unit, 1,082 integration and 25 Chromium journeys passed.
  Batches CJ–CM caught 43 faults with six distinct controls and one repeat.
  Both clocks passed 4,429 assertions. All 319 volume records matched.
  See the continuation prompt for session 29 in the log.
- **Decision** · 0148 to be confirmed. No real policy, activation or deployment.
- **Next** · Admin Provenance and GI registrations. Keep the billing and
  media activation gates open. See `docs/build-log/2026-12-25.md`.

### 2026-12-25 · Session 28 continued · Staff review

- **Built** · Task 1.63 in isolation. Shared review queue, expiring private
  playback, explicit audio check, voice refusal reasons and rollback of
  partial copies. Serialised the consent consumer and review on the test
  host. Staff and the vault can withdraw a recording from public view.
- **Tests** · 1,569 unit, 1,082 integration and 23 Chromium journeys passed.
  The local batches CH and CI caught 30 faults with four clean controls.
  Checked H.264 playback on both phone and desktop layouts. Both model
  clocks passed all 4,429 checks and all 319 volume records matched.
- **Decision** · 0147 to be confirmed. Catalogue 20, unchanged grants.
  No deployment, real permission, approval or policy.
- **Next** · Buyer playback and byte ranges under 1.64. Keep 2.51 disconnected.
- **Log** · `docs/build-log/2026-12-25.md`.

### 2026-12-25 · Session 28 continued · Video processing

- **Built** · Task 1.62 in isolation. Single-item job, private clean master,
  checks for metadata and location, three measured gates, marked WIP video
  and poster, crash recovery, rejection events and empty marker cleanup.
- **Tests** · Clean checkout passed 1,567 unit, 1,076 integration and 21
  browser tests. Four passing controls and 46 caught faults. Fixed temporary
  file cleanup after a failed control. Testcontainers had one unbound reaper
  port. Repeated all integration tests once Docker released it.
  Both model clocks passed all 4,429 checks on the first run. Both
  reader paths verified. All 319 volume records matched. GitHub blocked
  both CI 177 jobs on `75b17c5` before any steps ran.
- **Decision** · 0146 to be confirmed. Require FFmpeg, ffprobe and drawtext
  in integration tests. Keep video disabled outside the synthetic test host.
- **Next** · 1.63 and 1.64. Keep 2.51 disconnected.
- **Log** · `docs/build-log/2026-12-25.md`.

### 2026-12-25 · Session 28 · Admin video upload

- **Built** · Task 1.61 in isolation. Synthetic video rules, presigned multipart
  upload, private receipt, cancellation, replay, expiry and progress in Pictures.
  No live policy, account, new role or development data change.
- **Tests** · 1,563 unit, 1,067 integration and 21 Chromium journeys
  passed locally. CA–CC covered the service, storage, console and BFF.
  The first reader opened stale results. Reread both s28 directories.
  Real time passed 4,429 assertions. At +365 days DM-07 failed assertion 58
  (R-0043). The full unchanged repeat passed all 4,429. All 319 volume
  records matched. CI 176 on `14c916c` was blocked by billing.
- **Decision** · 0145 to be confirmed. Catalogue 18 describes the synthetic
  transfer. Seed the normal references before a rebuilt host starts.
- **Problems** · CI 175 and models 19 could not start. The first phone
  journey needed the mobile menu. The first test fixture expected the
  wrong approval refusal from the Identity stand-in.
- **Next** · 1.62 bounded processing, then 1.63 review and 1.64 playback.
- **Log** · `docs/build-log/2026-12-25.md`, session 28 section.

### 2026-12-25 · Session 27 · DM-15 1.2 video and erasure evidence

- **Built** · Separate §B15 session for 1.60. Added the migration, suite,
  versioned events, image guards and permanent erasure evidence. Retained
  delivered models and tests. No Atlas changes, approval, playback or erasure.
- **Model checks** · 52 manifest copies match. Both clocks passed 4,429
  assertions in 20 results, including 526 for DM-15.
- **Application checks** · Full clean-clone chain passed, including 1,557
  unit tests, 1,062 integrations across 30 packages and 19 browser journeys.
  D: had 18.80 GiB free. All 319 volume records matched.
- **Faults** · BW–BZ detected all 47 faults, including three after stronger
  inventory fixtures. The fault that skipped the migration also exposed a
  test connection leak. Fixed and repeated with a clean control.
- **Decisions and requests** · 0144 to be confirmed. R-0006 supplied pending
  GitHub. R-0044 execution remains open with 2.51.
- **Next** · Verify both GitHub jobs and both model clocks. Keep 207 of 282.
  Resume application development under 1.61 and 0143 in the next session.
- **Log and session 28 prompt** · `docs/build-log/2026-12-25.md`

### 2026-12-24 · Session 26 · Monitoring, recovery, returns and the admin console

- **Built** · 4.13 and 4.14, read-only inventory for 2.51, a disposable WAL replay
  drill, sample scoping for returns, admin access, Overview, Monitoring, Approvals,
  Staff and roles, Audit trail, Rights requests, Pictures, Artisans, offline visits and Pieces.
  No model or checklist tick changed. **207 of 282**.
- **Tests** · All 20 model results passed on both clocks three times locally,
  with 4,207 assertions per clock including the independent Merkle check. BI–BV
  and BVr ran with controls. The handover check passed 1,553 unit tests, 1,059
  integrations in 30 packages and 19 Chromium journeys. See the log for the
  earlier Docker startup timeout and the individual fault batches.
- **Decisions** · Swayam confirmed 0125–0138 during the 24–25 December review. See 0139–0143 for
  corporate gifting, advances, artisan availability, invitations and console design coverage.
  Swayam retains both development accounts.
- **Requests** · R-0044 for replication, erasure fencing and purge evidence.
- **Problems** · GitHub account billing or a spending limit prevented both jobs
  from starting. Keep 4.08, 4.01, 4.02, 4.12, 4.13 and 4.14 open.
- **Next** · Verify outstanding runs once available. Dedicated DM-15 revision in
  `docs/proposals/dm-15-video-session.md`. See `docs/proposals/session-26-review.md`.
- **Log** · `docs/build-log/2026-12-24.md`

### 2026-12-21 · Session 25 · Test storage, corporate enquiries, identity and stage 4

- **Done** · Scoped cleanup for disposable test containers. Left historical volumes alone.
  Ticked 1.57, 1.17, 4.05, 4.06, 4.10, 4.11 and 4.09. **207 of 282**.
  Pushed 4.08, 4.01, 4.02 and 4.12 after local checks. Awaiting CI.
- **Tests** · Both jobs passed in CI 144–151. Data models 13–15 passed both clocks.
  Full local checks including all integrations for the storage change and again at
  `c62869a`. AT–BH with clean controls and follow-up tests for surviving faults.
  Both backup revisions passed both clocks locally. Monitoring passed 1,543 unit tests,
  256 integration tests and six browser checks. All 319 original volume records matched.
- **Decisions** · 0112–0124 were pending at handover. Swayam confirmed the reviewed choices on
  24–25 December. No new plan disagreement.
- **Requests** · R-0015 implemented. R-0023 has synthetic intake only.
- **Problems** · Plain container removal left anonymous volumes (0112). Testcontainers
  once failed to expose a port. GitHub blocked CI and model jobs before startup from CI 152.
- **Next** · Check blocked runs and continue at 4.13 from `checkpoint/session-25-end` or newer main.
- **Log** · `docs/build-log/2026-12-21.md`

### 2026-12-19 · Stages 3 and 2 · Confidence, reliability, a paid village batch and DM-12 1.3 (session 24)

- **Done** · Buyer confidence in words, monthly artisan metrics, paid village manifests, payout and
  trial balance in the browser, address labels, optional sealed notes for synthetic returns and the vault’s OrderClosed consumer.
- **Tests** · Runs 138 to 142 passed both jobs. Data-model run 12 passed on both clocks with 254 DM-12 probes.
  90 planted faults across AK–AS caught by tests. See the log for controls and the DM-07 rerun.
- **Decisions** · Swayam confirmed the reviewed choices in 0106–0111 on 24–25 December.
  Live scoring and legal retention periods remain open.
- **Requests** · R-0043 for an intermittent DM-07 fixture. Added DM-12 1.3 under 0094. No delivered file changed.
- **Problems** · An order-sensitive Artisan fixture, a calendar needed before quoting and a stale
  direct-drop assertion. DM-12 needed its existing always-on guard extended in the new migration.
  Docker Desktop exhausted D: during the image build. Recovered the stack and verified all sites (0111).
- **Next** · Check GitHub, then the gifting enquiry form (1.57) against the plan and design.
- **Log** · `docs/build-log/2026-12-19.md`

### 2026-12-18 · Stage 3 · Faults AG to AJ, staff screens for returns, the two drills, the handover to Codex (session 23)

- **Done:** the founder's answers at the start (0102: 0097–0101 confirmed, the return policy, the apology credit,
  3.05's labelled weights, the handover); the checkpoint tag; AG's and AH's 26 survivors planted again (all 23
  with tests caught); batch AI for 0101 and its tests; staff screens for returns in both consoles (0103); the
  bank's later word on the stand-in's page and both drills in the journey (0104), with a runbook for the
  laptop's stack; `AGENTS.md` and the handover tag for Codex. Ticked: 3.31 and 3.32 (`ci` run 135 green; the drills ran in the journey, not on the laptop's stack: 0104). Stage 3 at **28 of 33**;
  **195** of 282 in all.
- **Tests:** vault 101, Identity's buyers 33, Order 64, Payment 48 integration; buyer BFF 61, admin BFF's returns
  7, ops BFF's returns 4 unit. The journey decides and receives its return and runs both drills (3.8 min on the
  laptop). Faults: AI (55 and a control; 40 first, 11 after tests, AI50 equivalent, three false catches written
  again); AJ (24 and a control: all caught, AJ41 planted twice); AI's 14 again, all caught.
- **Decisions** · 0102 records the founder's answers. Swayam confirmed the returns workflow
  (0103) and drills (0104) on 24 December. The drills run in the automated journey.
  The laptop walkthrough still awaits Swayam's two accounts and approvals (0105).
- **Requests:** none new.
- **Problems:** three journey faults counted as caught when the build failed; the site's pay route let only
  named paths through; a late capture is refunded if checkout holds the piece again; slow npm registry during
  the stack's rebuild; the CI watcher lost its connection once.
- **Next:** 3.05 with labelled weights, then 3.22; stage 2's exit test (a batch, and a way to reach a payout's
  day); a DM-12 version for the address label and the return note; the founders' own setup on the stack.
- **Log:** `docs/build-log/2026-12-18.md`

### 2026-12-17 · Stage 3 · Payment, delivery, returns, the buyer's own name and addresses (session 22)

- **Done:** payment against a Razorpay stand-in (0097) with DM-04 revision 1.3 (0098); SVC-08's payment
  commands and late capture; ENG-01 (`engines/order`), the order saga with failure injected at every step;
  shipments, `OrderDelivered`, `OrderClosed`, a stand-in courier and the ledger's postings (0099); returns
  and the return page (0100); the buyer's own name and saved addresses with DM-01 revision 1.3 and the
  vault's `readOwn` (0101). Ticked, with `ci` runs 131 and 132 green: **3.03, 3.11–3.13, 3.15–3.20, 3.27,
  3.29**. Stage 3 at 26 of 33; 193 of 282 in all. Worked without the founder, at their request.
- **Tests:** Payment 25, Availability 37, Order 62, ENG-01 30 integration; the vault 95; Identity's buyers
  28; buyer BFF 55 unit; DM-01 102 and DM-04 73 suites. The journey pays, follows the piece to delivered,
  requests a return and sees the buyer's name and address. Faults: AG (52; 35 first, 15 after tests, AG33
  shown equivalent), AH (30; 19 first, 8 after tests, AH05 and AH06 shown equivalent); the survivors not yet
  planted again.
- **Decisions:** 0097 payment · 0098 DM-04 1.3 · 0099 delivery · 0100 returns · 0101 the buyer's own name and
  addresses, DM-01 1.3 (all to be confirmed). **Plan disagreements:** none new.
- **Requests:** none new in `REQUESTS.md`; a DM-12 version for a return note and an address label is noted.
- **Problems:** a journey run lost to the relay's parallel sources; two strict-lint findings; a host suite
  whose container did not start beside other suites; the journey still expecting a pincode where the
  address now shows in full; numeric sums; reads before commit; DM-12's count rule against released
  allocations.
- **Next:** `ci` on the last push; plant the survivors again; batch AI for 0101; rebuild the development
  stack; the drills and stage 2's exit test.
- **Log:** `docs/build-log/2026-12-17.md` (session 22)

### 2026-12-17 · Stages 0, 1 and 3 · Atlas, real Google sign-in, the buyer's shop (session 21)

- **Done:** the founder answered every question (0094). Atlas connected and DM-10/15/16 applied unchanged
  (0095); every health check ok. Real Google sign-in tested by the founder: **1.12 ticked**. A new checklist
  page with all 282 tasks and the file's ticks. Stage 3's confirmed work ticked (3.01, 3.02, 3.04, 3.06,
  3.08–3.10, 3.21, 3.24) and, with `ci` run 128 green, the shop's (3.07, 3.23, 3.25, 3.26, 3.28). The buyer's
  shop (0096): BFF routes, Order's quote, the bag, checkout, account and order pages, "Add to bag", the
  stand-in pincode master. Stage 3 at 14 of 33; 181 of 282 in all.
- **Tests:** Order 35, buyer BFF 48 unit, Logistics 80, Media 57 unit, Artisan 55; the journey through the
  shop. Faults: AF (15 and a control; 13 caught first, AF06 after its text was fixed, AF14 after a test).
- **Decisions:** 0094 the founder's answers · 0095 Atlas and local storage · 0096 the buyer's shop.
  **Plan disagreements:** none new; 0089's is settled by 0094.
- **Requests:** none new; R-0002 updated with what the cluster confirmed.
- **Problems:** `publish_files` and folders outside the session; ESLint and an `.mjs` script in `infra/tools`;
  the BFF without zod; the shop's first full check stopped at lint (27 strict findings, fixed); the journey's
  hold was refused until the relay had carried the piece to SVC-08; the host suite once met the unreachable
  leaked-password check (passed on a re-run).
- **Next:** payment with a Razorpay stand-in, then shipments, delivery and returns.
- **Log:** `docs/build-log/2026-12-17.md` (session 21)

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

- **2026-12-15 · Stage 2** · Notifications, suppression, Messages and Invoices (log `docs/build-log/2026-12-15.md`, session 18).
- **2026-12-14 · Stage 2** · Standards, faults R–U, invoices, ledger and maker payments (log `docs/build-log/2026-12-14.md`, session 17).
- **2026-12-13 · Stage 2** · Founder answers, faults P and Q, hub console and standards (log `docs/build-log/2026-12-13.md`, session 16).
- **2026-12-13 · Stages 1 and 2** · Search, the buyer site, logistics and the hub (log `docs/build-log/2026-12-13.md`, session 15).
- **2026-12-11/12 · Stage 1** · Provenance, tags, notes, piece events, catalogue and the start of search (log `docs/build-log/2026-12-11.md`, session 14).
- **2026-12-11 · Stage 1 · `ci` in two jobs, 1.74, 1.76 the offline field form, 1.36 pieces:** decisions 0041–0059 recorded; 91 faults planted (log `docs/build-log/2026-12-11.md`, session 13).
- **2026-12-07 · Stage 1 · The design system synced to Claude Design:** `/design-sync` published `@kalakar/ui`
  with the admin console's stylesheet (log `docs/build-log/2026-12-07.md`, session 12).
- **2026-12-06 · Stage 1 · The artisan screens, in part:** 1.74 without its blocked parts; the founder's
  answers 0041–0053 (log `docs/build-log/2026-12-06.md`, session 11).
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
