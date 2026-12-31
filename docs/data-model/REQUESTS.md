# Data-model requests

Things the code needs that a data model does not give, or gives wrongly (plan §B0.3, CLAUDE.md
rule 2). Claude Code never edits a schema or test file. It writes the need here and tells the
founder, and the change is made in a separate data-model revision by the v35 method. When a
revision lands, the copies are replaced and `MANIFEST.md` updated (its md5 and version), and the
entry here is closed with the version that resolved it.

Each entry says what is needed, the evidence, what the build does meanwhile, and when it is
needed by.

| # | Raised | DM | Need | Needed by | Status |
|---|---|---|---|---|---|
| R-0001 | 28 Nov 2026 | DM-09 1.2 | `NOINHERIT` on the two hub login roles | DM-09's next revision | Open |
| R-0002 | 28 Nov 2026 | DM-10 1.1, DM-15 1.1, DM-16 1.2 | An Atlas form of the user and role setup | Stage 1, before catalogue or media goes on Atlas | Open |
| R-0003 | 28 Nov 2026 | DM-00 2.5, DM-07 1.1, DM-13 1.1, DM-14 1.2, DM-18 1.2 | Work with PostgreSQL 18+'s names for foreign-key clones (`_fkey_1`) | The move to PostgreSQL 19 (decision 0011) | Open |
| R-0004 | 28 Nov 2026 | DM-12 1.2 (also DM-11, DM-14) | `t.gate_shape()` must sort its result; `ORDER BY 1` sorts by a constant | DM-12's next revision; before any move to PostgreSQL 17 | Open |
| R-0005 | 28 Nov 2026 | DM-18 1.2 | T15's fixture is dated 2026-12-01: the suite fails from 1 December 2026 | Done | **Closed 3 Dec 2026** (decision 0020) |
| R-0006 | 3 Dec 2026 | DM-15 1.1 → 1.2 (checks in DM-06, DM-07) | Video: kind, usages, gates, renditions, metadata removal, review codes | Stage 1 item 12; live by stage 4 | Model supplied (0144), CI pending |
| R-0007 | 3 Dec 2026 | DM-01 1.2 | Name the search-code (blind index) operation in §02 | DM-01's next revision | Open |
| R-0008 | 3 Dec 2026 | DM-01 1.2 | Tell the suppression pepper from the search pepper | Stage 2, with SVC-15 | Open |
| R-0009 | 3 Dec 2026 | DM-01 1.2 | How a message sent by the system may read its address | Stage 2, before any message | Open |
| R-0010 | 3 Dec 2026 | DM-01 1.2 | A tombstone for a key destroyed by a clock; one request for a person's several principals | Before any marketing consent (stage 3) | Open |
| R-0011 | 3 Dec 2026 | DM-02 1.2 | `user_agent_token` on the session | DM-02's next revision | Open |
| R-0012 | 3 Dec 2026 | DM-01 1.2, DM-02 1.2 | An address for a sign-in tried against no account | DM-02's next revision | Open |
| R-0013 | 3 Dec 2026 | DM-02 1.2 | An invitation's search code must be clearable | DM-02's next revision | Open |
| R-0014 | 3 Dec 2026 | DM-02 1.2 | A mark that an approval has been used | DM-02's next revision | Open |
| R-0015 | 3 Dec 2026 | DM-05 1.2 | The user reference on `ArtisanVerified` | 1.17 | Implemented (0115) |
| R-0016 | 4 Dec 2026 | DM-01 1.2 | Discard tokens issued for a subject that was never kept | Before any real applicant | Open |
| R-0017 | 4 Dec 2026 | DM-00 2.5, DM-05 1.2 | What the event archive keeps of a consented public field | Before any real artisan's profile | Open |
| R-0018 | 11 Dec 2026 | DM-06 1.1, DM-07 1.1 | A ready report no device timed cannot be a `ReadinessReported` link | Before village stock is reported from the console for real | Open |
| R-0019 | 13 Dec 2026 | DM-10 1.1 | A craft has no region, so the craft atlas and menu cannot group crafts as the design does | Before the buyer site shows the atlas as designed | Open |
| R-0020 | 13 Dec 2026 | DM-05 1.1 | A maker's public projection has no quote | Before a maker's quote is shown | Open |
| R-0021 | 13 Dec 2026 | DM-07 1.1, DM-15 1.1 | A work-in-progress photograph has no caption | Before work-in-progress captions are shown | Open |
| R-0022 | 13 Dec 2026 | DM-10 1.1 | A category has no one-line description | Before category pages show their line | Open |
| R-0023 | 13 Dec 2026 | DM-13 1.1 | A corporate gifting enquiry from the website has nowhere to be kept | Before the gifting form can be sent (1.57) | Synthetic intake in 1.2 (0113, 0114), real consent and retention open |
| R-0024 | 13 Dec 2026 | DM-02 1.1 | A signed-in buyer's shortlist has nowhere to be kept | Before the shortlist is kept across devices | Open |
| R-0025 | 13 Dec 2026 | DM-08 1.2 | No row says it is a test account's, so a test batch cannot be told from a real one | Before production has real batches | Open |
| R-0026 | 13 Dec 2026 | DM-08 1.2, DM-18 1.2 | `ClusterCalendarChanged` must be keyed by a batch, and a closure has none | Before SVC-15 tells makers of a closure | Open |
| R-0027 | 13 Dec 2026 | DM-08 1.2 | A phone's time for a departure is measured against the day the batch was made | Before real batches | Open |
| R-0028 | 13 Dec 2026 | DM-08 1.2 | An abandoned batch keeps its departure, so that week has none | Before real batches | Open |
| R-0029 | 13 Dec 2026 | DM-08 1.2 | A label cancelled before handover must say when it was handed over | Before real batches | Open |
| R-0030 | 13 Dec 2026 | DM-08 1.2, DM-09 1.2 | A courier's scan that cannot be understood has nowhere to wait | Before real batches | Open |
| R-0031 | 13 Dec 2026 | DM-06 1.1, DM-09 1.2 | A rejected piece is to come back, and cannot be looked at when it does | Before real batches | Open |
| R-0032 | 13 Dec 2026 | DM-09 1.2 | A test account's rows look like real ones | Before real batches | Open |
| R-0033 | 13 Dec 2026 | DM-09 1.2 | A damaged arrival has no photograph | Before real damaged arrivals | Open |
| R-0034 | 13 Dec 2026 | DM-09 1.2 | A QC result cannot be overridden | Before real damaged arrivals | Open |
| R-0035 | 14 Dec 2026 | DM-04 1.2 | An invoice series is full after 99 invoices | Before the first real invoice | Open |
| R-0036 | 14 Dec 2026 | DM-04 1.2, DM-18 1.2 | An invoice with no gateway payment has no key for its events | Before the first real invoice | Open |
| R-0037 | 14 Dec 2026 | DM-04 1.2 | One invoice cannot hold two GST rates | Before the first real invoice | Open |
| R-0038 | 14 Dec 2026 | DM-03 1.1 | How many accounts the chart has | Before the first real invoice | Open |
| R-0039 | 15 Dec 2026 | DM-16 1.2 | Which principal a notification's recipient is: SVC-01's account or DM-01's principal | Before any message | Open |
| R-0040 | 15 Dec 2026 | DM-02 1.2, DM-16 1.2 | `UserRegistered` carries no locale or timezone for the first preference | Before buyers register | Open |
| R-0041 | 15 Dec 2026 | DM-16 1.2, DM-18 1.2 | Three payment events DM-18 sends to SVC-15 that DM-16 cannot consume; no template key for `PayoutScheduled` | DM-16's next revision | Open |
| R-0042 | 16 Dec 2026 | DM-16 1.2 | An e-mail template has no subject line | DM-16's next revision | Open |
| R-0043 | 19 Dec 2026 | DM-07 1.1 | Wrong-symbol and transposition fixtures can yield valid references | DM-07’s next revision | Open |
| R-0044 | 24 Dec 2026 | DM-15 1.1 | Erasure of a rejected likeness and recovery after partial version deletion | Before 2.51 is connected | Evidence model supplied (0144), execution open |
| R-0045 | 24 Dec 2026 | DM-02, DM-05 | Bind an email invitation to the intended verified artisan profile | L.02, before artisan invitation acceptance | Open |
| R-0046 | 26 Dec 2026 | DM-16 1.2 | Bind template drafts and the reviewer's rendered preview to one approval | Before the template writer in 2.36 | Open |

