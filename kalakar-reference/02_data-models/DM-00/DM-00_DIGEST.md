# DM-00 DIGEST — the conventions a later document must instantiate

**Derived from DM-00 Foundations & Conventions, revision 2.5.**

This is a working reference, not an authority. DM-00 governs; if this file and DM-00
disagree, DM-00 is right and this file is a defect to be fixed. Never cite this file in a
document — citations always go to `DM-00 §n`. Reissue it in the same change as any DM-00
revision.

What it is for: reading this instead of scanning 89 pages to find the eight rules a new
document needs. What it deliberately omits: the reasoning. When a decision is borderline,
or you need the exact DDL of a primitive, open DM-00.

---

## 1 · The map (§02) — check before starting any document

| Doc | Owns | Doc | Owns |
|---|---|---|---|
| DM-00 | — | DM-10 | SVC-05 Catalogue & Craft Taxonomy |
| DM-01 | SVC-20 Privacy Vault | DM-11 | SVC-08 Availability & Reservation |
| DM-02 | SVC-01 Identity & Access | DM-12 | SVC-09 Order |
| DM-03 | SVC-13 Ledger & Payout | DM-13 | SVC-14 Corporate |
| DM-04 | SVC-10 Payment & Invoicing | DM-14 | SVC-19 Campaign & Merchandising |
| DM-05 | SVC-02 Artisan | DM-15 | SVC-07 Media · SVC-06 Search |
| DM-06 | SVC-03 Piece & Sibling Sets | DM-16 | SVC-15 Notification · SVC-17 Support |
| DM-07 | SVC-04 Provenance | DM-17 | SVC-18 Audit · SVC-16 Analytics |
| DM-08 | SVC-11 Batch & Logistics | DM-18 | ENG-01…ENG-06 + event catalogue |
| DM-09 | SVC-12 Hub Operations & Stock | | |

**Identifier spaces:** `D-\d{2}[a-z]?` · `SVC-\d{2}` · `ENG-\d{2}` · `F-\d{2}` · `DM-\d{2}` ·
`T-\d{2}\.\d{2}` · figures `\d{2}\.\d+` (section-scoped) · reason codes `[A-Z]+\.[A-Z_]+`.

---

## 2 · The mandatory section template (§03)

Every entity gets eleven blocks in this order. Blocks 7, 8 and 11 may be written as "None"
with a half-line reason; the other eight always carry content.

1 Entity header (table ID, service, store, consistency, mutable/append-only) · 2 Purpose ·
3 Field table (every field, no exceptions) · 4 Keys (cross-service refs marked explicitly) ·
5 DDL (executable as written, with constraints, grants, partitions) · 6 Indexes (one row
each, naming the query it serves) · 7 State machine (matrix + diagram) · 8 Privacy ·
9 Retention · 10 Events · 11 Worked example.

Each document numbers its own sections from 01. Cross-document citation always carries the
document. Table IDs are globally unique.

---

## 3 · Naming (§04)

| Object | Pattern |
|---|---|
| Database · schema | `kalakar_<service>` · schema always `app` |
| Roles | `kalakar_<svc>_owner` (NOLOGIN) · `_migrator` (LOGIN NOINHERIT) · `_app` (LOGIN NOINHERIT) |
| Table | singular snake_case |
| Primary key | `<table>_id` |
| Reserved word (1.7) | qualify the table, keep the natural key: `customer_order.order_id` |
| FK column | keeps the source name (`order_line.piece_id`) |
| Boolean | reads as an assertion — `is_`, `has_` |
| Timestamp · date | `_at` · `_date` |
| Money · rate | `_minor` · `_bp` |
| Vault token · blind index | `_token` · `_bidx_v<n>` |
| Confidence | always qualified, never bare |

| Constraint kind | Pattern |
|---|---|
| PK · unique · check | `<table>_pk` · `<table>_<meaning>_uq` · `<table>_<meaning>` |
| FK (same service only) · exclusion | `<table>_<target>_fk` · `<table>_<meaning>_ex` |
| Index | `<table>_<question it answers>` — named for the query, never the columns |

**Values:** states lower_snake · events PascalCase past tense · topics
`kalakar.<domain>.<aggregate>.v<n>` · reason codes `NAMESPACE.CODE` · permissions
`<group>.<action>` · system principals `system:<service>.<job>` · consumer groups
`<service>.<purpose>`.

Reason codes are semantically append-only: a code's meaning is never redefined, it is
retired and replaced.

---

## 4 · Types (§05)

| Value | PostgreSQL | Rule |
|---|---|---|
| Surrogate key | `uuid` | UUIDv7, **application-generated**, never a DB default |
| Money | `bigint` + `currency_code` | minor units; `_minor` suffix |
| Rate / multiplier | `integer` | basis points |
| Closed vocabulary | `text` + CHECK | never a native enum |
| Open vocabulary | `text` + FK to lookup | where ops legitimately extend the list |
| Identifier-like text | `text COLLATE "C"` | display IDs, tokens, codes, slugs, states |
| Human-sorted text | ICU collation | only per §10's register |
| Free text | `text` | no `varchar(n)`, ever |
| Instant · calendar day | `timestamptz` · `date` | `timestamp` without zone is banned |
| Structured payload | `jsonb` | never to avoid designing columns |
| Hash | `bytea` | SHA-256, 32 bytes, with a length CHECK |
| Boolean | `boolean` | never nullable |

**No floating point anywhere. No `varchar(n)` anywhere.**

Money: whole-rupee CHECK (`% 100 = 0`) on agreed payout, shop price, fixed coupon amounts.
No such constraint on computed values (tax, fees, proportional refunds). On the wire the
amount is a **string**.

Four confidences, never conflated: `availability_confidence` (SVC-08) ·
`timeline_source_confidence` (SVC-09) · `promise_confidence` (ENG-04, **added 2.3** — basis
points, null = not assessed) · `observation_confidence` (envelope).

---

## 5 · Identifiers (§06)

Three classes: internal `uuid` (never rendered) · display ID `<prefix>_<26 chars>` Crockford
base32, used as `aggregate_id` and Kafka partition key · verification reference, 12 chars,
checksummed, CSPRNG, pieces only, minted by SVC-04, immutable for life.

**Worked example corrected in 2.2:** key `01912f4c-8a31-7c62-9f04-2b7e5d1a6033` is display ID
`piece_01J4QMS2HHFHH9Y11BFSEHMR1K`. Until 2.1, §06, §16 and §17 showed
`piece_01J8BT9A62Y33FW0MFWTX1M0SM`, which does not decode to that key; §16's envelope also
carried ten-character `user_`/`artisan_` IDs, which are not display IDs. **A display ID is
always 26 characters after the prefix — DM-17's audit record refuses anything shorter.**

Prefix registry (35): `artisan_ piece_ sibset_ prov_ batch_ qc_ lot_ supply_ listing_ craft_
coll_ resv_ user_ pay_ po_ dsar_ order_ shipment_ corp_ quote_ corpord_ coupon_ theme_ notif_
article_ asset_ ticket_ audit_ saga_ comm_ evt_ req_ tok_ rule_ principal_`. **`po_` is Payout (DM-03), not purchase
order.** **A new prefix is added in DM-00 §06 in the same change that ships the requiring
document.** `supply_` was added in revision 1.4 for DM-09's SupplyItem; `coll_` in revision 1.5
for DM-10's collection, which publishes `CollectionChanged`; `corpord_` in revision 1.8 for
DM-13's corporate order, which publishes four events about itself; `theme_` in revision 1.9 for
DM-14's theme, which publishes `ThemeActivated`; **`comm_` in revision 2.3** for DM-18's commission, the one aggregate an engine owns (six events on `kalakar.demand.commission.v1`); **`notif_` and `article_` in revision 2.1** for
DM-16's notification (three events on the notification topic) and help article (two events on
the support topic, so Search can project the knowledge base); **`principal_` in revision 2.4**
for DM-01's principal, the key DM-18 §13 gives all five privacy events — the vault's own handle
on a person in one role, which names no subject outside SVC-20 and joins to neither `user_` nor
`artisan_`. DM-14's coupon redemption takes
none: its events are keyed by its coupon (`coupon_`), one partition per coupon. DM-16's delivery
attempt and ticket message take none either: their facts travel on their notification's and
their ticket's partitions. **`audit_` (registered since 1.0) keys `AuditRecorded`: the audit
record's own UUIDv7, minted by the producer at the action (DM-17).**

