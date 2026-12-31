# Kalakar build checklist

Every development task in the Seed Build Plan v2 (Part B), stage by stage.

- Tick a task by changing `[ ]` to `[x]`.
- A stage is finished only when its exit test passes in CI and you have seen it demonstrated.
- *Waits for* names an answer, account or data-model revision the task needs first.
- Everything is built locally first (decision 0052). A stage is finished when every task not waiting
  for deploy passes CI and you have seen it working locally. Deploy tasks are done together at the end.
- Task IDs never change. A new task takes the next free number in its stage.
- This file is authoritative under [0102](docs/decisions/0102-the-founders-answers-session-23.md). The [online copy](https://claude.ai/artifact/6wHjXJnqHHRJAvuzx9wGrZ) awaits the next Claude sync.

## Progress

| Stage | Tasks | Done |
|---|---:|---:|
| 0 · Skeleton | 71 | 69 |
| 1 · Supply and showroom | 76 | 64 |
| 2 · Fulfilment spine | 51 | 40 |
| 3 · Consumer checkout | 33 | 30 |
| 4 · Hardening and launch | 20 | 11 |
| 5 · Corporate desk | 20 | 0 |
| After launch | 11 | 0 |
| **Stages 0–5** | **271** | **214** |

Including the 11 after-launch tasks, **214 of 282** are checked. Both jobs passed for
4.01, 4.02, 4.08 and 4.12–4.14 on retry under [0012](docs/decisions/0012-push-to-main.md). The new DM-15 total is 526.
Task 1.60 passed both [model clocks](https://github.com/Project-Kalakar/kalakar/actions/runs/51670114919) and both [CI jobs](https://github.com/Project-Kalakar/kalakar/actions/runs/51670115002) on retry.
Both jobs passed on [CI 180](https://github.com/Project-Kalakar/kalakar/actions/runs/51724150928) with the corrected video worker. 1.61–1.64 still need activation checks.

Session 41 · The starting commit passed [CI 190](https://github.com/Project-Kalakar/kalakar/actions/runs/51931678627)
and [data-models 21](https://github.com/Project-Kalakar/kalakar/actions/runs/52192696560).
[Session 42](docs/build-log/2026-12-31.md) verified staff Returns on
[CI 191](https://github.com/Project-Kalakar/kalakar/actions/runs/52865595105).
[Orders](https://github.com/Project-Kalakar/kalakar/actions/runs/52871072055)
passed CI 192 and [hub inspection](https://github.com/Project-Kalakar/kalakar/actions/runs/52877170760)
passed CI 193. Buyer payment messages passed [CI 194](https://github.com/Project-Kalakar/kalakar/actions/runs/52883312618).
Keep 2.36 open. Private review of recordings passed [CI 195](https://github.com/Project-Kalakar/kalakar/actions/runs/52895395742).
Read-only Media recovery passed [CI 196](https://github.com/Project-Kalakar/kalakar/actions/runs/52904817483).
Session 45 passed the local synthetic MongoDB restore drill. 4.04
still needs independent deployment evidence.

### Founder review · 31 December 2026

[25 decision records for review](docs/proposals/session-45-review.md) and
two earlier artisan implementation details. No approvals or new ticks
are implied by this checkpoint. 68 tasks remain, including 37 through
launch, 20 in the corporate desk and 11 after launch.

### Founder review · 25 December 2026

**[38 of 38 questions answered](docs/proposals/session-26-review.md).** These decisions
guide the build. Task completion still depends on implementation, checks and the applicable demonstrations.

- **Corporate gifting** · Review smaller enquiries manually (1.57). Verify bank transfers manually first (5.07). Defer custom-order automation (5.18).
- **Artisan access** · Website availability updates and email invitations for artisan accounts are pending under L.02 and R-0045. Offline registration uses manual upload (1.76).
- **Console designs** · Use the three supplied handoffs and [matching layouts for missing screens](docs/design/supplement/README.md) under [0143](docs/decisions/0143-console-design-coverage.md). [Staff Messages](docs/decisions/0154-staff-inbox.md), [Hub standards](docs/decisions/0156-hub-standards-review.md), [Invoices](docs/decisions/0157-invoice-register.md), [Returns](docs/decisions/0162-staff-return-review.md) and [Hub inspection](docs/decisions/0164-hub-return-inspection.md) use the previews. Artisan invitation remains gated. Demonstrations 1.72, 2.49 and 3.33 remain open.

---

## Stage 0 · Skeleton

*2–3 weeks.* Every data model applies and passes its tests in CI, and an event travels end to end.

### Repository and tooling

- [x] 0.01 · `.gitattributes` for line endings, then `git init`
- [x] 0.02 · GitHub remote connected (private repository, set up and pushed by you)
- [x] 0.03 · pnpm workspace with the plan’s folders: apps, services, engines, packages, hosts, infra, docs
- [x] 0.04 · Strict TypeScript base config shared by every package
- [x] 0.05 · ESLint and Prettier
- [x] 0.06 · Folder-boundary rule: a service imports only from `packages/`
- [x] 0.07 · Placeholder folders (README, contract stub, schema copy) for the parts built later
- [x] 0.08 · Node version pinned for the whole repository (Node 26)

### Local environment (Docker Compose)

- [x] 0.09 · PostgreSQL 16.16, one server for every database (19 after a data-model revision)
- [ ] 0.10 · MongoDB: Atlas for the app, no local container; throwaway 8.0 containers for the suites — *waits for: separate Atlas users and roles at deploy (0095, R-0002)*
- [x] 0.11 · MinIO (Chainguard’s image) as the local S3
- [x] 0.12 · Container for the seed host (the apps’ containers are 1.73 and 2.50)
- [x] 0.13 · `.env.example` written; the real `.env` kept out of git

### Data-model files

- [x] 0.14 · Each schema copied into its service as migration `0001`
- [x] 0.15 · Each test suite copied into its service’s `tests/integration`
- [x] 0.16 · `MANIFEST.md` lists the path, version and md5 of every copy
- [x] 0.17 · Every md5 still matches after a fresh checkout
- [x] 0.18 · `REQUESTS.md` started, with the DM-09 `NOINHERIT` note
- [x] 0.19 · `bootstrap-pg.sh`: the 13 service databases created as the suites expect, schemas applied, DM-18 run against `postgres`
- [x] 0.20 · `bootstrap-mongo.sh`: DM-10, DM-15 and DM-16 applied, creating four databases
- [ ] 0.21 · Every login password reset from the secret store after setup, PostgreSQL and MongoDB — *waits for: the Atlas user setup, for MongoDB (request R-0002)*

### CI on GitHub Actions

- [x] 0.22 · Lint and typecheck
- [x] 0.23 · md5 check against `MANIFEST.md`
- [x] 0.24 · Folder-boundary check
- [x] 0.25 · Unit tests
- [x] 0.26 · Test containers set up the way the suites expect (PostgreSQL on 5433, MongoDB on 27018)
- [x] 0.27 · A result reader for each suite’s own output format
- [x] 0.28 · Every suite also run with the clock set one year ahead

### Data-model test suites passing in CI

- [x] 0.29 · DM-01 Privacy Vault — 92 checks
- [x] 0.30 · DM-02 Identity & Access — 88 checks
- [x] 0.31 · DM-03 Ledger & Payout — 64 checks
- [x] 0.32 · DM-04 Payment & Invoicing — 64 checks
- [x] 0.33 · DM-05 Artisan — 84 checks
- [x] 0.34 · DM-06 Piece & Sibling Sets — 214 checks
- [x] 0.35 · DM-07 Provenance — 212 checks
- [x] 0.36 · DM-08 Batch & Logistics — 176 checks
- [x] 0.37 · DM-09 Hub Operations & Stock — 175 checks
- [x] 0.38 · DM-10 Catalogue & Craft Taxonomy (MongoDB) — 179 checks
- [x] 0.39 · DM-11 Availability & Reservation — 202 checks
- [x] 0.40 · DM-12 Order — 239 checks
- [x] 0.41 · DM-13 Corporate — 385 checks
- [x] 0.42 · DM-14 Campaign & Merchandising — 361 checks
- [x] 0.43 · DM-15 Media & Search (MongoDB) — 304 original checks passed. Current total 526 including 222 under 1.60 ([0144](docs/decisions/0144-dm-15-video-and-erasure.md))
- [x] 0.44 · DM-16 Notification & Support (MongoDB) — 575 original checks. Version 1.3 adds 67 for a total of 642 ([0159](docs/decisions/0159-notification-drafts.md))
- [x] 0.45 · DM-17 Audit, PostgreSQL part (record the count it reports) — 307 checks (307 includes the ClickHouse suite, which runs later)
- [x] 0.46 · DM-18 Engines, six databases — 488 checks
- [x] 0.47 · DM-00 switch primitive, in its own container — 14 checks

### Shared packages

- [x] 0.48 · `ids`: UUIDv7, display IDs (Crockford base32), prefix registry
- [x] 0.49 · `money`: paise only, rounding rules, GST helpers that read rule versions
- [x] 0.50 · `events`: the 16-field event envelope and a schema per event
- [x] 0.51 · `db`: pool per service, transactions with isolation level, retry on `40001`/`40P01`, locks in key order
- [x] 0.52 · `mongo`: client per service; names the validator clause that refused a write
- [x] 0.53 · `outbox`: write in the same transaction as the change; relay and archive writer
- [x] 0.54 · `rules`: read a rule version by instant; pinning
- [x] 0.55 · `audit`: builds `AuditRecorded` for every state change
- [x] 0.56 · `flags`: `switch_engaged(key)`, where a missing row reads as engaged
- [x] 0.57 · `testing`: Testcontainers helpers and fixture builders that mint correct IDs

### Seed host and gateway

- [x] 0.58 · Module loader for every built service and engine
- [x] 0.59 · Event relay: sweeps outboxes about every second, delivers in-process, retries, parks repeated failures
- [x] 0.60 · Event archive: every delivered event saved as daily JSONL per topic, never deleted
- [x] 0.61 · Job scheduler
- [x] 0.62 · Health endpoint
- [x] 0.63 · Gateway: auth check and routing to the BFFs
- [x] 0.64 · Monthly partition jobs scheduled, and each run once
- [x] 0.65 · Partition-horizon check that alarms from 1 Sept 2027
- [x] 0.66 · Decision D-47 (the seed profile) written in `docs/decisions/`

### Exit test

The stage is finished when all of these pass.

- [x] 0.67 · Every schema applies cleanly
- [x] 0.68 · Every suite passes in CI with its expected total
- [x] 0.69 · A test event goes outbox → relay → consumer, is archived, and a second delivery is refused
- [x] 0.70 · Every suite also passes with the clock one year ahead
- [x] 0.71 · Demonstrated to you

---

## Stage 1 · Supply and showroom

*4–6 weeks.* Artisans and pieces are recorded with full provenance, and the public catalogue goes live.

> Video must be live before launch. DM-15 v1.2 is in the repository. The running service still handles images only.

### Shared packages

- [x] 1.01 · `contracts`: typed interfaces between services; OpenAPI and AsyncAPI checked in CI
- [x] 1.02 · `privacy`: vault client, personal-data field markers, log redactor
- [x] 1.03 · `permissions`: permission catalogue, guards, step-up and two-person helpers
- [x] 1.04 · `ui`: shared components for the apps

### Privacy vault · DM-01

- [ ] 1.05 · AWS KMS integration: one data key per person and retention class — *waits for: deploy (decision 0052): the real KMS test on AWS; a local stand-in until then*
- [x] 1.06 · Tokenise and detokenise with a purpose; every detokenisation logged
- [x] 1.07 · Consent notices and consent records
- [x] 1.08 · Five retention classes seeded; `_pid` mint
- [x] 1.09 · Rights requests through a simple admin form
- [x] 1.10 · Publishes privacy events; consumes `UserRegistered` and `OrderClosed` (0110)

### Identity · DM-02

- [x] 1.11 · Staff invitation, then email + password + TOTP
- [x] 1.12 · Google sign-in for buyers
- [x] 1.13 · JWT access tokens and rotating refresh tokens
- [x] 1.14 · Roles and permissions seeded
- [x] 1.15 · Step-up for money actions; two-person approval, never approving your own
- [x] 1.16 · Sign-in event log with monthly partitions
- [x] 1.17 · Publishes identity events; consumes `ArtisanVerified`

### Audit · DM-17

- [x] 1.18 · Records `AuditRecorded` from every service; a duplicate is refused by its key
- [x] 1.19 · Audit trail by entity and by person

### Admin console

- [x] 1.20 · `bff-admin` and `web-admin` shell with staff sign-in
- [x] 1.21 · Staff and roles screens
- [x] 1.22 · Approvals inbox
- [x] 1.23 · Audit trail screens

### Artisan · DM-05

- [x] 1.24 · Clusters
- [x] 1.25 · Field-verified onboarding: applicant, visit, second-person approval, artisan
- [x] 1.26 · Crafts per artisan
- [x] 1.27 · Agreements and consent references
- [x] 1.28 · Payout rate with the trader benchmark; lowering it needs two people
- [x] 1.29 · Reads the `artisan_self_registration` switch
- [x] 1.30 · Publishes artisan events; consumers wired as their producers are built
- [x] 1.74 · Artisan screens in the admin console: field intake, approval, crafts, agreements, consents, rates, status, public profile
- [x] 1.76 · Offline field intake: save an application securely on the phone and upload manually when connected (F-04, 0043, 0053, 0055, 0137)

### Media · DM-15

- [x] 1.31 · Upload sessions to S3 with presigned URLs
- [x] 1.32 · Intake checks from the `media.intake` rule
- [x] 1.33 · Staff review and approval
- [x] 1.34 · Likeness consent for any person shown
- [x] 1.35 · Publishes asset events
- [x] 1.75 · Media screens in the admin console: the intake rule, uploads, review

### Piece · DM-06

- [x] 1.36 · Create a piece, with state and location kept as two separate axes
- [x] 1.37 · Tags carrying the verification reference
- [x] 1.38 · Condition notes and ready reports
- [x] 1.39 · Publishes piece events; consumers wired

### Provenance · DM-07

- [x] 1.40 · Verification references minted (12 characters, checksummed)
- [x] 1.41 · Provenance chain: hash-linked appends under `SERIALIZABLE`
- [x] 1.42 · GI registrations, and GI claims with two-person approval
- [x] 1.43 · Public maker projection, consented fields only
- [x] 1.44 · Publishes provenance events; consumers wired

### Catalogue and search · DM-10

- [x] 1.45 · Crafts and categories
- [x] 1.46 · Listings, each written with its outbox entry in one transaction
- [x] 1.47 · Collections
- [x] 1.48 · Permanent slugs; old slugs redirect
- [x] 1.49 · A refused write shows its rule’s name in the admin console
- [x] 1.50 · Search: a MongoDB text index behind the search contract
- [x] 1.51 · Publishes catalogue events; consumers wired

### Buyer website

- [x] 1.52 · `bff-buyer` and `web-buyer` (Next.js, Tailwind)
- [x] 1.53 · Craft, category and collection pages
- [x] 1.54 · Artisan profiles, consented fields only
- [x] 1.55 · Product pages with provenance
- [x] 1.56 · Scan-a-tag lookup
- [x] 1.57 · Corporate gifting page with a sample enquiry form. Advertise 25 gifts and allow smaller enquiries for manual review (0113–0114). Real intake awaits legal and access review.
- [ ] 1.58 · Privacy notice draft — *waits for: lawyer’s wording*

### Video · after DM-15 v1.2

- [x] 1.59 · DM-15 v1.2 request written in `REQUESTS.md` (first task of the stage)
- [x] 1.60 · DM-15 v1.2 migration, suite, manifest and expected total supplied (0144) — models 19 and CI 175 passed
- [ ] 1.61 · Multipart video upload from the admin console — [isolated transfer path](docs/decisions/0145-admin-video-transfer.md) · *pending video activation checks*
- [ ] 1.62 · Processing job: 720p and 480p MP4, poster image, all metadata and location removed — [isolated worker](docs/decisions/0146-video-processing.md) · *pending activation checks*
- [ ] 1.63 · Staff review of videos, with likeness consent — [isolated review and withdrawal](docs/decisions/0147-video-review.md) and [session-bound previews](docs/decisions/0167-private-video-previews.md) · *pending live limits and activation checks*
- [ ] 1.64 · Playback on artisan profiles, product pages and work-in-progress — [isolated playback and ranges](docs/decisions/0148-video-playback.md) · *pending live limits and activation checks*

### Go live

- [ ] 1.65 · Production server: Docker Compose, reverse proxy, TLS, CDN — *waits for: deploy (decision 0052): AWS EC2 in Mumbai (decision 0049)*
- [ ] 1.66 · Release pipeline: a tagged release builds images, applies migrations, restarts the seed host — *waits for: deploy (decision 0052)*
- [ ] 1.67 · Domain pointed at the buyer site — *waits for: deploy (decision 0052), and a domain*
- [x] 1.73 · Containers for `web-buyer` and `web-admin`

### Exit test

The stage is finished when all of these pass.

- [x] 1.68 · A verified artisan is onboarded and a piece listed, with roles, audit and tokenisation working end to end
- [ ] 1.69 · The public catalogue is live — *waits for: deploy (decision 0052)*
- [x] 1.70 · A Playwright journey covers it
- [ ] 1.71 · A search of every database finds no personal data outside vault tokens — *waits for: deploy (decision 0052), for the search on the live site; it runs locally in the host test*
- [ ] 1.72 · Demonstrated to you — include [staff provenance and GI review](docs/decisions/0149-provenance-and-gi.md) and [Catalogue](docs/decisions/0152-staff-catalogue.md)

---

## Stage 2 · Fulfilment spine

*3–4 weeks.* A piece travels from the village to the buyer and the artisan is paid, all run from the consoles.

### Logistics · DM-08

- [x] 2.01 · Couriers, cluster closures and batch departures
- [x] 2.02 · Batches with sealed manifests; arrival and reconciliation
- [x] 2.03 · Consignments keyed by courier and AWB
- [x] 2.04 · Courier webhooks: signature check, replay window, dedup
- [x] 2.05 · Tracking events with monthly partitions
- [ ] 2.06 · Courier rate cards pinned at label time — *waits for: rate cards*
- [ ] 2.07 · Shipping-aggregator adapter: label, AWB, pickup — *waits for: shipping aggregator*
- [x] 2.08 · Publishes batch events and `ConsignmentStatusChanged`; consumers wired

### Hub · DM-09

- [x] 2.09 · Hubs and bins
- [x] 2.10 · Intake scan
- [x] 2.11 · QC against the pinned checklist, with coded findings — *waits for: QC checklists*
- [x] 2.12 · Packing against the pinned packing spec — *waits for: packing spec*
- [x] 2.13 · Story card PDF per piece, with care instructions, printed at packing
- [x] 2.14 · Dispatch records
- [x] 2.15 · Exception queue
- [x] 2.16 · Publishes hub events; consumers wired

### Ops console

- [x] 2.17 · `bff-ops` and `web-ops` shell
- [x] 2.18 · Batch manifest and arrival screens
- [x] 2.19 · Intake, QC and bin screens
- [x] 2.20 · Packing and dispatch screens
- [x] 2.21 · Exception queue screen
- [x] 2.50 · Container for `web-ops`

### Invoices · DM-04

- [ ] 2.22 · HSN rates read from the `gst.hsn` rule — *waits for: GST answers from the CA*
- [x] 2.23 · Gapless invoice numbers from `series_counter`
- [x] 2.24 · Invoice register and lines; credit notes
- [x] 2.25 · Publishes `InvoiceIssued` and `CreditNoteIssued`

### Ledger · DM-03

- [x] 2.26 · Chart of accounts seeded
- [x] 2.27 · Double-entry postings under `SERIALIZABLE`, driven by events
- [x] 2.28 · Artisan accounts
- [x] 2.29 · Manual payout rail: the system builds the batch, a founder pays, the bank reference is recorded
- [x] 2.30 · Payout reserve movements and balance
- [x] 2.31 · Daily trial balance job, with an alert if it is not zero
- [x] 2.32 · Publishes payout events; consumers wired

### Notifications · DM-16

- [ ] 2.33 · WhatsApp adapter — *waits for: WhatsApp Business account*
- [ ] 2.34 · Email adapter (SES) — *waits for: deploy (decision 0052): the real SES; a local stand-in until then*
- [ ] 2.35 · SMS fallback adapter — *waits for: SMS provider*
- [ ] 2.36 · Templates and the `notification.delivery` rule — *waits for: [first delivery rule](docs/decisions/0158-notification-registers.md) in force and template approvals* · [sample editor and review](docs/decisions/0160-sample-template-review.md)
- [x] 2.37 · Double-send protection (`dedup_key`, `send_key`)
- [x] 2.38 · Consent and suppression checked before every send
- [x] 2.39 · In-app inbox
- [x] 2.40 · Consumers wired as DM-18 §13 lists them

### Media · DM-15

- [ ] 2.51 · Erase a person's pictures on `ErasureCompleted`: every version, both regions, a purge record (DM-15 §09, decision 0040) — [read-only inventory recovery](docs/decisions/0168-erasure-inventory-recovery.md) under 0127 and 0144 · *waits for R-0044 execution, fencing, end-to-end recovery, verified CDN invalidation and real replication (0052)*

### Engines

- [x] 2.41 · `sagas` package over DM-18’s saga tables
- [x] 2.42 · Pricing engine: payout to shop price by craft band — [register and review](docs/decisions/0161-pricing-register.md) · *waits for: pricing.bands v2*
- [x] 2.43 · Payout engine: a saga per payout, due at delivery + 7 days
- [x] 2.44 · Hourly “payouts due in 48 hours” list

### Exit test

The stage is finished when all of these pass.

- [x] 2.45 · A piece goes village → batch → intake → QC → pack → dispatch → delivered → artisan paid, from the consoles
- [ ] 2.46 · The invoice is issued
- [x] 2.47 · The trial balance balances
- [ ] 2.48 · The artisan gets a WhatsApp message
- [ ] 2.49 · Demonstrated to you

---

## Stage 3 · Consumer checkout

*3–5 weeks.* A buyer can pay for a piece online, and every failure path runs as designed.

### Availability · DM-11

- [x] 3.01 · Reservations under `SERIALIZABLE`: all or nothing, locks in key order
- [x] 3.02 · 15-minute hold while browsing; no timer once payment starts
- [x] 3.03 · Late payment: re-bind if the piece is still free, otherwise refund automatically
- [x] 3.04 · Village staleness rule (60 days), read live
- [x] 3.05 · Availability confidence shown to buyers (labelled synthetic weights in development and tests, 0106)
- [x] 3.06 · Publishes availability events; consumers wired

### Order · DM-12

- [x] 3.07 · Guest cart in the browser, merged at sign-in
- [x] 3.08 · Addresses stored as vault tokens
- [x] 3.09 · Orders, lines and allocations to specific pieces
- [x] 3.10 · The delivery promise shown is stored on the order
- [x] 3.11 · Shipments and the order timeline
- [x] 3.12 · Return requests
- [x] 3.13 · Publishes order events; consumers wired

### Payments · DM-04

- [ ] 3.14 · Razorpay adapter behind the gateway interface — *waits for: Razorpay account*
- [x] 3.15 · Webhooks: signature, timestamp window, dedup
- [x] 3.16 · Payment intents and refunds
- [x] 3.17 · Settlements and reconciliation
- [x] 3.18 · Publishes payment events

### Engines

- [x] 3.19 · Order-fulfilment saga: hub-held, village-held and QC-fail paths, with compensation
- [x] 3.20 · Failure injected at every saga step in tests
- [x] 3.21 · Delivery-promise engine: 24–48 hours hub-held, 7 days village-held, cluster closures honoured

### Switched on from earlier models

- [x] 3.22 · Artisan reliability scores (DM-05)
- [x] 3.23 · Pincode serviceability, with its nightly sync (DM-08)

### Buyer pages

- [x] 3.24 · Sign-in
- [x] 3.25 · Cart
- [x] 3.26 · Pincode check
- [x] 3.27 · Prepaid checkout
- [x] 3.28 · Order timeline
- [x] 3.29 · Return request

### Exit test

The stage is finished when all of these pass.

- [ ] 3.30 · A real paid order of a village-held piece completes, through to a paid artisan — *waits for: deploy (decision 0052): a test-mode order locally until then*
- [x] 3.31 · A late-payment drill runs its encoded path
- [x] 3.32 · A QC-fail refund runs its encoded path
- [ ] 3.33 · Demonstrated to you

---

## Stage 4 · Hardening and launch

*1–2 weeks.* Safe to open to strangers: backed up, protected and watched. Consumer checkout opens.

### Backups and recovery

- [x] 4.01 · Nightly `pg_dump` per database, plus WAL archiving — [CI 154](https://github.com/Project-Kalakar/kalakar/actions/runs/50767677997) passed both jobs
- [x] 4.02 · Nightly `mongodump` — [CI 155](https://github.com/Project-Kalakar/kalakar/actions/runs/50770329857) passed both jobs
- [ ] 4.03 · All backups encrypted and copied off the server — *waits for: deploy (decision 0052)*
- [ ] 4.04 · One restore tested and recorded — [PostgreSQL](docs/decisions/0128-synthetic-wal-replay.md) and [MongoDB](docs/decisions/0169-isolated-mongo-recovery.md) drills use synthetic data · *waits for deployment recovery and independent evidence (0052, 0126)*

### Security

- [x] 4.05 · Rate limits at the gateway
- [x] 4.06 · Security headers
- [ ] 4.07 · Lawyer-reviewed privacy notice and consent wording on the site — *waits for: lawyer*

### Nightly checks

- [x] 4.08 · Audit seal: daily seal and Merkle anchor — [CI 152](https://github.com/Project-Kalakar/kalakar/actions/runs/50709175898) passed both jobs
- [x] 4.09 · Merkle roots confirmed by the second (Python) implementation
- [x] 4.10 · Provenance chain verification

### Monitoring

- [x] 4.11 · `observability` package: redacted logs, metrics, error tracking
- [x] 4.12 · Monitoring page: the four business numbers, corporate pipeline, payouts due, stuck sagas — [CI 156](https://github.com/Project-Kalakar/kalakar/actions/runs/50776177950) passed both jobs
- [x] 4.13 · Monitoring page: outbox lag, parked events, failed payments and webhooks — [CI 158](https://github.com/Project-Kalakar/kalakar/actions/runs/51457275680) passed both jobs
- [x] 4.14 · Monitoring page: last backup and restore, trial balance, partition horizon — [CI 159](https://github.com/Project-Kalakar/kalakar/actions/runs/51464678885) passed both jobs

### Launch

- [ ] 4.15 · Payment gateway in live mode — *waits for: deploy (decision 0052)*
- [ ] 4.16 · `artisan_self_registration` and `custom_builds` switches engaged in the admin console — [registration control](docs/decisions/0153-registration-switch.md) built in isolation · *waits for deploy (0052) and the custom builds control*
- [ ] 4.17 · Video live on artisan profiles and product pages — *waits for 1.60–1.64, approvals and deployment checks*

### Exit test

The stage is finished when all of these pass.

- [ ] 4.18 · Ten orders from strangers, with no manual database fix — *waits for: deploy (decision 0052)*
- [ ] 4.19 · Videos playing on artisan profiles
- [ ] 4.20 · Demonstrated to you

---

## Stage 5 · Corporate desk

*3–5 weeks.* Staff run a corporate order from quote to impact report in the admin console.

> If a signed corporate purchase order arrives before stage 3 is finished, build this stage first.

### Data-model update

- [ ] 5.01 · DM-05 v1.3 (artisan monthly capacity) schema and suite swapped in — *waits for: DM-05 v1.3*

### Corporate · DM-13

- [ ] 5.02 · Accounts and contacts
- [ ] 5.03 · Sample kits
- [ ] 5.04 · Hamper definitions and their components
- [ ] 5.05 · Quotes and versions, each reviewed by ops
- [ ] 5.06 · Purchase orders
- [ ] 5.07 · Advance and balance — *manual verification first (0140). Awaiting accounting, reconciliation and tax confirmation.*
- [ ] 5.08 · Production plan
- [ ] 5.09 · Hamper assembly
- [ ] 5.10 · Deliveries to each office site
- [ ] 5.11 · Impact reports
- [ ] 5.12 · Publishes corporate events; consumers wired

### Switched on from earlier models

- [ ] 5.13 · Sibling sets (DM-06)
- [ ] 5.14 · Sibling-set confidence (DM-11)
- [ ] 5.15 · Supply items, lots and stock movements with expiry dates (DM-09)
- [ ] 5.16 · Artisan advances (DM-03)

### Engines

- [ ] 5.17 · Corporate workflow saga, each step advanced by staff (ENG-02)
- [ ] 5.18 · Minimal commission path, if chosen (ENG-06) — *deferred under 0139. Custom enquiries are reviewed manually.*

### Exit test

The stage is finished when all of these pass.

- [ ] 5.19 · A corporate order runs quote → PO → advance → plan → assemble → deliver → balance → impact report
- [ ] 5.20 · Demonstrated to you

---

## After launch

*Built when triggered.* Each track is built when its trigger arrives: write the module, apply its schema, register it in the seed host, replay its events from the archive, switch it on.

### Tracks, in order

- [ ] L.01 · Corporate workflow automation (ENG-02) — *when: after 3–5 corporate orders run by hand*
- [ ] L.02 · Artisan lite app: email invitations for artisan-only account creation (0142, R-0045), OTP sign-in, device tokens, `bff-artisan`, website controls for artisans to mark their own pieces Available or Not available (0141) — *when: when confirming availability for artisans becomes a bottleneck*
- [ ] L.03 · Festival themes and banners (DM-14) — *when: before Diwali 2027*
- [ ] L.04 · Automated data export and erasure (DM-01) — *when: first real request, or volume*
- [ ] L.05 · API payout rail — *when: above about 30 payouts a month*
- [ ] L.06 · Corporate portal and self-serve ceiling — *when: repeat accounts ask to reorder*
- [ ] L.07 · Support desk (DM-16 Support) — *when: a shared inbox stops coping*
- [ ] L.08 · OpenSearch projection (DM-15 Search) — *when: past a few hundred listings, or Hindi search*
- [ ] L.09 · ClickHouse analytics (DM-17) — *when: dashboards slow the live databases*
- [ ] L.10 · Custom commissions, artisan self-registration, coupons — *when: blueprint phases 2–3*
- [ ] L.11 · Hand-built partitions converted to month functions (data-model revision) — *when: before October 2027*
