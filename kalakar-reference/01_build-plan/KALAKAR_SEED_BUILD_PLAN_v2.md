# KALAKAR — SEED BUILD PLAN v2

**The first website, built on the full data-model foundation, and how it grows into the planned platform.**

19 November 2026 · **Status: adopted by the founder.** Updated 27 November 2026: video added
(§A2 item 8, §B15) and the story card placed in packing (stage 2). Replaces Seed Build Plan v1 and
`KALAKAR_BUILD_HANDOFF_v1.md`. Companion: `KALAKAR_BUSINESS_REVIEW_v2.md`.
Governed by System Blueprint 1.2, DM-00 2.5, and the eighteen data-model documents as closed by
`KALAKAR_HANDOFF_v35.md`.

The document has two parts:
- **Part A** (one page) is for the founder.
- **Part B** is the working instructions for Claude Code. Give it this file and tell it which stage
  to work on.

---

# PART A · FOR THE FOUNDER

## A1 · What this plan does

- **The data models stay as they are.** Every service keeps its own folder, database, schema file,
  test suite and events. What changes from the blueprint is how they run: one program on one server,
  instead of thirty containers on Kubernetes.
- **Six stages, 0 to 5:**
  - The public catalogue goes live after stage 1.
  - Consumer checkout opens after stage 4.
  - The corporate desk (staff-operated, in the admin console) comes after stage 5.
- **Time, working near full-time:**
  - About 13–20 weeks to consumer launch.
  - About 16–25 weeks to the corporate desk.
  - Part-time, multiply by 1.5–2.
  - When stage 1 finishes, compare the real weeks with the estimate and re-plan.
- **Corporate orders never wait for the software.** Pilots, and the Diwali 2027 orders if needed,
  can run by hand from spreadsheets and bank transfers, as the business review says. Stage 5
  automates the desk; it doesn't gate sales.
- **Cost: about ₹4,600–6,000 a month** (estimates; check current prices before buying):