---

## R-0001 · DM-09: `NOINHERIT` missing on the hub's login roles

- **Raised:** 28 November 2026, task 0.18. Founder's approval to log it: decision 0007.
- **Data model:** DM-09 Hub Operations & Stock, v1.2, `DM-09_schema.sql` (md5
  `00aaf39aed9c22185d2b0318ccd4a31e`).

**What is wrong.** DM-00 §04 sets the role trio for every service: `_owner` NOLOGIN, `_migrator`
LOGIN NOINHERIT, `_app` LOGIN NOINHERIT (digest §3). DM-09 creates both login roles without
`NOINHERIT`:

```sql
-- DM-09_schema.sql, lines 12-14, as shipped
CREATE ROLE kalakar_hub_owner NOLOGIN;
CREATE ROLE kalakar_hub_migrator LOGIN PASSWORD 'set-by-secret-manager';
CREATE ROLE kalakar_hub_app LOGIN PASSWORD 'set-by-secret-manager';
```

Every other PostgreSQL schema gives its login roles `NOINHERIT` (DM-01–08, DM-11–14, DM-17,
and all six DM-18 engines; checked 28 Nov 2026). DM-08's and DM-13's owners are `NOLOGIN`
without `NOINHERIT`, which has no effect on a role that cannot log in, so they are not part of
this request.

**Why it matters.** With `INHERIT`, `kalakar_hub_migrator` holds the owner's privileges without
running `SET ROLE kalakar_hub_owner`. The rule "every migration begins `SET ROLE …_owner`" (DM-00
§10) is then a convention, not a check: a later migration that forgets it still succeeds, and
the objects it creates are owned by a role that can log in (the digest's warning, §9). If any
role is ever granted to `kalakar_hub_app`, the app inherits it too.

**Asked for.** At DM-09's next revision: `LOGIN NOINHERIT` on `kalakar_hub_migrator` and
`kalakar_hub_app`, as in every other service, with the suite's role checks extended to cover it.

**Meanwhile.** The schema is used exactly as shipped (rule 2). Hub migrations after 0001 must
still begin `SET ROLE kalakar_hub_owner;` and end `RESET ROLE;`; code review checks it.

**Status:** open.

---

## R-0002 · DM-10, DM-15, DM-16: an Atlas form of the MongoDB user and role setup

- **Raised:** 28 November 2026, task 0.18. Background: decision 0004 (the app uses MongoDB Atlas
  8.0; the suites run in throwaway 8.0 containers).
- **Data models:** DM-10 Catalogue & Craft Taxonomy v1.1 (`DM-10_schema.js`, md5
  `3d7f15a7aca9355835cb89755b926f0b`), DM-15 Media & Search v1.1 (`DM-15_schema.js`, md5
  `b32f6826bf2c1393905824caff61a42d`), DM-16 Notification & Support v1.2 (`DM-16_schema.js`,
  md5 `74dde98d18bd7a144cf6b0015711a765`).

**What is missing.** Each MongoDB schema starts by creating its own roles and users as the
server's administrator, then connects again as the migrator to create the collections,
validators and indexes:

| Schema | Roles and users created from the shell | Then |
|---|---|---|
| DM-10 | `createRole` `kalakar_catalogue_owner`, `kalakar_catalogue_app`; `createUser` `kalakar_catalogue_migrator`, `kalakar_catalogue_app` (lines 136–145) | `new Mongo(...)`, `auth` as the migrator (line 148) |
| DM-15 | `createRole` `kalakar_media_owner`, `kalakar_media_app`; `createUser` `kalakar_media_migrator`, `kalakar_media_app` (lines 101–109) | the same (line 112) |
| DM-16 | `createRole`/`createUser` for two trios, `kalakar_notification_*` and `kalakar_support_*` (`bootstrap()`, lines 121–126, run twice) | the same per service (line 132) |

**Atlas refuses this.** Atlas rejects `createUser`, `createRole` and the other user and role
commands from a shell; database users and custom roles are made only through the Atlas UI, the
Atlas CLI or the Administration API (mongodb.com/docs/atlas/unsupported-commands and
…/security-add-mongodb-roles, read 28 Nov 2026). DM-00 already names the target: the roles are
"defined in `admin` with resources naming the service database (the Atlas custom-role form,
declared through Terraform)" (digest §9a). That form is not written down anywhere, so none of
the three schemas can be applied to Atlas as shipped.

DM-16 also hard-codes its users' passwords, and DM-15 has default ones. On Atlas the passwords
must come from the secret store when the users are created.

**Asked for.** For each of DM-10, DM-15 and DM-16, without changing what the roles allow:

1. **The roles and users as data**: each custom role's exact privileges (database, collection,
   actions) and each user's roles, in a form the Atlas Administration API or Terraform can
   apply. It must give exactly what the shell form gives today.
2. **The rest of the schema runnable as the migrator alone**: collections, validators, indexes
   and seeds, connecting with a URI and credentials supplied from outside, with no
   administrator step and no password in the file.
3. **A check that the two forms agree**: for example, a suite step that compares the roles
   Atlas reports (`rolesInfo`, `usersInfo` with `showPrivileges`) with the shell form's, so the
   containers and Atlas cannot drift apart.

The behavioural suites stay as they are and keep running in the containers (decision 0004).

**Also to confirm on the founder's cluster** (Atlas's pages read do not say): that Free/Flex
clusters allow the multi-document transactions the outbox needs, and every command the
migrator part uses (`collMod` with validators, the TTL and partial indexes).

**Confirmed 17 December 2026** on the founder's development cluster (a probe that printed no
address and dropped its scratch database): MongoDB 8.0.40, a three-member replica set; a
two-insert transaction at snapshot read and majority write seen inside and gone after the
abort; a strict validator refusing a bad document; `collMod` with a validator; a TTL index and
a partial unique index. `createRole` refused (`AtlasError`), as above. The founder's database
user holds `atlasAdmin`, so it is an administrator's login, not one for a service.

**Meanwhile.** Nothing goes on Atlas. The schemas are applied, unchanged, only in the throwaway
MongoDB 8.0 test containers (4.4 shell applies them, 3.6 shell runs the suites). Stage 0 is not
blocked.

**Needed by:** stage 1, before the catalogue (DM-10) or media (DM-15) service is first deployed
to Atlas; DM-16 by stage 2.

**Status:** open.

---

## R-0003 · PostgreSQL 18+ names foreign-key clones `<name>_1`, not `<name>1`

- **Raised:** 28 November 2026, task 0.19. Founder's approval to log it, and the choice of
  PostgreSQL 16 until it is resolved: decision 0011.
- **Data models:** DM-00 Foundations 2.5 (Gate 4, §11); DM-07 Provenance 1.1
  (`DM-07_schema.sql`, md5 `1ca2882d3c7ba73f178f33c7838a88ba`; suite md5
  `53861b6c5c81662fbd57e72a04f8dd9e`); the Gate 4 checks in DM-13 1.1 (suite md5
  `c191929c12278af88909c2235d4da407`), DM-14 1.2 (`892e0bf7fc1e06028071999025490511`) and
  DM-18 1.2 (`262f81375c53411d7fecde4e264609a4`).

**What changed in PostgreSQL.** A foreign key that references a partitioned table is cloned
once per referenced partition. PostgreSQL 16 and 17 name the clones by appending a number;
PostgreSQL 18 and 19 append `_` and a number. Shown directly on 28 Nov 2026 with
`CREATE TABLE pc (a int REFERENCES pp)`, `pp` having two partitions:

| Server | Parent | Clones |
|---|---|---|
| 16.16 | `pc_a_fkey` | `pc_a_fkey1`, `pc_a_fkey2` |
| 19.0 | `pc_a_fkey` | `pc_a_fkey_1`, `pc_a_fkey_2` |

**What fails on 18.7 and 19.0** (each suite in its own fresh container, files unchanged; all
pass on 16.16 and 17.12):