Not everything with a table needs a prefix. DM-08's `consignment`, DM-10's `craft_operation` and DM-13's
`purchase_order` (the buyer's own PO number is its identity) deliberately have none: its
identity is the carrier's AWB, its natural key is `(courier_id, awb)`, and it publishes no
event — so there is no `aggregate_id` for a display ID to be.

---

## 6 · Time (§07)

Storage UTC (`timestamptz`); business logic Asia/Kolkata (fixed +05:30, no DST). Partition
boundaries at IST midnight. Financial year 1 April–31 March, rendered `26-27`.

`occurred_at` (server, when the fact became true) · `recorded_at` (`DEFAULT
clock_timestamp()`, when the system learned) · `client_occurred_at` (device claim, null for
server-observed) · `clock_offset_ms`.

`clock_timestamp()` not `now()` for `recorded_at`. Use `now()` only where a shared instant
is required, and say so. **`recorded_at` never goes inside a key** (2.2, §11).

**Field-observed allowlist (closed):** `IntakeCaptured` (SVC-12) · `BatchDispatched`
(SVC-11) · `PieceReadyReported` (SVC-03). Skew window ±72 h around `recorded_at`; outside it
the row is rejected to the ops exception queue with `TIME.SKEW_EXCEEDED`, never clamped.
These carry `observation_confidence = 'reported'`; everything else `'confirmed'`.

Payout promise is calendar days, delivery + 7, released 11:00 IST, bank holidays do not
delay. Rounding: half-up on the tax component extracted from a tax-inclusive gross, net is
the remainder. Allocation distributes the remainder so parts always sum to the whole.

---

## 7 · Nullability and no soft delete (§08)

`NOT NULL` is the default posture; a nullable column has a stated meaning for null in its
purpose line. Booleans never nullable. **Null never means zero.** Conditional presence is a
CHECK, not a convention.

Defaults only on provenance columns (`recorded_at`, `is_synthetic`) and true initial states.
Never `DEFAULT gen_random_uuid()`.

**No `deleted_at`, no `is_deleted`, anywhere.** Wanted instead: a lifecycle state with a
reason code · a status plus role revocation · crypto-shredding · a real DELETE on a mutable
table, or a correcting record on an append-only one.

---

## 8 · Cross-service references (§09)

Within a service: a real `FOREIGN KEY`, named `<table>_<target>_fk`. Across services: a
plain `uuid`, **no constraint**, and the field table marks it `cross-service ref → SVC-nn,
no FK`.

Dangling behaviour: buyer-facing read omits the block · ops renders the raw display ID ·
**money paths refuse** with `REF.UNRESOLVED` · projections hold and retry · every unresolved
reference emits a counter. A nightly sampled reconciliation walks the register.

---

## 9 · Append-only and partitioning (§11)

**Grant matrix by table class:**

| Class | app role | migrator |
|---|---|---|
| mutable | SELECT INSERT UPDATE DELETE | DDL + backfill DML |
| append_only | SELECT INSERT | DDL only |
| outbox | SELECT INSERT UPDATE DELETE (exempt) | DDL only |
| processed_event | SELECT INSERT | DDL only |

**Three layers:** grant (no login role holds UPDATE/DELETE/TRUNCATE) · trigger (`ENABLE
ALWAYS`, raising `KLK.APPEND_ONLY_VIOLATION`) · anchor (hash chain / Merkle root).

**Shape A** — per-key chained, `PARTITION BY HASH`, modulus 16, all partitions created in
the same migration. Use when integrity depends on a per-key sequence and reads are per key.
**Shape B** — time-series, `PARTITION BY RANGE` monthly at IST midnight. Use when there is a
period-reporting or period-disposal story and no per-key sequence.

**Shape B's partition key is a key the producer minted, never a clock the database reads
(2.2).** `audit_record` is `PARTITION BY RANGE (audit_id)` — the producer's UUIDv7, minted at
the action — with primary key `(audit_id)` alone, bounds `app.uuidv7_floor(IST midnight)`, and
`occurred_at` held to the ID's millisecond by CHECK (`app.uuidv7_ms(id) =
floor(epoch_ms(occurred_at))`). Until 2.1 it was partitioned by `recorded_at DEFAULT
clock_timestamp()` with key `(recorded_at, audit_id)`, so **a redelivery never conflicted** —
§15's 1.5 defect again, in DM-00's own example. `recorded_at` stays, in no key.

**A unique constraint on a partitioned table must contain the partition key** — check that
adding it has not widened what the constraint means. Shape A usually escapes this because the
partition key *is* the aggregate key. Shape B usually does not: DM-08's `tracking_event` had to
accept a per-month dedup index and say so, with `processed_event` carrying the real guarantee.
Partition by a producer-minted UUIDv7 where the row has one, and the problem disappears.

**A partitioned parent produces PostgreSQL-chosen names in three ways, and §04 forbids all
three:** the primary key and every index declared on the parent · a `UNIQUE` on a
hash-partitioned parent · a foreign key *referencing* a partitioned table, which becomes one
constraint per referenced partition. One rename loop written against `pg_inherits` fixes all
three, in the same migration, for both shapes — including `processed_event`, which every
service instantiates. **DM-02 and DM-05…DM-07 carry this defect as shipped and need the block
at their next revision; DM-01 carries it since its revision 1.1.**

**The trigger gap runs in both directions.** A statement trigger fires only for DML naming
the relation it sits on. A family of 16 partitions needs **17** guards: parent plus each
partition. BEFORE ROW triggers on a partitioned parent are cloned to every partition (and
`ALTER … ENABLE ALWAYS` must reach the clones — DM-17's factory sets every trigger's state in
the same call that creates the month).

**Register (26 tables):** `provenance_event` (A) · `qc_attempt` (A) · `audit_record` (B, on
`audit_id`) · `ledger_line` (B) · `invoice_register` (B, by FY) · `payout_rate_history` (A) ·
`stock_movement` (B) · `consent_record` (A) · `erasure_tombstone` (unpartitioned) ·
`piece_ready_report` (A) · `piece_condition_note` (A) · `provenance_chain` (unpartitioned) ·
`piece_gi_claim` (unpartitioned) · `chain_verification_run` (unpartitioned) ·
`serviceability_sync` (unpartitioned) · `tracking_event` (B) · `qc_finding` (unpartitioned) ·
`margin_simulation` (unpartitioned, added 1.9 — D-22's evidence) · **`merkle_anchor`,
`audit_disposal`, `audit_disposal_leaf`** (unpartitioned, added 2.2 — DM-17) ·
**`compensation_log`** (unpartitioned, four engines) · **`promise_computation`,
`promise_computation_piece`** (B, on the engine-minted computation ID) · **`commission_piece`**
(unpartitioned) — all four added 2.3, DM-18 · **`auth_event`** (B, on its ID — added 2.5, DM-02).
Register of 26: thirteen are consolidation; thirteen are marked extensions and argued individually.

**2.5 — no clock in a Shape B key, applied:** DM-02's `auth_event` and DM-09's `stock_movement`
still carry `clock_timestamp()` inside the primary key. Both move to the producer's UUIDv7 (key
the ID alone, instant held to the ID's millisecond, ID minted before the write and reused on
retry) at their next revisions; the ledger by §24's expand/backfill/contract, the CHECK added
`NOT VALID`.

**Gates, run in CI:** 1 no login role holds a mutating privilege · 2 no append-only table is
owned by a login role · 3 every relation in the family, parent included, carries a trigger
with `tgenabled = 'A'` — **since revision 1.2 this reads `guard-triggers.json`, so it covers
transition guards too** · **4 (new in 1.4) no constraint or index carries a name ending
`_check` `_key` `_pkey` `_fkey` `_idx` — with an optional number after it (2.3): a foreign key
to a two-partition table is cloned as `…_fkey` and `…_fkey1`, and the 2.2 pattern saw only the
first. The third naming case matches `_fkey[0-9]*$` too.** Gate 4 returns the offending names, not a count, and
is the only gate in this series that has ever failed on a first run — twice, which is how two
of the three naming cases above were found at all.

Corrections: never edit; write a new row with a `supersedes_*_id` and a reason code.

Every migration begins `SET ROLE kalakar_<svc>_owner;` and ends `RESET ROLE;`. Without it,
tables are owned by a role that can log in and the whole guarantee evaporates silently.

---

## 9a · MongoDB (§23) — rewritten in revision 1.5, extended 2.0, 2.1 and 2.2

Four document databases: `kalakar_catalogue` (SVC-05) · `_notification` (SVC-15) · `_support`
(SVC-17) · `_media` (SVC-07). All four now specified (DM-10, DM-16, DM-15). Everything above
about names, identifiers, time and privacy applies unchanged; what changes is enforcement.
Validators see **only the document being written** — no other document, no previous version —
so: every state's shape is a clause, every edge is a conditional update whose filter names the
from-state and version, and every fact that must never be undone lives in a permanent collection.

**Validators:** an `$and` of small clauses, each named in `$comment` as
`<collection>_<meaning>`, one-directional, silent on any question another clause owns.
`validationLevel: strict`, `validationAction: error`. **Every object in every shape is closed**
(`additionalProperties: false`); the only open object is `outbox.envelope.payload`, governed by
§16's contract. Integers are `bsonType: 'int'`. `_id` is the UUIDv7 string (a natural key
needs an argument; DM-10's `locale` has one, DM-16's `consent_mirror` keys by
`principal.purpose`).

**Collection classes (app role · owner role):** mutable (find insert update remove · update
remove) · retained (find insert update · update remove) · **permanent (find insert · none)** ·
reference (find · update remove) · outbox (find insert update · update remove) ·
processed_event (find insert · update remove). Owner also holds createCollection collMod
createIndex dropIndex listCollections listIndexes find insert. **No role holds
bypassDocumentValidation, dropCollection or dropDatabase.**

**Permanent register (11):** `craft_alias`, `slug_history` (DM-10) · `intake_rule_version`,
`purge_record` (DM-15, added 2.0) · `delivery_rule_version`, `template_version`,
`suppression_entry` (SVC-15), `sla_rule_version`, `ticket_message`, `help_article_version`,
`csat_response` (SVC-17) — DM-16's seven, added 2.1. Not §11 append-only: there is no trigger
or anchor layer in MongoDB.

**Effective-dated configuration in a document store (2.0):** §19's exclusion constraint has no
MongoDB form, so a version is a **permanent** document written at approval, `effective_from =
approved_at` by clause (no scheduled versions — a permanent mistake cannot be retracted), unique
`(rule_set, version)` and `(rule_set, effective_from)`, requester ≠ approver on the document,
order and gaplessness as a stored invariant. Consumers pin the values a clause must check onto
their own document (DM-08's pattern) and an invariant holds the copy to the version. Instantiated
so far by `media.intake` (DM-15), `notification.delivery` and `support.sla` (DM-16), and — same
form, keyed by article and locale — DM-16's `help_article_version` and `template_version`.

**Roles:** `_owner` is a role (cannot authenticate — the NOLOGIN analogue); `_migrator` and
`_app` are users, defined in `admin` with resources naming the service database (the Atlas
custom-role form, declared through Terraform). No NOINHERIT/SET ROLE exists, so every
migration after the bootstrap authenticates as the migrator. Two services in one script means
two role trios and a second migrator connection per service (DM-16).

**Primitives:** outbox carries `aggregate_version`; sweep by status ordered by
`(aggregate_id, aggregate_version)`; unique `(aggregate_id, aggregate_version, event_type)`;
**TTL purge of sent rows at 7 days**, so no remove grant; **one relay replica** (no SKIP
LOCKED). The topic clause admits the service's own topic and, **since 2.2, the audit topic for
`AuditRecorded` with an `audit_` key and nothing else** (§12 below). `processed_event` unique
`(consumer_group, event_id)`, TTL 30 days. Index names, as DM-16 instantiates them verbatim:
`outbox_sweep` (partial on unsent) · `outbox_one_event_per_version` ·
`outbox_purge_sent_after_seven_days` · `processed_event_once` ·
`processed_event_expiry_thirty_days`.

**Foreign keys don't exist:** cross-collection rules are **invariants** — aggregation
pipelines **stored as their JSON text** (`pipeline_json`) in a reference collection, run by CI
and nightly from one string, empty = holds. **Until 2.1 DM-00 said "stored as documents",
which the server refuses** (a stored document may not carry a `$`-prefixed key); DM-10 always
used the text form. Prove each able to fail with a planted defect.

**Gates M1–M8:** app privileges exactly its classes · no bypass/drop/role management · no
update/remove on permanent · strict + error everywhere · shapes closed (prove with a planted
open subdocument) · no count/availability/price property name (prove with a planted nested
count) · indexes named `<collection>_…`, never `field_1` · every clause named, unique,
collection-prefixed. A document may add its own gate as G9 (DM-15: no coordinates; DM-16: no
contact-point or blind-index property name, and a digest only in `suppression_entry`).

**Refusal audit (mandatory):** copy the refused document into an unvalidated scratch
collection, evaluate every named clause alone, pass only if exactly the named clause fails.
Unique-index refusals must name the index; grant refusals must be code 13. **Coverage check
(DM-15 onward):** every clause is the expected answer of at least one refusal. **Harness
self-test (DM-16 onward):** the checker is shown wrong expectations and must report each as a
failure.

**Collation:** per index; two collations = two partial indexes. **No `en_IN` exists** — use
`en`. **3.6 refuses two indexes on one key pattern that differ only in partial filter** (a
different collation is fine) — lead the second with a further field (2.0). **3.6 refuses
`$exists: false` in a partial filter** — index the wider set and let the query add the
condition (2.1). Executed so far against **MongoDB 3.6.8** (newest server reachable in the
build sandbox, from the Ubuntu focal archive); stay inside the 3.6 feature subset or say why
not. 3.6 has no `$toString`: `$substr: [n, 0, -1]` converts an int, so a validator can
recompute a derived key that embeds a version (2.1).

---

## 9b · Projection stores — OpenSearch (§17, added 2.0)

An index template is DDL for a projection. Each one: `dynamic: "strict"` on the mapping and every
object · no property named like a count, price or coordinate, and no `geo_point`/`geo_shape` under
any name (a qualified confidence is not a count) · `_meta` names owner, rebuild path, projected
services and consumed topics, each topic real; a non-rebuildable index says so and states its
retention · authored data (synonyms, transliteration, ranking) lives in the repository, released
as a whole, recorded as `config_release` on every document · written with external versioning on
the source aggregate's version · **executed in CI against OpenSearch in a container.** DM-15's
templates were gated in JavaScript only; nothing reachable from the build sandbox runs OpenSearch.

## 9c · Projection stores — ClickHouse (§17, added 2.2)

**Two databases:** `_landing` of `Null`-engine tables (store nothing; the only thing the ingest
credential writes) and the facts database, fed **only** by materialized views (`<name>_load`).
**Every loading view filters `is_synthetic = 0`** — the §20 exclusion as a clause in DDL. A
second view per projection (`<name>_watermark`) sees every row, synthetic included, so the hourly
canary keeps freshness honest. **Closed:** landing tables declare exactly the fields the metrics
need; unknown field / unknown enum / malformed value refused and parked
(`input_format_skip_unknown_fields = 0`, fixed by a settings constraint in production).
**Idempotent:** event facts `ReplacingMergeTree` by `(day, event_id)`; latest-state facts by the
source aggregate's version; daily photographs by computation time; reads use `FINAL`. A block
pushed through several views is **not atomic**, so a retry must change nothing. **No person**
(no token/bidx/contact/address/UA/principal column; no buyer identifier while no metric needs
one; `_pid` never beside an `_id`). **No live count** (nothing named available/availability;
counts are of ended periods; every summing/aggregating table keyed by a day). **Freshness:** every
metric view returns `as_of` and `loaded_at`; a metric over two projections takes the staler.
Watermark = `AggregatingMergeTree` of `maxState` (a replacing table moved it backwards).
**Figures released, never invented:** targets/pass marks in a released table, null where no
source gives one. **Three credentials:** migrator (DDL), ingest (INSERT on landing only, views
run as definer), reader (SELECT facts). Gates name a planted offender each. **Executed so far
against ClickHouse 18.16.1** (Ubuntu archive), which has no SQL grants, no CHECK, no settings
constraints: DM-17's F01–F03 record what that floor does not refuse. Production version
unpinned (DM-00 open item 6). `TZ=UTC` for the client/server in the sandbox: `Asia/Kolkata`
works as a function argument, the server timezone file was missing.

---

## 10 · Single-writer rules (§12)

Two facts are computed by one service and displayed by another:

- **Is this piece reserved / sold?** Sole writer SVC-08. Others mirror by consuming events.
- **"N available" on a sibling listing.** Sole computer SVC-08. Never persisted anywhere.
  What SVC-08 *does* store per set is the **aggregate confidence** (blueprint §05) — that is
  what §10's "sibling-set availability aggregates" means (revision 1.6, DM-11 §04).

A count of what was listed on a day that has **ended** (DM-17's `stock_posture_daily`) is
history, not "N available": no buyer surface reads it, nothing sells against it, and it is
keyed by its day.

General form: computable from another service's data → it is a projection, name the sole
source and consume its events · disagreement would cost money or an object → do not
duplicate at all · merely expensive to fetch → cache at the edge with a TTL, never in a
service's own tables.

Block 10 of the template must declare every projection column and the events that maintain
it.

---

## 11 · Privacy (§14)

Column classes: `_token` (vault surrogate) · `_bidx_v<n>` (HMAC blind index, cleared on
erasure) · `public_<n>` (consented projection, plain, nulled on withdrawal) · `_pid`
(pseudonymous) · everything else stated explicitly as not personal.

**`_pid` (2.2):** minted by SVC-20 from the principal under a key of its own `pseudonymous`
retention class, destroyed at erasure. **Never stored in a table that
also holds an `_id`** — a pseudonym beside an order ID is a name with one join to go. DM-17
specifies it and uses none (no v1 metric needs a buyer). DM-01 v1.1 does not yet mint it: its
keys are one per `(principal, retention class)`. **2.5 decides it: one key, one derivation per
purpose** — `HMAC-SHA-256(key, purpose ‖ 0x00 ‖ principal_id)` cut to 16 bytes, `bytea`. Purposes
are unlinkable without the key; erasure destroys it for all; a withdrawn purpose is deleted where
held, not shredded. DM-01 seeds the class and mint at its next revision (open item 3).

SVC-20 computes the blind index and returns `(token, bidx)`; the pepper never leaves it.
Blind-index uniqueness is a **partial** unique index `WHERE bidx IS NOT NULL`. A blind index
never travels on Kafka.

**The suppression digest is not a blind index (2.1).** HMAC of the normalised contact point
under DM-01's `suppression` pepper, registered in `pepper_register` and **never rotated**.
Set membership only ("must we not market to this address?"). Stored beside **nothing** — no
principal, no token — and only in `suppression_entry` (DM-16 §06; its G9 refuses a digest
anywhere else). **Written, not cleared, at erasure:** SVC-20 computes the digests of the
principal's phone and e-mail and records them in SVC-15 by synchronous command **before** it
destroys the key, and does not destroy it until the command succeeds. Never on Kafka. Scope:
lifecycle and marketing only — a transactional message to a new account at the same address
is still sent. Closes DM-01 open item 3 from DM-00's side; DM-01 v1.1 makes the order a shape
(`rights_request_suppression_before_shred`).

Data-encryption keys are held per **`(principal, retention class)`**, not per principal.

**Retention dispositions — use exactly these four words:** `shred_tokens` · `anonymise` ·
`delete` · `retain`. Retention is a floor, not a disposal schedule. Suppression lists are
`retain`, held as suppression digests.

**IP and user agent in audit (DM-17):** vault tokens minted by SVC-01 once per session (DM-01
v1.1 carries the issue grants for `ip_address` and the `user_agent` class), copied by every
service into its `AuditRecorded`. A diff never carries a contact point or blind index.

---

## 12 · Outbox, dedup, envelope (§15, §16)

Outbox and `processed_event` are instantiated **verbatim** per service **that publishes**
(2.2: Audit publishes nothing and has no outbox — its own acts are audit rows written in the
same transaction) **and in every engine (2.3)**: five engines own no topic, but each audits its
people's actions, so its outbox admits the audit exception alone. Sweep by `status`, never by a high-water mark — an identity column assigns
at insert, not at commit, so a position tracker steps over late-committing rows silently.
`SKIP LOCKED` appears in exactly one place in the platform: the outbox sweep.

**Topic rule (2.2), now part of the primitive:** every outbox constrains `topic` to the
service's own **and** `kalakar.platform.audit.v1` for `event_type = 'AuditRecorded'`,
`aggregate_type = 'audit_record'`, `aggregate_id ~ '^audit_[0-7][0-9A-HJKMNP-TV-Z]{25}$'` —
nothing else (an audit key's first character is 0–7: 26 base-32 characters are 130 bits).
Blueprint §09: each service writes its own audit event in the transaction that changes its
state. **The outboxes closed to their own topic refuse it as shipped, and DM-08's — §15's form
verbatim, which had no topic rule — admits anything** (erratum for each).

No service calls a Kafka producer outside the relay.

`processed_event` is keyed `(consumer_group, event_id)` and inserted in the **same
transaction** as the state change, with `ON CONFLICT DO NOTHING`; rowcount 0 means already
handled. **Revision 1.6:** it is `PARTITION BY RANGE (event_id)` — the event's own UUIDv7 time,
monthly at IST midnight via `app.uuidv7_floor()` — with primary key `(consumer_group, event_id)`
and a CHECK that the ID is v7. Until 1.5 it was partitioned by `processed_at`, which put a
`clock_timestamp()` default inside the primary key: **a redelivery never conflicted and dedup
did nothing.** DM-02, DM-05, DM-06 and DM-07 still carry the old form as shipped (DM-01, 03,
04, 08 and 09 carry the 1.6 form since their revisions 1.1). A duplicate's error names the
*partition's* constraint (`processed_event_2026_10_pk`) — match prefix and suffix.

**`uuidv7_floor` rounds (2.2 note):** `::bigint` rounds, so it gives the *nearest*
millisecond. Exact at midnight bounds; never use it to read an ID's own millisecond — use
`app.uuidv7_ms(id)` and compare with `floor()` of the instant.

Envelope fields: `event_id` `event_type` `event_version` `aggregate_type` `aggregate_id`
`occurred_at` `recorded_at` `client_occurred_at` `observation_confidence` `correlation_id`
`causation_id` `actor` `on_behalf_of` `is_synthetic` `schema_version` `payload`.

Evolution: only additive optional fields with defaults. A breaking change is a new topic
major version. Compatibility BACKWARD, enforced at CI.

No topic is log-compacted. Projections rebuild from the bulk export, whose load-bearing
field is `consistent_as_of`, returned unchanged on **every** page. SVC-16 rebuilds from the S3
event archive, one IST day at a time with the night job after each day.

---

## 12a · Hash chains and Merkle roots (§13, extended 2.2)

Canonical form: explicit field list in fixed order · UTF-8 NFC · fields joined `0x1F`, record
terminated `0x1E` · **presence byte `0x00` null / `0x01` + bytes (2.2)** · timestamps RFC 3339
UTC, six fractional digits · money as minor-unit decimal string then currency · **maps (2.2):
entries `key 0x1D value`, joined `0x1C`, keys in UTF-8 byte order, one level only**.

Chain step (provenance): `row_hash = SHA-256(prev ‖ canonical(fields))`, serialisable,
recompute on retry.

**Merkle (2.2): RFC 6962** — leaf = SHA-256(`0x00` ‖ record), node = SHA-256(`0x01` ‖ L ‖ R),
split at the largest power of two below n (equivalently bottom-up, odd node carried up, never
duplicated), empty = SHA-256(''), leaves in ascending primary key. `hash_algo =
'sha256-rfc6962'`, checked on `merkle_anchor`. A **second implementation in another language**
must agree (DM-17: Python verifier). The anchor table is an untrusted index; the evidence is
S3 Object Lock (compliance mode).

---

## 12b · The saga primitive (§18, extended 2.3)

`saga_instance`, `saga_step`, `compensation_log` verbatim at the head of each table, then
(2.3): reference tables the app reads and cannot write — `saga_kind` (type, engine, rule set,
key pattern), `saga_step_definition` (step, forward or compensation, called service),
`compensation_action`, `saga_transition` (twelve edges; terminals have none by CHECK). A saga
carries `saga_ref` (`saga_` encoding its ID), its kind's key pattern, its step's kind, a reason
in its engine's namespace on `compensating · failed · abandoned`, `ended_at` on terminals, and
its rule version pinned with set and number, which must have been in force at its start.
**The step key is derived: `saga_ref:step_name:attempt`, by CHECK.** Resuming after a crash
re-sends the pending row's key; retrying after a definite failure is attempt n+1, allowed only
once attempt n is decided, with a new key. Steps are written pending and decided once (guard,
Gate 3). **`compensation_log` is append-only (register);** a person resolves a
`manual_required` row with a new row naming it; the exception queue is the unresolved rows.
Each step is three transactions — write pending, call outside any transaction, record the
outcome — so no lock is held across the network (§22).

---

## 13 · Effective-dated configuration (§19)

One `rule_version` shape, instantiated per rule set, requires `btree_gist`. The exclusion
constraint `EXCLUDE USING gist (rule_set WITH =, tstzrange(...) WITH &&) WHERE (status <>
'draft')` is why this is a primitive.

Seven rule sets: `gst.hsn` (SVC-10, pinned by the invoice) · `pricing.bands` (ENG-03, pinned
by nothing, recomputed visibly) · `qc.checklist.<craft>` (SVC-12, pinned by the QC attempt) ·
`payout.rate.<artisan>` (SVC-02, **pinned by the piece at agreement**) · `consent.notice`
(SVC-20, pinned by the consent record) · `logistics.rate_card.<courier>` (SVC-11, pinned by
the consignment at label generation) · `packing.spec` (SVC-12, pinned by the packing record).
DM-06 added `hold.rules` (SVC-03). Revision 1.6 added `availability.confidence` (SVC-08, pinned
by the candidate; ships with no version — no source gives weights) and
`availability.village_staleness` (SVC-08, **read live**, seeded with the blueprint's 60 days).
Revision 1.8 added `corporate.self_serve_ceiling` (SVC-14, pinned by the quote version at
auto-approval; ships with no version — D-24 gives no figure, so every quote is ops-reviewed until one exists).
Revision 1.9 added `campaign.volume_tiers` (SVC-19, read by ENG-03 by instant, pinned by the quote;
activation needs a passing margin simulation and requester ≠ approver; ships with no version).
Revision 2.0 added `media.intake` (SVC-07, pinned by the upload session and its asset at session
open; the first rule set in a document store, §23's form; ships with no version, so **no upload
session opens until one is approved** — gates absent from a version route to manual review).
Revision 2.1 added `notification.delivery` (SVC-15, pinned by the notification at queueing: the
six categories blueprint §10 counts and never names — purpose, urgency, opt-out rule, channel
chain per recipient kind — and quiet hours; the 10-minute SMS fallback and 1-hour ops flag are
blueprint constants, not configuration; ships with no version, so **nothing sends** until two
people approve one) and `support.sla` (SVC-17, pinned by the ticket at opening: first-response
and resolution minutes for the `standard` and `grievance` classes; ships with no version, so a
ticket opened with none carries no due time and an invariant proves none was in force).
**Revision 2.3 added five engine rule sets** (DM-18): `fulfilment.policy` (ENG-01),
`corporate.workflow` (ENG-02), `promise.policy` (ENG-04), `payout.timing` (ENG-05 — seven days
a ceiling no version may exceed), `commission.policy` (ENG-06), each pinned by its saga (ENG-04's
by the computation) and seeded v1 with sourced figures only; `pricing.bands` is now pinned by
the consumer that stores a price, as `pricing.bands@n`. **A body checked by function returns
false, never NULL** — `array_agg` over `{}` is NULL and a NULL CHECK passes; wrap in
`COALESCE(…, false)` (2.3). Twenty-one rows, twenty rule sets.
**Revision 2.2 added `audit.retention`** (SVC-18, pinned by the disposal at approval, figures
pinned by a 3-column FK: `financial` 7 years — blueprint §17, CHECK ≥ 7 — and `standard` null,
so **no month can be disposed of** until a version gives one; v1 seeded). (The §19 heading's stale "ten" was removed in 2.2.)

**`logistics.serviceability` (SVC-11) is read live, not pinned** — and the distinction is the
useful one: a rule about how to behave *now* is read live; a rule a past decision was made
under is pinned. Pinning a staleness policy would freeze it at consignment-creation time.

**Each instantiating service constrains the rule-set name to its own namespace with a local
CHECK.** DM-08's table refuses `qc.checklist.kangra`; DM-09's refuses
`logistics.rate_card.bluedart`. Both refusals are asserted.

**Always read by explicit instant, never "the latest", never defaulting to `now()`.**

**Switches (2.5) — blueprint §21's flag tables.** `app.kill_switch (switch_key, is_engaged,
engaged_reason, changed_by, changed_at)`: `kill_switch_known` (the service's names), `_engaged_says_why`,
`_engaged_reason_present`, `_disengaged_is_silent`, `_changer_format` (`user_…` or `seed:DM-nn`);
a BEFORE UPDATE guard (`KLK.SWITCH_CHANGE_UNATTRIBUTED`, `KLK.SWITCH_RENAMED`); seeds `ON CONFLICT DO
NOTHING`; `app.switch_engaged(k)` reads a missing row as **engaged**; the app gets SELECT and
column UPDATE only; each change writes its `AuditRecorded` in the same transaction. A launch flag
is a switch seeded engaged. Standing: `consumer_coupons` (DM-14 — conform), `custom_builds` +
`full_commission` (DM-18 — add the guard), `artisan_self_registration` (DM-05 — add),
`support_assistant` (DM-16, MongoDB — add), `cash_on_delivery` (DM-04, when COD exists).

---

## 14 · Idempotency and gapless sequences (§21)

Idempotency keys are **derived**, not random, wherever the operation has a natural identity.
DM-16 carries two as columns with unique indexes, recomputed by clause: the notification's
`dedup_key` (event / recipient / category) and the delivery attempt's `send_key`
(notification / channel / template@version — the provider's idempotency key). DM-17's audit
record is keyed by the producer's own UUIDv7, so the record *is* its idempotency key.

Gaplessness cannot use a PostgreSQL sequence. Use `series_counter`, read `FOR UPDATE`
**inside the same transaction** as the insert. No pre-allocation, no batching, no caching.

---

## 15 · Isolation and lock ordering (§22)

| Operation | Level |
|---|---|
| Ledger posting · multi-piece reservation · coupon redemption · provenance append | `SERIALIZABLE` |
| Invoice number allocation | `READ COMMITTED` + `FOR UPDATE` |
| Ordinary reads and writes | `READ COMMITTED` |
| Reporting and export | `REPEATABLE READ`, replica |

Retry only on `40001` and `40P01`, five attempts, jittered backoff, invisible to the caller.
Use the **recompute** callback wherever the written value depends on what changed. Business
failures never retry.

Lock several rows of one kind in **ascending primary-key order, always**. Never hold a lock
across a network call. No distributed transactions.

**Closing a period by row lock (DM-17's seal):** every writer reads its day's row `FOR SHARE`
and holds it to commit; the seal is an `UPDATE` of that row, so it waits for every open writer
and no settle window is needed (no invented figure).

---

## 16 · Seeds, synthetic data, migrations, diagrams (§20, §24, §25)

Seeds are insert-if-absent, `ON CONFLICT DO NOTHING`, never `DO UPDATE`. Repository-seeded:
chart of accounts, permission catalogue, five bootstrap roles, system principals, GST HSN
table, reason-code registry, cluster list, craft taxonomy, pricing bands. Admin-created:
QC checklists, cluster calendars, payout rates, coupons, all taxonomy changes after v1.

System principals (§20) include `system:availability.hold_sweeper` and, since 1.6,
`system:availability.staleness_sweeper`, since 1.9 `system:campaign.theme_activator`, since 2.0
five media principals: `system:media.intake_pipeline · quality_gate · session_sweeper ·
likeness_consumer · erasure_executor` (the last the only holder of `s3:DeleteObjectVersion`),
since 2.1 seven notification and support principals: `system:notification.dispatcher ·
consent_consumer · suppression_recorder` and `system:support.assistant · router ·
sla_sweeper · retention_sweeper` (the assistant holds nothing that resolves or closes a
ticket), **since 2.2 three audit principals: `system:audit.ingest · day_sealer ·
disposal_executor`** (the last holds `audit.disposal.execute` only), and **since 2.3 seven
engine principals: `system:eng_order.orchestrator · qc_resolver`, `system:eng_corporate.
orchestrator · escalation_sweeper`, `system:eng_pricing.taxonomy_drafter` (drafts, never
approves), `system:eng_payout.orchestrator`, `system:eng_commission.orchestrator`**, beside
`system:eng_payout.scheduler` (since 1.0), beside
`system:audit.merkle_anchor` (since 1.0). They have no interactive credentials and never hold a
step-up or dual-control permission. `is_synthetic` on every root aggregate, carried on the
envelope; synthetic data is excluded from reporting and **never** from audit or Merkle roots.

Migrations: expand → backfill → contract, forward only, sequential filenames, raw SQL,
`SET ROLE` / `RESET ROLE`. `CREATE INDEX CONCURRENTLY` outside a transaction. Adding a hash
partition is impossible without a rewrite. An **event trigger on `sql_drop`** can refuse a DROP
(DM-17: no audit table droppable; a month only with an approved disposal and its own record
already written) — layer 2 in §11's sense: it stops a mistaken migration, not a superuser.

Diagram legend: three box fills (entity, load-bearing, external) · three line styles (FK,
cross-service dashed terracotta, event flow) · cardinalities `1 · 0..1 · 1..* · *` at the
target end. State machines left to right on the happy path, off-line states below.

**Transition matrix columns, fixed:** From state | Event | Guard | To state | Emits | Reason.
Guard written `—` where unconditional, never left blank. An "event" may be a synchronous
command (DM-11's BeginPayment); a row that publishes nothing says `— (none on the topic)`.

---

## 17 · Patterns established, reuse these

- **Composite FK to pin a denormalised value** so a rule becomes a CHECK that cannot be lied
  to. (DM-02 machine elevation; DM-06 state rules and sibling membership; DM-17 the audit
  record's six-column pin to its registry row.)
- **Single-row counter as a serialisation point.** (DM-02 SUPER_ADMIN floor; DM-03 reserve.)
- **The verdict must agree with its own numbers.** (DM-03 trial balance.)
- **Recompute derived values as constraints.** (DM-04 GST rounding; DM-16 `dedup_key` and
  `send_key`, recomputed by clause from the fields they name; DM-17 the stored leaf hash,
  recomputed by CHECK from the row.)
- **Requester ≠ approver, on the row.** (DM-01, DM-02, DM-03, DM-05, DM-06, DM-17 disposal.)
- **Append-only + hash chain** for anything that is evidence.
- **Mirror sequence high-water mark** so a stale projection is detectable. (DM-05
  `vault_consent_seq`; DM-06 `availability_event_seq`.)
- **Set-once boolean maintained by trigger** to make a historical fact CHECKable. (DM-06
  `has_been_at_hub`, D-25.)
- **Reason codes mandatory on every terminal state.**
- **Money is `bigint` minor units beside an explicit currency code.** Percentages are bp.
- **Dates that matter are computed in IST.**
- **Retirement as the existence of a document no credential can remove**, keyed by the
  retired ID, beside a retained subject with no status field. (DM-10 `craft_alias`.)
- **Named clauses plus a per-clause refusal audit**, the document-store form of constraint
  names. (DM-10, DM-00 §23.)
- **Invariants stored as data** so CI and the night job run one text. (DM-10 `invariant`.)
- **A narrow clause declines a question that is not its own** (missing input, unknown type),
  so one refusal has one cause. (DM-10 craft_operation, outbox; DM-17's `direct_has_no_role`,
  first written so it answered the vocabulary rule's question.)
- **A mirror holds only facts the other side authored.** DM-11's candidate refuses SVC-03's
  `reserved`/`sold`, which are echoes of its own decisions; otherwise it lags behind itself.
- **A gapless per-entity sequence** where events about one entity travel on several partitions
  (keyed by a different aggregate): consumers apply at high-water + 1, skip below, hold above.
  (DM-11 `availability_event_seq`.)
- **A count may exist only on the way to becoming objects, and must agree with the rows it became.**
  A commit-time trigger counts boxes, plan sums, box contents and dispatch coverage. (DM-13.)
- **A claim that waits for the clock that makes it true.** DM-13's impact report may say "rupees paid"
  only once delivery + 7 has passed.
- **A timer that stops at checkout.** An unbound redemption must expire and a bound one must not
  (two CHECKs); the sweeper's index is partial on unbound rows, so it cannot see one. (DM-14.)
- **Evidence from an engine the database cannot call.** Headroom and the discount it would take,
  recorded with the engine's rule version; the verdict must agree with both. (DM-14 margin guard.)
- **The binding as one column on the bound thing's row**, guarded against re-pointing and pinned
  by a cascading composite FK, instead of a partial unique index over a history table. (DM-11.)
- **A record that must outlive the person it protects is a different thing from the index
  erasure clears** — a digest beside nothing, written before the key is destroyed. (DM-16
  `suppression_entry`.)
- **A boundary as a shape.** An assistant answer must carry a topic and a citation; a refusal
  must name its subject and offer a person; a class (grievance) can never be in the assistant
  state. The validator makes the policy unrecordable rather than merely discouraged. (DM-16.)
- **Parameters, never prose.** A message stores template key, version and typed parameters
  (display ID, digits, date, reason code); the rendered text is never kept, so it cannot leak
  or be edited. (DM-16 `notification.params`.)
- **The producer's key as the partition key.** A redelivery lands on its first copy; the ID's
  millisecond is the occurrence instant, held by CHECK. (DM-17 `audit_record`.)
- **A period closed by a row lock** — writers hold the day's row `FOR SHARE`; the seal's
  `UPDATE` waits for all of them. Proved with two real sessions (dblink). (DM-17 `audit_day`.)
- **A guard that recomputes the evidence before accepting it.** An anchor row is refused
  unless its root equals the root recomputed from the sealed day's rows. (DM-17.)
- **A disposal that records itself into a survivor.** The drop writes its own audit row (in
  the surviving month) before the partition goes, and keeps the leaves another day's root needs.
  An event trigger refuses a drop with neither. (DM-17.)
- **Typed by name.** A diff is a flat map of strings; `_minor` must be digits, `_token` a vault
  token, and no other field may hold ten digits or an e-mail. (DM-17 §06, after DM-16's lesson.)
- **A figure no source gives is null, and the metric withholds its verdict** while still
  showing its evidence. (DM-17 `metric_release`, `metric_artisan_reliability`.)
- **Freshness as a column** — every metric carries `as_of`/`loaded_at`, the canary moves the
  watermark, a two-source metric takes the staler. (DM-17.)
- **A floor assertion** — on an old server, assert what it does *not* refuse, so a server that
  starts refusing turns the assertion red. (DM-17 F01–F03.)
- **A process's vocabulary as rows.** Kinds, steps, compensations and status edges in
  reference tables; an unregistered step is a key violation. (DM-18 §05.)
- **A key derived from the row it is on, with the attempt in it** — one key for a resume, a
  new one for a retry. (DM-18 §05.)
- **Null with a stated behaviour.** Every unsourced rule figure ships null, and the document
  says what the engine does meanwhile, in the direction that costs nobody. (DM-18 §04.)
- **A ceiling in the shape.** `payout.timing` may shorten seven days and never lengthen them,
  so a cash problem can never be answered by moving a date. (DM-18 §10.)
- **An order that is a guarantee, made a shape.** The step that must precede an irreversible
  one is recorded on the row, and the irreversible state is refused without it. (DM-01 v1.1
  `rights_request_suppression_before_shred`.)

---

## 18 · Traps that have already cost time

1. `UPDATE` matching zero rows raises nothing — a counter that cannot be seeded is inert.
2. `INSERT … ON CONFLICT DO UPDATE` validates the **proposed insert tuple** against CHECK
   before resolving the conflict. Increments upsert; decrements update and assert
   `ROW_COUNT > 0`.
3. A `DEFERRABLE INITIALLY DEFERRED` trigger fires at the outermost COMMIT and cannot be
   caught by a plpgsql handler around the INSERT. Test at transaction level.
4. A unique index on a partitioned table must contain the partition key — if it cannot, ask
   whether the constraint belongs in another service before working around it.
5. **Use explicit column lists in every test INSERT.** Positional inserts produce failures
   that look like schema defects and are not.
6. `MATCH SIMPLE` (the default) skips a composite FK entirely if any column is null — pair
   it with a CHECK that closes the hole.
7. `CREATE SCHEMA … AUTHORIZATION` does not make tables inside it owned by that role. Only
   `SET ROLE` does.
8. In CSS `content:` strings, write a literal `&` — an HTML entity renders as `&amp;`.
9. `td.k` sets `white-space: nowrap`; long identifiers in a narrow column run off the page
   **or under the next column, which the ink scan cannot see**. Use
   `<td><span class="mono">…</span></td>` where the cell must wrap; widen a column for a single
   long token; and look at every table page. DM-00 1.5 repaired three inherited cases.
10. **A JSON round-trip in a test helper turns `NumberInt(1)` into a double.** Every refusal
    built from such a copy is answered by the shape's `bsonType: 'int'`; a code-only check
    passes 11 of 12. Deep-copy preserving BSON types.
11. `$size` on a missing field **errors** rather than returning false — guard with
    `$cond: [{ $isArray }, …, []]`, or the refusal is unattributable.
12. `$in` of a missing value is false, so a clause that checks a choice's membership also
    fires when the choice is missing — two refusals, one cause. Make it decline.
13. Sandbox: `pkill -f "<pattern>"` matches the shell running it and kills the tool call.
    Stop `mongod` by the PID in its lock file.
14. **A partition key with a volatile default inside a unique key makes the key decorative.**
    DM-00 §15's `processed_event` until 1.5 — found only by executing the consumer transaction
    twice and counting rows. **And again in DM-00 §11's own `audit_record` example until 2.2.**
15. **Check DM-00's own examples against DM-00's own patterns.** §25's `RESV.ABANDONED_2H`
    failed §04's reason-code regex; §16's envelope carried a quantity on a unique piece; §06's
    worked display ID did not encode its key and §16's actor IDs were ten characters (2.2).
16. **PostgreSQL evaluates a row's CHECKs alphabetically by name, after BEFORE ROW triggers, and
    RI cascades before RI checks.** Make every other clause true in a refusal fixture, or a
    neighbour answers it.
17. **A CHECK that evaluates to NULL passes.** `length(btrim(x)) > 0` accepts a NULL `x`; DM-12's
    reasoning rule was decorative until an assertion caught it. Test presence before measuring.
18. **Gate 4 is a suffix rule, and a name you chose can break it.** DM-14's `kill_switch_key`
    was hand-written and still ends in `_key`. Run Gate 4 on the first build, not the last.
19. **A fixture ID read from the clock is a volatile key.** DM-14's event-ID helper put
    `clock_timestamp()` into the UUID, so "the same event twice" was two events and the dedup
    acceptance failed — DM-00 §15's 1.5 defect, in a test helper. Make fixture IDs deterministic.
20. **The legacy `mongo` shell reads an int32 back as a plain number and writes it as a double.**
    A value copied from one document into another fails `bsonType: 'int'`. Retype on copy (2.0).
21. **A per-value clause that cannot decline shadows its vocabulary clause.** DM-15's per-usage
    kind clause refused every unknown medium alongside `asset_kind_vocabulary`, so the vocabulary
    clause could never be the only refusal. Found by a coverage check listing clauses no test
    names. Make each per-X clause decline values outside its own vocabulary.
22. **No `$exists: false` in a partial filter on 3.6** ("unsupported expression in partial
    index"). Index the wider set; the query adds the condition (2.1, DM-16's first build).
23. **A derived key with a number in it:** 3.6 has no `$toString`; `$substr: [n, 0, -1]`
    converts an int (2.1, DM-16's send key).
24. **A clause no input can fail** is a dead message and an uncoverable name — an
    event-to-aggregate rule in an outbox with one aggregate. Instantiate it only where it can
    fire (2.1, found by tracing DM-16's fixtures before the first run).
25. **A stored invariant pipeline must be JSON text.** 3.6 refuses a stored document carrying
    a `$`-prefixed key; DM-00 said "stored as documents" until 2.1.
26. **A loose parameter shape lets one kind pass as another.** DM-16's first notification shape
    accepted a phone number as an amount (both digits); fixed by naming clauses (`_minor` names
    carry digits, `_date` names carry dates). Plant the wrong kind in every typed slot.
27. **A `LANGUAGE sql` function body is validated at creation**, so it cannot name a table
    created later in the same script; use plpgsql for a forward reference (DM-17).
28. **One `SELECT` reads one snapshot.** Two volatile calls and a `count(*)` in one statement
    cannot see each other's rows; a "twice" test needs separate statements (a plpgsql helper).
29. **NFC is not always a change.** क़ (U+0958) is a composition exclusion, so NFC = NFD for it;
    a normalisation test needs a character that composes (ā = a + U+0304) (DM-17 B15).
30. **`array_to_string` on `bytea[]` gives hex text**, not bytes — join bytea with
    `string_agg(x, sep)` (DM-17's canonical form).
31. **`uuidv7_floor` rounds** (`::bigint`); read an ID's millisecond with `uuidv7_ms` + `floor()`.
32. **ClickHouse 18.16:** a materialized view's write is checked against the *inserting* user,
    so the ingest user needs the facts database too (production: definer views) · no CHECK
    (omitted field → type default) · no settings constraints (a user can `SET
    input_format_skip_unknown_fields = 1`) · **a block pushed to several views is not atomic**
    (first view keeps the block when the second fails) · multi-line `INSERT … VALUES` in
    `--multiquery` misparses; use `INSERT … SELECT … UNION ALL` · `DateTime` ≠ `DateTime('UTC')`
    in an aggregate state (`toDateTime(now(), 'UTC')`) · an alias that shadows a column inside a
    nested aggregate breaks the query — rename aliases.
33. **A replacing table is not a maximum.** A watermark kept in `ReplacingMergeTree` moved
    backwards when an older block landed last; use `AggregatingMergeTree` + `maxState`.
34. **A summing table doubles on a rerun.** A nightly job run twice for one day must replace,
    never sum (`ReplacingMergeTree(computed_at)` keyed by day).
35. **psql settings output breaks JSON parsing** in a second-implementation script — set the
    session timezone through `PGTZ`, not a `SET` line.
36. **An aggregate over nothing is NULL.** `array_agg` of an empty object's keys is NULL, so a
    key-list comparison is NULL and the CHECK passes: every rule-body shape accepted `{}` in
    DM-18's first run. Wrap body functions in `COALESCE(…, false)`.
37. **PostgreSQL numbers its second generated name.** A foreign key to a two-partition table
    produces `…_fkey` and `…_fkey1`; a suffix pattern ending `$` misses the second (DM-18 G5).
38. **plpgsql reads an `IF` condition up to the first `THEN`** — a `CASE … THEN` inside it
    breaks the parse. Compute into a variable first (DM-18).
39. **A format written for one producer class refuses the next.** DM-01's `^SVC-` service
    forms refused every engine; ENG-06's commission brief could not be granted or issued until
    v1.1 admitted `ENG-` (DM-17's `audit_action` lesson, a second time).

---

## 19 · Open items and pending amendments to carry forward

**DM-00 §26 open items:** 1 `machine_only` flag — **CLOSED** by DM-02 §06 and §08 ·
2 ledger entry-level integrity (DM-03) · 3 invoice number format (CA, then DM-04) · 4 hash
partition modulus review — **CLOSED** by DM-07 §12 · 5 key granularity against D-37's wording
— **CLOSED in 2.4** by blueprint revision 1.1 (amendment 3) · **6 ClickHouse server version
(2.2): §17's form needs SQL grants, definer views, CHECK and settings constraints; DM-17
executed on 18.16.1, which has none.**
DM-18's own open items are in DM-18 §15: the engine rule figures, the craft-to-band map (a
launch prerequisite), the exception-queue SLA, process-state retention.

**Blueprint amendments 1–50 — applied in blueprint revision 1.1.** Later documents still cite
the numbers; the reissued blueprint's §29 maps each to its change. This is the index.

| # | Target | Change |
|---|---|---|
| 1 | §25 | 67 → 68 authored documents |
| 2 | §13 | `machine_eligible` flag in the permission catalogue description |
| 3 | §17, D-37 | Per-principal → per-`(principal, retention class)` DEK |
| 4 | §17 | Suppression digest is not a blind index — **resolved on DM-00's side by 2.1 §14**; the blueprint's own wording still needs it |
| 5 | §13 | Two propagation speeds: permissions at token refresh, session revocation immediate |
| 6 | §13 | Name the bulk-payout dual-control threshold |
| 7 | §10 | Name SVC-03's evidence tables as immutable (backs DM-00 §11's register) |
| 8 | §12 | Say whether piece rework is an expected path or an exception |
| 9 | §09 | The missing event type raised by DM-07 |
| 10 | §13 | The missing permission group raised by DM-07 |
| 11 | §13 | Append-only tables are *not* all range-partitioned monthly — §13 has been wrong since DM-00 1.0 |
| 12 | §10 | Name SVC-04's GI claim and verification records as immutable |
| 13 | **§10** | **Shipments have two owners.** SVC-09 owns "shipments (D-28)" and SVC-11 owns "outbound shipments". DM-08 §10 splits them — customer-facing shipment in SVC-09, carrier-facing `consignment` in SVC-11, keyed `(courier_id, awb)` — but the catalogue still contradicts itself |
| 14 | **§13** | `discrepancy.resolve` is undeclared as dual-control though DM-08 enforces requester ≠ approver, and a **write-off with money attached** needs its own permission |
| 15 | **§13** | Three hub powers DM-09 enforces and §13 does not enumerate: record a QC verdict, approve a stock adjustment, resolve a hub exception |
| 16 | **§09** | Add `CraftMerged` and `CraftSplit` to the catalogue topic's key events (DM-09 consumes, DM-10 publishes) |
| 17 | **§10, D-36** | **Collections have two owners.** SVC-05 owns identity, membership and words; SVC-19 owns featuring and schedules (DM-10 §11) |
| 18 | **§13** | `catalogue.craft.restructure`, dual control — retiring a craft ID is not the same power as renaming it |
| 19 | §10 | SVC-05's "GI metadata" is editorial content; the structured registration→craft link lives in SVC-04 (DM-07 §07) |
| 20 | §10 | SVC-08's "sibling-set availability aggregates" → aggregate confidence, never a count (DM-11 §04) |
| 21 | **§13** | An `availability` group: `availability.reservation.force_release` (break-glass) and `availability.rules.approve` |
| 22 | §09 | Add `PieceReadyReported` to the piece topic (DM-00 §07/§16 name it; SVC-08 consumes it) |
| 23 | §09 | Add `ReliabilityRecomputed` to the artisan topic (DM-05 publishes; SVC-08, SVC-11 consume) |
| 25 | §09 | Add `ConsignmentStatusChanged` to the batch topic, keyed by `shipment_`; without it nothing carries a courier's delivery scan, and `OrderDelivered` has no input (DM-12 §07) |
| 24 | **§12** | Reservation machine: `confirmed → released` on cancellation before fulfilment; births in `confirmed` for F-16 rebind and F-03 substitution |
| 26 | §09 | Add `CorporateOrderDelivered` and `CorporateOrderCancelled` to the corporate topic; without the first nothing tells ledger, provenance or payout that a corporate order arrived (DM-13 §08) |
| 27 | **§12** | Reservation machine: a third birth in `confirmed` — F-09's bulk commitment, held by a corporate order rather than a cart (DM-13 §07) |
| 28 | **§13** | A corporate permission for approving balance-on-dispatch credit terms, dual control, as §18 already requires |
| 29 | **§12** | Coupon redemption machine: `confirmed → released` on `OrderCancelled`, and a birth in `confirmed` for F-16's late capture (DM-14 §06) — amendment 24's two shapes, for coupons |
| 30 | **§09** | Add `kalakar.platform.media.v1` (AssetApproved · AssetRejected · AssetWithdrawn · AssetErased), keyed by `asset_` (DM-15 §11) |
| 31 | **§13** | A `media` permission group: `review`, `withdraw`, `intake.approve` (dual control) |
| 32 | §10 | SVC-06's synonyms, transliteration maps and ranking configuration are authored in the repository, never only in an index |
| 33 | §24 | Name OpenSearch among the integration stores run in containers, as §06 and §21 imply |
| 34 | **§09** | Add `HelpArticlePublished` and `HelpArticleWithdrawn` to `kalakar.platform.support.v1`, keyed by `article_`; without them Search's help-article index cannot catch up after a rebuild (DM-16 §11, closing DM-15 open item 6) |
| 35 | **§13** | A `notification` group (`rules.approve`, `template.approve`, both dual control) and a `support` group (`ticket.handle`, `conversation.read`, `grievance.handle`, `sla.approve` and `article.publish`, the last two dual control) (DM-16 §14) |
| 36 | §17 | A retention row for notification delivery records, which the schedule omits (DM-16 open item 3) |
| 37 | **§09** | Add `TicketClosed` to the support topic, so resolution rate and time to resolve can be computed (DM-17 §14) |
| 38 | **§13** | An `audit` group: `audit.disposal.request`, `audit.disposal.approve` (dual control), `audit.disposal.execute` (machine only) (DM-17 §11) |
| 39 | §17 | A retention row for audit records of non-financial actions; until then no audit month can be disposed of (DM-17 §09) |
| 40 | **§09** | `kalakar.demand.commission.v1`, owner ENG-06: six commission events keyed by `comm_` (DM-18 §12) |
| 41 | §10, §13 | Name SVC-18's anchor index, disposal approvals and kept leaves as immutable |
| 42 | **§09** | The artisan topic's events become DM-05's six; registration and rejection are applicant states, consent is SVC-20's |
| 43 | **§09** | Payment topic: drop `PaymentAuthorised`, `RefundInitiated`; list `InvoiceIssued`, `CreditNoteIssued` |
| 44 | **§09** | Payout topic: `ReserveThresholdBreached` → `ReserveShortfallForecast`; add `PostingRecorded` |
| 45 | **§09** | Add `OrderClosed` to the order topic (DM-01's operational clock, ENG-01's completion) |
| 46 | §26, D-23 | Reconcile the phase in which personalisation ships |
| 47 | **§13** | An `engine` group: rule-version approval (dual control), exception resolution, production-run decisions |
| 48 | §12 | Add the commission machine (DM-18 §11) |
| 49 | §17 | Retention rows for engine process state and ENG-04's computed-promise audit |
| 50 | §09, §11 | Every engine writes its own audit event, through its own outbox |

**Chartered-accountant bundle, still open:** the statute setting the seven-year floor and
when the clock starts · the exact invoice trigger · HSN codes and rates · place of supply
for a consumer with no registered address · the invoice number format. **DM-17 adds:** the
retention figure for non-financial audit records (with DPDP counsel).