| Item | ₹ / month |
|---|---|
| Linux server, 8 GB RAM | ~3,900 |
| Key-management service (the privacy vault's encryption keys) | ~400–800 |
| Snapshots, off-site backups, object storage | 200–500 |
| Domain | ~100 |
| Email, error tracking, uptime, CDN (free tiers at first) | 0 |

WhatsApp, SMS and payment-gateway fees are per message or per payment, and sit in the Cost Model's
own lines. Video adds storage and delivery cost that grows with views. Short clips at 720p keep it
small at first; measure it from the monitoring page after launch.

## A2 · What changed from v1

1. **A key-management service (AWS KMS) is added.** The privacy vault records a KMS key for every
   encryption key and cannot run without one.
2. **The server starts at 8 GB.** It hosts 20 PostgreSQL databases, four MongoDB databases and the
   apps.
3. **Schemas are never edited.** Services added later rebuild their history from an event archive
   that the relay writes, so DM-16's seven-day outbox clean-up no longer clashes with "keep
   everything" (§B9).
4. **Artisan monthly capacity is missing from DM-05.** It needs a small data-model revision before
   stage 5. Until then, track it in a spreadsheet.
5. **Corporate made-to-order runs probably need the commission engine.** That is now a stage-5
   decision, not a hidden assumption.
6. **Facts updated to today:**
   - DM-00 is 2.5.
   - All errata are closed.
   - Support's table names are confirmed.
   - Three kill-switches must be engaged at launch.
   - `availability.confidence` ships with no version, so it is a stage-3 decision.
7. **Part B is new.** It gives each stage's technical work, and a map of every data model: where
   it lives, when it starts being used, what it publishes and consumes, and how.
8. **Video is added (27 Nov 2026).** Artisans at work on their profiles, and short videos of
   pieces, are a launch feature. DM-15 accepts only images and PDFs today, so it needs a small
   data-model revision, DM-15 v1.2, done in a separate session. Images are built first; video must
   be live before launch (stage 4). §B15 lists what the revision adds.

## A3 · Your decisions, and when they are asked

Claude Code asks each one only when its stage needs it (full table in §B14). Until you answer, a
feature that needs the decision stays switched off in production. In development it uses clearly
labelled test values, never invented "real" figures. Several of these must be approved by both
founders, because the system enforces two-person approval.

---

# PART B · FOR CLAUDE CODE

## B0 · How to work from this document

1. **Before each stage, read:**
   - This file.
   - `DM-00_DIGEST.md`, the conventions.
   - The DM documents this stage uses (listed per stage in §B8). Read the section a task names,
     and grep for the rest rather than reading whole documents.
2. **Source files** are in the repository at `kalakar-reference/02_data-models/DM-nn/`
   (`D:\Project Kalakar E-commerce\kalakar-reference\`; the folder's `README.md` gives each
   model's current version). Each folder holds:
   - The PDF.
   - The HTML source.
   - `DM-nn_schema.sql` (or `.js` for MongoDB).
   - `DM-nn_behavioural_tests.sql` (or `.js`).

   Copy each schema and test file into the repository at stage 0 (§B4) and record its md5 in
   `docs/data-model/MANIFEST.md`.
3. **Never edit a schema file or a test file.** If the code needs something a schema lacks, stop,
   write the need in `docs/data-model/REQUESTS.md`, and tell the founder. That is a data-model
   revision, done separately by the v35 method.
4. **When a decision row in §B14 comes due**, ask the founder one short question, record the answer
   in `docs/decisions/NNNN-title.md`, and continue.
5. **End every session** with `docs/build-log/YYYY-MM-DD.md`: what was built, what passed, what is
   next, and any open question.
6. **A stage is done only when its exit test (§B8) passes in CI** and the founder has seen it
   demonstrated.

## B1 · Rules that are never broken

The first four are enforced in CI.

1. **Boundaries.** A service or engine imports nothing from another's folder, only from
   `packages/`. Cross-service calls go through typed interfaces in `packages/contracts`.
2. **One database per service.** Never connect to another service's database. PostgreSQL cannot
   join across databases, so the boundary enforces itself.
3. **Outbox in the same transaction.** Every state change writes its domain event, and its
   `AuditRecorded` event, to that service's outbox in the transaction that changes the state.
   Publish every catalogued event (§B7), even when nothing consumes it yet. Nothing calls a broker
   except the relay.
4. **Schemas whole and unmodified.** Each DM schema is migration 0001 of its service. Its md5 must
   match `MANIFEST.md`, and its behavioural suite runs in CI.
5. **Each service keeps its own `main.ts`** beside its module, so it can be started alone.
6. **Money** is integer paise (`bigint`) end to end, through `packages/money`. No floats, ever.
7. **Identifiers:**
   - Primary keys are UUIDv7.
   - Anything shown to a person, or used as an event key, is a display ID:
     `<prefix>_<26 Crockford base32 chars>`, decoding to the UUID (DM-00 §06).
   - Use only prefixes from DM-00's registry.
8. **Personal data** (names, phones, emails, addresses, IP addresses) is stored only as privacy
   vault tokens (`tok_…`). It is detokenised only by a service with a grant, only at the moment of
   use, and never logged.
9. **Isolation:**
   - `SERIALIZABLE` for ledger postings, multi-piece reservations and provenance appends.
   - `READ COMMITTED` + `FOR UPDATE` for invoice numbers.
   - `READ COMMITTED` otherwise.
   - Retry only on SQLSTATE `40001`/`40P01`: five attempts, jittered backoff.
   - Lock several rows of one kind in ascending primary-key order. Never hold a lock across a
     network call.
10. **Idempotency:**
    - Keys are derived from the operation's natural identity, not random.
    - Consumers insert `processed_event (consumer_group, event_id)` with `ON CONFLICT DO NOTHING`
      in the same transaction as their effect. Zero rows means "already handled".
    - Gapless numbers come only from `series_counter … FOR UPDATE` inside the inserting transaction.
11. **Configuration that changes over time** lives in `rule_version` rows (effective-dated,
    approved), never in environment variables or code constants.
12. **Kill-switches** are read through `switch_engaged(key)`. A missing row reads as engaged.
    Changes are made by a person through the admin console, never by a migration.

## B2 · Technology

| Concern | Choice | Source |
|---|---|---|
| Runtime | Node.js 22 LTS, TypeScript (strict) | Blueprint |
| Services | NestJS, one module per service and engine | Blueprint |
| Buyer site | Next.js (App Router), React, Tailwind | Blueprint |
| Admin and ops consoles | React + Vite (+ Tailwind for consistency) | Blueprint / plan choice |
| Relational store | PostgreSQL 16, one server, 20 databases | Blueprint, seed profile |
| Document store | MongoDB, one node as a replica set; version chosen at stage 0 | Seed profile |
| PostgreSQL access | `pg` (node-postgres) with hand-written SQL in repositories. **No ORM, and no ORM migrations**: the DM schemas are the migrations | Plan choice |
| MongoDB access | Official `mongodb` driver. No Mongoose: validation lives in the database's validators | Plan choice |
| Monorepo | pnpm workspaces (Turborepo optional) | Plan choice |
| Contracts | OpenAPI (HTTP) + AsyncAPI (events), generated from code, checked in CI | Blueprint |
| Tests | Jest + Supertest (unit, API), Testcontainers (real PostgreSQL and MongoDB), Playwright (journeys) | Blueprint |
| CI/CD | GitHub Actions | Blueprint |
| Payments in | Razorpay behind a gateway adapter | Blueprint |
| Payouts out | Manual rail adapter: the system builds the batch, a founder transfers and records the bank reference. API rail later | Seed profile |
| Messages | WhatsApp Business Cloud API (artisans, outbound only), email (Amazon SES or equivalent) for buyers, an SMS provider as fallback | Blueprint |
| Logistics | A shipping-aggregator API behind an adapter (vendor chosen at stage 2) | Blueprint |
| Media | S3-compatible bucket + CDN | Seed profile |
| Keys | AWS KMS (ap-south-1) for the vault's CMKs and peppers | DM-01 |
| Auth | JWT access + rotating refresh tokens; Google OAuth for buyers; staff email + password + TOTP (passkeys later) | Blueprint D-19 |
| Hosting | One Linux VM, 8 GB, Docker Compose | Seed profile |

## B3 · Repository

```
kalakar/
├─ apps/
│  ├─ web-buyer/          [1] Next.js — public site; checkout [3]
│  ├─ web-admin/          [1] React + Vite — staff console
│  ├─ web-ops/            [2] React + Vite — hub console
│  ├─ web-artisan/        [–]
│  └─ web-corporate/      [–]
├─ services/              (folder → service → database)
│  ├─ gateway/            [0] HTTP edge: auth check, rate limits, routing to BFFs
│  ├─ bff-buyer/ [1]  bff-admin/ [1]  bff-ops/ [2]  bff-artisan/ [–]  bff-corporate/ [–]
│  ├─ privacy-vault/      [1] SVC-20 · DM-01 · kalakar_vault
│  ├─ identity/           [1] SVC-01 · DM-02 · kalakar_identity
│  ├─ artisan/            [1] SVC-02 · DM-05 · kalakar_artisan
│  ├─ piece/              [1] SVC-03 · DM-06 · kalakar_piece
│  ├─ provenance/         [1] SVC-04 · DM-07 · kalakar_provenance
│  ├─ catalogue/          [1] SVC-05 · DM-10 · kalakar_catalogue (MongoDB)
│  ├─ search/             [1] SVC-06 · DM-15 templates — seed: text index behind the contract
│  ├─ media/              [1] SVC-07 · DM-15 · kalakar_media (MongoDB)
│  ├─ availability/       [3] SVC-08 · DM-11 · kalakar_availability
│  ├─ order/              [3] SVC-09 · DM-12 · kalakar_order
│  ├─ payment/            [2] SVC-10 · DM-04 · kalakar_payment (gateway part [3])
│  ├─ logistics/          [2] SVC-11 · DM-08 · kalakar_logistics
│  ├─ hub-ops/            [2] SVC-12 · DM-09 · kalakar_hub
│  ├─ ledger/             [2] SVC-13 · DM-03 · kalakar_ledger
│  ├─ corporate/          [5] SVC-14 · DM-13 · kalakar_corporate
│  ├─ notification/       [2] SVC-15 · DM-16 · kalakar_notification (MongoDB)
│  ├─ analytics/          [–] SVC-16 · DM-17 ClickHouse half
│  ├─ support/            [–] SVC-17 · DM-16 · kalakar_support (MongoDB)
│  ├─ audit/              [1] SVC-18 · DM-17 · kalakar_audit
│  └─ campaign/           [–] SVC-19 · DM-14 · kalakar_campaign (not deployed)
├─ engines/               (DM-18; one schema file creates all six databases)
│  ├─ order-fulfilment/   [3] ENG-01 · kalakar_eng_order
│  ├─ corporate-workflow/ [5] ENG-02 · kalakar_eng_corporate
│  ├─ pricing/            [2] ENG-03 · kalakar_eng_pricing
│  ├─ delivery-promise/   [3] ENG-04 · kalakar_eng_promise
│  ├─ payout/             [2] ENG-05 · kalakar_eng_payout
│  └─ commission/         [–] ENG-06 · kalakar_eng_commission (kill-switches engaged)
├─ packages/  contracts · events · ids · money · db · mongo · outbox · permissions · privacy ·
│             flags · rules · sagas · audit · observability · ui · testing
├─ hosts/seed/            [0] loads every built module, binds contracts in-process,
│                             runs the outbox relay, the event archive and scheduled jobs
├─ infra/  compose/ [0]   scripts/ [0] (bootstrap, backup, restore)   terraform/ [–]   k8s/ [–]
└─ docs/   data-model/ (MANIFEST, REQUESTS, copies of DM-00_DIGEST) · decisions/ · build-log/ · runbooks/
```

The folder names `services/ledger` and `services/logistics` replace v1's `payout` and `batch`, so
that the folder, service and database names agree.

Inside every service, use the blueprint's layout:
- `src/domain` (pure, no I/O)
- `src/application`
- `src/infrastructure` (repositories, `migrations/0001_dm-NN_schema.sql`, outbox, consumers)
- `src/api`, `src/events`
- `contracts/`
- `tests/unit`, `tests/integration` (with the DM behavioural suite copied in as-is)
- `docs/`

`[n]` is the stage that builds it. `[–]` means the folder, README, contract stub and schema copy
exist, but nothing is deployed.

## B4 · Databases: creating them exactly as the suites expect

**PostgreSQL**, one server, superuser bootstrap. In `infra/scripts/bootstrap-pg.sh`:

1. For each service database except the engines, create it the way the suites were run:
   `CREATE DATABASE kalakar_<name> TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'`.
   Then apply the schema as superuser: `psql -v ON_ERROR_STOP=1 -d kalakar_<name> -f DM-NN_schema.sql`.
2. **DM-18 is different.** Run it against the `postgres` database: it creates and `\connect`s its
   six databases itself.
3. **The schemas need superuser for two reasons.** They create roles, and some run
   `CREATE EXTENSION btree_gist`. The test suites also need `dblink` (DM-14, DM-18). The official
   `postgres:16` image includes both.
4. **After applying, set every LOGIN role's password from the secret store**
   (`ALTER ROLE … PASSWORD`). This does not touch the schema file:
   - DM-08 ships `migrator_pw`/`app_pw`, and DM-09 ships `set-by-secret-manager`. Both must be
     replaced.
   - The other schemas create LOGIN roles with no password.
5. **Roles come in threes per database:**
   - `_owner`: NOLOGIN, owns the objects.
   - `_migrator`: runs later migrations.
   - `_app`: what the service connects as; it holds exactly the grants the schema gives.

   Role names are unique across all services (checked), so every database can share one server.
6. **Connections:** each service connects as its `_app` role with a pool of 2–3 connections.
7. **Databases (20):**
   - Services: `kalakar_vault`, `kalakar_identity`, `kalakar_ledger`, `kalakar_payment`,
     `kalakar_artisan`, `kalakar_piece`, `kalakar_provenance`, `kalakar_logistics`, `kalakar_hub`,
     `kalakar_availability`, `kalakar_order`, `kalakar_corporate`, `kalakar_audit`.
   - Engines: `kalakar_eng_order`, `kalakar_eng_corporate`, `kalakar_eng_pricing`,
     `kalakar_eng_promise`, `kalakar_eng_payout`, `kalakar_eng_commission`.
   - `kalakar_campaign` (DM-14): CI only, not created in production.

**MongoDB.** Apply `DM-10_schema.js`, `DM-15_schema.js` and `DM-16_schema.js` as the root user
against `admin`, as the suites do. They create their own users and roles, and four databases:
`kalakar_catalogue`, `kalakar_media`, `kalakar_notification` and `kalakar_support`.

**Stage-0 decision (MongoDB version):**
- The three suites were written for the legacy `mongo` shell and proven on 3.6.8.
- Choose the production version (Atlas-compatible, for the later move), then do one of two things:
  - keep a legacy-shell runner image for the suites, or
  - port the suites to `mongosh`, recording every change as a departure in
    `docs/data-model/REQUESTS.md` and getting the founder's approval.
- Rerun all three suites on the chosen server version before stage 1.

## B5 · Shared packages: DM-00 turned into code

| Package | Implements (DM-00 section) |
|---|---|
| `ids` | UUIDv7 mint; display ID encode/decode (Crockford base32, first char 0–7); prefix registry; verification reference only through SVC-04 (§06) |
| `money` | Paise type, no floats, rounding rules, GST helpers that read rates from `gst.hsn` rule versions (§05) |
| `events` | Envelope type with all 16 fields (`event_id` … `payload`); schema per event; additive-only evolution (§15, §16) |
| `outbox` | Write helper (same transaction); relay that sweeps by `status` with `SKIP LOCKED` (the only place it appears); delivery to in-process consumers; the event archive writer (§B9) |
| `db` | Pool per service, transaction helper with isolation level, `40001`/`40P01` retry with recompute callback, ascending-key lock helper (§22) |
| `mongo` | Client per service; helpers that surface a validator's failing clause name |
| `rules` | `rule_version` reader by instant (`effective` range, non-draft), pinning helper (§19) |
| `sagas` | Saga primitive over DM-18's tables: instance, steps, compensation log (§18) |
| `audit` | Builds `AuditRecorded` for every state change, with actor, `on_behalf_of`, elevation and diff, keyed `audit_<UUIDv7>` (DM-17 §03) |
| `privacy` | Vault client: tokenise, detokenise with purpose, consent check; PII field annotations; a log redactor (§14) |
| `permissions` | Permission catalogue constant from DM-02; guard decorators; step-up and dual-control helpers |
| `flags` | `switch_engaged(key)` readers per service (a missing row means engaged) |
| `testing` | Testcontainers helpers that create databases exactly as §B4; fixture builders that mint correct IDs |

## B6 · Data-model map: which model, where, when, and how

Each entry gives:
- **DB:** service folder, service number and database.
- **Stage:** when it goes live.
- **Live and idle tables.** Every table exists from the first migration; "idle" means no code
  writes it yet.
- **Publishes:** its topic and events.
- **Consumes:** its events from the catalogue. Wire a consumer only once both sides are built.
- **Rules:** its rule sets and switches.
- **How:** notes on building it.

Every service also publishes `AuditRecorded` on `kalakar.platform.audit.v1`, and consumes
`ErasureCompleted` if it holds vault tokens.

### Foundation

**DM-01 Privacy Vault**
- **DB:** `privacy-vault/` · SVC-20 · `kalakar_vault` · v1.2.
- **Stage:** 1.
- **Live tables:** `principal`, `token_class`, `retention_class`, `service_token_grant`,
  `cmk_register`, `principal_dek`, `token_mapping`, `consent_purpose`, `consent_notice`,
  `consent_record`, `detokenisation_log`, `retention_binding`, `pepper_register`,
  `normaliser_register`. Also `rights_request` and `rights_request_scope` through a plain admin form.
- **Idle tables:** `dsar_export_artifact`, `detokenisation_budget`, `pepper_rotation`, and
  `erasure_tombstone` (written at the first erasure).
- **Publishes:** `kalakar.platform.privacy.v1`: `ConsentRecorded`, `ConsentWithdrawn`,
  `ErasureRequested`, `ErasureCompleted`, `ExportCompleted`.
- **Consumes:** `UserRegistered`, `OrderClosed`.
- **Rules:** `consent.notice` (lawyer).
- **How:**
  - Envelope encryption. Each principal's data key is wrapped by the retention class's CMK in
    AWS KMS, and unwrapped only in this service's memory.
  - Every detokenisation writes `detokenisation_log` in the same transaction.
  - Monthly partitions come from `app.add_detokenisation_log_month(date)`.
  - Seed five retention classes, including `pseudonymous`. `_pid` is minted here
    (HMAC-SHA-256, 16 bytes, DM-01 §06), but nothing uses it yet.

**DM-02 Identity & Access**
- **DB:** `identity/` · SVC-01 · `kalakar_identity` · v1.2.
- **Stage:** 1.
- **Live tables:** `user_account`, `credential`, `oauth_identity`, `mfa_enrolment` (TOTP),
  `session`, `refresh_token`, `permission`, `role`, `role_permission`, `role_assignment`,
  `super_admin_floor`, `invitation`, `dual_control_request`, `auth_event`.
- **Idle tables:** `device_token`, `otp_challenge` (artisan app), `assignment_scope` screens,
  `direct_grant`, `break_glass_session`.
- **Publishes:** `kalakar.identity.user.v1`: `UserRegistered`, `RoleGranted`, `RoleRevoked`,
  `MfaEnrolled`, `InvitationAccepted`, `StepUpPerformed`.
- **Consumes:** `ArtisanVerified`.
- **How:**
  - Buyers sign in with Google. Staff use an invitation, then email + password + TOTP.
  - Step-up is required for money actions. Dual control lets a second person approve.
  - Both founders need staff accounts; no one approves their own request.
  - `auth_event` is keyed by its UUIDv7, minted before the write and reused on retry. Its months
    come from `app.add_auth_event_month(date)`.
  - Roles are seeded; there is no role-builder screen yet.

**DM-17 Audit (PostgreSQL half)**
- **DB:** `audit/` · SVC-18 · `kalakar_audit` · v1.2.
- **Stage:** 1.
- **Live tables:** `audit_action`, `audit_record`, `rule_version`; from stage 4, `audit_day` and
  `merkle_anchor` as a nightly seal.
- **Idle tables:** `audit_disposal`, `audit_disposal_leaf`, and the whole ClickHouse half
  (`DM-17_analytics_schema.sql` and its tests; SVC-16).
- **Publishes:** nothing. It has no outbox; its own acts are audit rows.
- **Consumes:** `AuditRecorded` from every service and engine.
- **How:**
  - The audit record's ID is the producer's UUIDv7, so a duplicate is refused by the key.
  - Months come from `app.add_audit_month(date)`.
  - Admin screens: audit trail by entity and by person.

### Supply

**DM-05 Artisan**
- **DB:** `artisan/` · SVC-02 · `kalakar_artisan` · v1.2.
- **Stage:** 1.
- **Live tables:** `cluster`, `applicant` (field-verified path F-04), `artisan`, `artisan_craft`,
  `payout_rate` (with `trader_benchmark_minor`), `agreement`, `consent_reference`, `kill_switch`;
  `reliability_metric` from stage 3.
- **Idle:** the self-registration path (F-05).
- **Publishes:** `kalakar.supply.artisan.v1`: `ArtisanVerified`, `ArtisanStatusChanged`,
  `PayoutRateChanged`, `AgreementSigned`, `PublicProfileChanged`, `ReliabilityRecomputed`.
- **Consumes:** `AdvanceIssued`, `AssetApproved`, `AssetErased`, `ConsentRecorded`, `CraftMerged`,
  `CraftUpdated`, `PayoutReleased`.
- **Rules:** `payout.rate.<artisan>` (pinned by the piece at agreement).
- **Switch:** `artisan_self_registration` is seeded **open**. Engage it before launch.
- **How:**
  - Lowering a payout rate needs dual control.
  - **Gap:** there is no monthly-capacity field. Request DM-05 v1.3 before stage 5 (§B15).

**DM-06 Piece & Sibling Sets**
- **DB:** `piece/` · SVC-03 · `kalakar_piece` · v1.1.
- **Stage:** 1.
- **Live tables:** `piece_state`, `piece_state_transition`, `piece_location_transition`,
  `rule_version`, `piece`, `piece_tag`, `piece_condition_note`, `piece_ready_report`,
  `availability_event_held`; `sibling_set` from stage 5.
- **Idle:** `piece_submission` (artisan self-listing).
- **Publishes:** `kalakar.supply.piece.v1`: `PieceCreated`, `PieceListed`, `PieceStateChanged`,
  `PieceLocationChanged`, `PieceRetired`, `SiblingSetChanged`, `PieceReadyReported`.
- **Consumes:**
  - From artisan: `ArtisanStatusChanged`, `ArtisanVerified`.
  - From media: `AssetApproved`, `AssetErased`, `AssetWithdrawn`.
  - From logistics: `BatchArrived`, `BatchDispatched`, `BatchSealed`.
  - From hub: `ItemDispatched`, `ItemReceived`, `QCFailed`, `QCPassed`.
  - From catalogue: `ListingPublished`, `ListingUnpublished`.
  - From availability: `PiecesReserved`, `ReservationConfirmed`, `ReservationExpired`,
    `ReservationReleased`.
  - From provenance: `VerificationReferenceMinted`.
- **Rules:** `hold.rules`.
- **How:**
  - A piece's state and its location are two separate axes. A state never names a place, and a
    location never implies a commercial outcome.
  - Tags carry the verification reference minted by SVC-04.

**DM-07 Provenance**
- **DB:** `provenance/` · SVC-04 · `kalakar_provenance` · v1.1.
- **Stage:** 1.
- **Live tables:** `provenance_event_type`, `provenance_chain`, `provenance_event`,
  `gi_registration`, `piece_gi_claim`, `maker_public_projection`, `withheld_asset`;
  `chain_verification_run` nightly from stage 4.
- **Publishes:** `kalakar.supply.provenance.v1`: `VerificationReferenceMinted`,
  `ProvenanceRecorded`.
- **Consumes:** `AssetApproved`, `AssetErased`, `AssetWithdrawn`, `BatchDispatched`,
  `CorporateOrderDelivered`, `ItemDispatched`, `ItemReceived`, `OrderDelivered`, `PieceCreated`,
  `PieceReadyReported`, `PublicProfileChanged`, `QCFailed`, `QCPassed`, `ReturnReceived`.
- **How:**
  - Provenance appends are a hash chain under `SERIALIZABLE`.
  - The public scan-a-tag page reads `maker_public_projection`, which shows consented fields only.
  - GI claims need dual control.

**DM-08 Batch & Logistics**
- **DB:** `logistics/` · SVC-11 · `kalakar_logistics` · v1.2.
- **Stage:** 2.
- **Live tables:** `courier`, `cluster_closure`, `batch_departure`, `batch`, `manifest_line`,
  `consignment`, `tracking_status_map`, `tracking_event`, `tracking_event_once`,
  `rate_card_version`. From stage 3: `pincode_serviceability`, `serviceability_sync`.
- **Recorded by hand first:** `discrepancy`, `inbound_freight`.
- **Publishes:** `kalakar.supply.batch.v1`: `BatchSealed`, `BatchDispatched`, `BatchArrived`,
  `BatchReconciled`, `DiscrepancyRaised`, `ClusterCalendarChanged`; and `ConsignmentStatusChanged`
  (keyed by the shipment's display ID).
- **Consumes:** `ArtisanStatusChanged`, `ArtisanVerified`, `DamageRecorded`, `ItemPacked`,
  `ItemReceived`, `OrderPaid`, `PieceReadyReported`, `PieceStateChanged`, `ReliabilityRecomputed`.
- **Rules:** `logistics.rate_card.<courier>` (pinned at label time).
- **How:**
  - A consignment's identity is `(courier_id, awb)`; it has no display ID.
  - Courier webhooks need HMAC verification, a replay window and dedup.
  - Tracking months come from `app.add_tracking_event_month(date)`.

**DM-09 Hub Operations & Stock**
- **DB:** `hub-ops/` · SVC-12 · `kalakar_hub` · v1.2.
- **Stage:** 2.
- **Live tables:** `hub`, `bin`, `rule_version`, `intake_record`, `qc_finding_code`, `qc_attempt`,
  `qc_finding`, `packing_record`, `dispatch_record`, `hub_exception`. From stage 5: `supply_item`,
  `supply_lot`, `stock_movement` (hamper components with expiry dates).
- **Publishes:**
  - `kalakar.supply.hub.v1`: `ItemReceived`, `QCPassed`, `QCFailed`, `ItemPacked`,
    `ItemDispatched`, `DamageRecorded`.
  - `kalakar.supply.stock.v1`: `StockReceived`, `StockIssued`, `StockAdjusted`, `LotExpired`,
    `ReorderPointBreached`.
- **Consumes:** `BatchArrived`, `BatchReconciled`, `ComponentsCommitted`, `CraftMerged`,
  `CraftUpdated`.
- **Rules:** `qc.checklist.<craft>` (pinned by the QC attempt), `packing.spec` (pinned by the
  packing record).
- **How:**
  - Every piece passes through the hub; there is no exception.
  - `stock_movement` is keyed by its UUIDv7. Its months come from
    `app.add_stock_movement_month(date)`.
  - The migration file is only for upgrading an existing 1.1 database. A fresh build doesn't
    need it.

### Demand

**DM-10 Catalogue & Craft Taxonomy**
- **DB:** `catalogue/` · SVC-05 · MongoDB `kalakar_catalogue` · v1.1.
- **Stage:** 1.
- **Live collections:** `locale` (English first), `craft`, `slug_history`, `category`, `listing`,
  `localised_text`, `collection`, `collection_entry`, `invariant`.
- **Idle:** `craft_alias`, `craft_operation` (merge and split); Hindi.
- **Publishes:** `kalakar.demand.catalogue.v1`: `ListingPublished`, `ListingUpdated`,
  `ListingUnpublished`, `CraftUpdated`, `CraftMerged`, `CraftSplit`, `CollectionChanged`.
- **Consumes:** `ConfidenceChanged`, `CraftMerged` (its own), `PieceRetired`, `PieceStateChanged`,
  `PublicProfileChanged`, `VerificationReferenceMinted`.
- **How:**
  - Write through MongoDB transactions, so the document and its outbox entry are written together
    (that needs the replica set).
  - Each validator clause has a name. Map a refused write to its clause name for the admin UI.
  - Slugs are permanent, and old ones redirect through `slug_history`.

**DM-15 Media (Search templates idle)**
- **DB:** `media/` · SVC-07 · MongoDB `kalakar_media` · v1.1.
- **Stage:** 1.
- **Live collections:** `upload_session`, `asset`, `intake_rule_version`, `likeness_consent`,
  `invariant`; `purge_record` by hand.
- **Idle:** all six OpenSearch index templates (SVC-06). In the seed, `search/` serves the Search
  contract from a MongoDB text index.
- **Publishes:** `kalakar.platform.media.v1`: `AssetApproved`, `AssetRejected`, `AssetWithdrawn`,
  `AssetErased`.
- **Consumes:** `ConsentRecorded`, `ErasureCompleted`.
- **Rules:** **`media.intake` v1 — no upload is accepted until it exists** (two approvers).
- **How:** uploads go to S3 with presigned URLs and are approved by staff. A person's likeness
  needs consent.
- **Video:** not in v1.1 (`media_kind` is only `image` or `document`). It arrives with DM-15 v1.2
  (§B15). Until then, build images only.

**DM-11 Availability & Reservation**
- **DB:** `availability/` · SVC-08 · `kalakar_availability` · v1.1.
- **Stage:** 3.
- **Live tables:** `rule_version`, `reservation_transition`, `reservation_close_reason`,
  `reservation_candidate`, `reservation`, `reservation_piece`, `late_capture`,
  `availability_confirmation`, `artisan_reliability`; `sibling_set_aggregate` from stage 5.
- **Idle:** the Redis fast path (not in the seed; the reservation row decides).
- **Publishes:** `kalakar.demand.availability.v1`: `PiecesReserved`, `ReservationConfirmed`,
  `ReservationExpired`, `ReservationReleased`, `ConfidenceChanged`.
- **Consumes:** `CorporateOrderCancelled`, `PieceListed`, `PieceLocationChanged`,
  `PieceReadyReported`, `PieceRetired`, `PieceStateChanged`, `ReliabilityRecomputed`,
  `SiblingSetChanged`.
- **Rules:**
  - **`availability.confidence` ships with no version** (stage-3 decision).
  - `availability.village_staleness` is seeded at 60 days and read live.
- **How:**
  - Multi-piece reservations run `SERIALIZABLE`.
  - Late capture: re-bind the reservation if the piece is still free, otherwise refund
    automatically.

**DM-12 Order**
- **DB:** `order/` · SVC-09 · `kalakar_order` · v1.2.
- **Stage:** 3.
- **Live tables:** all 15: `order_transition`, `address`, `cart`, `cart_line`, `cart_merge`,
  `customer_order`, `order_line`, `allocation`, `order_promise`, `shipment`,
  `shipment_allocation`, `timeline_entry`, `return_request`, and the outbox and dedup tables.
- **Idle:** commission order lines, multi-address shipping.
- **Publishes:** `kalakar.demand.order.v1`: `OrderPlaced`, `OrderPaid`, `OrderCancelled`,
  `OrderDelivered`, `ReturnRequested`, `ReturnReceived`, `OrderClosed`.
- **Consumes:** `BatchArrived`, `BatchDispatched`, `CommissionAccepted`,
  `ConsignmentStatusChanged`, `InvoiceIssued`, `ItemDispatched`, `ItemPacked`, `PaymentCaptured`,
  `PaymentFailed`, `QCFailed`, `QCPassed`, `RefundCompleted`, `ReservationConfirmed`.
- **How:**
  - The guest cart lives in the browser until login, then merges through `cart_merge`.
  - Addresses are vault tokens.
  - The promise shown to the buyer is stored on the order.

**DM-13 Corporate**
- **DB:** `corporate/` · SVC-14 · `kalakar_corporate` · v1.1.
- **Stage:** 5.
- **Live tables:** all 21 (transitions, `rule_version`, accounts, contacts, sites, hampers and
  components, sample kits, quotes and versions, purchase orders, corporate orders, plan lines,
  hamper units, allocations, supply commitments, deliveries, delivery units, impact reports,
  outbox, dedup), operated by staff in the admin console.
- **Idle:** self-serve. `corporate.self_serve_ceiling` ships with no version, so every quote is
  reviewed by ops.
- **Publishes:** `kalakar.demand.corporate.v1`: `QuoteRequested`, `QuoteApproved`,
  `CorporateOrderConfirmed`, `ComponentsCommitted`, `CorporateOrderDelivered`,
  `CorporateOrderCancelled`, `ImpactReportGenerated`.
- **Consumes:** `ConsignmentStatusChanged`, `ItemPacked`, `ItemReceived`, `PaymentCaptured`,
  `ProvenanceRecorded`, `QCFailed`, `ReservationConfirmed`.
- **How:** see the stage-5 decisions on made-to-order (ENG-06) and bank-transfer advances (§B14).

**DM-14 Campaign & Merchandising**
- **DB:** `campaign/` · SVC-19 · `kalakar_campaign` · v1.2.
- **Stage:** not deployed. Its suite runs in CI.
- **Later first slice:** `theme`, `theme_schedule`, `banner`, `collection_feature` (before Diwali
  2027). Coupons come last.
- **Switch:** `consumer_coupons`.

**DM-16 Notification & Support**
- **DB:** `notification/` · SVC-15 · MongoDB `kalakar_notification` · v1.2.
- **Stage:** 2.
- **Live collections:** `notification` (with the in-app inbox), `delivery_attempt`,
  `template_version`, `delivery_rule_version`, `channel_preference`, `consent_mirror`,
  `suppression_entry`, `invariant`.
- **Idle (Support, `kalakar_support`):** `ticket`, `ticket_message`, `canned_response`,
  `csat_response`, `help_article_version`, `sla_rule_version`, `kill_switch`.
- **Publishes:**
  - `kalakar.platform.notification.v1`: `NotificationQueued`, `NotificationSent`,
    `NotificationFailed`.
  - Support, later, on `kalakar.platform.support.v1`.
- **Consumes:** the long list in DM-18 §13: user, artisan, batch, hub, order, payment, payout,
  corporate, commission and consent events.
- **Rules:** **`notification.delivery` v1 — no message is sent until it exists** (two approvers).
- **Switch:** `support_assistant` is seeded **engaged**, and stays so until the assistant's offline
  evaluation passes.
- **How:**
  - Two derived keys prevent double sends: the notification's `dedup_key` and the attempt's
    `send_key`, which is the provider's idempotency key.
  - Suppression is checked before every lifecycle or marketing send.
  - WhatsApp is the primary channel for artisans; buyers get email first, then SMS as fallback.

### Money

**DM-04 Payment & Invoicing**
- **DB:** `payment/` · SVC-10 · `kalakar_payment` · v1.2.
- **Stage:** invoices at 2, the gateway at 3.
- **Live tables:**
  - From stage 2: `hsn_rate`, `series_counter`, `invoice_register`, `invoice_line`.
  - From stage 3: `payment_intent`, `gateway_event`, `gateway_event_seen`, `refund`,
    `settlement`, `settlement_line`.
- **Publishes:** `kalakar.money.payment.v1`: `PaymentCaptured`, `PaymentFailed`, `InvoiceIssued`,
  `CreditNoteIssued`, `RefundCompleted`, `SettlementReconciled`.
- **Consumes:** `CorporateOrderCancelled`, `CorporateOrderConfirmed`, `OrderCancelled`,
  `ReturnReceived`.
- **Rules:** `gst.hsn` (pinned by the invoice; CA).
- **How:**
  - Invoice numbers are gapless from `series_counter` (`READ COMMITTED` + `FOR UPDATE`).
  - Razorpay webhooks: verify the HMAC, check the timestamp window, dedup through
    `gateway_event_seen`.
  - Gateway event months come from `app.add_gateway_event_month(date)`.

**DM-03 Ledger & Payout**
- **DB:** `ledger/` · SVC-13 · `kalakar_ledger` · v1.1.
- **Stage:** 2.
- **Live tables:** `account`, `posting`, `posting_line`, `artisan_account`, `payout`,
  `payout_line`, `payout_attempt` (manual rail), `reserve_movement`, `reserve_balance`,
  `trial_balance_run`; `advance` from stage 5.
- **Publishes:** `kalakar.money.payout.v1`: `PayoutScheduled`, `PayoutReleased`, `PayoutFailed`,
  `AdvanceIssued`, `ReserveShortfallForecast`, `PostingRecorded`.
- **Consumes:** `BatchReconciled`, `CorporateOrderCancelled`, `CorporateOrderConfirmed`,
  `CorporateOrderDelivered`, `CreditNoteIssued`, `DamageRecorded`, `InvoiceIssued`,
  `OrderDelivered`, `PaymentCaptured`, `PayoutRateChanged`, `QCPassed`, `RefundCompleted`,
  `ReturnReceived`, `SettlementReconciled`, `StockIssued`, `StockReceived`.
- **How:**
  - Double entry under `SERIALIZABLE`.
  - The daily trial balance must be zero.
  - Manual rail: build the payout batch, a founder pays it from the bank, then records the
    reference.

### Engines (DM-18, v1.2: one file creates six databases)

**ENG-03 Pricing**
- **DB:** `pricing/` · `kalakar_eng_pricing`.
- **Stage:** 2.
- **What it does:** multiplier bands by craft, payout → shop price, recomputed visibly. Consumes
  `CraftMerged`.
- **Rules:** **`pricing.bands` v2** (two approvers).

**ENG-05 Payout**
- **DB:** `payout/` · `kalakar_eng_payout`.
- **Stage:** 2.
- **What it does:**
  - A saga per payout: the due date is delivery + 7 days, plus a "due within 48 hours" list.
  - Consumes `OrderDelivered`, `CorporateOrderDelivered`, `ReturnRequested`, `ReturnReceived`,
    `PayoutReleased`, `PayoutFailed`.

**ENG-01 Order Fulfilment**
- **DB:** `order-fulfilment/` · `kalakar_eng_order`.
- **Stage:** 3.
- **What it does:**
  - Saga with compensation, covering the hub-held, village-held and QC-fail paths (F-01–F-03).
  - Consumes the batch, hub, order, payment and reservation events listed in DM-18 §03.

**ENG-04 Delivery Promise**
- **DB:** `delivery-promise/` · `kalakar_eng_promise`.
- **Stage:** 3.
- **What it does:**
  - Uses `rule_version`, `promise_computation` and `promise_computation_piece`.
  - Promises 24–48 h for hub-held pieces and 7 days for village-held pieces, honouring cluster
    closures.

**ENG-02 Corporate Workflow**
- **DB:** `corporate-workflow/` · `kalakar_eng_corporate`.
- **Stage:** 5.
- **What it does:** the saga tables are live, and an admin advances each step. Automation comes
  later.

**ENG-06 Commission**
- **DB:** `commission/` · `kalakar_eng_commission`.
- **Stage:** not deployed, unless the stage-5 decision brings a minimal path forward.
- **Switches:** `full_commission` is seeded **engaged**. `custom_builds` is seeded **open**:
  engage it before launch.

## B7 · Events in the seed profile

- **Transport:**
  1. Each service's outbox is swept by `hosts/seed`'s relay.
  2. The relay calls each subscribed consumer in-process, with consumer group =
     `<service>.<handler>`.
  3. The consumer dedupes on `processed_event`.
  4. A failing consumer gets retried with backoff. After N failures its event is `parked` and
     shows on the monitoring page.
- **Topics:**
  - `kalakar.identity.user.v1`
  - `kalakar.supply.{artisan,piece,provenance,batch,hub,stock}.v1`
  - `kalakar.demand.{catalogue,availability,order,corporate,campaign,commission}.v1`
  - `kalakar.money.{payment,payout}.v1`
  - `kalakar.platform.{privacy,media,notification,support,audit}.v1`
- **Ordering:** per aggregate (display ID), as a Kafka partition key would give.
- **Source of truth:** DM-18 §13 settles who consumes what. Where a producer's document and a
  consumer's disagree, the consumer's document decides. When a service is built, wire exactly the
  consumptions listed for it in §B6.

## B8 · Stages: the work, the data models, the exit test

### Stage 0 · Skeleton (2–3 weeks)

1. The code lives in `D:\Project Kalakar E-commerce` (decided 27 Nov 2026), with the build
   materials in `kalakar-reference/`. Run `git init` there, and ask the founder whether to add a
   GitHub remote (CI in step 6 needs one).
2. Create the monorepo (§B3) with pnpm workspaces, strict TypeScript, ESLint, and a dependency
   rule that enforces B1.1.
3. Write Docker Compose: PostgreSQL 16 (one server), MongoDB (replica set of one), MinIO (S3 for
   development), `hosts/seed`, and the three apps.
4. Copy all 18 schema files and all test files into their services and write `MANIFEST.md`
   (path, version, md5).
5. Write `infra/scripts/bootstrap-pg.sh` and `bootstrap-mongo.sh` exactly as §B4.
6. CI on GitHub Actions:
   - lint and typecheck;
   - the md5 check against `MANIFEST.md`;
   - every PostgreSQL DM suite on a fresh container, each must report its stated total;
   - the three MongoDB suites, after the stage-0 MongoDB version decision;
   - the dependency-boundary check;
   - unit tests.

   Expected totals:

   | DM | Assertions | DM | Assertions | DM | Assertions |
   |---|---|---|---|---|---|
   | 01 | 92 | 07 | 212 | 13 | 385 |
   | 02 | 88 | 08 | 176 | 14 | 361 |
   | 03 | 64 | 09 | 175 | 15 | 304 |
   | 04 | 64 | 10 | 179 | 16 | 575 |
   | 05 | 84 | 11 | 202 | 17 | 307 |
   | 06 | 214 | 12 | 239 | 18 | 488 |

   These are the documents' stated totals:
   - DM-17's includes its ClickHouse suite. Run that one only once analytics is built, and
     record the PostgreSQL-only count it reports at stage 0.
   - DM-02's and DM-09's exclude their migration checks.
   - If a suite's count differs from the table, stop and report it; don't adjust it.

7. Build the `packages/` (§B5): `ids`, `money`, `events`, `db`, `mongo`, `outbox` (relay and
   archive), `rules`, `audit`, `flags`, `testing`.
8. Write `hosts/seed`: module loader, in-process relay, event archive, job scheduler, health
   endpoint.
9. Schedule the month jobs (§B9) and run each once.
10. Record decision D-47 (the seed profile) in `docs/decisions/`.

**Exit:**
- Every schema applies cleanly.
- Every suite passes in CI with its expected total.
- A test event goes outbox → relay → consumer, is archived, and a redelivery is refused by
  `processed_event`.
- Every suite also passes with the clock set one year ahead, which proves no date-bound
  fixtures remain.

### Stage 1 · Supply and showroom (4–6 weeks)

**Data models:** DM-01, DM-02, DM-17 (PostgreSQL half), DM-05, DM-06, DM-07, DM-10, DM-15 (media,
plus a text index for search).

Build in this order:
1. `privacy-vault`, with the KMS integration.
2. `identity`: staff invitations, TOTP, step-up, dual control, roles seeded; Google sign-in for
   buyers.
3. `audit`, consuming `AuditRecorded`.
4. `bff-admin` with `web-admin`: staff and roles, approvals inbox, audit trail.
5. `artisan`: clusters, the field-verified applicant flow, agreement, payout rate, consents.
6. `media`: upload sessions to S3, staff approval. Ask the founder for `media.intake` v1 here.
   At the start of this stage, write the DM-15 v1.2 video request in
   `docs/data-model/REQUESTS.md` (§B15), then build images only.
7. `piece`: creation, tags, condition notes.
8. `provenance`: verification references, chain, GI registrations and claims.
9. `catalogue`: crafts, categories, listings, collections.
10. `search`: a text index behind the contract.
11. `bff-buyer` with `web-buyer`:
    - craft, category and collection pages;
    - artisan profiles (consented fields only);
    - product pages with provenance;
    - the scan-a-tag lookup;
    - a corporate gifting page with an enquiry form;
    - a privacy notice draft.
12. **Video, once DM-15 v1.2's schema and suite replace 1.1:**
    - Upload: presigned multipart upload to S3, from the admin console (field staff upload on
      artisans' behalf).
    - Processing: a job in `hosts/seed` runs ffmpeg to make H.264/AAC MP4 renditions (720p and
      480p) and a poster image, and strips all metadata, location included. One video at a time,
      so the 8 GB server stays responsive.
    - Review: staff approve videos like images. Anyone shown needs likeness consent.
    - Playback: HTML5 `<video>` with the poster, `preload="none"`, no autoplay with sound, served
      from S3 through the CDN with range requests.
    - Where: the artisan profile (at work), the product page (the piece), and work-in-progress.

**Exit:**
- A verified artisan is onboarded and a piece listed, with roles, audit and tokenisation working
  end to end.
- The public catalogue is live.
- A Playwright journey covers it.
- No personal value appears in any database except as a vault token, which a grep of every
  database proves.

### Stage 2 · Fulfilment spine (3–4 weeks)

**Data models:** DM-09, DM-08, DM-04 (invoices), DM-03, DM-16 (notification), ENG-03, ENG-05.

Build:
1. `hub-ops` and `logistics`, with `bff-ops` and `web-ops`:
   - batch manifest and arrival;
   - intake scan;
   - QC checklist with coded findings;
   - bins;
   - packing to the pinned spec, with the printed **story card** and care instructions in every
     parcel (Startup Plan). Generate it per piece as a PDF at packing, from the artisan's
     consented public profile, DM-07's `maker_public_projection` and the craft's text. No data-model
     change is needed;
   - dispatch and label through the shipping-aggregator adapter;
   - exception queue.
2. `payment` (invoices only).
3. `ledger` (postings, artisan accounts, manual payout rail, trial balance).
4. `notification` (WhatsApp, email, SMS adapters).
5. The `pricing` engine.
6. The `payout` engine.

Ask the founder for `pricing.bands` v2, `notification.delivery` v1, the GST decisions (CA), the
first QC checklists, the packing spec, and the shipping-aggregator vendor.

**Exit:** a piece goes village → batch → intake → QC → pack → dispatch → delivered → artisan
paid. The invoice is issued, the trial balance balances, and the artisan gets a WhatsApp message,
all driven from the consoles.

### Stage 3 · Consumer checkout (3–5 weeks)

**Data models:** DM-11, DM-12, DM-04 (gateway), ENG-01, ENG-04; DM-05's `reliability_metric`;
DM-08's pincode serviceability.

Build:
1. `availability`, with reservations under `SERIALIZABLE`.
2. `order`: cart and merge, addresses as tokens, promise stored on the order.
3. `payment`: the Razorpay adapter, with webhook security and settlements.
4. The `order-fulfilment` saga.
5. The `delivery-promise` engine.
6. Buyer pages: sign-in, cart, pincode check, prepaid checkout, order timeline, return request.

Ask the founder for `availability.confidence` and the Razorpay account.

**Exit:**
- A real paid order of a village-held piece completes to a paid artisan.
- A late-capture drill runs its encoded path.
- A QC-fail refund runs its encoded path.

### Stage 4 · Hardening and launch (1–2 weeks)

1. Encrypted off-site backups and **one tested restore** (§B13).
2. Rate limits at the gateway.
3. Security headers.
4. Nightly jobs: the audit seal (`audit_day` + `merkle_anchor`) and DM-07's
   `chain_verification_run`.
5. The privacy notice and consent wording, reviewed by a lawyer.
6. The live-mode gateway.
7. Engage `artisan_self_registration` and `custom_builds` through the admin console.
8. The monitoring page (§B12).
9. Video live on artisan profiles and product pages (stage 1, item 12). If DM-15 v1.2 has not
   landed, stop and tell the founder; launch waits for it.

**Exit:** ten orders from strangers, with no manual database fix, and videos playing on artisan
profiles.

### Stage 5 · Corporate desk (3–5 weeks)

**Data models:** DM-13, DM-06 `sibling_set`, DM-11 `sibling_set_aggregate`, DM-09 stock tables,
DM-03 `advance`, ENG-02. Also DM-05 v1.3 (capacity), once that revision exists.

Build the admin corporate desk:
- accounts and contacts;
- sample kits;
- hamper definitions;
- quotes and versions;
- purchase orders;
- advance and balance;
- production plan;
- assembly;
- deliveries;
- impact reports.

Answer the made-to-order and bank-transfer decisions before starting.

**Exit:** a corporate order runs quote → PO → advance → plan → assemble → deliver → balance →
impact report.

**If a signed corporate PO arrives before stage 3 is finished, build stage 5 before stage 3.** The
desk needs the spine, not the checkout. And corporate orders can always run by hand meanwhile.

## B9 · Scheduled jobs (in `hosts/seed`)

| Job | When | What |
|---|---|---|
| Outbox relay | Continuous (≈1 s) | Sweep `unsent` by status with `SKIP LOCKED`, deliver, mark `sent`; park after repeated failure |
| Event archive | With the relay | Append every delivered event to object storage as daily JSONL per topic (`archive/<topic>/<YYYY-MM-DD>.jsonl`), never deleted. A service built later replays from here, so no outbox has to be kept forever and no schema changes |
| Month partitions | Monthly, 10 days before month end | Call `app.add_auth_event_month`, `add_detokenisation_log_month`, `add_gateway_event_month`, `add_tracking_event_month`, `add_stock_movement_month`, `add_audit_month` for the month after next |
| Hand-built partitions | Alarm from **1 Sept 2027** | Partitions created by build-time loops, mainly `processed_event` in most PostgreSQL services, end at **December 2027**. Before October 2027, request a data-model revision that converts each to a month function. The alarm flags any service whose last month is under 3 months away |
| Audit seal | Nightly (stage 4) | `audit_day` seal and `merkle_anchor` (DM-17) |
| Provenance verification | Nightly (stage 4) | `chain_verification_run` (DM-07) |
| Trial balance | Daily (stage 2) | `trial_balance_run` must be zero; alert otherwise |
| Payouts due | Hourly (stage 2) | ENG-05's "due within 48 hours" list on the monitoring page |
| Serviceability sync | Nightly (stage 3) | Pull the pincode master into `pincode_serviceability` |
| Backups | Nightly | §B13 |

## B10 · External services and secrets

- **Secrets** live in a `.env` that is never committed (in production, the server's secret store
  or AWS Secrets Manager). They cover:
  - each database role's password;
  - KMS key IDs;
  - API keys for Razorpay, WhatsApp, email, SMS, the shipping aggregator and Google OAuth;
  - JWT signing keys.
- **Every inbound webhook** (gateway, courier, payout rail later): verify the HMAC signature,
  check a timestamp window, dedup by the provider's event ID, and use an IP allowlist where one is
  offered.
- **Every outbound call** goes through an adapter with an idempotency key. Never call a provider
  from inside a database transaction.
- **Video** needs no new account: masters and renditions go to the same S3, transcoded by ffmpeg
  inside the seed container, and delivered through the CDN.
- **Accounts the founder must open** (asked at the stage named in §B14): AWS (KMS, S3, SES), a
  Razorpay account, a WhatsApp Business account, an SMS provider, a shipping aggregator, a Google
  OAuth client, a domain.

## B11 · Security and privacy baseline

- **Staff:** MFA always; step-up for money actions; dual control where a DM requires it (payout
  rate decreases, GI claims, batch discrepancies, rule-version approvals).
- **Logs:** no personal data. Run the `privacy` redactor on every log line.
- **Consent** is checked before every marketing or lifecycle message. Suppression survives
  erasure.
- **Rights requests:** worked by hand from the admin console until volume justifies automation.
  Substantive DPDP duties apply from **13 May 2027**.

## B12 · Monitoring page (admin console)

The page shows:
- The Cost Model's four numbers: average order value, return rate, days to dispatch, artisans
  supplying reliably.
- Corporate pipeline by stage.
- Payouts due within 48 hours.
- Stuck sagas.
- Outbox lag and parked events.
- Failed payments and webhooks.
- Last good backup and last tested restore.
- The daily trial balance result.
- Partition horizon per service.

## B13 · Deployment and recovery

- **The server:** one 8 GB Linux VM in Mumbai (ap-south-1 or equivalent) running Docker Compose,
  with a reverse proxy and TLS. The buyer site goes through a free CDN plan.
- **Deploys** come from GitHub Actions on a tagged release: build images, apply any new
  migrations, then restart `hosts/seed`.
- **Backups:**
  - Nightly `pg_dump` per database, plus PostgreSQL WAL archiving.
  - Nightly `mongodump`.
  - The event archive (already in object storage).
  - All encrypted and copied off the machine.
- **Restore** is tested before launch and then quarterly, and recorded on the monitoring page.

## B14 · Decisions, asked when their stage arrives

Until a decision is made:
- In **development and CI**, Claude Code may use labelled synthetic rule versions and fixtures
  (`is_synthetic` where the table has it), only under `tests/` or seed fixtures.
- In **production**, the feature stays off. Never invent a figure and present it as real.

| Stage | Decision | Who | Blocks |
|---|---|---|---|
| 0 | ~~Where the code lives~~ decided: `D:\Project Kalakar E-commerce`. GitHub remote for CI; MongoDB production version | Founder | Stage 0 |
| 0 | Hosting provider and region | Founder | Deploy |
| 1 | `media.intake` v1 | Both founders | Any upload |
| 1 | Video limits for `media.intake` (longest clip, largest file, lowest resolution), once DM-15 v1.2 lands | Both founders | Any video upload |
| 1 | Consent notice and privacy notice wording | Lawyer | Public launch of personal-data forms |
| 1 | Roles each founder holds; who is the second approver | Founders | Dual control |
| 2 | `pricing.bands` v2 | Both founders | Shop prices |
| 2 | `notification.delivery` v1 | Both founders | Any message |
| 2 | GST: HSN codes and rates, invoice trigger, place of supply (incl. B2B billing vs delivery state), invoice number format, the seven-year floor | Chartered accountant | Invoices |
| 2 | First QC checklists per craft; packing spec | Operations | Hub |
| 2 | Shipping aggregator; courier rate cards | Founder | Dispatch |
| 2–3 | Operations figures (DM-06 7, DM-15 3/4, DM-17 3/4/5/8, DM-18 2/3/4/7) | Operations | As each item says |
| 3 | `availability.confidence` weights | Founders | Confidence shown to buyers |
| 3 | Razorpay account, live mode | Founder | Checkout |
| 5 | Made-to-order corporate runs: bring forward a minimal ENG-06 path, or source only finished pieces (DM-13 §07; DM-03's made-to-order advance is commanded by ENG-06) | Founder | Corporate desk |
| 5 | How a corporate advance paid by bank transfer is recorded (DM-04) | Founder + CA | Corporate desk |
| 5 | Finance (DM-18 5, amendment 6), Counsel (DM-18 6, DM-16 2), Product (DM-12 5, DM-15 7/8, DM-17 9–11, DM-18 12) | As named | Their features |
| Later | Retention periods for amendments 36, 39, 49 | CA + DPDP counsel | Retention jobs |

## B15 · Known gaps and checks

| Item | Status | Action |
|---|---|---|
| **Video** (founder, 27 Nov 2026) | **Missing from DM-15** (kinds are `image` and `document`) | DM-15 v1.2 by the v35 method, in a separate data-model session (not Claude Code). Claude Code writes the request at stage 1 and builds images first. When v1.2 arrives, replace the schema and suite, update `MANIFEST.md` and DM-15's total in stage 0's table, then build stage 1 item 12. Must be live by stage 4 |
| Artisan monthly capacity (business review §3.1, §8) | **Missing from DM-05** (benchmark price exists: `payout_rate.trader_benchmark_minor`) | Request DM-05 v1.3 before stage 5; spreadsheet until then |
| Outbox TTL vs replay (v1 rule 4) | Resolved | Event archive (§B9); schemas unchanged |
| DM-16 Support table names (v1 [check]) | Resolved | `ticket`, `ticket_message`, `canned_response`, `csat_response`, `help_article_version`, `sla_rule_version`, `kill_switch` |
| DM-15/DM-16 errata, date-bound fixtures (v1 §9) | Resolved in the v35 series | None |
| Kill-switch launch states | Known | Engage `artisan_self_registration` and `custom_builds` at stage 4 |
| `availability.confidence`, `media.intake`, `notification.delivery`, `pricing.bands`, `corporate.self_serve_ceiling`, `support.sla` | Ship with no version | §B14 |
| Hand-built partition horizons end Dec 2027 | Known | §B9 alarm and a data-model revision |
| MongoDB suites on the legacy shell | Known | Stage-0 decision (§B4) |
| Small document fixes (DM-08 mid-word breaks, DM-09 listings, DM-06 item 6, DM-07 item 7, DM-17 item 12) | Cosmetic | At each document's next revision |

**What DM-15 v1.2 must add for video** (the request Claude Code writes, and the revision's scope):
- A `video` media kind. Intake types `video/mp4` and `video/quicktime` (phone recordings); master
  type `video/mp4` (H.264/AAC).
- Usages: `artisan_at_work` (subject artisan, public, depicts a person, so likeness consent is
  required); `piece_video` (subject piece, public); and video allowed for `work_in_progress`.
- Video gates in `media.intake`: minimum resolution, maximum duration, maximum size.
- Variants for video: 720p and 480p renditions plus a poster image, in place of the image profiles.
- Metadata removal covering video containers (location especially), and review codes that cover
  what can be heard, such as names or a village spoken aloud.
- The DM-07 and DM-10 references to media checked for anything that assumes an image.

## B16 · After launch (built in parallel when triggered)

Each item is the same five steps:
1. Write the module in its folder.
2. Make sure its schema is applied.
3. Register it in `hosts/seed`.
4. Replay its consumptions from the event archive.
5. Switch it on.

| Order | Track | Trigger |
|---|---|---|
| 1 | ENG-02 orchestration | After 3–5 corporate orders run by hand |
| 2 | Artisan lite client (DM-02 OTP and device tokens, `bff-artisan`) | Confirming availability on artisans' behalf becomes a bottleneck |
| 3 | DM-14 theming and banners | Before Diwali 2027 |
| 4 | DM-01 automated export and erasure | First real request, or volume |
| 5 | API payout rail | Above ~30 payouts a month |
| 6 | Corporate portal and self-serve ceiling | Repeat accounts asking to reorder |
| 7 | DM-16 Support | A shared inbox stops coping |
| 8 | DM-15 Search projection (OpenSearch) | Catalogue past a few hundred listings, or Hindi search |
| 9 | DM-17 Analytics projection (ClickHouse) | Dashboard queries slow the live databases |
| 10 | ENG-06 commissions; self-registration; DM-14 coupons | Blueprint phases 2–3 |

**Scaling** goes in this order, each step a move rather than a rewrite:
1. PostgreSQL to a managed instance (it must allow `btree_gist`).
2. A second VM for the frontends.
3. Managed Kafka replacing the in-process relay.
4. Money services in their own containers.
5. The OpenSearch and ClickHouse projections.
6. Kubernetes and the blueprint's launch profile.
7. The scale profile and a warm standby.