| Suite | Check | On 18/19 | Why |
|---|---|---|---|
| DM-07 | R20 sixteen supersession clones, each named for its partition | `false` | The rename loop (`DM-07_schema.sql` lines 472–483) selects `con.conname ~ '_fkey[0-9]*$'`, which misses `…_fk_5`, so the clones keep PostgreSQL's names |
| DM-07 | R21 deleting a superseded event names its partition's key | refused by `provenance_event_supersedes_fk_5`, expected `provenance_event_supersedes_fk_p…` | the same |
| DM-13 | R26 (planted FK to a two-partition table; Gate 4 must see the generated names) | `T.CHECK_FALSE` | Gate 4's `(_check\|_key\|_pkey\|_fkey)[0-9]*$` does not match `_fkey_1` |
| DM-14 | A15 (the same plant) | `false` | the same |
| DM-18 | G5 (the same plant, `kalakar_eng_promise`) | `1\|1`, expected `1\|2` | the same |

**Why it matters.** On 18+ the schemas still apply and behave; what breaks is naming. DM-07's
refusals would name a constraint that DM-07 does not document, and Gate 4 (run in CI by every
document with partitioned tables) would let a generated name through. The other suites' own
Gate 4 checks over the shipped schemas still pass on 19, so no other shipped schema is known to
carry such a name; the gate simply can no longer prove it.

**Asked for.** A data-model revision that:

1. extends DM-00 §11's Gate 4 pattern to both forms, for example
   `(_check|_key|_pkey|_fkey)(_?[0-9]+)?$`, and the three naming cases' text with it;
2. makes DM-07's rename loop match both forms (and checks for any other such loop in the
   series);
3. updates the planted checks in DM-13 (R26), DM-14 (A15) and DM-18 (G5), and DM-07's R20/R21,
   so each passes on 16, 17, 18 and 19;
4. states in each document which PostgreSQL versions it was executed against (16 and 19 at
   least).

**Meanwhile.** PostgreSQL 16.16 everywhere (decision 0011); every suite passes there.

**Status:** open.

---

## R-0004 · DM-12: `t.gate_shape()` returns its names in no particular order

- **Raised:** 28 November 2026, task 0.19. Founder's approval to log it: decision 0011.
- **Data model:** DM-12 Order 1.2, `DM-12_behavioural_tests.sql` (md5
  `cf030214e82c5f2a73ef542d6ba87e04`).

**What is wrong.** The helper builds its array with `array_agg(table_name || '.' ||
column_name ORDER BY 1)`. Inside an aggregate, `ORDER BY 1` orders by the constant `1`, not by
the first column, so the array comes out in whatever order the catalogue returns. N04 then
compares it with a fixed value, `'{address.latitude,allocation.quantity}'`.

**Evidence.** Three runs each, fresh containers: 16.16 and 19.0 pass N04 every time (239/239);
17.12 fails it every time (238/239) with `T.FAIL {allocation.quantity,address.latitude}`, the
same two names in the other order. The schema is not involved.

**The same construct elsewhere** (found by a scan of every suite, 28 Nov 2026): DM-11's
`t.gate_counts()` (line 739) and DM-14's `t.cols_matching()` (line 239). Both are compared
only with an empty or one-element array today, so neither fails, but a second planted name
would make them order-dependent too.

**Asked for.** At DM-12's next revision: order by the expression itself (`ORDER BY
table_name, column_name`, or `ORDER BY 1` replaced by the concatenation). The same change in
DM-11 and DM-14 at theirs.

**Meanwhile.** Nothing; PostgreSQL 16 passes N04 (decision 0011). It must be fixed before any
move to PostgreSQL 17.

**Status:** open.

---

## R-0005 · DM-18: T15's fixture is dated, so the suite fails from 1 December 2026

- **Raised:** 28 November 2026, task 0.28 (every suite with the clock one year ahead).
- **Data model:** DM-18 Engines & Event Catalogue 1.2, `DM-18_behavioural_tests.sql` (md5
  `262f81375c53411d7fecde4e264609a4`), section `kalakar_eng_order`.

**What is wrong.** T15 checks that a pending saga step cannot carry an end time:

```sql
SELECT t.no('T15', 'saga_step_pending_has_no_end', t.step(1, 2,
  'confirm_reservations', 1, '{"ended_at": "2026-12-01T00:00Z"}'));
```

The step's `started_at` is the current time. While the clock reads before 1 December 2026, only
`saga_step_pending_has_no_end` refuses the row, as T15 expects. From 1 December 2026,
`ended_at` is also before `started_at`, so `saga_step_end_after_start` refuses it too, and
PostgreSQL reports that one (it checks constraints in name order). T15 then fails: the refusal
is right, but its named cause is not the one the test names.

**Evidence.** With the clock one year ahead (libfaketime, `FAKETIME=+365d`, server and client),
on PostgreSQL 16.16: `FAIL T15 · refused by saga_step_end_after_start`, `RESULT kalakar_eng_order
pass=162 fail=1`, DM-18 487/488. With the real clock (28 Nov 2026) it passes 488/488. Every
other suite passes with the clock one year ahead.

**Effect.** From 1 December 2026, DM-18's suite reports 487/488 **on the real clock**, so CI
fails and stage 0's exit test ("every suite passes in CI with its expected total") cannot pass.

**Asked for.** At DM-18's next revision: a fixture relative to the step's own start (for
example an `ended_at` one second after `started_at`, or a fixed `started_at` with a later
`ended_at`), so that only `saga_step_pending_has_no_end` can refuse it on any date; and a scan
of the series' suites for other literal dates near the present.

**Meanwhile.** None possible: the file is never edited (rule 2). CI will report DM-18 as
failing from 1 December 2026, naming this request.

**Seen:** 3 December 2026, on the real clock: GitHub `data-models` runs 1 and 2, both clocks, and
locally: DM-18 487/488, `FAIL T15 · refused by saga_step_end_after_start`.

**Status:** **closed, 3 December 2026.** The founder instructed the fix to be made here; decision
0020 has the change and its evidence (488/488 on both clocks). At DM-18's next revision the change
must be carried in. The scan of the other suites for literal dates near the present is done by the
clock-ahead run, which passes for every suite, and by the weekly run (decision 0015).

---

## R-0006 · DM-15: video (DM-15 v1.2)

- **Raised:** 3 December 2026, task 1.59. The scope is plan §B15's, decided by the founder on
  27 November 2026 (plan §A2 item 8): video of artisans at work and of pieces is a launch feature.
- **Data model:** DM-15 Media & Search v1.1, `DM-15_schema.js` (md5
  `b32f6826bf2c1393905824caff61a42d`). Line numbers below are in that file.

**What is missing.** DM-15 knows two media kinds, `image` and `document` (`KINDS`, line 162). No
upload session can be opened for a video, and no asset can hold one.

**Asked for, as plan §B15 lists it:**

1. **A `video` media kind.** Intake types `video/mp4` and `video/quicktime` (what phones record);
   master type `video/mp4` (H.264/AAC).
2. **Usages.**
   - `artisan_at_work`: subject `artisan`, public, depicts a person, so likeness consent is required.
   - `piece_video`: subject `piece`, public.
   - `work_in_progress` allowed as video as well as image.
3. **Video gates in `media.intake`:** minimum resolution, maximum duration, maximum size. The figures
   are both founders' (plan §B14): the revision ships none, like the rest of `media.intake`.
4. **Variants for video:** 720p and 480p renditions and one poster image, in place of the image
   profiles.
5. **Metadata removal for video containers**, location above all, and review codes that cover what can
   be **heard**: a name or a village spoken aloud.
6. **The references to media in DM-07 and DM-10 checked** for anything that assumes an image.

**Where v1.1 assumes an image (found by reading the schema, 3 Dec 2026).** A list to work from, not a
limit:

| v1.1 | What it assumes |
|---|---|
| `KINDS`, `CONTENT_TYPES`, `MASTER_TYPES` (162–166); `upload_session_content_type_fits_kind` (326), `asset_master_type_fits_kind` (473) | Two kinds. Each clause lists the kinds one by one, so a third needs its own branch in both |
| `USAGES` (131) | Every public usage is `kinds: ['image']`, and one `gates` list serves the whole usage: `work_in_progress` has `resolution` and `blur`, which do not all fit a video, so the gates must depend on usage **and** kind (`asset_gate_set_is_usages`, 491) |
| `GATES` (168), `GATE_CODES` | Five gates, all about a still picture. A duration gate is new, with its own reason code; a size gate beside intake's `MEDIA.SIZE_EXCEEDED` must leave each refusal with one cause |
| `intake_rule_version.upload` (236) | `max_image_bytes` and `max_document_bytes` only, and the shape is closed, so a version cannot carry a video limit. `inv_…max_bytes` (about 923) chooses between those two by kind |
| `intake_rule_version_*` (246–299) | Every version must have image `variant_profiles` with a `tiny`; video renditions need their own place in the version |
| `master` (403), `asset_image_master_has_size` (480) | Width and height, no duration |
| `VARIANT` (380), `PROFILES`, `FORMATS` (190), `asset_variants_complete` (632: each profile in every format), `asset_variants_include_tiny` (640), `asset_variant_keys_are_own` (645), `inv_variants_follow_their_rule` (950) | An image's variants: profiles × three image formats. The poster is an image variant of a video asset; the renditions are MP4 |
| `asset_image_variants_when_usable` (621), `asset_document_has_no_variants` (626) | Nothing says what a usable video must have |
| `asset_wip_is_watermarked` (648) | Every work-in-progress variant carries `is_watermarked: true`. The revision must say whether that holds for a video's renditions and its poster (a buyer-visible choice: the founder's) |
| `asset_portrait_depicts_person` (442), `upload_session_portrait_depicts_person` (333) | Names `artisan_portrait` alone; `artisan_at_work` needs the same rule |
| `sanitisation` (406) | `stripper_version`, `arrived_with_location`: check that they can say what was removed from a container (track, chapter and user-data atoms, not only EXIF) |
| `REVIEW_CODES` (181) | All four are about what is seen. Nothing for what is heard |
| A description of each code, the suite, the document | 304 assertions today; the new total comes with the revision |

**Elsewhere.**

- **DM-01:** nothing needed. `likeness` is "photographs and video of the person" (DM-01 §08).
- **DM-07:** `provenance_event.asset_ref` (line 258) is a bare asset ID and stays right for a video.
  `MakingRecorded` derives from a `work_in_progress` `AssetApproved`, which would now also be published
  for a video: the revision must say whether a video may be a `MakingRecorded` link.
  `withheld_asset`'s wording ("image withheld") assumes a picture.
- **DM-06:** `primary_asset_ref` must stay a photograph: `piece_listed_asset_approved` (line 361)
  trusts whatever asset was approved, so a `piece_video` must not be able to become it.
- **DM-10:** its schema holds no asset reference.

**25 December 2026** · [0144](../decisions/0144-dm-15-video-and-erasure.md)
supplies the 1.2 upgrade and independent probes alongside the original 1.1
files. The fixed output profiles are separate from each rule's image matrix.
All three work-in-progress outputs require the watermark. A video may be
linked and withheld in DM-07, and cannot be the primary photograph in DM-06.
DM-10 needs no field change. The 1.60 GitHub checks remain outstanding.
Keep 1.61–1.64, 4.17 and caption work under R-0021 open. Real rule values,
approval, licensing and the scope of consent for voices remain outstanding.

---

## R-0007 · DM-01: name the search-code operation

- **Raised:** 3 December 2026, task 1.06. The founder's approval to build it: decision 0022.
- **Data model:** DM-01 Privacy Vault v1.2. Text only; no table changes.

**What is missing.** DM-01 §02 fixes five operations and "nothing else crosses the boundary". DM-00 §14
and DM-02 §01 both say buyers sign in by email and artisans by phone, found through the blind index,
and that only SVC-20 computes one. None of the five gives the code of a typed value without storing it
under a principal: `tokenise` needs a principal, and at sign-in the value may belong to nobody.

**Asked for.** At DM-01's next revision, a sixth operation in §02: the blind index of a value, for
SVC-01 and the classes `email` and `phone` only, which stores nothing and returns 32 bytes.

**Meanwhile.** Built as decision 0022 says. Decision 0028 adds SVC-02 for the phone class only,
so field intake can apply DM-05's one-live-application rule before tokenising personal data. The
next revision should include this caller and purpose.

**Status:** open.

---

## R-0008 · DM-01: the suppression pepper cannot be told from the search pepper

- **Raised:** 3 December 2026, task 1.08. **Data model:** DM-01 v1.2, `pepper_register` (T-01.17).

**What is missing.** DM-00 §14 (2.1) says the suppression pepper is registered in `pepper_register` and
never rotated. The table has a version, a key, a status and dates; nothing says which of two rows is
the suppression pepper and which the search pepper. Both would be `active`.

**Asked for.** A purpose on the row (`search` or `suppression`), with at most one active row per
purpose, and a rule that a suppression pepper is never `retiring`, `retired` or `destroyed`.

**Meanwhile.** Only the search pepper is registered. The vault refuses to work with two active peppers.
An erasure takes the suppression key by a setting of its own: `local:pepper/suppression` with local keys,
`VAULT_KMS_PEPPER_SUPPRESSION` with KMS (15 December 2026, decision 0084). An erasure is carried out only
when SVC-15 runs to record the digests first.

**Needed by.** Stage 2, with SVC-15. **Status:** open.

---

## R-0009 · DM-01: a message sent by the system cannot read the address it goes to

- **Raised:** 3 December 2026, task 1.06. **Data model:** DM-01 v1.2, `detokenisation_log` (T-01.15),
  §06, §10 and §14.

**What is wrong.** DM-01 §06 grants SVC-15 (Notification) the reading of `phone` and `email` so that it
can send. Two rules of the same document then refuse every send that no person is behind:

- `detokenisation_log_success_was_elevated`: a row with outcome `value` needs an elevation other than
  `none` and a `step_up_at`;
- §14: "no system principal holds a privacy permission", and `privacy.token.detokenize` is step-up,
  which a machine can never hold (`permission_machine_only_is_standard`).

An order confirmation is sent by a job with no session. Its read would be refused by the log, and a read
that is not logged is not allowed. The same holds for anything else read without a person present.

**Asked for.** A ruling, in DM-01, on how a machine read of a contact point for sending is permitted and
logged: for example a third kind of elevation for a named service purpose, with its own rule on the
log row and its own narrow machine permission, held to one token per message and to the class and clock
of the service's grant.

**Meanwhile.** Reads need a signed-in person with step-up, as the schema says. SVC-15 is built (15 December
2026, decision 0084) with a port for this read, `ContactReader`: for one send, one contact point and its
suppression digest in a single answer, or "withheld". No reader exists, so the dispatcher tries no channel:
nothing is sent, and a chain that starts ends at its hour with an ops flag.

[0166](../decisions/0166-notification-contact-boundary.md) proposes the
separate delivery authority and its negative tests. No schema or grant changes.

**Needed by.** Stage 2, before any message. **Status:** open.

---

## R-0010 · DM-01: a key destroyed without a rights request has no tombstone to write

- **Raised:** 3 December 2026, tasks 1.07 and 1.09. **Data model:** DM-01 v1.2, `erasure_tombstone`
  (T-01.14), `rights_request` (T-01.11), §07, §12.

**What is wrong.**

1. `erasure_tombstone.rights_request_id` and `approved_by` are NOT NULL, and `approved_by` differs from
   `requested_by`. §12's daily sweep destroys keys with no request and no second person: marketing keys
   the day consent is withdrawn, and any class whose floor has passed. Those rows cannot be written,
   and a key destroyed with no tombstone would come back with a restored backup (§07).
2. §03 and §09 say one `dsar_` request covers every principal a person has, with a scope line per
   (principal, class). `rights_request` has one `principal_id`, and `rights_request_scope` is unique on
   (request, class) and has no principal.

**Asked for.** 1: a tombstone form for a shred that follows a clock or a withdrawal, citing its
`retention_binding` instead of a request. 2: a principal on the scope line and in its key, or the text
changed to one request per principal.

**Meanwhile.** A withdrawal writes its binding as `due`; no sweep runs (plan §B9 lists none), so nothing
is destroyed on a clock. Lodging a request names the person's other principals, and each gets its own
request.

**Needed by.** Before any buyer's marketing consent is recorded (stage 3). **Status:** open.

---

## R-0011 · DM-02: the browser's vault token has no column on the session

- **Raised:** 3 December 2026, task 1.13. **Data models:** DM-02 v1.2 (`session`, T-02.05), DM-17 v1.2 §09.

**What is missing.** DM-17 §09 has SVC-01 mint two vault tokens per session, the address and the user
agent, which every service copies into its audit records (`audit_record.user_agent_token`). DM-02's
`session` has `ip_token` and `user_agent_hash`, and no `user_agent_token`.

**Asked for.** `user_agent_token` on `session`, in the token form.

**Meanwhile.** The token is carried in the access token (a claim), and minted again at each refresh: the
vault gives the same token for the same value. It is a random string that only the vault can open.

**Status:** open.

---

## R-0012 · DM-01, DM-02: a sign-in tried against no account has nowhere to keep its address

- **Raised:** 3 December 2026, task 1.16. **Data models:** DM-01 v1.2 (`token_mapping.principal_id` NOT
  NULL), DM-02 v1.2 §12.

**What is wrong.** DM-02 §12 says an attacker's spray "shows up as a rising failure count from one IP
token". A vault token belongs to a principal, and a try against an address with no account has none.

**Asked for.** A ruling: a principal kind for an unknown caller (with its own short clock), or the text
of §12 changed.

**Meanwhile.** `auth_event.ip_token` is null for a try at no account; for a known account the token is
minted under that account. The count of `AUTH.UNKNOWN_ACCOUNT` rows still shows a spray, not its source.
The gateway's rate limits (checklist 4.05) see the address itself.

**Status:** open.

---

## R-0013 · DM-02: an invitation's search code cannot be cleared

- **Raised:** 3 December 2026, task 1.17. **Data model:** DM-02 v1.2, `invitation.email_bidx_v1 NOT NULL`.

**What is wrong.** DM-01 §11 has every service null its own blind index columns on `ErasureCompleted`.
`invitation.email_bidx_v1` is NOT NULL.

**Asked for.** Nullable, with a rule that a `pending` invitation has one.

**Meanwhile.** On an erasure the code is overwritten with 32 random bytes, which match nothing.

**Status:** open.

---

## R-0014 · DM-02: an approved request has no mark that it has been used

- **Raised:** 3 December 2026, task 1.15. **Data model:** DM-02 v1.2, `dual_control_request` (T-02.17).

**What is missing.** An approval authorises one action. The states are `pending`, `approved`, `rejected`
and `expired`; nothing records that an approved request has been spent, and moving it to another state
would clear `decided_at` (`dual_control_request_decided_pair`).

**Asked for.** `used_at`, set once, only when approved.

**Meanwhile.** `state_reason_code = 'ACCESS.USED'` on the approved row, set by one conditional update
when the permit is given (tested under a race), and audited.

**Status:** open.

---

## R-0015 · DM-05: `ArtisanVerified` does not name the account to give the role to

- **Raised:** 3 December 2026, task 1.17. **Data models:** DM-05 v1.2 §11, DM-02 v1.2 §13.

**What is missing.** DM-02 consumes `ArtisanVerified` and grants ARTISAN to the artisan's account. The
payload is "artisan reference, cluster, primary craft"; the account is `artisan.user_ref` in SVC-02,
which is null for an artisan onboarded in the field.

**Asked for.** The user reference in the payload, null when there is no account.

**Meanwhile.** SVC-02 publishes the v1 event (1.30), and the archive keeps it. SVC-01 does not consume
it: a consumer that cannot give the role would only mark each event done, and the artisans verified in
the meantime would never get it. The field path leaves `artisan.user_ref` null.

**Resolution, 21 December 2026 (0115).** Event version 2 carries the nullable account UUID.
A linked active artisan receives only ARTISAN. A field event or old event without a link
cannot complete that grant. Any future account linking path must publish a new verification
with the explicit reference once the link is verified. No account is inferred or created.

**Needed by.** 1.17. **Status:** implemented.

---

## R-0016 · DM-01: tokens issued for a subject that was never kept

- **Raised:** 4 December 2026, session 9, task 1.25. **Data model:** DM-01 v1.2 §02, §06, §11.

**What is missing.** A field applicant is tokenised before their row can be written: DM-05 requires the
tokens, and no lock may be held across a vault call (plan §B1.9). If another process captures the same
phone in between, or the cluster closes, the vault holds a phone and a name under a subject that no
application has. DM-01 has no operation that destroys them without a rights request and a second person,
and nothing tells a rights request that they exist.

**Asked for.** An operation by which the service that issued a token may discard it while nothing has
been read under it and its subject was never kept, with its own log row; or a stated clock for them.

**Meanwhile.** Captures of one phone take turns inside the process, so it cannot happen in the seed
profile's single host. Where it does, SVC-02 writes the audit record `applicant.not_kept` with the
subject's ID, and the rights form can be given that ID as an artisan.

**Needed by.** Before any real applicant. **Status:** open.

---

## R-0017 · DM-00, DM-05: a consented public field and the event archive

- **Raised:** 4 December 2026, session 9, task 1.30. **Data models:** DM-00 v2.5 §14, §15; DM-05 v1.2
  §10, §11. Plan §B9.

**What is missing.** `PublicProfileChanged` carries a maker's public name, village and story in the
clear, which is right while the consent holds (DM-05 §11). The plan's event archive keeps every event
and is never deleted, so the three values outlived a withdrawal and an erasure.

**Asked for.** That the conventions say which event fields an archive may not keep, and how a service
built later learns the present profiles.

**Meanwhile.** Decision 0034: the event is delivered whole and archived without the three values.

**Needed by.** Before any real artisan's profile. **Status:** open.

## R-0018 · DM-06, DM-07: a ready report that no device timed

- **Raised:** 11 December 2026, session 14, task 1.39. **Data models:** DM-06 v1.1 §08 (T-06.08); DM-07
  v1.1 §03, §05, §10; DM-00 v2.5 §07.

**What is missing.** DM-06's `piece_ready_report` allows a report the server observed
(`observation_confidence = 'confirmed'`, no `client_occurred_at`): a coordinator telling the console,
on the maker's behalf, that a piece is ready. DM-07 records readiness on the chain as
`ReadinessReported`, which its catalogue marks field-observed, and its `provenance_event_confidence_type`
and `_confidence_pairing` CHECKs then require `reported` and a device time. So a report made in the
console cannot enter the chain at all, and DM-07 §10 ("carrying the device time and offset through
unchanged") assumes every report has one.

**Asked for.** Either that `ReadinessReported` admits a server-observed report (the type not
field-observed, or a second type for it), or that DM-06 says a ready report is always device-timed and
refuses a confirmed one.

**Meanwhile.** Provenance writes a `ReadinessReported` link only for a ready report a phone timed, and
acknowledges the others without a link; nothing is invented (no device time is made up for a console
report). The console sends no device time yet, so no readiness reaches a chain from it.

**Needed by.** Before village stock is reported ready from the console for real. **Status:** open.

---

## R-0019 · DM-10: a craft has no region

- **Raised:** 13 December 2026, task 1.53, from the founder's buyer-site design (decision 0069).
- **Data model:** DM-10 Catalogue & Craft Taxonomy, v1.1.

**What is missing.** The design groups crafts by region of India (North, West, Central, East, Deccan,
South) in the header's Crafts menu, the home page's atlas and the craft atlas page, and says crafts are
never shown by village or address. DM-10's `craft` holds a slug and words; nothing says a craft's region.

**Asked for.** A region on `craft`, from a closed list the founder chooses (the design's six are a
proposal), editable under `catalogue.craft.manage`, and published in `CraftUpdated`.

**Meanwhile.** Crafts are listed by name without regions (decision 0070). No region is derived from
clusters or GI territories: that would be a guess.

**Status:** open.

## R-0020 · DM-05: a maker's public projection has no quote

- **Raised:** 13 December 2026, task 1.54.
- **Data model:** DM-05 Artisan, v1.1 (§10, the consented public projection).

**What is missing.** The design shows a short quote from each maker (home page, product page, artisan
profile). DM-05's public projection has a display name, a village and a story, and nothing else.

**Asked for.** `public_quote`, consented with the rest of the profile, nulled on withdrawal and erasure,
carried in `PublicProfileChanged` (a new version) and left out of the event archive like the other three
(decision 0034).

**Meanwhile.** No quote is shown; the story is.

**Status:** open.

## R-0021 · DM-07, DM-15: a work-in-progress photograph has no caption

- **Raised:** 13 December 2026, task 1.55.
- **Data models:** DM-07 Provenance (`MakingRecorded`), DM-15 Media (`asset`), v1.1.

**What is missing.** The design captions each work-in-progress photograph on the product page's timeline
("Channels cut", "First wire"). Neither the provenance link nor the asset holds words about the picture.

**Asked for.** A short caption on the work-in-progress asset (DM-15), written when it is reviewed, or on the
`MakingRecorded` link (DM-07): the data-model session decides which owns it.

**Meanwhile.** The photographs are shown without captions, labelled "Work in progress" (decision 0047).

**Status:** open.

## R-0022 · DM-10: a category has no one-line description

- **Raised:** 13 December 2026, task 1.53.
- **Data model:** DM-10 Catalogue & Craft Taxonomy, v1.1 (§10, `localised_text` fields).

**What is missing.** The design gives each category a line ("Turned, carved and coloured with lac."). A
category's words are `name`, `seo_title` and `seo_description`.

**Asked for.** A `description` field for `category` in DM-10's word fields.

**Meanwhile.** A category page shows its name and its pieces.

**Status:** open.

## R-0023 · DM-13: a corporate gifting enquiry has nowhere to be kept

- **Raised:** 13 December 2026, task 1.57.
- **Data model:** DM-13 Corporate, v1.1.

**What is missing.** The brief's enquiry form asks for a company name, contact name, work email, phone
(optional), occasion, approximate number of gifts, date needed and a message, with a consent notice. DM-13's
`corporate_account` is a company with a staff owner, and `corporate_contact` holds vault tokens for a
person; nothing holds an enquiry from the website before anyone owns it, and nothing records the consent it
is sent under.

**Asked for.** Where a website enquiry is kept (an `enquiry` table in DM-13, or a lead with no owner yet),
its fields, the vault tokens for the person's name, email and phone, the consent purpose and notice version
(DM-01), and its retention.

**21 December 2026.** DM-13 revision 1.2 adds the intake reservation and enquiry, separately
from the owned account. DM-01 has issue-only grants for all five fields, including the company
and message. The website records the exact sample notice hash with purpose `gifting_reply`.
Production intake is off. See decisions 0113 and 0114.

**Status:** resolved for synthetic enquiries. Real retention, reply access, withdrawal and the
published DM-01 notices await legal review.

## R-0024 · DM-02: a signed-in buyer's shortlist has nowhere to be kept

- **Raised:** 13 December 2026, task 1.52.
- **Data model:** DM-02 Identity, v1.2 (or a new home: the data-model session decides).

**What is missing.** The design's shortlist drawer says the list is kept on the device and, signed in,
everywhere. No data model holds a buyer's saved pieces.

**Asked for.** A per-buyer list of listings, its retention, and whether an erasure clears it.

**Meanwhile.** The shortlist is kept in the browser only, and its note says so.

**Status:** open.

## R-0025 · DM-08: a test account's rows look like real ones

- **Raised:** 13 December 2026, task 2.01.
- **Data model:** DM-08 Batch & Logistics, v1.2.

**What is missing.** DM-05, DM-06, DM-07 and DM-10 mark a test account's rows (`is_synthetic`), and every
service shows a test account only its own. DM-08 has no such column on any table (its schema and document
never use the word), so a batch, a manifest line or a consignment made by a test account in production would
stand among the real ones, and reach the ledger and the trial balance as one of them.

**Asked for.** `is_synthetic boolean NOT NULL DEFAULT false` on `batch` and `consignment` at least, set once.
A closure belongs to a cluster, which is shared reference: either the same column there, or a rule that a
test account never edits the calendar.

**Meanwhile.** In production a test account may read Logistics and change nothing (decision 0072). In
development every account is a test account, so nothing is mixed.

**Status:** open.

## R-0026 · DM-08, DM-18: `ClusterCalendarChanged` is keyed by a batch that does not exist

- **Raised:** 13 December 2026, task 2.01.
- **Data models:** DM-08 v1.2 (`outbox_event_keyed`, §03, §12), DM-18 v1.2 (§13, the key column).

**What is wrong.** DM-08 §03 says every insert, update and delete of a closure publishes
`ClusterCalendarChanged`. Its outbox accepts that event only under a batch's display ID
(`^batch_…`), and DM-18 lists the key as `batch_`. A closure belongs to a cluster; it usually concerns several
departures and no batch at all. Publishing it would need an invented batch ID, which every later reader would
take for a real one. A cluster has no display ID of its own (DM-05 keys it by a UUID and a code).

**Asked for.** A key that names the cluster: either a display prefix for clusters, or the cluster's UUID
allowed for this one event, in DM-08's check and DM-18's table.

**Meanwhile.** The event is not defined and not published. Its one consumer is Notification (SVC-15, not
built); the delivery promise does not need it, because ENG-04 reads the departures themselves (DM-08 §12).

**Status:** open.

## R-0027 · DM-08: a phone's time for a departure is measured against the day the batch was made

- **Raised:** 13 December 2026, task 2.02.
- **Data model:** DM-08 Batch & Logistics, v1.2, `batch_dispatch_skew_window` (§04).

**What is wrong.** The check accepts the phone's time of departure only within 72 hours of `recorded_at`, which
is stamped when the batch's row is inserted. A batch is opened days before its bus, so an honest departure,
timed to the second, would be refused as a clock that is three days out.

**Asked for.** Measure it against the server's time of the departure (`dispatched_at`) instead, or give the
departure a recorded time of its own.

**Meanwhile.** The service sets `recorded_at` to the moment the departure is recorded, in the same update. When
the batch was made is still in its ID (a UUIDv7) and in its audit trail.

**Status:** open.

## R-0028 · DM-08: an abandoned batch keeps its departure, so that week has none

- **Raised:** 13 December 2026, task 2.02.
- **Data model:** DM-08 Batch & Logistics, v1.2, `batch_departure_uq` (§04).

**What is missing.** One batch per departure is unique over every batch, cancelled ones included. A batch
opened by mistake and abandoned takes the cluster's bus for that week with it, and no second batch can be made
on that day.

**Asked for.** The same rule for batches that are not cancelled (a partial unique index), so the departure can
be planned again.

**Meanwhile.** The departure stays marked as used. A batch opened by mistake is better kept and used than
abandoned; the screen will say so (2.18).

**Status:** open.

## R-0029 · DM-08: a label cancelled before handover must say when it was handed over

- **Raised:** 13 December 2026, task 2.03.
- **Data model:** DM-08 Batch & Logistics, v1.2, `consignment_handed_over_at` (§10).

**What is wrong.** The check is `(status = 'label_generated') = (handed_over_at IS NULL)`: every other status
needs a handover time, `cancelled` among them. DM-08 §10 itself names "cancelled before handover" as a reason.
Such a parcel was never handed over.

**Asked for.** `cancelled` allowed without a handover time, and required to have none when nothing was handed
over.

**Meanwhile.** A label cannot be cancelled in the service. It stays as generated, and a new label needs a new
shipment.

**Status:** open.

## R-0030 · DM-08: a courier's scan that cannot be understood has nowhere to wait

- **Raised:** 13 December 2026, tasks 2.04 and 2.05.
- **Data model:** DM-08 Batch & Logistics, v1.2 (§11), and DM-09's `hub_exception` (§10).

**What is missing.** DM-08 §11 says a courier's words the map has never seen are "an ops exception", and that
somebody then adds a row. `tracking_event` requires a normalised status, so the scan cannot be kept there, and
DM-09's exception queue has no kind for it (seven kinds, all of the hub's). The same holds for a scan of a
parcel nobody here knows.

**Asked for.** Somewhere to keep a scan as it was sent until it is understood: a table in DM-08 with the
provider, the raw words, the tracking number, the times and who settled it.

**Meanwhile.** The call is answered 422, so the sender still holds the scan, and the log raises an alarm with
counts only.

**Status:** open.

## R-0031 · DM-06, DM-09: a rejected piece is to come back, and cannot be looked at when it does

- **Raised:** 13 December 2026, task 2.11.
- **Data models:** DM-06 v1.1 (§03, the `rejected → documented` transition, `ReworkAccepted`) and DM-09 v1.2
  (§03 `intake_record_piece_uq`, §05 `app.qc_attempt_sequence`).

**What disagrees.** DM-06 says a piece that fails major is not finished: it "goes home, is reworked by the maker,
and comes back on a later batch", and its matrix takes it from rejected to documented once it has been home and
is physically at the hub again. DM-09 refuses any inspection after a major failure (`KLK.QC_SETTLED`) and
receives a piece only once in its life. So a reworked piece can be sent back, and then neither received,
inspected nor packed. DM-08 §12 also says a rejected piece "must not travel".

**Asked for.** One answer in all three: either a major failure is the end (and DM-06's transition goes), or DM-09
says how a reworked piece is received and inspected again.

**Meanwhile.** A major failure is the end: a rejected piece goes on no batch, and is withdrawn or written off.

**The founder's answer (13 December 2026, decision 0079):** it may come back. So the request is for DM-09: how a
reworked piece is received and inspected again, with its earlier failure kept as it was recorded.

**Status:** open.

## R-0032 · DM-09: a test account's rows look like real ones

- **Raised:** 13 December 2026, task 2.10.
- **Data model:** DM-09 Hub Operations & Stock, v1.2.

**What is missing.** The same as R-0025 for DM-08: no table says which rows are a test account's, and an
inspection can never be edited or removed. A test piece inspected in production would stand among the records a
corporate buyer's check would read.

**Asked for.** `is_synthetic boolean NOT NULL DEFAULT false`, set once, on `intake_record`, `qc_attempt`,
`packing_record`, `dispatch_record` and `hub_exception`.

**Meanwhile.** In production a test account may look at the hub and change nothing (decision 0075).

**Status:** open.

## R-0033 · DM-09: a damaged arrival has no photograph

- **Raised:** 13 December 2026, task 2.19 (the hub console's intake page).
- **Data model:** DM-09 Hub Operations & Stock, v1.2 (§03 `intake_record`, §12 `DamageRecorded`).

**What is missing.** The founder's hub design asks for a note **and a photo** when a piece arrives damaged or as the
wrong item, and DM-09 §12 says `DamageRecorded` carries "the photograph". But `intake_record` has a condition note
and no photograph column, so a picture taken at the bench has nowhere to be kept with the arrival. Only a QC
attempt has one (`qc_attempt.photo_asset_id`).

**Asked for.** `condition_photo_asset_id uuid NULL` on `intake_record` (a cross-service reference to SVC-07), required
when `arrival_condition` is not `sound`, and carried by `DamageRecorded`.

**Meanwhile.** The intake page asks for the note only and says the photograph is taken at QC (decision 0080).

**Status:** open.

## R-0034 · DM-09: a QC result cannot be overridden

- **Raised:** 13 December 2026, task 2.19 (the hub console's QC page).
- **Data model:** DM-09 Hub Operations & Stock, v1.2 (§05, §06).

**What is missing.** The founder's hub design has "Override attempt 1": an elevated action, after step-up, recorded
as a new record that leaves the attempt as it was. DM-09 has no such record: an attempt is settled by its own
findings (`KLK.QC_SETTLED`), and its only honest path for a wrong finding is a new attempt.

**Asked for.** Either an override record (who, why as a code, which attempt, with step-up and a second person), or
DM-09 saying that a new attempt is the only correction.

**Meanwhile.** The QC page shows earlier attempts without an Override button (decision 0080).

**Status:** open.

## R-0035 · DM-04: an invoice series is full after 99 invoices

- **Raised:** 14 December 2026, task 2.23.
- **Data model:** DM-04 Payment & Invoicing, v1.2 (§06, `invoice_register_number_length`).

**What is missing.** Rule 46 allows a number sixteen characters. DM-04 prints one as `KLK/B2C/26-27/1`, whose first
fourteen characters are fixed, so two are left for the serial: the 100th invoice to consumers in a financial year
cannot be written, and neither can the 100th to companies. DM-04 sees the two characters and draws no conclusion.
It also gives a consumer's credit note the form `KLK/CN/26-27/1` (in its tests only) and names none for a
company's, though a number must be unique across all four series.

**Asked for.** One printed form for each of the four series that leaves at least six digits for the serial, agreed
with the chartered accountant. For example `KC2627-000001`, `KB2627-000001`, `KCC2627-000001` and `KBC2627-000001`:
thirteen or fourteen characters, the year still in them. The register's own check accepts any of these already.

**Meanwhile.** DM-04's form is used, with `KLK/CNB/…` for a company's credit note (decision 0082). Past the last
number that fits, issuing is refused by name (`PAYMENT.SERIES_FULL`) and the counter does not move. The form can be
changed in one place before the first real invoice; after it, only from a 1 April.

**Status:** open. **Needed before the first real invoice.**

## R-0036 · DM-04: an invoice with no gateway payment has no key for its events

- **Raised:** 14 December 2026, task 2.25.
- **Data model:** DM-04 Payment & Invoicing, v1.2 (§11); DM-18 §13 (amendment 43).

**What is missing.** `InvoiceIssued` and `CreditNoteIssued` are keyed by "the intent's `pay_` display ID", but the
register allows an invoice with no payment intent, and some will never have one: a company that pays by bank
transfer (DM-13) has no intent at all.

**Asked for.** Either a prefix of its own for an invoice, or DM-04 saying what the key is when there is no intent.

**Meanwhile.** The key is the invoice's own ID in the `pay_` form, and its credit note uses the same one, so one
sale's documents keep their order (decision 0082). Nothing looks an intent up by it.

**Status:** open.

## R-0037 · DM-04: one invoice cannot hold two GST rates

- **Raised:** 14 December 2026, task 2.24.
- **Data model:** DM-04 Payment & Invoicing, v1.2 (§05, §07, T-04.06).

**What is missing.** `invoice_register` keeps one `hsn_rate_id` and one `rate_bp_snapshot`, and recomputes the whole
tax from that one rate, while each `invoice_line` has an HSN code and a rate of its own. DM-04 §05 says rates
differ between crafts. So an order for two objects taxed at different rates cannot be one invoice.

**Asked for.** Either a header whose tax is checked against its lines, or DM-04 saying that such an order gets one
invoice for each rate.

**Meanwhile.** An invoice whose lines have different rates is refused (`PAYMENT.MIXED_RATES`), so whoever issues it
makes one for each rate; the register allows several for one order. Codes that differ with the same rate share one.

**Status:** open.

## R-0038 · DM-03: how many accounts the chart has

- **Raised:** 14 December 2026, task 2.26.
- **Data model:** DM-03 Ledger & Payout, v1.1 (§03).

**What is missing.** §03 says "Nineteen accounts", and its table (blueprint §15's) gives seventeen codes and a range,
6000 to 6500, holding six named expenses: twenty-three. Only 6200, 6300 and 6500 are named elsewhere.

**Asked for.** The full list of codes and names.

**Meanwhile.** Twenty-three accounts, the six expenses numbered in the blueprint's order (decision 0083).

**Status:** open.

---

## R-0039 · DM-16: which principal a notification's recipient is

- **Raised:** 15 December 2026, task 2.37.
- **Data model:** DM-16 Notification & Support, v1.2 (T-16.06 `recipient_principal_id`, T-16.03, T-16.04,
  `inv_pending_still_consented`).

**What is unclear.** The notification's field table calls `recipient_principal_id` a "cross-service ref
SVC-01", which reads as the person's account. The consent mirror is keyed by the principal of DM-01's
`ConsentRecorded`, the vault's own handle, and the invariant that re-checks consent joins the two fields
as one value. A maker has no SVC-01 account yet (R-0015), and DM-16 sends makers most of its messages.

**Asked for.** A sentence saying the recipient, the preference's key and the mirror's principal are all
DM-01's principal (or all something else), and how a service that knows a person by its own ID finds it.

**Meanwhile.** All three are DM-01's principal. SVC-15 asks the vault for it from the owning service's ID
(`principalOf`, which gives only the pseudonymous handle), as decision 0084 records.

**Status:** open.

---

## R-0040 · DM-02, DM-16: no locale or timezone at registration

- **Raised:** 15 December 2026, task 2.40.
- **Data models:** DM-02 v1.2 (§13 `UserRegistered`); DM-16 v1.2 (T-16.03: "created from UserRegistered
  ... with the locale of registration").

**What is missing.** `UserRegistered` carries the account's ID, kind and tokens. It has no locale and no
timezone, and DM-16's preference requires both.

**Asked for.** The locale (and, if the person gives one, the timezone) on `UserRegistered`, or a ruling
on what the first preference holds.

**Meanwhile.** English and India's time for every account; a maker's messages, who has no account, are in
Hindi until a preference says otherwise (decision 0084).

**Status:** open.

---

## R-0041 · DM-16, DM-18: payment events for SVC-15, and the scheduled payout's message

- **Raised:** 15 December 2026, task 2.40.
- **Data models:** DM-18 v1.2 (§13: SVC-15 among the consumers of `InvoiceIssued`, `PaymentFailed` and
  `RefundCompleted`); DM-16 v1.2 (§08's triggers, §13's `processed_event_topic_consumed`).

**What disagrees.** DM-18 §13 names SVC-15 as a consumer of three events on `kalakar.money.payment.v1`.
DM-16's dedup collection admits ten topics, and that one is not among them, so the first such event's dedup
row would be refused. DM-16 §08 also gives one template key, `payout.released`, for both `PayoutScheduled`
and `PayoutReleased`.

**Asked for.** Whether SVC-15 consumes the payment topic (and DM-16's list gains it), and the template key
for a scheduled payout.

**Model answered** · [0159](../decisions/0159-notification-drafts.md) adds
`kalakar.money.payment.v1` to the processed event list. Use `payout.scheduled`
for scheduling and `payout.released` for release (0084). [0165](../decisions/0165-buyer-payment-messages.md)
handles the three consumer-order events in the buyer inbox. Checked both
schema versions and replay on disposable stores. External delivery still
needs R-0009 and the channel approvals. Corporate recipients await Stage 5.

---

## R-0042 · DM-16: an e-mail's subject line

- **Raised:** 16 December 2026, task 2.34.
- **Data models:** DM-16 v1.2 (T-16 template: a body and its declared parameters, per channel and locale).

**What is missing.** An e-mail needs a subject. DM-16's template holds one body for every channel, and no
subject, so the e-mail adapter has nowhere to take one from.

**Asked for.** A subject on an e-mail template (with its own parameters, in each locale), or a ruling that
the body's first line is the subject.

**Answered** · [0159](../decisions/0159-notification-drafts.md) retains the
first nonblank rendered line as the subject (0088). Show the sender’s
split during review, with the subject repeated as the message for a
single line. Do not silently shorten a new subject. R-0009 remains open.

## R-0043 · DM-07 sometimes tests a valid reference as invalid

Raised 19 December 2026 during the DM-12 1.3 regression run.

The delivered DM-07 1.1 behavioural suite failed assertion 56 in group E on the normal clock.
It reported NO ERROR RAISED. Lines 588–589 use separate calls of `test.mint_ref()` for the body
and the choice of a replacement symbol. A valid result is possible. The count was 212 as stated.

In a future revision generate one sample, keep its body and replace its own final symbol with
a different one. Preserve the original suite and its manifest entry. No production change or
weaker check is needed. This request remains open.

On 25 December the +365-day run on the 1.61 tree also failed assertion 58
in E. Lines 598–600 swap the first two characters of a fresh reference.
The generator permits equal neighbours. Swapping an equal pair changes
nothing. The report did not print this sample, so the cause for this
particular run cannot be proved. In the next revision use a known valid
reference with two distinct starting characters. Keep the assertion.
Retain both raw runs and check each from its own directory.

## R-0044 · Erasure when intake kept no master or a gate failed

Raised 24 December 2026 while tracing 2.51 against DM-15 §09 and 0048.

An image depicting a person can fail intake. SVC-07 purges the raw upload and records
a rejection without a sanitised master. DM-15 requires a master key in every purge
record, with a nonblank version in each region. Never invent either version. An image
rejected at a gate can have a real master and failed gate results. The validator allows
failed gates and rejection evidence only in the rejected state, yet §09 says to keep
the gate results after erasure. The delivered tests cover an approved portrait.

At the separate DM-15 revision, specify a terminal state for the no-master case with
positive quarantine evidence and removal of the likeness reference. Allow erasure to
retain the gate decision without permitting a failed gate on a usable asset. Include
pending uploads that can complete after the trigger. Pin a durable work record before
deleting versions, separate from the permanent completion record. Block concurrent
intake and publication until all copies, late replication and invalidations are checked.
Test restart after each partial step and keep evidence free of personal fields.
No delivered model has changed. Do not claim the event while any affected file lacks
a safe disposition.

**25 December 2026** · [0144](../decisions/0144-dm-15-video-and-erasure.md)
and the [runbook](../runbooks/media-1.2.md) cover the model portion. The three
dispositions distinguish a stored master, a failed intake and an unreceived
upload. Version inventories can be compared after interruption without deleting
anything. Session and asset fences protect the existing image path. Keep 2.51
open for a lock covering the principal across sessions, draining active writers
and signed links, actual quarantine and version deletion, replication and cache
confirmation, and crash tests through the final transaction. Neither a plan
nor a successful listing alone permits an event acknowledgement.

**31 December 2026** · [0168](../decisions/0168-erasure-inventory-recovery.md)
checks a saved plan against the event, upload and receipt before comparing
the current versions. It also checks for changed evidence after the read.
The executor remains disconnected. No deletion or completion authority.

## R-0045 · Artisan invitations

Swayam requested email invitations for artisan account creation (0142). DM-02
`app.invitation` records an email, role and accepting account but has no target artisan
profile. The current acceptance code in `services/identity/src/application/accounts.ts`
creates a staff account. DM-05 `artisan.user_ref` holds the resulting account link.
Decision 0115 requires an explicit verified link before granting ARTISAN.

Before L.02 accepts invitations, provide a durable binding between the invitation,
intended recipient and verified artisan profile. Keep the role fixed to ARTISAN.
Handle expiry, revocation, replacement and concurrent acceptance without duplicate
accounts, cross-profile access or a second grant. Prove that a retry after partial
completion resumes the same link. Keep staff acceptance separate. Until then, field
registration creates no login and the staff invitation path remains staff-only.

## R-0046 · DM-16 · Template drafts and preview evidence

The register in [0158](../decisions/0158-notification-registers.md) can
show approved text but cannot keep a draft in T-16.02. Only a live version
or a bare withdrawal belongs there. A template is arbitrary text. The
first delivery rule has a finite set of choices the service can reconstruct
from the approval subject. A digest alone cannot reconstruct an author's
words for another person. Never put the text into the Identity justification,
the audit event, a URL, local storage or an unmodelled collection.

A new version under 0094 should preserve the author's exact draft,
key, category, channel, language, parameters, target version, withdrawal
status, sample flag and current rule reference. Require distinct reviewers,
a server-rendered preview with labelled examples, and proof binding its
digest, time and reader to the actual decision. A general approval ticket
must not bypass this check. Never collect a recipient's details to make
the preview. Reject stale drafts, cross-account reuse and missing or
unexpected parameters. Keep the published version immutable. Handle
expiry, retries and loss of the response without duplicate publication.
Cover the email subject requirement in R-0042. Keep T-16.02's withdrawal
bare. Test existing subscriptions and both classes of notification account.

**Model answered** · [0159](../decisions/0159-notification-drafts.md) adds
expiring draft and review records with separate readers. The application
must still check the request, matching preview and decision at publication.
The founder actions and the editor under 2.36 remain open.
